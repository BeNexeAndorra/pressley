<?php
/**
 * Elementor pages (classic `_elementor_data` documents).
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Differ;
use Pressley\Guard;
use Pressley\Html_Guard;
use Pressley\Snapshots;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * elementor-get, elementor-replace-text, elementor-update-element,
 * elementor-set-data and elementor-css-regenerate.
 *
 * These work on the document JSON directly, so they also work when the
 * Elementor editor is not loaded. Texts and links of atomic (V4) elements,
 * whose settings are {"$$type", "value"} pairs, are read and replaced the same
 * way; building atomic layouts is left to Elementor's own abilities.
 */
final class Elementor_Tools extends Tools {

	private const META       = '_elementor_data';
	private const MAX_BYTES  = 3 * MB_IN_BYTES;
	private const MAX_NODES  = 3000;
	// The last-editor record is restored with the data (it comes after it in Snapshots::meta_keys()).
	private const FIELDS     = array( 'meta:_elementor_data', 'post_content', 'meta:_elementor_data_last_editor' );
	private const SKIP_TEXTS = '/(^_|color|typography|font|size|align|position|animation|spacing|padding|margin|border|background|shadow|css|class|html_tag|view|skin|layout|width|height|gap|direction|icon|library|source|_id$|^id$|type$|unit$)/i';

	/**
	 * Deepest settings nesting the tools read and validate. Atomic (V4)
	 * settings nest {"$$type", "value"} pairs, so they go deeper than classic
	 * ones; anything deeper is refused rather than saved unchecked.
	 */
	private const MAX_SETTINGS_DEPTH = 16;

	/**
	 * Setting keys whose values are links or sources, at any level of the path
	 * (classic link.url, atomic link.value.destination.value, image.url…).
	 */
	private const URL_KEYS = array( 'url', 'link', 'href', 'src', 'destination', 'srcset', 'action' );

	/**
	 * Meta key in which Elementor records who last saved `_elementor_data`.
	 * Atomic elements print unfiltered custom attributes only when that user
	 * has `unfiltered_html`.
	 */
	private const LAST_EDITOR = '_elementor_data_last_editor';

	/**
	 * Hooks used whether or not the tools are registered (restores must still
	 * refresh Elementor's caches).
	 */
	public static function register_hooks(): void {
		add_action( 'pressley_post_restored', array( __CLASS__, 'refresh' ), 10, 1 );
		add_filter( 'pressley_can_revert_exactly', array( __CLASS__, 'can_revert_exactly' ), 10, 3 );
		add_filter( 'pressley_revert_exactly', array( __CLASS__, 'revert_exactly' ), 10, 3 );
		add_filter( 'pressley_snapshot_meta_keys', array( __CLASS__, 'snapshot_meta_keys' ) );
	}

	/**
	 * Copies Elementor's "last editor" record with the page. Restoring a copy
	 * rewrites `_elementor_data` as whoever clicks Undo or Apply again, and
	 * Elementor would then trust what the assistant wrote as if that person had
	 * written it. Restoring the record with the data keeps the trust it had.
	 *
	 * @param string[] $keys Meta keys.
	 * @return string[]
	 */
	public static function snapshot_meta_keys( $keys ): array {
		$keys   = (array) $keys;
		$keys[] = self::LAST_EDITOR;
		return $keys;
	}

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'elementor-get',
				'label'       => 'Read an Elementor page',
				'description' => 'Outline of an Elementor page: every section, container and widget with its ID, type and visible texts. Pass element_id to get the full settings of one element.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'id'         => self::integer( 'Page ID.' ),
					'element_id' => self::string( 'Return the complete settings of this element.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get' ),
			),
			array(
				'name'        => 'elementor-replace-text',
				'label'       => 'Replace text in an Elementor page',
				'description' => 'Finds an exact piece of text in the widgets of an Elementor page and replaces it. The safest way to change a price, an opening time or a sentence. Limit it to one element with element_id when the text appears in several places.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'         => self::integer( 'Page ID.' ),
					'search'     => self::string( 'Text exactly as it appears now.' ),
					'replace'    => self::string( 'New text.' ),
					'element_id' => self::string( 'Only look inside this element and the elements it contains (e.g. one container or section).' ),
					'all'        => self::boolean( 'Replace every occurrence instead of requiring a single match.' ),
				),
				'required'    => array( 'id', 'search', 'replace' ),
				'callback'    => array( $this, 'replace_text' ),
			),
			array(
				'name'        => 'elementor-update-element',
				'label'       => 'Change the settings of an Elementor element',
				'description' => 'Sets settings of one element, e.g. {"title":"New heading"} or {"image":{"id":12,"url":"https://…"}}. Each key you give replaces that setting completely; other settings are kept. Atomic (V4) elements (types starting with "e-") store each setting as {"$$type":…,"value":…}: keep that shape, e.g. {"title":{"$$type":"escaped-html","value":"New heading"}}. Read the element first with elementor-get.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'         => self::integer( 'Page ID.' ),
					'element_id' => self::string( 'Element ID from elementor-get.' ),
					'settings'   => array(
						'type'        => 'object',
						'description' => 'Settings to set.',
					),
				),
				'required'    => array( 'id', 'element_id', 'settings' ),
				'callback'    => array( $this, 'update_element' ),
			),
			array(
				'name'        => 'elementor-set-data',
				'label'       => 'Replace the whole Elementor document',
				'description' => 'Replaces the entire element tree of an Elementor page with the JSON you provide. Only for rebuilding a page; for edits use the other elementor tools. The structure is validated before anything is saved. Atomic (V4) elements may keep the "styles" they already have on the page, but new ones are refused: use the site\'s global classes in the "classes" setting.',
				'area'        => 'content',
				'write'       => true,
				'destructive' => true,
				'input'       => array(
					'id'   => self::integer( 'Page ID.' ),
					'data' => self::string( 'The complete element tree as a JSON array string.' ),
				),
				'required'    => array( 'id', 'data' ),
				'callback'    => array( $this, 'set_data' ),
			),
			array(
				'name'        => 'elementor-css-regenerate',
				'label'       => 'Regenerate Elementor CSS',
				'description' => 'Clears Elementor\'s generated CSS so it is rebuilt on the next visit. Done automatically after every Pressley edit; use it when a page looks stale.',
				'area'        => 'system',
				'write'       => true,
				'input'       => array(
					'id' => self::integer( 'Only this page. Omit for the whole site.' ),
				),
				'callback'    => array( $this, 'regenerate' ),
			),
		);
	}

	/**
	 * Reads a document.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get( array $input ) {
		$post = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$elements = self::load( $post->ID );
		if ( is_wp_error( $elements ) ) {
			return $elements;
		}
		if ( isset( $input['element_id'] ) ) {
			$found = null;
			self::walk(
				$elements,
				static function ( array &$element ) use ( &$found, $input ): void {
					if ( null === $found && (string) $element['id'] === (string) $input['element_id'] ) {
						$found = $element;
					}
				}
			);
			if ( null === $found ) {
				return new WP_Error( 'pressley_not_found', 'There is no element with that ID on this page. Call elementor-get without element_id for the outline.', array( 'status' => 404 ) );
			}
			unset( $found['elements'] );
			return array( 'element' => $found );
		}
		$outline = array();
		self::outline( $elements, '', $outline );
		return array(
			'id'       => $post->ID,
			'title'    => Guard::title( $post ),
			'elements' => $outline,
		);
	}

	/**
	 * Replaces text across widgets.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function replace_text( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$elements = self::load( $post->ID );
		if ( is_wp_error( $elements ) ) {
			return $elements;
		}
		$search  = (string) $input['search'];
		$replace = (string) $input['replace'];
		$scope   = isset( $input['element_id'] ) ? (string) $input['element_id'] : '';
		if ( '' === $search ) {
			return new WP_Error( 'pressley_bad_replacement', 'Give a non-empty "search" text.', array( 'status' => 400 ) );
		}

		// With element_id, only that element and everything inside it is searched.
		$searched = $elements;
		if ( '' !== $scope ) {
			$found = null;
			self::walk(
				$elements,
				static function ( array &$element ) use ( &$found, $scope ): void {
					if ( null === $found && (string) $element['id'] === $scope ) {
						$found = $element;
					}
				}
			);
			if ( null === $found ) {
				return new WP_Error( 'pressley_not_found', 'There is no element with that ID on this page. Call elementor-get for the outline.', array( 'status' => 404 ) );
			}
			$searched = array( $found );
		}

		$hits = array();
		self::walk(
			$searched,
			static function ( array &$element ) use ( &$hits, $search ): void {
				foreach ( self::strings( (array) ( $element['settings'] ?? array() ) ) as $leaf ) {
					$count = substr_count( $leaf['value'], $search );
					if ( $count > 0 ) {
						$hits[] = array(
							'element_id' => (string) $element['id'],
							'path'       => $leaf['path'],
							'css'        => self::prints_css( $element, $leaf['path'] ),
							'count'      => $count,
							'value'      => $leaf['value'],
						);
					}
				}
			}
		);

		$total = array_sum( array_column( $hits, 'count' ) );
		if ( 0 === $total ) {
			return new WP_Error( 'pressley_text_not_found', sprintf( 'The text "%s" was not found on this page. Read it with elementor-get and copy the text exactly.', Differ::clip( $search, 80 ) ), array( 'status' => 404 ) );
		}
		if ( $total > 1 && empty( $input['all'] ) ) {
			return new WP_Error(
				'pressley_text_ambiguous',
				sprintf(
					'The text "%1$s" appears %2$d times (elements: %3$s). Add more surrounding text, limit it with element_id, or set "all" to true.',
					Differ::clip( $search, 80 ),
					$total,
					implode( ', ', array_unique( array_column( $hits, 'element_id' ) ) )
				),
				array( 'status' => 409 )
			);
		}

		$ops = array();
		foreach ( $hits as $hit ) {
			$new   = str_replace( $search, $replace, $hit['value'] );
			$valid = self::validate_leaf( $hit['path'], $hit['value'], $new, $hit['css'] );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			// Undo only takes this back in place while the setting still holds
			// exactly what this change wrote; it then puts back the value from
			// the copy taken before (see inverted()).
			$ops[] = array(
				'element_id' => $hit['element_id'],
				'path'       => $hit['path'],
				'search'     => $search,
				'replace'    => $replace,
				'count'      => $hit['count'],
				'before'     => self::digest( $hit['value'] ),
				'after'      => self::digest( $new ),
				'new'        => $new,
			);
		}

		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		foreach ( $ops as $op ) {
			self::set_leaf( $elements, $op['element_id'], $op['path'], $op['new'] );
		}
		$saved = self::save( $post->ID, $elements );
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}

		list( $before, $after ) = Differ::excerpt_pair( $hits[0]['value'], $ops[0]['new'] );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => $before,
				'after'        => $after,
				'fields'       => self::FIELDS,
				'module'       => 'elementor',
				'ops'          => array_map(
					static function ( array $op ): array {
						unset( $op['new'] );
						return $op;
					},
					$ops
				),
			)
		);
		return array(
			'id'       => $post->ID,
			'replaced' => $total,
			'elements' => array_values( array_unique( array_column( $hits, 'element_id' ) ) ),
		);
	}

	/**
	 * Updates the settings of one element.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update_element( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$elements = self::load( $post->ID );
		if ( is_wp_error( $elements ) ) {
			return $elements;
		}
		$settings = (array) $input['settings'];
		if ( ! $settings ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give at least one setting to change.', array( 'status' => 400 ) );
		}
		$valid = self::check_depth( $settings );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		$target = (string) $input['element_id'];
		$old    = null;
		$edited = array();
		self::walk(
			$elements,
			static function ( array &$element ) use ( &$old, &$edited, $target ): void {
				if ( null === $old && (string) $element['id'] === $target ) {
					$edited = $element;
					$old    = (array) ( $element['settings'] ?? array() );
				}
			}
		);
		if ( null === $old ) {
			return new WP_Error( 'pressley_not_found', 'There is no element with that ID on this page.', array( 'status' => 404 ) );
		}
		// An atomic setting given as a plain value keeps its type tag, so the
		// element does not break: "New heading" becomes {"$$type":"escaped-html","value":"New heading"}.
		foreach ( $settings as $key => $value ) {
			if ( is_scalar( $value ) && is_array( $old[ $key ] ?? null ) && isset( $old[ $key ]['$$type'] ) && is_scalar( $old[ $key ]['value'] ?? null ) ) {
				$settings[ $key ] = array(
					'$$type' => $old[ $key ]['$$type'],
					'value'  => $value,
				);
			}
		}

		$old_strings = array();
		foreach ( self::strings( $old ) as $leaf ) {
			$old_strings[ implode( "\x1f", $leaf['path'] ) ] = $leaf['value'];
		}
		$before = '';
		$after  = '';
		foreach ( self::strings( $settings ) as $leaf ) {
			$previous = $old_strings[ implode( "\x1f", $leaf['path'] ) ] ?? '';
			$valid    = self::validate_leaf( $leaf['path'], $previous, $leaf['value'], self::prints_css( $edited, $leaf['path'] ) );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			if ( '' === $after && $previous !== $leaf['value'] && ! preg_match( self::SKIP_TEXTS, (string) end( $leaf['path'] ) ) ) {
				list( $before, $after ) = Differ::excerpt_pair( $previous, $leaf['value'] );
			}
		}

		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		self::walk(
			$elements,
			static function ( array &$element ) use ( $target, $settings ): void {
				if ( (string) $element['id'] === $target ) {
					$element['settings'] = array_merge( (array) ( $element['settings'] ?? array() ), $settings );
				}
			}
		);
		$saved = self::save( $post->ID, $elements );
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => $before,
				'after'        => '' !== $after ? $after : Differ::clip( (string) wp_json_encode( $settings ), 200 ),
				'fields'       => self::FIELDS,
				'module'       => 'elementor',
			)
		);
		return array(
			'id'         => $post->ID,
			'element_id' => $target,
			'updated'    => array_keys( $settings ),
		);
	}

	/**
	 * Replaces the whole document.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function set_data( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$raw = (string) $input['data'];
		if ( strlen( $raw ) > self::MAX_BYTES ) {
			return new WP_Error( 'pressley_too_large', 'The document is larger than 3 MB.', array( 'status' => 413 ) );
		}
		$elements = json_decode( $raw, true );
		if ( ! is_array( $elements ) || ( $elements && ! array_is_list( $elements ) ) ) {
			return new WP_Error( 'pressley_bad_json', 'data must be a JSON array of elements.', array( 'status' => 400 ) );
		}
		$nodes = 0;
		$valid = self::validate_tree( $elements, 0, $nodes );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}

		// Every text that was not already on the page, in the same setting, must
		// be clean. Atomic elements also carry styles and interactions next to
		// their settings, so everything but the children is checked.
		$current = self::load( $post->ID );
		$known   = array();
		$styles  = array();
		if ( ! is_wp_error( $current ) ) {
			self::walk(
				$current,
				static function ( array &$element ) use ( &$known, &$styles ): void {
					$styles += array_fill_keys( self::style_keys( $element ), true );
					foreach ( self::element_strings( $element ) as $leaf ) {
						$known[ implode( "\x1f", $leaf['path'] ) . "\x1e" . $leaf['value'] ] = true;
					}
				}
			);
		}
		$problem = null;
		self::walk(
			$elements,
			static function ( array &$element ) use ( &$problem, $known, $styles ): void {
				if ( null === $problem && array_diff_key( array_fill_keys( self::style_keys( $element ), true ), $styles ) ) {
					$problem = self::custom_code_refusal();
				}
				foreach ( self::element_strings( $element ) as $leaf ) {
					if ( null === $problem && ! isset( $known[ implode( "\x1f", $leaf['path'] ) . "\x1e" . $leaf['value'] ] ) ) {
						$valid = self::validate_leaf( $leaf['path'], '', $leaf['value'], 'settings' === $leaf['path'][0] && self::prints_css( $element, array_slice( $leaf['path'], 1 ) ) );
						if ( is_wp_error( $valid ) ) {
							$problem = $valid;
						}
					}
				}
			}
		);
		if ( $problem ) {
			return $problem;
		}

		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		update_post_meta( $post->ID, '_elementor_edit_mode', 'builder' );
		$saved = self::save( $post->ID, $elements );
		if ( is_wp_error( $saved ) ) {
			return $saved;
		}
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => '',
				/* translators: %d: number of elements. */
				'after'        => sprintf( __( 'Page rebuilt (%d elements)', 'benexe-pressley' ), $nodes ),
				'fields'       => array_merge( self::FIELDS, array( 'meta:_elementor_edit_mode' ) ),
				'module'       => 'elementor',
			)
		);
		return array(
			'id'       => $post->ID,
			'elements' => $nodes,
		);
	}

	/**
	 * Clears generated CSS.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>
	 */
	public function regenerate( array $input, Change $change ): array {
		if ( ! empty( $input['id'] ) ) {
			self::refresh( (int) $input['id'] );
		} else {
			self::clear_css();
		}
		$change->describe(
			array(
				'object_type'  => 'system',
				'object_title' => 'Elementor',
				'summary'      => __( 'Elementor CSS regenerated', 'benexe-pressley' ),
			)
		);
		return array( 'regenerated' => true );
	}

	/**
	 * Where a text appears in an Elementor page (used by content-find).
	 *
	 * @param int    $post_id Post ID.
	 * @param string $query   Text to find.
	 * @return array<int,array<string,string>>
	 */
	public static function find_in_post( int $post_id, string $query ): array {
		$elements = self::load( $post_id );
		if ( is_wp_error( $elements ) ) {
			return array();
		}
		$matches = array();
		self::walk(
			$elements,
			static function ( array &$element ) use ( &$matches, $query ): void {
				foreach ( self::strings( (array) ( $element['settings'] ?? array() ) ) as $leaf ) {
					$plain = Differ::plain( $leaf['value'] );
					if ( count( $matches ) < 8 && Differ::contains_ci( $plain, $query ) ) {
						$matches[] = array(
							'where'      => 'elementor',
							'element_id' => (string) $element['id'],
							'widget'     => (string) ( $element['widgetType'] ?? $element['elType'] ?? '' ),
							'setting'    => implode( '.', $leaf['path'] ),
							'snippet'    => Content_Tools::snippet( $plain, $query ),
						);
					}
				}
			}
		);
		return $matches;
	}

	/**
	 * Drops Elementor's caches for one post so the next visit rebuilds them.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function refresh( $post_id ): void {
		$post_id = (int) $post_id;
		if ( ! metadata_exists( 'post', $post_id, self::META ) ) {
			return;
		}
		delete_post_meta( $post_id, '_elementor_css' );
		delete_post_meta( $post_id, '_elementor_element_cache' );
		// The list of widget scripts and styles the page needs; Elementor rebuilds it on the next visit.
		delete_post_meta( $post_id, '_elementor_page_assets' );
		if ( class_exists( '\Elementor\Core\Files\CSS\Post' ) ) {
			try {
				\Elementor\Core\Files\CSS\Post::create( $post_id )->delete();
			} catch ( \Throwable $error ) {
				unset( $error ); // The meta is already gone; Elementor rebuilds the file on demand.
			}
		}
	}

	/**
	 * Clears all of Elementor's generated files.
	 *
	 * @return bool Whether Elementor was there to clear.
	 */
	public static function clear_css(): bool {
		if ( ! class_exists( '\Elementor\Plugin' ) || ! isset( \Elementor\Plugin::$instance->files_manager ) ) {
			return false;
		}
		try {
			\Elementor\Plugin::$instance->files_manager->clear_cache();
		} catch ( \Throwable $error ) {
			return false;
		}
		return true;
	}

	/**
	 * Whether an Elementor text replacement can be reverted without touching
	 * later edits.
	 *
	 * @param bool|null           $answer   Earlier answer.
	 * @param array<string,mixed> $row      Change row.
	 * @param array<string,mixed> $snapshot "Before" snapshot.
	 * @return bool|null
	 */
	public static function can_revert_exactly( $answer, $row, $snapshot ) {
		if ( 'elementor' !== ( $row['meta']['module'] ?? '' ) ) {
			return $answer;
		}
		return null !== self::inverted( (int) $snapshot['object_id'], (array) ( $row['meta']['ops'] ?? array() ), (array) $snapshot );
	}

	/**
	 * Reverts an Elementor text replacement in place.
	 *
	 * @param bool                $handled  Whether already handled.
	 * @param array<string,mixed> $row      Change row.
	 * @param array<string,mixed> $snapshot "Before" snapshot.
	 */
	public static function revert_exactly( $handled, $row, $snapshot ): bool {
		if ( $handled || 'elementor' !== ( $row['meta']['module'] ?? '' ) ) {
			return (bool) $handled;
		}
		$post_id  = (int) $snapshot['object_id'];
		$elements = self::inverted( $post_id, (array) ( $row['meta']['ops'] ?? array() ), (array) $snapshot );
		if ( null === $elements ) {
			return false;
		}
		// Taking replacements back does not make the rest of the document the
		// work of whoever clicked Undo: keep Elementor's "last editor" as it was.
		$had_editor           = metadata_exists( 'post', $post_id, self::LAST_EDITOR );
		$editor               = get_post_meta( $post_id, self::LAST_EDITOR, true );
		$was                  = Snapshots::$restoring;
		Snapshots::$restoring = true;
		$saved                = self::save( $post_id, $elements );
		if ( $had_editor ) {
			update_post_meta( $post_id, self::LAST_EDITOR, $editor );
		} else {
			delete_post_meta( $post_id, self::LAST_EDITOR );
		}
		Snapshots::$restoring = $was;
		return ! is_wp_error( $saved );
	}

	/**
	 * The document with each replaced setting put back to its value in the
	 * copy taken before the change, or null when that cannot be done exactly.
	 *
	 * A setting is only put back while it still holds exactly what the change
	 * wrote (same digest), and the value put back is the one from the copy
	 * (same digest as recorded). Running the replacement backwards on the
	 * current text instead would also turn text that was already there, or
	 * was written since, into the searched text, and could assemble markup
	 * that was never checked.
	 *
	 * @param int                            $post_id  Post ID.
	 * @param array<int,array<string,mixed>> $ops      Replacements that were made.
	 * @param array<string,mixed>            $snapshot "Before" snapshot of the post.
	 * @return array<int,array<string,mixed>>|null
	 */
	private static function inverted( int $post_id, array $ops, array $snapshot ): ?array {
		$elements = self::load( $post_id );
		$stored   = $snapshot['payload']['meta'][ self::META ][0] ?? null;
		$copy     = is_string( $stored ) ? json_decode( $stored, true ) : $stored;
		if ( is_wp_error( $elements ) || ! $ops || ! is_array( $copy ) ) {
			return null;
		}
		foreach ( $ops as $op ) {
			if ( ! is_array( $op ) || ! isset( $op['before'], $op['after'], $op['element_id'], $op['path'] ) || ! is_array( $op['path'] ) ) {
				return null; // Recorded without digests: only a full restore is exact.
			}
			$element_id = (string) $op['element_id'];
			$path       = array_map( 'strval', $op['path'] );
			$current    = self::get_leaf( $elements, $element_id, $path );
			$previous   = self::get_leaf( $copy, $element_id, $path );
			if (
				! is_string( $current ) || ! hash_equals( (string) $op['after'], self::digest( $current ) )
				|| ! is_string( $previous ) || ! hash_equals( (string) $op['before'], self::digest( $previous ) )
			) {
				return null;
			}
			self::set_leaf( $elements, $element_id, $path, $previous );
		}
		return $elements;
	}

	/**
	 * Fingerprint of a setting value, recorded instead of the value itself.
	 *
	 * @param string $value Value.
	 */
	private static function digest( string $value ): string {
		return hash( 'sha256', $value );
	}

	/**
	 * Loads and decodes the document of a post.
	 *
	 * @param int $post_id Post ID.
	 * @return array<int,array<string,mixed>>|WP_Error
	 */
	private static function load( int $post_id ) {
		$raw = get_post_meta( $post_id, self::META, true );
		if ( is_string( $raw ) && '' !== $raw ) {
			$raw = json_decode( $raw, true );
		}
		if ( ! is_array( $raw ) ) {
			return new WP_Error( 'pressley_not_elementor', 'This page is not built with Elementor. Use the content or block tools.', array( 'status' => 409 ) );
		}
		return $raw;
	}

	/**
	 * Saves a document and refreshes Elementor's caches.
	 *
	 * @param int                            $post_id  Post ID.
	 * @param array<int,array<string,mixed>> $elements Element tree.
	 * @return true|WP_Error
	 */
	private static function save( int $post_id, array $elements ) {
		$json = wp_json_encode( $elements );
		if ( false === $json ) {
			return new WP_Error( 'pressley_bad_json', 'The document could not be encoded.', array( 'status' => 500 ) );
		}
		// The slash is needed because update_post_meta() removes one level of slashes.
		update_post_meta( $post_id, self::META, wp_slash( $json ) );
		// Elementor trusts the custom attributes of a page only while its last
		// editor has unfiltered_html. Record the writer ourselves rather than
		// rely on Elementor's own meta hook being loaded; restores put back the
		// record from their copy instead (see snapshot_meta_keys()).
		$user_id = get_current_user_id();
		if ( ! Snapshots::$restoring && $user_id > 0 ) {
			update_post_meta( $post_id, self::LAST_EDITOR, $user_id );
		}
		self::refresh( $post_id );
		if ( class_exists( '\Elementor\Plugin' ) && isset( \Elementor\Plugin::$instance->db ) && method_exists( \Elementor\Plugin::$instance->db, 'save_plain_text' ) ) {
			try {
				\Elementor\Plugin::$instance->db->save_plain_text( $post_id );
			} catch ( \Throwable $error ) {
				unset( $error ); // The plain-text copy is only used for search.
			}
		}
		clean_post_cache( $post_id );
		return true;
	}

	/**
	 * Visits every element, depth first.
	 *
	 * @param array<int,array<string,mixed>> $elements Elements, by reference.
	 * @param callable                       $visit    function( array &$element ): void.
	 */
	private static function walk( array &$elements, callable $visit ): void {
		foreach ( $elements as &$element ) {
			if ( ! is_array( $element ) || ! isset( $element['id'] ) ) {
				continue;
			}
			$visit( $element );
			if ( ! empty( $element['elements'] ) && is_array( $element['elements'] ) ) {
				self::walk( $element['elements'], $visit );
			}
		}
	}

	/**
	 * Every string inside a settings array, with the key path to it.
	 *
	 * @param array<mixed> $settings Settings.
	 * @param string[]     $path     Path so far.
	 * @return array<int,array{path:string[],value:string}>
	 */
	private static function strings( array $settings, array $path = array() ): array {
		$out = array();
		foreach ( $settings as $key => $value ) {
			// Atomic (V4) type tags ("string", "url", "link"…) are structure, never text.
			if ( '$$type' === $key ) {
				continue;
			}
			$here = array_merge( $path, array( (string) $key ) );
			if ( is_string( $value ) ) {
				if ( '' !== $value ) {
					$out[] = array(
						'path'  => $here,
						'value' => $value,
					);
				}
			} elseif ( is_array( $value ) && count( $here ) < self::MAX_SETTINGS_DEPTH ) {
				$out = array_merge( $out, self::strings( $value, $here ) );
			}
		}
		return $out;
	}

	/**
	 * Everything an element stores besides its identity and children:
	 * settings and, for atomic elements, styles, interactions and the like.
	 *
	 * @param array<string,mixed> $element Element.
	 * @return array<string,mixed>
	 */
	private static function element_data( array $element ): array {
		return array_diff_key(
			$element,
			array(
				'id'         => true,
				'elType'     => true,
				'widgetType' => true,
				'elements'   => true,
				'isInner'    => true,
				'version'    => true,
			)
		);
	}

	/**
	 * Every string an element stores besides its identity and children, with
	 * the key path to it (starting with "settings", "styles"…).
	 *
	 * @param array<string,mixed> $element Element.
	 * @return array<int,array{path:string[],value:string}>
	 */
	private static function element_strings( array $element ): array {
		return self::strings( self::element_data( $element ) );
	}

	/**
	 * Refuses settings nested deeper than the tools can check.
	 *
	 * @param array<mixed> $settings Settings.
	 * @param int          $depth    Current depth.
	 * @return true|WP_Error
	 */
	private static function check_depth( array $settings, int $depth = 1 ) {
		foreach ( $settings as $value ) {
			if ( ! is_array( $value ) ) {
				continue;
			}
			if ( $depth >= self::MAX_SETTINGS_DEPTH ) {
				return new WP_Error( 'pressley_bad_json', sprintf( 'Element settings may be nested at most %d levels deep.', self::MAX_SETTINGS_DEPTH ), array( 'status' => 400 ) );
			}
			$valid = self::check_depth( $value, $depth + 1 );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
		}
		return true;
	}

	/**
	 * Reads a setting by element ID and key path.
	 *
	 * @param array<int,array<string,mixed>> $elements   Elements.
	 * @param string                         $element_id Element ID.
	 * @param string[]                       $path       Key path.
	 * @return mixed|null
	 */
	private static function get_leaf( array $elements, string $element_id, array $path ) {
		$value = null;
		self::walk(
			$elements,
			static function ( array &$element ) use ( &$value, $element_id, $path ): void {
				if ( (string) $element['id'] !== $element_id ) {
					return;
				}
				$node = $element['settings'] ?? array();
				foreach ( $path as $key ) {
					if ( ! is_array( $node ) || ! array_key_exists( $key, $node ) ) {
						return;
					}
					$node = $node[ $key ];
				}
				$value = $node;
			}
		);
		return $value;
	}

	/**
	 * Writes a setting by element ID and key path.
	 *
	 * @param array<int,array<string,mixed>> $elements   Elements, by reference.
	 * @param string                         $element_id Element ID.
	 * @param string[]                       $path       Key path.
	 * @param string                         $value      New value.
	 */
	private static function set_leaf( array &$elements, string $element_id, array $path, string $value ): void {
		self::walk(
			$elements,
			static function ( array &$element ) use ( $element_id, $path, $value ): void {
				if ( (string) $element['id'] !== $element_id || ! isset( $element['settings'] ) || ! is_array( $element['settings'] ) ) {
					return;
				}
				$node = &$element['settings'];
				foreach ( $path as $key ) {
					if ( ! is_array( $node ) || ! array_key_exists( $key, $node ) ) {
						return;
					}
					$node = &$node[ $key ];
				}
				$node = $value;
			}
		);
	}

	/**
	 * Checks one changed string: no new unsafe HTML, no script-like URLs, no
	 * custom CSS.
	 *
	 * @param string[] $path       Key path of the setting.
	 * @param string   $old        Previous value.
	 * @param string   $new        New value.
	 * @param bool     $prints_css Whether Elementor prints the value into its CSS.
	 * @return true|WP_Error
	 */
	private static function validate_leaf( array $path, string $old, string $new, bool $prints_css = false ) {
		$valid = Html_Guard::validate_change( $old, $new );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		// Look at every key on the way to the value: atomic (V4) settings keep
		// the actual text one or two levels below the setting's name, e.g.
		// link.value.destination.value or attributes.value.0.value.key.value.
		$is_url        = false;
		$in_attributes = false;
		$is_css        = false;
		$custom_code   = false;
		foreach ( $path as $segment ) {
			$segment = strtolower( (string) $segment );
			if ( str_contains( $segment, 'custom_css' ) || str_contains( $segment, 'custom_js' ) ) {
				$custom_code = true;
			}
			if ( in_array( $segment, self::URL_KEYS, true ) || str_ends_with( $segment, '_url' ) ) {
				$is_url = true;
			}
			if ( str_contains( $segment, 'attributes' ) ) {
				$in_attributes = true;
			}
			if ( str_contains( $segment, 'css' ) || 'styles' === $segment ) {
				$is_css = true;
			}
		}
		if ( $custom_code && $new !== $old && '' !== trim( $new ) ) {
			// Element and page "Custom CSS" (and any custom code field) is code for
			// the whole page, not content: the assistant may clear it, never write it.
			return self::custom_code_refusal();
		}
		if ( $prints_css && $new !== $old && ! self::plain_css_value( $new ) ) {
			// A colour or a size is one value of a form field. Anything that could
			// end the declaration and start another would be custom CSS.
			return self::custom_code_refusal();
		}
		if ( Html_Guard::needed() && $is_css && $new !== $old && self::css_adds_unsafe( $old, $new ) ) {
			return new WP_Error( 'pressley_unsafe_html', __( 'This change adds CSS the assistant is not allowed to write (scripts, imports or a closing style tag). Nothing was changed.', 'benexe-pressley' ), array( 'status' => 400 ) );
		}
		if ( $is_url || $in_attributes ) {
			$valid = Html_Guard::validate_url( $new );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
		}
		// Classic custom attributes are "name|value" lines; atomic ones store the name on its own.
		$handler = preg_match( '/(^|[\s,|])on[a-z]+\s*\|/i', $new )
			|| ( in_array( 'key', array_map( 'strtolower', array_map( 'strval', $path ) ), true ) && preg_match( '/^on[a-z]+$/i', trim( $new ) ) );
		if ( Html_Guard::needed() && $in_attributes && $handler ) {
			return new WP_Error( 'pressley_unsafe_html', __( 'This change adds an event handler, which the assistant is not allowed to write. Nothing was changed.', 'benexe-pressley' ), array( 'status' => 400 ) );
		}
		if ( Html_Guard::needed() && $in_attributes && $new !== $old && ! self::safe_atomic_attribute( $path, $new ) ) {
			return new WP_Error( 'pressley_unsafe_html', __( 'This change adds an attribute the assistant is not allowed to write (an event handler, a script-like name, or a value that breaks out of its quotes). Nothing was changed.', 'benexe-pressley' ), array( 'status' => 400 ) );
		}
		return true;
	}

	/**
	 * Refusal for custom CSS or code in an Elementor document.
	 */
	private static function custom_code_refusal(): WP_Error {
		return new WP_Error( 'pressley_custom_code', __( 'This change writes custom CSS or code, which the assistant is not allowed to do. Nothing was changed. The site owner can add it in Elementor.', 'benexe-pressley' ), array( 'status' => 400 ) );
	}

	/**
	 * Keys of the style definitions an atomic (V4) element carries in its own
	 * "styles", without the names Elementor gives them, so that styling already
	 * on the page is recognised wherever a rebuilt page puts it. They hold CSS
	 * properties as such, not the fields of a form, so new ones are not accepted.
	 *
	 * @param array<string,mixed> $element Element.
	 * @return string[]
	 */
	private static function style_keys( array $element ): array {
		$styles = $element['styles'] ?? array();
		if ( ! is_array( $styles ) ) {
			return array( (string) wp_json_encode( $styles ) );
		}
		$keys = array();
		foreach ( $styles as $style ) {
			if ( is_array( $style ) ) {
				unset( $style['id'], $style['label'] );
				if ( empty( $style['variants'] ) ) {
					continue; // An empty class: no CSS.
				}
			}
			$keys[] = (string) wp_json_encode( $style );
		}
		return $keys;
	}

	/**
	 * Whether Elementor prints a setting into the page's CSS (a colour, a
	 * width…), according to the controls the element declares. When Elementor
	 * does not know the element, the setting's name decides.
	 *
	 * @param array<string,mixed> $element Element the setting belongs to.
	 * @param string[]            $path    Key path inside its settings.
	 */
	private static function prints_css( array $element, array $path ): bool {
		static $cache = array();
		$type         = (string) ( $element['elType'] ?? '' ) . '/' . (string) ( $element['widgetType'] ?? '' );
		if ( ! array_key_exists( $type, $cache ) ) {
			$cache[ $type ] = self::css_controls( $element );
		}
		$name = (string) ( $path[0] ?? '' );
		if ( null === $cache[ $type ] || ! array_key_exists( $name, $cache[ $type ]['known'] ) ) {
			return 1 === preg_match( '/(?:^|_)(?:color|typography|font|size|width|height|padding|margin|border|radius|background|shadow|spacing|space|gap|align|position|opacity|transform|filters?|index|basis|grow|shrink|offset|duration|delay)(?:_|$)/i', $name );
		}
		$fields = $cache[ $type ]['repeaters'][ $name ] ?? null;
		if ( null !== $fields ) {
			return isset( $fields[ (string) ( $path[2] ?? '' ) ] );
		}
		return isset( $cache[ $type ]['css'][ $name ] );
	}

	/**
	 * The controls of an element that print CSS.
	 *
	 * @param array<string,mixed> $element Element.
	 * @return array{known:array<string,bool>,css:array<string,bool>,repeaters:array<string,array<string,bool>>}|null Null when Elementor does not know the element.
	 */
	private static function css_controls( array $element ): ?array {
		try {
			$instance = \Elementor\Plugin::$instance->elements_manager->create_element_instance(
				array(
					'id'         => 'pressley',
					'elType'     => (string) ( $element['elType'] ?? '' ),
					'widgetType' => (string) ( $element['widgetType'] ?? '' ),
					'settings'   => array(),
					'elements'   => array(),
				)
			);
			$controls = $instance ? $instance->get_controls() : null;
		} catch ( \Throwable $error ) {
			$controls = null;
		}
		if ( ! is_array( $controls ) || ! $controls ) {
			return null;
		}
		$out = array(
			'known'     => array(),
			'css'       => array(),
			'repeaters' => array(),
		);
		foreach ( $controls as $name => $control ) {
			$out['known'][ $name ] = true;
			if ( ! empty( $control['selectors'] ) ) {
				$out['css'][ $name ] = true;
			}
			if ( ! empty( $control['fields'] ) && is_array( $control['fields'] ) ) {
				$out['repeaters'][ $name ] = array();
				foreach ( $control['fields'] as $key => $field ) {
					if ( ! empty( $field['selectors'] ) ) {
						$out['repeaters'][ $name ][ (string) ( $field['name'] ?? $key ) ] = true;
					}
				}
			}
		}
		return $out;
	}

	/**
	 * Whether a value stays inside the one CSS declaration it is printed in.
	 *
	 * @param string $value New value.
	 */
	private static function plain_css_value( string $value ): bool {
		return 1 !== preg_match( '/[{};<>\\\\]|\/\*|\*\/|(?:url|image|image-set|expression)\s*\(/i', $value );
	}

	/**
	 * Checks one string of an atomic (V4) custom attribute, stored as
	 * attributes.value.N.value.key.value (the name) and
	 * attributes.value.N.value.value.value (the value).
	 *
	 * Names must be plain (letters, digits, "-" and "_"), and may not be an
	 * event handler ("on…"), an Alpine-style directive ("x-…") or srcdoc,
	 * which holds a whole HTML document. Values may not contain quotes or
	 * angle brackets, which could end the attribute and start another. Elementor
	 * filters these when it saves through its editor, but Pressley writes the
	 * document directly, so it checks them itself. Other strings pass.
	 *
	 * @param string[] $path  Key path of the setting.
	 * @param string   $value New value.
	 */
	private static function safe_atomic_attribute( array $path, string $value ): bool {
		$path = array_values( array_map( 'strval', $path ) );
		$at   = array_search( 'attributes', array_map( 'strtolower', $path ), true );
		if ( false === $at || ! isset( $path[ $at + 4 ] ) || ! is_numeric( $path[ $at + 2 ] ?? '' ) ) {
			return true;
		}
		$role = strtolower( $path[ $at + 4 ] );
		if ( 'key' === $role ) {
			return 1 === preg_match( '/^[a-z0-9_-]+$/iD', $value )
				&& 1 !== preg_match( '/^(on|x-)/i', $value )
				&& 'srcdoc' !== strtolower( $value );
		}
		if ( 'value' === $role ) {
			return 1 !== preg_match( '/["\'<>`]/', $value );
		}
		return true;
	}

	/**
	 * Whether a CSS value gains a construct the assistant may not write
	 * (imports, script URLs, expressions, bindings, a style tag) that the
	 * previous value did not already contain word for word. CSS the owner
	 * wrote with an @import can then still be edited elsewhere, while a new
	 * or altered import is refused.
	 *
	 * @param string $old Previous value.
	 * @param string $new New value.
	 */
	private static function css_adds_unsafe( string $old, string $new ): bool {
		$constructs = static function ( string $css ): array {
			// Read the CSS the way a browser would: without comments and with
			// escapes decoded, so "@\69mport" or "java/**/script:" is caught too.
			$css = (string) preg_replace( '#/\*.*?(\*/|$)#s', '', $css );
			$css = (string) preg_replace_callback(
				'/\\\\([0-9a-f]{1,6})\s?|\\\\(.)/is',
				static function ( array $match ): string {
					if ( '' !== $match[1] ) {
						$code = (int) hexdec( $match[1] );
						if ( $code <= 0 || $code > 0x10FFFF || ( $code >= 0xD800 && $code <= 0xDFFF ) ) {
							return "\u{FFFD}";
						}
						// UTF-8 by hand, so nothing depends on mbstring.
						if ( $code < 0x80 ) {
							return chr( $code );
						}
						if ( $code < 0x800 ) {
							return chr( 0xC0 | ( $code >> 6 ) ) . chr( 0x80 | ( $code & 0x3F ) );
						}
						if ( $code < 0x10000 ) {
							return chr( 0xE0 | ( $code >> 12 ) ) . chr( 0x80 | ( ( $code >> 6 ) & 0x3F ) ) . chr( 0x80 | ( $code & 0x3F ) );
						}
						return chr( 0xF0 | ( $code >> 18 ) ) . chr( 0x80 | ( ( $code >> 12 ) & 0x3F ) ) . chr( 0x80 | ( ( $code >> 6 ) & 0x3F ) ) . chr( 0x80 | ( $code & 0x3F ) );
					}
					return $match[2];
				},
				$css
			);
			preg_match_all( '/@import[^;{}]*|expression\s*\([^)]*|(?:java|vb)script\s*:[^)\'";]*|behaviou?r\s*:[^;}]*|-moz-binding[^;}]*|<\s*\/?\s*style/i', $css, $found );
			$out = array();
			foreach ( $found[0] as $construct ) {
				$key         = strtolower( (string) preg_replace( '/\s+/', ' ', trim( $construct ) ) );
				$out[ $key ] = ( $out[ $key ] ?? 0 ) + 1;
			}
			return $out;
		};
		$had = $constructs( $old );
		foreach ( $constructs( $new ) as $construct => $count ) {
			if ( $count > ( $had[ $construct ] ?? 0 ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Validates the shape of an element tree.
	 *
	 * @param array<mixed> $elements Elements.
	 * @param int          $depth    Current depth.
	 * @param int          $nodes    Running count, by reference.
	 * @return true|WP_Error
	 */
	private static function validate_tree( array $elements, int $depth, int &$nodes ) {
		if ( $depth > 25 ) {
			return new WP_Error( 'pressley_bad_json', 'The document is nested too deeply.', array( 'status' => 400 ) );
		}
		foreach ( $elements as $element ) {
			if ( ++$nodes > self::MAX_NODES ) {
				return new WP_Error( 'pressley_too_large', 'The document has too many elements.', array( 'status' => 413 ) );
			}
			if (
				! is_array( $element )
				|| ! isset( $element['id'], $element['elType'] )
				|| ! is_string( $element['id'] ) || ! preg_match( '/^[a-z0-9]{6,12}$/i', $element['id'] )
				|| ! is_string( $element['elType'] ) || ! preg_match( '/^[a-z][a-z0-9_-]{1,40}$/i', $element['elType'] )
				|| ( isset( $element['settings'] ) && ! is_array( $element['settings'] ) )
				|| ( isset( $element['elements'] ) && ! is_array( $element['elements'] ) )
			) {
				return new WP_Error( 'pressley_bad_json', 'Every element needs a string "id" (6–12 letters or digits), an "elType", and array "settings" and "elements".', array( 'status' => 400 ) );
			}
			$valid = self::check_depth( self::element_data( $element ) );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			$valid = self::validate_tree( (array) ( $element['elements'] ?? array() ), $depth + 1, $nodes );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
		}
		return true;
	}

	/**
	 * Builds the outline shown to the assistant.
	 *
	 * @param array<int,array<string,mixed>> $elements Elements.
	 * @param string                         $parent   Parent element ID.
	 * @param array<int,array<string,mixed>> $outline  Result, by reference.
	 */
	private static function outline( array $elements, string $parent, array &$outline ): void {
		foreach ( $elements as $element ) {
			if ( ! is_array( $element ) || ! isset( $element['id'] ) || count( $outline ) >= 400 ) {
				continue;
			}
			$texts = array();
			foreach ( self::strings( (array) ( $element['settings'] ?? array() ) ) as $leaf ) {
				$key = (string) end( $leaf['path'] );
				if ( count( $texts ) >= 8 || preg_match( self::SKIP_TEXTS, $key ) || preg_match( '/^(#[0-9a-f]{3,8}|[\d.]+|[a-z_-]{1,20})$/i', $leaf['value'] ) ) {
					continue;
				}
				$texts[ implode( '.', $leaf['path'] ) ] = Differ::clip( Differ::plain( $leaf['value'] ), 160 );
			}
			$item = array(
				'id'   => (string) $element['id'],
				'type' => (string) ( $element['widgetType'] ?? $element['elType'] ?? '' ),
			);
			if ( '' !== $parent ) {
				$item['parent'] = $parent;
			}
			if ( $texts ) {
				$item['texts'] = $texts;
			}
			$outline[] = $item;
			if ( ! empty( $element['elements'] ) && is_array( $element['elements'] ) ) {
				self::outline( $element['elements'], (string) $element['id'], $outline );
			}
		}
	}
}
