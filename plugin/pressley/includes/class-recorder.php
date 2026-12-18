<?php
/**
 * Wraps every write: authorize → copy → execute → log (or roll back).
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Pressley's own tools go through run(). Writes the assistant makes any
 * other way (another plugin's ability, typically Elementor's) are caught at
 * the data layer by the "ambient" hooks below, so they are copied and logged
 * too.
 *
 * Approval mode ("Review changes before they go live"): when the owner turns
 * it on, a write by the assistant runs exactly as usual (authorize → copy →
 * execute), then the new state is copied as the "after" snapshot and the
 * "before" snapshot is put back at once, so the live site is unchanged. The
 * change is logged as "pending" until the owner approves it (the "after"
 * copy is applied, like Apply again) or rejects it. Things a tool creates are
 * held back too: a new page or post waits as a draft, and anything else that
 * WordPress might use whatever its status (menu items, additional CSS,
 * templates) waits in the bin, until the proposal is decided; rejecting
 * removes them unless the owner has worked on them meanwhile. Publishing is
 * never let through while recording a proposal, so no "post published" side
 * effects (notifications, sharing) fire before the owner approves.
 *
 * What cannot be held back is refused in approval mode rather than let
 * through: uploaded files (WordPress serves them publicly the moment they are
 * stored) and writes that keep no copy, unless the tool only does things
 * visitors never see (clearing caches, adding a note to the log).
 */
final class Recorder {

	/**
	 * Post statuses that put something in front of visitors.
	 */
	private const LIVE_STATUSES = array( 'publish', 'future' );

	/**
	 * How approval mode treats tools whose definition has no "approval" key:
	 * "exempt" (changes nothing visitors see, so it runs as usual) or "media"
	 * (stores a publicly served file, so it is refused). Anything else is
	 * "hold": copied, run, then held back for review.
	 */
	private const APPROVAL_POLICY = array(
		'cache-flush'              => 'exempt',
		'elementor-css-regenerate' => 'exempt',
		'changelog-write'          => 'exempt',
		'media-upload'             => 'media',
		'image-generate'           => 'media',
	);

	/**
	 * Status each post would have had, while a proposal is being recorded
	 * (post ID => status).
	 *
	 * @var array<int,string>
	 */
	private static array $intended = array();

	/**
	 * Status asked for by the post being inserted right now, if held back.
	 *
	 * @var string|null
	 */
	private static ?string $new_status = null;

	/**
	 * Change being recorded by a Pressley tool.
	 *
	 * @var Change|null
	 */
	private static ?Change $active = null;

	/**
	 * Change being recorded for a write that did not come from a Pressley tool.
	 *
	 * @var Change|null
	 */
	private static ?Change $ambient = null;

	/**
	 * Third-party ability currently executing (name and area), if any.
	 *
	 * @var array{name:string,area:string}|null
	 */
	private static ?array $foreign = null;

	/**
	 * First post touched by the ambient change, with its content before.
	 *
	 * @var array{id:int,before:string}|null
	 */
	private static ?array $ambient_post = null;

	/**
	 * Registers the data-layer hooks.
	 */
	public static function register(): void {
		add_filter( 'wp_pre_execute_ability', array( __CLASS__, 'gate_foreign_ability' ), 10, 4 );
		add_action( 'wp_after_execute_ability', array( __CLASS__, 'finish_ambient' ), 10, 0 );
		add_action( 'pre_post_update', array( __CLASS__, 'on_post_update' ), 1, 1 );
		add_filter( 'update_post_metadata', array( __CLASS__, 'on_meta_update' ), 1, 3 );
		add_action( 'shutdown', array( __CLASS__, 'finish_ambient' ), 1, 0 );
		// Registered before Snapshots::prune (same hook and priority), so proposals expire before copies are pruned.
		add_action( Installer::CRON_HOOK, array( Changes::class, 'daily' ), 10, 0 );
	}

	/**
	 * Runs a tool.
	 *
	 * @param array<string,mixed> $tool     Tool definition (name, label, area, write, structural).
	 * @param array<string,mixed> $input    Validated input.
	 * @param callable            $callback function( array $input, ?Change $change ): array|WP_Error.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function run( array $tool, array $input, callable $callback ) {
		$write   = ! empty( $tool['write'] );
		$allowed = Guard::authorize( (string) $tool['area'], $write, ! empty( $tool['structural'] ) );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		if ( Assistant_User::is_current() ) {
			/**
			 * Lets add-ons refuse a tool call by the assistant (a read-only
			 * connection, an expired access, a daily budget). Returning
			 * anything but a WP_Error lets it through: this filter can only
			 * refuse, never allow what Pressley refused.
			 *
			 * @param null|WP_Error       $refusal Refusal, or null.
			 * @param array<string,mixed> $tool    Tool definition.
			 * @param array<string,mixed> $input   Validated input.
			 */
			$refusal = apply_filters( 'pressley_authorize_tool', null, $tool, $input );
			if ( is_wp_error( $refusal ) ) {
				return $refusal;
			}
		}
		if ( ! $write ) {
			$result = $callback( $input, null );
			if ( Assistant_User::is_current() && ! is_wp_error( $result ) ) {
				/**
				 * Filters what a read tool hands to the assistant. Meant for
				 * add-ons that mask personal data (e-mail addresses, phone
				 * numbers) before it leaves the site.
				 *
				 * @param mixed               $result Tool result.
				 * @param array<string,mixed> $tool   Tool definition.
				 */
				$result = apply_filters( 'pressley_tool_result', $result, $tool );
			}
			return $result;
		}

		$summary = isset( $input['summary'] ) ? sanitize_text_field( (string) $input['summary'] ) : '';
		unset( $input['summary'] );
		/**
		 * Filters whether this write must wait for the owner's approval. Add-ons
		 * may only turn approval on for the assistant; the owner's setting
		 * cannot be switched off here.
		 *
		 * @param bool                $approval Whether approval mode applies.
		 * @param array<string,mixed> $tool     Tool definition.
		 * @param array<string,mixed> $input    Validated input.
		 */
		$approval = Guard::requires_approval() || ( Assistant_User::is_current() && (bool) apply_filters( 'pressley_requires_approval', false, $tool, $input ) );
		$policy   = self::approval_policy( $tool );
		if ( $approval ) {
			$refused = self::approval_refusal( $tool, $policy );
			if ( $refused ) {
				return $refused;
			}
			if ( 'exempt' === $policy ) {
				// Nothing visitors see changes, so there is nothing to review.
				$approval = false;
			}
		}

		$id = Changes::insert(
			array(
				'tool'    => (string) $tool['name'],
				'area'    => (string) $tool['area'],
				'summary' => $summary,
			)
		);
		if ( ! $id ) {
			return new WP_Error( 'pressley_log_failed', __( 'The change log is not available, so nothing was changed.', 'benexe-pressley' ), array( 'status' => 500 ) );
		}

		$change       = new Change( $id );
		self::$active = $change;
		if ( $approval ) {
			self::start_holding();
		}
		try {
			$result = $callback( $input, $change );
		} catch ( \Throwable $error ) {
			if ( defined( 'WP_DEBUG_LOG' ) && WP_DEBUG_LOG ) {
				error_log( sprintf( 'Pressley: %s failed: %s in %s:%d', $tool['name'], $error->getMessage(), $error->getFile(), $error->getLine() ) ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- opt-in debug log.
			}
			$data = array( 'status' => 500 );
			if ( defined( 'WP_DEBUG' ) && WP_DEBUG ) {
				// Development sites only: say what broke.
				$data['debug'] = sprintf( '%s in %s:%d', $error->getMessage(), basename( $error->getFile() ), $error->getLine() );
			}
			$result = new WP_Error( 'pressley_tool_failed', __( 'The change could not be completed. Anything already modified was put back.', 'benexe-pressley' ), $data );
		} finally {
			self::$active = null;
			if ( $approval ) {
				self::stop_holding();
			}
		}

		if ( is_wp_error( $result ) ) {
			self::roll_back( $id );
			Changes::delete( $id );
			return $result;
		}
		if ( ! empty( $change->description()['nothing_changed'] ) && ! $change->has_snapshots() ) {
			// A dry run, or the item was already as asked: nothing to log.
			Changes::delete( $id );
			return $result;
		}

		$held       = false;
		$unreviewed = false;
		if ( $approval ) {
			if ( ! $change->has_snapshots() ) {
				// The tool wrote without keeping a copy, so there is nothing to
				// hold back or put back. Tools known to do that are refused or
				// exempted above; log any other truthfully as live and unreviewed.
				$unreviewed = true;
				if ( defined( 'WP_DEBUG_LOG' ) && WP_DEBUG_LOG ) {
					error_log( sprintf( 'Pressley: %s stored no copy, so it could not be held back for review.', $tool['name'] ) ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- opt-in debug log.
				}
			} else {
				$held = self::hold( $change );
				if ( is_wp_error( $held ) ) {
					self::roll_back( $id );
					Changes::delete( $id );
					return $held;
				}
			}
		}

		$row = self::finalize( $change, (string) ( $tool['label'] ?? $tool['name'] ), $summary, $held, ! empty( $tool['structural'] ), $unreviewed );
		if ( is_array( $result ) ) {
			if ( false !== $held ) {
				$result['pending_approval'] = true;
				$result['change']           = array(
					'id'       => $id,
					'summary'  => $row['summary'],
					'status'   => 'pending',
					'live'     => false,
					'undoable' => false,
					'note'     => 'NOT LIVE YET. On this site the owner reviews every change before it goes live, so this one was saved for their approval and the site still shows the previous version. The owner approves or rejects it in BeNexe Pressley → Change log. Tell the person it is waiting for approval. Do not repeat it, and do not change the same item again until the owner has decided: further changes to it are refused meanwhile.',
				);
			} else {
				$result['change'] = array(
					'id'       => $id,
					'summary'  => $row['summary'],
					'status'   => 'applied',
					'undoable' => $row['undoable'],
					'note'     => $row['undoable']
						? 'Logged. The site owner can undo it from BeNexe Pressley → Change log, or you can with pressley/change-undo.'
						: 'Logged. This kind of change has no copy to restore.',
				);
				if ( $unreviewed ) {
					$result['change']['note'] = 'LIVE WITHOUT REVIEW. The owner reviews changes before they go live on this site, but this tool keeps no copy, so the change could not be held back and is live now. Tell the person so.';
				}
			}
		}
		return $result;
	}

	/**
	 * How approval mode treats a tool: "hold", "exempt", "media" or "refuse".
	 *
	 * @param array<string,mixed> $tool Tool definition.
	 */
	private static function approval_policy( array $tool ): string {
		if ( isset( $tool['approval'] ) && is_string( $tool['approval'] ) ) {
			return $tool['approval'];
		}
		$name = (string) ( $tool['name'] ?? '' );
		if ( 'language-set' === $name && 'wpml' === Site_Detector::multilingual_plugin() ) {
			// WPML keeps languages in its own table, which no snapshot can hold back.
			return 'refuse';
		}
		return self::APPROVAL_POLICY[ $name ] ?? 'hold';
	}

	/**
	 * Refusal for a tool that cannot be held back for review, if it is one.
	 *
	 * @param array<string,mixed> $tool   Tool definition.
	 * @param string              $policy Its approval policy.
	 */
	private static function approval_refusal( array $tool, string $policy ): ?WP_Error {
		if ( 'media' === $policy ) {
			return new WP_Error(
				'pressley_approval_required',
				__( 'On this site the owner reviews every change before it goes live, and a file added to the media library is public as soon as it is stored, so it cannot wait for review. Nothing was added. Ask the site owner to add the file in Media → Add New, then use its media ID.', 'benexe-pressley' ),
				array( 'status' => 403 )
			);
		}
		if ( 'refuse' === $policy ) {
			return new WP_Error(
				'pressley_approval_required',
				sprintf(
					/* translators: %s: tool name, e.g. "pressley/language-set". */
					__( 'On this site the owner reviews every change before it goes live, and changes made with %s cannot be held back for review, so it was not run and nothing was changed. Ask the site owner to make this change in the dashboard.', 'benexe-pressley' ),
					'pressley/' . (string) $tool['name']
				),
				array( 'status' => 403 )
			);
		}
		return null;
	}

	/**
	 * Holds back publishing while a proposal is being recorded.
	 */
	private static function start_holding(): void {
		self::$intended   = array();
		self::$new_status = null;
		add_filter( 'wp_insert_post_data', array( __CLASS__, 'hold_status' ), 99, 2 );
		add_action( 'save_post', array( __CLASS__, 'remember_new_status' ), PHP_INT_MIN, 3 );
	}

	/**
	 * Stops holding back publishing.
	 */
	private static function stop_holding(): void {
		remove_filter( 'wp_insert_post_data', array( __CLASS__, 'hold_status' ), 99 );
		remove_action( 'save_post', array( __CLASS__, 'remember_new_status' ), PHP_INT_MIN );
		self::$new_status = null;
	}

	/**
	 * Keeps a post from being published while a proposal is recorded, and
	 * remembers the status it asked for so approving can publish it.
	 *
	 * @param array<string,mixed> $data    Sanitized post data about to be saved.
	 * @param array<string,mixed> $postarr Raw post data, with its ID on updates.
	 * @return array<string,mixed>
	 */
	public static function hold_status( $data, $postarr ) {
		if ( Snapshots::$restoring || ! is_array( $data ) || in_array( $data['post_type'] ?? '', array( 'attachment', 'revision' ), true ) ) {
			return $data;
		}
		$wanted = (string) ( $data['post_status'] ?? '' );
		if ( ! in_array( $wanted, self::LIVE_STATUSES, true ) ) {
			return $data;
		}
		$post_id = (int) ( $postarr['ID'] ?? 0 );
		if ( $post_id > 0 ) {
			$old = (string) get_post_status( $post_id );
			if ( $old === $wanted ) {
				return $data;
			}
			self::$intended[ $post_id ] = $wanted;
			$data['post_status']        = '' !== $old && 'auto-draft' !== $old ? $old : 'draft';
			return $data;
		}
		self::$new_status    = $wanted;
		$data['post_status'] = 'draft';
		return $data;
	}

	/**
	 * Links the status held back from a new post to its ID.
	 *
	 * @param int      $post_id Post ID.
	 * @param \WP_Post $post    Post.
	 * @param bool     $update  Whether an existing post was updated.
	 */
	public static function remember_new_status( $post_id, $post, $update ): void {
		if ( ! $update && null !== self::$new_status ) {
			self::$intended[ (int) $post_id ] = self::$new_status;
			self::$new_status                 = null;
		}
	}

	/**
	 * Turns a change that just ran into a proposal: copies the new state,
	 * puts the earlier one back and holds back anything it created.
	 *
	 * @param Change $change The change.
	 * @return array<string,string>|false|WP_Error When held as a proposal, the
	 *         fingerprint of each post it created as left for review ("post:ID"
	 *         => hash; empty when it created none), so a later edit by the
	 *         owner can be told apart. False when nothing actually changed, so
	 *         it is logged as usual.
	 */
	private static function hold( Change $change ) {
		$before = Snapshots::for_change( $change->id, 'before' );
		if ( ! $before ) {
			return false;
		}
		$changed = array();
		$created = array();
		foreach ( $before as $snapshot ) {
			if ( ! empty( $snapshot['payload']['created'] ) ) {
				$post = 'post' === $snapshot['object_type'] ? get_post( (int) $snapshot['object_id'] ) : null;
				if ( $post && 'attachment' === $post->post_type ) {
					// WordPress serves an uploaded file publicly the moment it is stored.
					return new WP_Error(
						'pressley_approval_required',
						__( 'On this site the owner reviews every change before it goes live, and a file added to the media library is public as soon as it is stored, so it cannot wait for review. Nothing was added. Ask the site owner to add the file in Media → Add New, then use its media ID.', 'benexe-pressley' ),
						array( 'status' => 403 )
					);
				}
				$created[] = $snapshot;
				continue;
			}
			$current = Snapshots::capture( $snapshot['object_type'], $snapshot['object_id'] );
			if ( is_wp_error( $current ) ) {
				return $current;
			}
			$current = self::with_intended_status( $snapshot['object_type'], $snapshot['object_id'], $current );
			if ( Changes::same_state( $current, $snapshot['payload'] ) ) {
				continue;
			}
			$stored = Snapshots::store( $change->id, 'after', $snapshot['object_type'], $snapshot['object_id'], $current );
			if ( is_wp_error( $stored ) ) {
				return $stored;
			}
			$changed[] = $snapshot;
		}
		foreach ( $created as $snapshot ) {
			$post = 'post' === $snapshot['object_type'] ? get_post( (int) $snapshot['object_id'] ) : null;
			if ( ! $post ) {
				continue;
			}
			$current = Snapshots::capture( 'post', (string) $post->ID );
			if ( is_wp_error( $current ) ) {
				return $current;
			}
			$stored = Snapshots::store( $change->id, 'after', 'post', (string) $post->ID, self::with_intended_status( 'post', (string) $post->ID, $current ) );
			if ( is_wp_error( $stored ) ) {
				return $stored;
			}
			$changed[] = $snapshot;
		}
		if ( ! $changed && ! $created ) {
			return false;
		}

		// Put the live site back as it was.
		foreach ( array_reverse( $changed ) as $snapshot ) {
			if ( ! empty( $snapshot['payload']['created'] ) ) {
				$result = self::hold_created( (int) $snapshot['object_id'] );
			} else {
				$result = Snapshots::restore( $snapshot['object_type'], $snapshot['object_id'], $snapshot['payload'] );
			}
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}
		self::$intended = array();

		$held = array();
		foreach ( $created as $snapshot ) {
			if ( 'post' === $snapshot['object_type'] && get_post( (int) $snapshot['object_id'] ) ) {
				$held[ 'post:' . $snapshot['object_id'] ] = Changes::fingerprint( (int) $snapshot['object_id'] );
			}
		}
		return $held;
	}

	/**
	 * Puts the status a proposal asked for into its "after" copy.
	 *
	 * @param string              $type      Snapshot type.
	 * @param string              $object_id Object ID.
	 * @param array<string,mixed> $payload   Captured state.
	 * @return array<string,mixed>
	 */
	private static function with_intended_status( string $type, string $object_id, array $payload ): array {
		$status = self::$intended[ (int) $object_id ] ?? null;
		if ( null === $status ) {
			return $payload;
		}
		if ( 'post' === $type && isset( $payload['fields'] ) ) {
			$payload['fields']['post_status'] = $status;
		} elseif ( 'product' === $type && isset( $payload['props']['status'] ) ) {
			$payload['props']['status'] = $status;
		}
		return $payload;
	}

	/**
	 * Keeps something a proposal created out of sight until it is approved:
	 * a page or post that visitors could open waits as a draft; anything else
	 * waits in the bin, because WordPress may use it whatever its status.
	 *
	 * @param int $post_id Post ID.
	 * @return true|WP_Error
	 */
	private static function hold_created( int $post_id ) {
		$post = get_post( $post_id );
		if ( ! $post ) {
			return true;
		}
		$data = array(
			'ID'          => $post->ID,
			'post_status' => is_post_type_viewable( $post->post_type ) ? 'draft' : 'trash',
		);
		if ( 'custom_css' === $post->post_type ) {
			// WordPress loads this stylesheet whatever its status.
			$data['post_content'] = '';
		} elseif ( $data['post_status'] === $post->post_status ) {
			return true;
		}
		$was                  = Snapshots::$restoring;
		Snapshots::$restoring = true;
		try {
			$result = wp_update_post( wp_slash( $data ), true );
		} finally {
			Snapshots::$restoring = $was;
		}
		return is_wp_error( $result ) ? $result : true;
	}

	/**
	 * Applies the Permissions screen to abilities registered by other plugins
	 * when the assistant runs them.
	 *
	 * @param mixed       $pre     Short-circuit value.
	 * @param string      $name    Ability name.
	 * @param mixed       $input   Ability input.
	 * @param \WP_Ability $ability Ability.
	 * @return mixed
	 */
	public static function gate_foreign_ability( $pre, $name, $input, $ability ) {
		if ( ! Assistant_User::is_current() || str_starts_with( $name, 'pressley/' ) || str_starts_with( $name, 'mcp-adapter/' ) ) {
			return $pre;
		}
		if ( Foreign_Abilities::consume_clearance( (string) $name ) ) {
			// Already judged and counted by Foreign_Abilities::enforce() for this very execution.
			return $pre;
		}
		$annotations = (array) $ability->get_meta_item( 'annotations', array() );
		if ( ! empty( $annotations['readonly'] ) ) {
			return $pre;
		}
		$namespace = strtok( $name, '/' );
		$areas     = array(
			'elementor'   => 'content',
			'core'        => 'content',
			'woocommerce' => 'store',
		);
		/**
		 * Filters which Permissions area a third-party ability belongs to.
		 * Unknown abilities default to "system", the most restricted area.
		 *
		 * @param string $area Area key.
		 * @param string $name Ability name.
		 */
		$area    = (string) apply_filters( 'pressley_ability_area', $areas[ $namespace ] ?? 'system', $name );
		$allowed = Guard::authorize( $area, true, false );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		if ( Guard::requires_approval() ) {
			// Another plugin's ability can write anywhere (options, its own
			// tables, files). Pressley only copies posts at the data layer, so
			// it could neither keep such a write off the live site nor apply
			// it later on approval. Refuse it rather than let it go live unreviewed.
			return new WP_Error(
				'pressley_approval_required',
				sprintf(
					/* translators: %s: ability name, e.g. "elementor/update-element". */
					__( 'On this site the owner reviews every change before it goes live, and changes made with %s cannot be held back for review, so it was not run and nothing was changed. Use the Pressley tools for this instead.', 'benexe-pressley' ),
					$name
				),
				array( 'status' => 403 )
			);
		}
		self::$foreign = array(
			'name' => $name,
			'area' => $area,
		);
		return $pre;
	}

	/**
	 * Copies a post the assistant is about to update outside a Pressley tool.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function on_post_update( $post_id ): void {
		self::protect_ambient( (int) $post_id );
	}

	/**
	 * Copies a post whose builder data the assistant is about to replace
	 * outside a Pressley tool.
	 *
	 * @param mixed  $check     Short-circuit value (passed through).
	 * @param int    $object_id Post ID.
	 * @param string $meta_key  Meta key.
	 * @return mixed
	 */
	public static function on_meta_update( $check, $object_id, $meta_key ) {
		if ( in_array( $meta_key, array( '_elementor_data', '_elementor_page_settings' ), true ) ) {
			self::protect_ambient( (int) $object_id );
		}
		return $check;
	}

	/**
	 * Closes the ambient change, if one was opened during this request.
	 */
	public static function finish_ambient(): void {
		$change        = self::$ambient;
		$foreign       = self::$foreign;
		$touched       = self::$ambient_post;
		self::$ambient = null;
		self::$foreign = null;
		if ( ! $change ) {
			return;
		}
		self::$ambient_post = null;
		if ( $touched ) {
			$post = get_post( $touched['id'] );
			if ( $post ) {
				list( $before, $after ) = Differ::excerpt_pair( $touched['before'], (string) $post->post_content );
				$change->describe(
					array(
						'object_type'  => 'post',
						'object_id'    => $post->ID,
						'object_title' => Guard::title( $post ),
						'before'       => $before,
						'after'        => $after,
					)
				);
			}
		}
		/* translators: %s: tool name, e.g. "elementor/update-element". */
		$label = $foreign ? sprintf( __( 'Changed with %s', 'benexe-pressley' ), $foreign['name'] ) : __( 'Changed outside Pressley tools', 'benexe-pressley' );
		$held  = false;
		if ( Guard::requires_approval() ) {
			// Only direct post writes get here (other abilities are refused in approval mode): hold them back like a tool's.
			$held = self::hold( $change );
			if ( is_wp_error( $held ) ) {
				self::roll_back( $change->id );
				Changes::delete( $change->id );
				return;
			}
		}
		self::finalize( $change, $label, '', $held );
	}

	/**
	 * Opens the ambient change on first use and copies the post.
	 *
	 * @param int $post_id Post ID.
	 */
	private static function protect_ambient( int $post_id ): void {
		if ( self::$active || Snapshots::$restoring || ! Assistant_User::is_current() ) {
			return;
		}
		$post = get_post( $post_id );
		if ( ! $post || 'revision' === $post->post_type ) {
			return;
		}
		if ( ! self::$ambient ) {
			$id = Changes::insert(
				array(
					'tool' => self::$foreign['name'] ?? 'direct',
					'area' => self::$foreign['area'] ?? 'content',
				)
			);
			if ( ! $id ) {
				return;
			}
			self::$ambient      = new Change( $id );
			self::$ambient_post = array(
				'id'     => $post_id,
				'before' => (string) $post->post_content,
			);
		}
		// The write cannot be stopped from here, so always keep the copy. If it touches something waiting for approval, approving that is refused later as a conflict.
		self::$ambient->protect( 'post', $post_id, false );
	}

	/**
	 * Marks a change as applied (or as waiting for approval) and stores its
	 * description.
	 *
	 * @param Change                     $change     The change.
	 * @param string                     $label      Fallback title when no summary was given.
	 * @param string                     $summary    Summary written by whoever asked for the change.
	 * @param array<string,string>|false $held       Fingerprints of what it created, when it waits for the owner's approval; false when it is live.
	 * @param bool                       $structural Whether the tool makes structural changes.
	 * @param bool                       $unreviewed Whether it went live in approval mode because it could not be held back.
	 * @return array{summary:string,undoable:bool}
	 */
	private static function finalize( Change $change, string $label, string $summary, $held = false, bool $structural = false, bool $unreviewed = false ): array {
		$pending     = false !== $held;
		$description = $change->description();
		$undoable    = $change->has_snapshots() && empty( $description['not_undoable'] );
		$title       = (string) ( $description['object_title'] ?? '' );
		if ( '' === $summary ) {
			$summary = (string) ( $description['summary'] ?? '' );
		}
		if ( '' === $summary ) {
			$summary = '' !== $title ? sprintf( '%s — %s', $label, $title ) : $label;
		}
		$meta = array( 'undoable' => $undoable );
		foreach ( array( 'fields', 'ops', 'module' ) as $key ) {
			if ( isset( $description[ $key ] ) ) {
				$meta[ $key ] = $description[ $key ];
			}
		}
		if ( $structural ) {
			$meta['structural'] = true;
		}
		if ( $pending ) {
			$meta['approval'] = array(
				'state'  => 'pending',
				'copies' => count( Snapshots::for_change( $change->id, 'after' ) ),
				'held'   => (object) $held,
			);
		} elseif ( $unreviewed ) {
			$meta['approval'] = array( 'state' => 'unreviewed' );
		}
		Changes::update(
			$change->id,
			array(
				'status'       => $pending ? 'pending' : 'applied',
				'summary'      => $summary,
				'object_type'  => (string) ( $description['object_type'] ?? '' ),
				'object_id'    => (string) ( $description['object_id'] ?? '' ),
				'object_title' => $title,
				'before_text'  => (string) ( $description['before'] ?? '' ),
				'after_text'   => (string) ( $description['after'] ?? '' ),
				'meta'         => $meta,
			)
		);
		if ( $pending ) {
			// The copies must outlive the retention period of snapshots for as long as the proposal waits.
			Changes::keep_while_pending( $change->id );
			/**
			 * Fires after the assistant proposed a change that waits for the
			 * owner's approval (it is not live).
			 *
			 * @param int $id Change ID.
			 */
			do_action( 'pressley_change_proposed', $change->id );
		} else {
			/**
			 * Fires after a change was applied and logged (also when a
			 * proposed change is approved).
			 *
			 * @param int $id Change ID.
			 */
			do_action( 'pressley_change_applied', $change->id );
		}
		return array(
			'summary'  => $summary,
			'undoable' => $undoable,
		);
	}

	/**
	 * Puts back everything a failed change had already copied.
	 *
	 * @param int $change_id Change ID.
	 */
	private static function roll_back( int $change_id ): void {
		foreach ( array_reverse( Snapshots::for_change( $change_id, 'before' ) ) as $snapshot ) {
			if ( ! empty( $snapshot['payload']['created'] ) ) {
				$was                  = Snapshots::$restoring;
				Snapshots::$restoring = true;
				if ( 'term' === $snapshot['object_type'] ) {
					wp_delete_term( (int) $snapshot['object_id'], (string) ( $snapshot['payload']['taxonomy'] ?? '' ) );
				} else {
					wp_delete_post( (int) $snapshot['object_id'], true );
				}
				Snapshots::$restoring = $was;
				continue;
			}
			Snapshots::restore( $snapshot['object_type'], $snapshot['object_id'], $snapshot['payload'] );
		}
	}
}
