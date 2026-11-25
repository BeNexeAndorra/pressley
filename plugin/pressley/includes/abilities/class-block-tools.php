<?php
/**
 * Block editor content, patterns and global styles.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Differ;
use Pressley\Guard;
use Pressley\Html_Guard;
use Pressley\Site_Detector;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * blocks-get, blocks-update, blocks-insert, patterns-list, global-styles-get
 * and global-styles-update.
 */
final class Block_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'blocks-get',
				'label'       => 'Read the blocks of a page',
				'description' => 'Returns the blocks of a block-editor page as an outline. Each block has a "path" (e.g. "2" or "2.0.1") used by blocks-update and blocks-insert, its type, attributes and visible text.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'id'   => self::integer( 'Page or post ID.' ),
					'path' => self::string( 'Return the full markup of just this block.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get' ),
			),
			array(
				'name'        => 'blocks-update',
				'label'       => 'Edit one block',
				'description' => 'Edits a single block by path: text replacements inside it, new markup for the whole block, or removal. The rest of the page is left exactly as it is.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'           => self::integer( 'Page or post ID.' ),
					'path'         => self::string( 'Path of the block, from blocks-get.' ),
					'replacements' => self::replacements(),
					'markup'       => self::string( 'Complete new block markup that replaces this block (must include the <!-- wp:… --> comments).' ),
					'remove'       => self::boolean( 'Remove the block.' ),
				),
				'required'    => array( 'id', 'path' ),
				'callback'    => array( $this, 'update' ),
			),
			array(
				'name'        => 'blocks-insert',
				'label'       => 'Add blocks to a page',
				'description' => 'Inserts block markup before or after a block, or at the end of the page.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'       => self::integer( 'Page or post ID.' ),
					'markup'   => self::string( 'Block markup to insert (with the <!-- wp:… --> comments). Use patterns-list for ready-made sections.' ),
					'path'     => self::string( 'Path of a top-level or nested block to insert next to. Omit to add at the end.' ),
					'position' => self::string( 'before or after the block at "path" (default after).', array( 'before', 'after' ) ),
				),
				'required'    => array( 'id', 'markup' ),
				'callback'    => array( $this, 'insert' ),
			),
			array(
				'name'        => 'patterns-list',
				'label'       => 'List block patterns',
				'description' => 'Lists the block patterns of the theme and plugins (ready-made sections). Pass "name" to get the markup of one, ready for blocks-insert.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'search' => self::string( 'Only patterns whose title contains this.' ),
					'name'   => self::string( 'Return the markup of this pattern.' ),
				),
				'callback'    => array( $this, 'patterns' ),
			),
			array(
				'name'        => 'global-styles-get',
				'label'       => 'Read global styles',
				'description' => 'Colours, fonts and other global styles of a block theme (theme.json plus the owner\'s customisations).',
				'area'        => 'design',
				'write'       => false,
				'callback'    => array( $this, 'styles_get' ),
			),
			array(
				'name'        => 'global-styles-update',
				'label'       => 'Change global styles',
				'description' => 'Changes global styles of a block theme by merging a partial theme.json ("settings" and/or "styles") into the owner\'s customisations. Affects the whole site: a structural change.',
				'area'        => 'design',
				'write'       => true,
				'structural'  => true,
				'input'       => array(
					'settings' => array(
						'type'        => 'object',
						'description' => 'Partial theme.json "settings", e.g. {"color":{"palette":{"custom":[…]}}}.',
					),
					'styles'   => array(
						'type'        => 'object',
						'description' => 'Partial theme.json "styles", e.g. {"color":{"background":"#fbf8f2"}}.',
					),
				),
				'callback'    => array( $this, 'styles_update' ),
			),
		);
	}

	/**
	 * Reads blocks.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get( array $input ) {
		$post = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$blocks = parse_blocks( $post->post_content );
		if ( isset( $input['path'] ) ) {
			$block = self::at( $blocks, self::parse_path( (string) $input['path'] ) );
			if ( null === $block ) {
				return new WP_Error( 'pressley_not_found', 'There is no block at that path. Call blocks-get without a path to see the outline.', array( 'status' => 404 ) );
			}
			return array(
				'path'   => (string) $input['path'],
				'name'   => (string) $block['blockName'],
				'markup' => serialize_block( $block ),
			);
		}
		$outline = array();
		self::outline( $blocks, '', $outline );
		return array(
			'id'      => $post->ID,
			'title'   => Guard::title( $post ),
			'builder' => Site_Detector::post_builder( $post ),
			'blocks'  => $outline,
		);
	}

	/**
	 * Edits one block.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$blocks = parse_blocks( $post->post_content );
		$path   = self::parse_path( (string) $input['path'] );
		$block  = self::at( $blocks, $path );
		if ( null === $block || null === $block['blockName'] ) {
			return new WP_Error( 'pressley_not_found', 'There is no block at that path. Call blocks-get to see the outline.', array( 'status' => 404 ) );
		}

		if ( ! empty( $input['remove'] ) ) {
			$replacement = array();
		} elseif ( isset( $input['markup'] ) ) {
			$replacement = self::parse_markup( (string) $input['markup'] );
			if ( is_wp_error( $replacement ) ) {
				return $replacement;
			}
		} elseif ( isset( $input['replacements'] ) ) {
			$applied = self::apply_replacements( serialize_block( $block ), (array) $input['replacements'] );
			if ( is_wp_error( $applied ) ) {
				return $applied;
			}
			$replacement = self::parse_markup( $applied['text'] );
			if ( is_wp_error( $replacement ) ) {
				return $replacement;
			}
		} else {
			return new WP_Error( 'pressley_nothing_to_do', 'Give replacements, markup or remove.', array( 'status' => 400 ) );
		}

		$blocks = self::splice( $blocks, $path, 1, $replacement );
		return $this->save( $post, serialize_blocks( $blocks ), $change );
	}

	/**
	 * Inserts blocks.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function insert( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( 'elementor' === Site_Detector::post_builder( $post ) ) {
			return new WP_Error( 'pressley_use_elementor', 'This page is built with Elementor, not blocks. Use the elementor tools.', array( 'status' => 409 ) );
		}
		$new = self::parse_markup( (string) $input['markup'] );
		if ( is_wp_error( $new ) ) {
			return $new;
		}
		$blocks = parse_blocks( $post->post_content );
		if ( isset( $input['path'] ) ) {
			$path = self::parse_path( (string) $input['path'] );
			if ( null === self::at( $blocks, $path ) ) {
				return new WP_Error( 'pressley_not_found', 'There is no block at that path. Call blocks-get to see the outline.', array( 'status' => 404 ) );
			}
			if ( 'before' !== ( $input['position'] ?? 'after' ) ) {
				++$path[ count( $path ) - 1 ];
			}
			$blocks = self::splice( $blocks, $path, 0, $new );
		} else {
			$blocks = array_merge( $blocks, $new );
		}
		return $this->save( $post, serialize_blocks( $blocks ), $change );
	}

	/**
	 * Lists patterns.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function patterns( array $input ) {
		$registry = \WP_Block_Patterns_Registry::get_instance();
		if ( isset( $input['name'] ) ) {
			$pattern = $registry->get_registered( (string) $input['name'] );
			if ( ! $pattern ) {
				return new WP_Error( 'pressley_not_found', 'There is no pattern with that name.', array( 'status' => 404 ) );
			}
			return array(
				'name'   => $pattern['name'],
				'title'  => $pattern['title'],
				'markup' => (string) $pattern['content'],
			);
		}
		$search = strtolower( (string) ( $input['search'] ?? '' ) );
		$items  = array();
		foreach ( $registry->get_all_registered() as $pattern ) {
			if ( '' !== $search && ! str_contains( strtolower( (string) $pattern['title'] ), $search ) ) {
				continue;
			}
			$items[] = array(
				'name'        => $pattern['name'],
				'title'       => $pattern['title'],
				'categories'  => array_values( (array) ( $pattern['categories'] ?? array() ) ),
				'description' => (string) ( $pattern['description'] ?? '' ),
			);
			if ( count( $items ) >= 100 ) {
				break;
			}
		}
		return array( 'patterns' => $items );
	}

	/**
	 * Reads global styles.
	 *
	 * @return array<string,mixed>|WP_Error
	 */
	public function styles_get() {
		if ( ! wp_theme_has_theme_json() ) {
			return new WP_Error( 'pressley_no_theme_json', 'This theme has no global styles (it is a classic theme). Use theme-mods-get instead.', array( 'status' => 409 ) );
		}
		$settings = wp_get_global_settings();
		return array(
			'palette'    => $settings['color']['palette'] ?? array(),
			'fonts'      => $settings['typography']['fontFamilies'] ?? array(),
			'font_sizes' => $settings['typography']['fontSizes'] ?? array(),
			'layout'     => $settings['layout'] ?? array(),
			'styles'     => wp_get_global_styles(),
			'custom'     => $this->user_styles()['config'],
		);
	}

	/**
	 * Updates global styles.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function styles_update( array $input, Change $change ) {
		if ( ! wp_theme_has_theme_json() ) {
			return new WP_Error( 'pressley_no_theme_json', 'This theme has no global styles (it is a classic theme). Use theme-mods-update instead.', array( 'status' => 409 ) );
		}
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change global styles.', 'pressley' ), array( 'status' => 403 ) );
		}
		$patch = array_intersect_key( $input, array_flip( array( 'settings', 'styles' ) ) );
		if ( ! $patch ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give settings and/or styles to change.', array( 'status' => 400 ) );
		}
		$user = $this->user_styles();
		if ( ! $user['id'] ) {
			return new WP_Error( 'pressley_styles_unavailable', 'The global styles of this theme could not be loaded.', array( 'status' => 500 ) );
		}
		$protected = $change->protect( 'post', $user['id'] );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$config                              = array_replace_recursive( $user['config'], $patch );
		$config['version']                   = $config['version'] ?? \WP_Theme_JSON::LATEST_SCHEMA;
		$config['isGlobalStylesUserThemeJSON'] = true;

		// WordPress's own filter removes unsafe properties for users without unfiltered_html.
		$result = wp_update_post(
			wp_slash(
				array(
					'ID'           => $user['id'],
					'post_content' => (string) wp_json_encode( $config ),
				)
			),
			true
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		wp_clean_theme_json_cache();
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $user['id'],
				'object_title' => __( 'Global styles', 'pressley' ),
				'before'       => '',
				'after'        => Differ::clip( (string) wp_json_encode( $patch ), 200 ),
				'fields'       => array( 'post_content' ),
			)
		);
		return array(
			'updated' => array_keys( $patch ),
			'custom'  => $this->user_styles()['config'],
		);
	}

	/**
	 * Validates and saves new block content for a post.
	 *
	 * @param \WP_Post $post    Post.
	 * @param string   $content New content.
	 * @param Change   $change  Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	private function save( $post, string $content, Change $change ) {
		$old   = (string) $post->post_content;
		$valid = Html_Guard::validate_change( $old, $content );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		if ( $content === $old ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Nothing would change.', array( 'status' => 409 ) );
		}
		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$result = Html_Guard::without_kses(
			static function () use ( $post, $content ) {
				return wp_update_post(
					wp_slash(
						array(
							'ID'           => $post->ID,
							'post_content' => $content,
						)
					),
					true
				);
			}
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		list( $before, $after ) = Differ::excerpt_pair( $old, $content );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => $before,
				'after'        => $after,
				'fields'       => array( 'post_content' ),
			)
		);
		$outline = array();
		self::outline( parse_blocks( $content ), '', $outline );
		return array(
			'id'     => $post->ID,
			'blocks' => $outline,
		);
	}

	/**
	 * The owner's global-styles customisations (post ID and decoded config).
	 *
	 * @return array{id:int,config:array<string,mixed>}
	 */
	private function user_styles(): array {
		$data   = \WP_Theme_JSON_Resolver::get_user_data_from_wp_global_styles( wp_get_theme(), true );
		$config = isset( $data['post_content'] ) ? json_decode( (string) $data['post_content'], true ) : array();
		return array(
			'id'     => (int) ( $data['ID'] ?? 0 ),
			'config' => is_array( $config ) ? $config : array(),
		);
	}

	/**
	 * Builds a flat outline of a block tree.
	 *
	 * @param array<int,array<string,mixed>> $blocks  Blocks.
	 * @param string                         $prefix  Path prefix.
	 * @param array<int,array<string,mixed>> $outline Result, by reference.
	 */
	private static function outline( array $blocks, string $prefix, array &$outline ): void {
		foreach ( $blocks as $index => $block ) {
			if ( null === $block['blockName'] ) {
				continue;
			}
			$path  = '' === $prefix ? (string) $index : $prefix . '.' . $index;
			$attrs = (array) $block['attrs'];
			$item  = array(
				'path' => $path,
				'name' => $block['blockName'],
				'text' => Differ::clip( Differ::plain( (string) $block['innerHTML'] ), 160 ),
			);
			if ( $attrs ) {
				$item['attrs'] = Differ::clip( (string) wp_json_encode( $attrs ), 300 );
			}
			if ( $block['innerBlocks'] ) {
				$item['children'] = count( $block['innerBlocks'] );
			}
			$outline[] = $item;
			if ( count( $outline ) >= 400 ) {
				return;
			}
			self::outline( $block['innerBlocks'], $path, $outline );
		}
	}

	/**
	 * Parses "2.0.1" into [2, 0, 1].
	 *
	 * @param string $path Path.
	 * @return int[]
	 */
	private static function parse_path( string $path ): array {
		return array_map( 'intval', array_filter( explode( '.', $path ), static fn( $part ) => '' !== $part ) );
	}

	/**
	 * Block at a path, or null.
	 *
	 * @param array<int,array<string,mixed>> $blocks Blocks.
	 * @param int[]                          $path   Path.
	 * @return array<string,mixed>|null
	 */
	private static function at( array $blocks, array $path ): ?array {
		if ( ! $path ) {
			return null;
		}
		$block = null;
		foreach ( $path as $index ) {
			if ( ! isset( $blocks[ $index ] ) ) {
				return null;
			}
			$block  = $blocks[ $index ];
			$blocks = $block['innerBlocks'];
		}
		return $block;
	}

	/**
	 * Replaces $length blocks at a path with new ones, keeping the parent's
	 * inner-content markers consistent.
	 *
	 * @param array<int,array<string,mixed>> $blocks      Blocks.
	 * @param int[]                          $path        Path.
	 * @param int                            $length      How many blocks to remove.
	 * @param array<int,array<string,mixed>> $replacement Blocks to put there.
	 * @return array<int,array<string,mixed>>
	 */
	private static function splice( array $blocks, array $path, int $length, array $replacement ): array {
		$index = array_shift( $path );
		if ( $path ) {
			$parent                = $blocks[ $index ];
			$before                = count( $parent['innerBlocks'] );
			$parent['innerBlocks'] = self::splice( $parent['innerBlocks'], $path, $length, $replacement );
			if ( 1 === count( $path ) ) {
				$parent['innerContent'] = self::inner_content( $parent['innerContent'], $path[0], $length, count( $replacement ), $before );
			}
			$blocks[ $index ] = $parent;
			return $blocks;
		}
		array_splice( $blocks, $index, $length, $replacement );
		return $blocks;
	}

	/**
	 * Adjusts a parent's innerContent (strings interleaved with null markers,
	 * one per inner block) after its children changed.
	 *
	 * @param array<int,string|null> $content Parent innerContent.
	 * @param int                    $at      Child index where the change happened.
	 * @param int                    $removed Children removed.
	 * @param int                    $added   Children added.
	 * @param int                    $total   Children before the change.
	 * @return array<int,string|null>
	 */
	private static function inner_content( array $content, int $at, int $removed, int $added, int $total ): array {
		$out   = array();
		$child = 0;
		$done  = false;
		foreach ( $content as $piece ) {
			if ( null !== $piece ) {
				$out[] = $piece;
				continue;
			}
			if ( $child === $at && ! $done ) {
				for ( $i = 0; $i < $added; $i++ ) {
					$out[] = null;
				}
				$done = true;
			}
			if ( $child < $at || $child >= $at + $removed ) {
				$out[] = null;
			}
			++$child;
		}
		if ( ! $done ) {
			// Inserting after the last child: place the markers before the closing markup.
			$tail = ( $total > 0 || count( $out ) > 1 ) ? array_pop( $out ) : null;
			for ( $i = 0; $i < $added; $i++ ) {
				$out[] = null;
			}
			if ( null !== $tail ) {
				$out[] = $tail;
			}
		}
		return $out;
	}

	/**
	 * Parses markup into blocks, dropping whitespace-only freeform blocks.
	 *
	 * @param string $markup Block markup.
	 * @return array<int,array<string,mixed>>|WP_Error
	 */
	private static function parse_markup( string $markup ) {
		$blocks = array_values(
			array_filter(
				parse_blocks( $markup ),
				static fn( $block ) => null !== $block['blockName'] || '' !== trim( (string) $block['innerHTML'] )
			)
		);
		if ( ! $blocks ) {
			return new WP_Error( 'pressley_bad_markup', 'The markup contains no blocks.', array( 'status' => 400 ) );
		}
		return $blocks;
	}
}
