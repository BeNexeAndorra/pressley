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
 */
final class Recorder {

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
		if ( ! $write ) {
			return $callback( $input, null );
		}

		$summary = isset( $input['summary'] ) ? sanitize_text_field( (string) $input['summary'] ) : '';
		unset( $input['summary'] );

		$id = Changes::insert(
			array(
				'tool'    => (string) $tool['name'],
				'area'    => (string) $tool['area'],
				'summary' => $summary,
			)
		);
		if ( ! $id ) {
			return new WP_Error( 'pressley_log_failed', __( 'The change log is not available, so nothing was changed.', 'pressley' ), array( 'status' => 500 ) );
		}

		$change       = new Change( $id );
		self::$active = $change;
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
			$result = new WP_Error( 'pressley_tool_failed', __( 'The change could not be completed. Anything already modified was put back.', 'pressley' ), $data );
		} finally {
			self::$active = null;
		}

		if ( is_wp_error( $result ) ) {
			self::roll_back( $id );
			Changes::delete( $id );
			return $result;
		}

		$row = self::finalize( $change, (string) ( $tool['label'] ?? $tool['name'] ), $summary );
		if ( is_array( $result ) ) {
			$result['change'] = array(
				'id'       => $id,
				'summary'  => $row['summary'],
				'undoable' => $row['undoable'],
				'note'     => $row['undoable']
					? 'Logged. The site owner can undo it from Pressley → Change log, or you can with pressley/change-undo.'
					: 'Logged. This kind of change has no copy to restore.',
			);
		}
		return $result;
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
		$label = $foreign ? sprintf( __( 'Changed with %s', 'pressley' ), $foreign['name'] ) : __( 'Changed outside Pressley tools', 'pressley' );
		self::finalize( $change, $label, '' );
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
		self::$ambient->protect( 'post', $post_id );
	}

	/**
	 * Marks a change as applied and stores its description.
	 *
	 * @param Change $change  The change.
	 * @param string $label   Fallback title when no summary was given.
	 * @param string $summary Summary written by whoever asked for the change.
	 * @return array{summary:string,undoable:bool}
	 */
	private static function finalize( Change $change, string $label, string $summary ): array {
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
		Changes::update(
			$change->id,
			array(
				'status'       => 'applied',
				'summary'      => $summary,
				'object_type'  => (string) ( $description['object_type'] ?? '' ),
				'object_id'    => (string) ( $description['object_id'] ?? '' ),
				'object_title' => $title,
				'before_text'  => (string) ( $description['before'] ?? '' ),
				'after_text'   => (string) ( $description['after'] ?? '' ),
				'meta'         => $meta,
			)
		);
		/**
		 * Fires after a change was applied and logged.
		 *
		 * @param int $id Change ID.
		 */
		do_action( 'pressley_change_applied', $change->id );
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
