<?php
/**
 * Pro tools for the assistant.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Jobs;

use Pressley\Abilities\Tools as Base;
use Pressley\Change;
use Pressley\Guard;
use Pressley\Pro\Features;
use Pressley\Site_Detector;
use Pressley\Snapshots;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Registered through Pressley's pressley_tool_groups filter, so each tool is a
 * `pressley/<name>` ability with the same permissions, copy before writing,
 * approval mode, change log and Undo as Pressley's own.
 */
final class Tools extends Base {

	/**
	 * Adds this group to Pressley's tools.
	 */
	public static function register(): void {
		add_filter(
			'pressley_tool_groups',
			static function ( $groups ) {
				$groups   = (array) $groups;
				$groups[] = new self();
				return $groups;
			}
		);
	}

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		$tools = array();
		if ( Features::enabled( 'menu' ) ) {
			$tools[] = array(
				'name'        => 'menu-get',
				'label'       => 'Read a menu or price list',
				'description' => 'Reads the menu or price list stored on a page (sections of items with name, description and price), shown on the page with the [pressley_menu] shortcode. Use it before pressley/menu-set.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array( 'id' => self::integer( 'Page ID.' ) ),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'menu_get' ),
			);
			$tools[] = array(
				'name'        => 'menu-set',
				'label'       => 'Update a menu or price list',
				'description' => 'Replaces the menu or price list of a page with the full list you pass, for example transcribed from a photo or PDF of the printed menu. Pass every section and item, not only the changes: items left out are removed. Prices are text, written as the business writes them ("16 €", "16,50"). The result lists exactly what changed (prices, added and removed items); tell the person. If the page does not show the menu yet, set add_shortcode to true.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'            => self::integer( 'Page ID.' ),
					'currency'      => self::string( 'Currency symbol, e.g. "€".' ),
					'sections'      => array(
						'type'     => 'array',
						'maxItems' => 40,
						'items'    => array(
							'type'                 => 'object',
							'properties'           => array(
								'title' => self::string( 'Section title, e.g. "Starters". May be empty.' ),
								'items' => array(
									'type'     => 'array',
									'maxItems' => 200,
									'items'    => array(
										'type'       => 'object',
										'properties' => array(
											'name'        => self::string( 'Dish or product name.' ),
											'description' => self::string( 'Short description. May be empty.' ),
											'price'       => self::string( 'Price as written, e.g. "16 €".' ),
										),
										'required'   => array( 'name' ),
										'additionalProperties' => false,
									),
								),
							),
							'required'             => array( 'items' ),
							'additionalProperties' => false,
						),
					),
					'add_shortcode' => self::boolean( 'Add [pressley_menu] at the end of the page if it is not there yet.' ),
				),
				'required'    => array( 'id', 'sections' ),
				'callback'    => array( $this, 'menu_set' ),
			);
		}
		if ( Features::enabled( 'hours' ) ) {
			$tools[] = array(
				'name'        => 'hours-get',
				'label'       => 'Read the opening hours',
				'description' => 'Reads the business\'s opening hours: the weekly timetable and the exceptions (holidays, closings, special hours). They are shown on the site with [pressley_hours], [pressley_open_now] and [pressley_hours_notice], and given to search engines.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(),
				'callback'    => array( $this, 'hours_get' ),
			);
			$tools[] = array(
				'name'        => 'hours-set',
				'label'       => 'Update the opening hours',
				'description' => 'Updates the opening hours everywhere on the site at once. Pass "weekly" to change the regular timetable (each day a list of ["HH:MM","HH:MM"] ranges; an empty list means closed) and/or "exceptions" to replace the list of exceptions (from/to dates as YYYY-MM-DD, closed true/false, hours, and a short note shown to visitors, e.g. "Closed for holidays until 15 August"). An exception stops being shown by itself after its last day. Days you leave out of "weekly" keep their hours.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'weekly'     => array(
						'type'                 => 'object',
						'properties'           => array_fill_keys(
							Hours::DAYS,
							array(
								'type'  => 'array',
								'items' => array(
									'type'     => 'array',
									'items'    => array( 'type' => 'string' ),
									'minItems' => 2,
									'maxItems' => 2,
								),
							)
						),
						'additionalProperties' => false,
					),
					'exceptions' => array(
						'type'     => 'array',
						'maxItems' => 50,
						'items'    => array(
							'type'                 => 'object',
							'properties'           => array(
								'from'   => self::string( 'First day, YYYY-MM-DD.' ),
								'to'     => self::string( 'Last day, YYYY-MM-DD. Same as from for one day.' ),
								'closed' => self::boolean( 'Closed all day.' ),
								'hours'  => array(
									'type'  => 'array',
									'items' => array(
										'type'     => 'array',
										'items'    => array( 'type' => 'string' ),
										'minItems' => 2,
										'maxItems' => 2,
									),
								),
								'note'   => self::string( 'Short note for visitors, in the site\'s language.' ),
							),
							'required'             => array( 'from' ),
							'additionalProperties' => false,
						),
					),
				),
				'callback'    => array( $this, 'hours_set' ),
			);
		}
		if ( Features::enabled( 'price_import' ) && Site_Detector::has_woocommerce() ) {
			$tools[] = array(
				'name'        => 'products-import-prices',
				'label'       => 'Import product prices from a spreadsheet',
				'description' => 'Updates the prices (and optionally the stock) of many WooCommerce products at once, from rows of a spreadsheet the person gave you. Each row names a product by "sku" or "id". Always call it first with dry_run true and show the person the result ("42 prices change, 3 products not found"); run it again with dry_run false only after they agree. The whole import is one change in the log and one Undo.',
				'area'        => 'store',
				'write'       => true,
				'input'       => array(
					'rows'    => array(
						'type'     => 'array',
						'minItems' => 1,
						'maxItems' => 500,
						'items'    => array(
							'type'                 => 'object',
							'properties'           => array(
								'sku'            => self::string( 'Product SKU.' ),
								'id'             => self::integer( 'Product ID (when there is no SKU).' ),
								'regular_price'  => self::string( 'New regular price, digits with a dot, e.g. "18.50". Omit to keep it.' ),
								'sale_price'     => self::string( 'New sale price, or "" to remove it. Omit to keep it.' ),
								'stock_quantity' => array(
									'type'    => 'integer',
									'minimum' => 0,
								),
							),
							'additionalProperties' => false,
						),
					),
					'dry_run' => self::boolean( 'true: only report what would change. Default true.' ),
				),
				'required'    => array( 'rows' ),
				'callback'    => array( $this, 'import_prices' ),
			);
		}
		if ( Features::enabled( 'bulk' ) ) {
			$tools[] = array(
				'name'        => 'content-bulk-replace',
				'label'       => 'Find and replace across the site',
				'description' => 'Replaces an exact piece of text everywhere it appears in pages, posts and products: the content, Elementor layouts and the excerpt (for example a new phone number, a renamed product, an old address). Always call it first with dry_run true and show the person which pages change and how many times; run it with dry_run false only after they agree. The whole replacement is one change in the log and one Undo. Matching is exact and case-sensitive; at most 200 items per call.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'search'     => array_merge(
						self::string( 'Exact text to find (at least 3 characters).' ),
						array(
							'minLength' => 3,
							'maxLength' => 500,
						)
					),
					'replace'    => array_merge( self::string( 'Text to put in its place. May be "" to remove it.' ), array( 'maxLength' => 500 ) ),
					'post_types' => array(
						'type'  => 'array',
						'items' => array( 'type' => 'string' ),
					),
					'dry_run'    => self::boolean( 'true: only report what would change. Default true.' ),
				),
				'required'    => array( 'search', 'replace' ),
				'callback'    => array( $this, 'bulk_replace' ),
			);
			if ( class_exists( \Pressley\Abilities\Seo_Tools::class ) ) {
				$tools[] = array(
					'name'        => 'seo-bulk-update',
					'label'       => 'Update SEO titles and descriptions in bulk',
					'description' => 'Sets the SEO title and/or meta description of many pages at once in the active SEO plugin (Yoast SEO or Rank Math), for example after pressley/seo-audit. Call it first with dry_run true and show the person the list; then with dry_run false. The same rules as pressley/seo-update apply to each row (plain text, title up to about 60 characters, description 120–158). One change in the log and one Undo for the whole batch. At most 100 rows.',
					'area'        => 'content',
					'write'       => true,
					'input'       => array(
						'rows'    => array(
							'type'     => 'array',
							'minItems' => 1,
							'maxItems' => 100,
							'items'    => array(
								'type'                 => 'object',
								'properties'           => array(
									'id'          => self::integer( 'Page, post or product ID.' ),
									'title'       => self::string( 'New SEO title. Omit to keep it.' ),
									'description' => self::string( 'New meta description. Omit to keep it.' ),
								),
								'required'             => array( 'id' ),
								'additionalProperties' => false,
							),
						),
						'dry_run' => self::boolean( 'true: only report what would change. Default true.' ),
					),
					'required'    => array( 'rows' ),
					'callback'    => array( $this, 'seo_bulk' ),
				);
			}
		}
		return $tools;
	}

	/**
	 * Find and replace across the site.
	 *
	 * @param array<string,mixed> $input  Input.
	 * @param Change|null         $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function bulk_replace( array $input, ?Change $change ) {
		global $wpdb;
		$search  = (string) $input['search'];
		$replace = (string) $input['replace'];
		$dry     = ! array_key_exists( 'dry_run', $input ) || ! empty( $input['dry_run'] );
		if ( mb_strlen( $search ) < 3 ) {
			return new WP_Error( 'pressley_pro_short', 'Search for at least 3 characters.', array( 'status' => 400 ) );
		}
		$types = array_values( array_intersect( array_map( 'strval', (array) ( $input['post_types'] ?? array( 'page', 'post', 'product' ) ) ), get_post_types( array( 'public' => true ) ) ) );
		if ( ! $types ) {
			$types = array( 'page', 'post' );
		}
		$like = '%' . $wpdb->esc_like( $search ) . '%';
		$in   = implode( ',', array_fill( 0, count( $types ), '%s' ) );
		$json = '%' . $wpdb->esc_like( trim( (string) wp_json_encode( $search ), '"' ) ) . '%';
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- placeholders built from a fixed list.
		$ids = $wpdb->get_col(
			$wpdb->prepare(
				"SELECT DISTINCT p.ID FROM {$wpdb->posts} p LEFT JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = '_elementor_data'
				WHERE p.post_type IN ({$in}) AND p.post_status IN ('publish','draft','pending','private','future')
				AND ( p.post_content LIKE %s OR p.post_excerpt LIKE %s OR p.post_title LIKE %s OR m.meta_value LIKE %s ) LIMIT 201",
				array_merge( $types, array( $like, $like, $like, $json ) )
			)
		);
		// phpcs:enable
		$plan    = array();
		$skipped = array();
		foreach ( array_map( 'intval', (array) $ids ) as $id ) {
			$post = get_post( $id );
			if ( ! $post ) {
				continue;
			}
			$allowed = Guard::authorize_post( $id );
			if ( is_wp_error( $allowed ) ) {
				$skipped[] = sprintf( '%s: %s', get_the_title( $post ), $allowed->get_error_message() );
				continue;
			}
			$elementor = (string) get_post_meta( $id, '_elementor_data', true );
			$count     = substr_count( $post->post_content, $search ) + substr_count( $post->post_excerpt, $search ) + substr_count( $post->post_title, $search ) + self::json_count( $elementor, $search );
			if ( $count ) {
				$plan[ $id ] = array(
					'title' => get_the_title( $post ),
					'count' => $count,
				);
			}
		}
		$report = array(
			'items'   => count( $plan ),
			'matches' => array_sum( wp_list_pluck( $plan, 'count' ) ),
			'pages'   => array_values(
				array_map(
					static function ( array $item, int $id ): string {
						return sprintf( '#%d %s (%d×)', $id, $item['title'], $item['count'] );
					},
					$plan,
					array_keys( $plan )
				)
			),
			'skipped' => $skipped,
			'more'    => count( (array) $ids ) > 200,
		);
		if ( $dry || ! $plan ) {
			if ( $change ) {
				$change->describe( array( 'nothing_changed' => true ) );
			}
			return $report + array(
				'dry_run' => $dry,
				'note'    => $dry ? 'Nothing was changed. Show this to the person; if they agree, call again with dry_run false.' : 'Nothing to change.',
			);
		}
		foreach ( array_keys( array_slice( $plan, 0, 200, true ) ) as $id ) {
			$protected = $change ? $change->protect( 'post', $id ) : true;
			if ( is_wp_error( $protected ) ) {
				return $protected;
			}
			$post    = get_post( $id );
			$updated = wp_update_post(
				wp_slash(
					array(
						'ID'           => $id,
						'post_title'   => str_replace( $search, $replace, $post->post_title ),
						'post_content' => str_replace( $search, $replace, $post->post_content ),
						'post_excerpt' => str_replace( $search, $replace, $post->post_excerpt ),
					)
				),
				true
			);
			if ( is_wp_error( $updated ) ) {
				return $updated;
			}
			$elementor = (string) get_post_meta( $id, '_elementor_data', true );
			if ( self::json_count( $elementor, $search ) ) {
				$data = json_decode( $elementor, true );
				if ( is_array( $data ) ) {
					array_walk_recursive(
						$data,
						static function ( &$value ) use ( $search, $replace ): void {
							if ( is_string( $value ) ) {
								$value = str_replace( $search, $replace, $value );
							}
						}
					);
					update_post_meta( $id, '_elementor_data', wp_slash( (string) wp_json_encode( $data ) ) );
					delete_post_meta( $id, '_elementor_css' );
					delete_post_meta( $id, '_elementor_element_cache' );
				}
			}
		}
		if ( $change ) {
			$change->describe(
				array(
					'summary' => sprintf( 'Replaced "%s" with "%s" in %d items', mb_substr( $search, 0, 40 ), mb_substr( $replace, 0, 40 ), count( $plan ) ),
					'before'  => $search,
					'after'   => $replace . "\n\n" . implode( "\n", $report['pages'] ),
				)
			);
		}
		return $report + array( 'dry_run' => false );
	}

	/**
	 * How many times a text appears in the strings of an Elementor JSON document.
	 *
	 * @param string $json   Elementor data.
	 * @param string $search Text.
	 */
	private static function json_count( string $json, string $search ): int {
		if ( '' === $json ) {
			return 0;
		}
		$data = json_decode( $json, true );
		if ( ! is_array( $data ) ) {
			return 0;
		}
		$count = 0;
		array_walk_recursive(
			$data,
			static function ( $value ) use ( $search, &$count ): void {
				if ( is_string( $value ) ) {
					$count += substr_count( $value, $search );
				}
			}
		);
		return $count;
	}

	/**
	 * SEO titles and descriptions in bulk.
	 *
	 * @param array<string,mixed> $input  Input.
	 * @param Change|null         $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function seo_bulk( array $input, ?Change $change ) {
		$seo   = new \Pressley\Abilities\Seo_Tools();
		$dry   = ! array_key_exists( 'dry_run', $input ) || ! empty( $input['dry_run'] );
		$lines = array();
		$fail  = array();
		foreach ( (array) $input['rows'] as $row ) {
			$id      = (int) $row['id'];
			$current = $seo->get_seo( array( 'id' => $id ) );
			if ( is_wp_error( $current ) ) {
				$fail[] = sprintf( '#%d: %s', $id, $current->get_error_message() );
				continue;
			}
			foreach ( array( 'title', 'description' ) as $field ) {
				if ( array_key_exists( $field, $row ) ) {
					$lines[] = sprintf( '#%d %s — %s: "%s" → "%s"', $id, (string) ( $current['post_title'] ?? get_the_title( $id ) ), $field, (string) ( $current['seo'][ $field ] ?? '' ), (string) $row[ $field ] );
				}
			}
		}
		if ( $dry ) {
			if ( $change ) {
				$change->describe( array( 'nothing_changed' => true ) );
			}
			return array(
				'dry_run' => true,
				'changes' => $lines,
				'errors'  => $fail,
				'note'    => 'Nothing was changed. Show this to the person; if they agree, call again with dry_run false.',
			);
		}
		if ( $fail ) {
			return new WP_Error( 'pressley_pro_seo_rows', 'Some rows cannot be applied, so nothing was changed: ' . implode( '; ', $fail ), array( 'status' => 400 ) );
		}
		$fields = array();
		foreach ( (array) $input['rows'] as $row ) {
			$result = $seo->update_seo( array_intersect_key( $row, array_flip( array( 'id', 'title', 'description' ) ) ), $change );
			if ( $change ) {
				$fields = array_merge( $fields, (array) ( $change->description()['fields'] ?? array() ) );
			}
			if ( is_wp_error( $result ) ) {
				/* translators: not shown to people; returned to the assistant. */
				return new WP_Error( $result->get_error_code(), sprintf( 'Row #%d: %s Nothing was changed.', (int) $row['id'], $result->get_error_message() ), array( 'status' => 400 ) );
			}
		}
		if ( $change ) {
			$change->describe(
				array(
					'object_type'  => '',
					'object_id'    => '',
					'object_title' => '',
					'summary'      => sprintf( 'SEO updated for %d pages', count( (array) $input['rows'] ) ),
					'fields'       => array_values( array_unique( $fields ) ),
					'before'       => '',
					'after'        => implode( "\n", $lines ),
				)
			);
		}
		return array(
			'dry_run' => false,
			'changes' => $lines,
		);
	}

	/**
	 * Reads a page's menu.
	 *
	 * @param array<string,mixed> $input Input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function menu_get( array $input ) {
		$post = Guard::authorize_post( (int) $input['id'], 'read_post' );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		return array(
			'id'            => $post->ID,
			'title'         => get_the_title( $post ),
			'menu'          => Menu::get( $post->ID ),
			'has_shortcode' => has_shortcode( (string) $post->post_content, 'pressley_menu' ),
		);
	}

	/**
	 * Replaces a page's menu.
	 *
	 * @param array<string,mixed> $input  Input.
	 * @param Change|null         $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function menu_set( array $input, ?Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$old  = Menu::get( $post->ID );
		$new  = Menu::sanitize(
			array(
				'currency' => $input['currency'] ?? $old['currency'],
				'sections' => $input['sections'] ?? array(),
			)
		);
		$diff = Menu::diff( $old, $new );
		if ( ! $diff['lines'] && empty( $input['add_shortcode'] ) ) {
			if ( $change ) {
				$change->describe( array( 'nothing_changed' => true ) );
			}
			return array(
				'changed' => false,
				'note'    => 'The menu is already exactly like this. Nothing was changed.',
			);
		}
		$protected = $change ? $change->protect( 'meta', Snapshots::meta_id( $post->ID, Menu::META ) ) : true;
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		update_post_meta( $post->ID, Menu::META, $new );

		$shortcode_added = false;
		if ( ! empty( $input['add_shortcode'] ) && ! has_shortcode( (string) $post->post_content, 'pressley_menu' ) ) {
			$protected = $change ? $change->protect( 'post', $post->ID ) : true;
			if ( is_wp_error( $protected ) ) {
				return $protected;
			}
			$updated = wp_update_post(
				array(
					'ID'           => $post->ID,
					'post_content' => rtrim( (string) $post->post_content ) . "\n\n<!-- wp:shortcode -->\n[pressley_menu]\n<!-- /wp:shortcode -->",
				),
				true
			);
			if ( is_wp_error( $updated ) ) {
				return $updated;
			}
			$shortcode_added = true;
		}

		$summary = sprintf( '%d prices changed, %d added, %d removed', $diff['prices'], $diff['added'], $diff['removed'] );
		if ( $change ) {
			$change->describe(
				array(
					'object_type'  => 'post',
					'object_id'    => $post->ID,
					'object_title' => Guard::title( $post ),
					'summary'      => 'Menu updated: ' . $summary,
					'before'       => Menu::text( $old ),
					'after'        => Menu::text( $new ),
				)
			);
		}
		return array(
			'changed'         => true,
			'changes'         => $diff['lines'],
			'summary'         => $summary,
			'shortcode_added' => $shortcode_added,
			'view'            => get_permalink( $post ),
		);
	}

	/**
	 * Reads the opening hours.
	 *
	 * @return array<string,mixed>
	 */
	public function hours_get(): array {
		$hours = Hours::get();
		return array(
			'hours'      => $hours,
			'today'      => Hours::for_date( wp_date( 'Y-m-d' ) ),
			'timezone'   => wp_timezone_string(),
			'shortcodes' => array( '[pressley_hours]', '[pressley_open_now]', '[pressley_hours_notice]' ),
		);
	}

	/**
	 * Updates the opening hours.
	 *
	 * @param array<string,mixed> $input  Input.
	 * @param Change|null         $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function hours_set( array $input, ?Change $change ) {
		$old = Hours::get();
		$raw = $old;
		if ( isset( $input['weekly'] ) && is_array( $input['weekly'] ) ) {
			$raw['weekly'] = array_merge( $old['weekly'], $input['weekly'] );
		}
		if ( isset( $input['exceptions'] ) && is_array( $input['exceptions'] ) ) {
			$raw['exceptions'] = $input['exceptions'];
		}
		$new = Hours::sanitize( $raw );
		if ( Hours::text( $new ) === Hours::text( $old ) ) {
			if ( $change ) {
				$change->describe( array( 'nothing_changed' => true ) );
			}
			return array(
				'changed' => false,
				'note'    => 'The hours are already exactly like this. Nothing was changed. Times must be HH:MM and dates YYYY-MM-DD.',
			);
		}
		$protected = $change ? $change->protect( 'option', Hours::OPTION ) : true;
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		update_option( Hours::OPTION, $new, true );
		if ( $change ) {
			$change->describe(
				array(
					'object_type'  => 'option',
					'object_id'    => Hours::OPTION,
					'object_title' => 'Opening hours',
					'before'       => Hours::text( $old ),
					'after'        => Hours::text( $new ),
				)
			);
		}
		return array(
			'changed' => true,
			'hours'   => Hours::text( $new ),
			'note'    => 'Updated everywhere the hours are shown, and in the data search engines read.',
		);
	}

	/**
	 * Imports product prices.
	 *
	 * @param array<string,mixed> $input  Input.
	 * @param Change|null         $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function import_prices( array $input, ?Change $change ) {
		if ( ! function_exists( 'wc_get_product' ) ) {
			return new WP_Error( 'pressley_pro_no_store', 'WooCommerce is not active.', array( 'status' => 400 ) );
		}
		$dry       = ! array_key_exists( 'dry_run', $input ) || ! empty( $input['dry_run'] );
		$plan      = array();
		$not_found = array();
		$invalid   = array();
		foreach ( (array) $input['rows'] as $index => $row ) {
			$product = null;
			if ( ! empty( $row['id'] ) ) {
				$product = wc_get_product( (int) $row['id'] );
			} elseif ( ! empty( $row['sku'] ) ) {
				$id      = wc_get_product_id_by_sku( (string) $row['sku'] );
				$product = $id ? wc_get_product( $id ) : null;
			}
			if ( ! $product ) {
				$not_found[] = (string) ( $row['sku'] ?? $row['id'] ?? '#' . ( $index + 1 ) );
				continue;
			}
			$edits = array();
			foreach ( array( 'regular_price', 'sale_price' ) as $field ) {
				if ( ! array_key_exists( $field, $row ) ) {
					continue;
				}
				$value = trim( (string) $row[ $field ] );
				if ( '' !== $value && ! preg_match( '/^\d+(\.\d{1,4})?$/', $value ) ) {
					$invalid[] = sprintf( '%s: %s "%s"', $product->get_name(), $field, $value );
					continue 2;
				}
				$current = (string) ( 'regular_price' === $field ? $product->get_regular_price() : $product->get_sale_price() );
				if ( $current !== $value ) {
					$edits[ $field ] = array( $current, $value );
				}
			}
			if ( array_key_exists( 'stock_quantity', $row ) && $product->managing_stock() && (int) $product->get_stock_quantity() !== (int) $row['stock_quantity'] ) {
				$edits['stock_quantity'] = array( (string) $product->get_stock_quantity(), (string) (int) $row['stock_quantity'] );
			}
			if ( $edits ) {
				$plan[ $product->get_id() ] = array(
					'name'  => $product->get_name(),
					'edits' => $edits,
				);
			}
		}

		$lines = array();
		foreach ( $plan as $item ) {
			foreach ( $item['edits'] as $field => $pair ) {
				$lines[] = sprintf( '%s — %s: %s → %s', $item['name'], $field, '' === $pair[0] ? '∅' : $pair[0], '' === $pair[1] ? '∅' : $pair[1] );
			}
		}
		$report = array(
			'products_changing' => count( $plan ),
			'changes'           => array_slice( $lines, 0, 200 ),
			'not_found'         => $not_found,
			'invalid'           => $invalid,
		);
		if ( $dry ) {
			$report['dry_run'] = true;
			$report['note']    = 'Nothing was changed. Show this to the person; if they agree, call again with dry_run false.';
			if ( $change ) {
				// A dry run changes nothing: tell the recorder there is nothing to log.
				$change->describe( array( 'nothing_changed' => true ) );
			}
			return $report;
		}
		if ( ! $plan ) {
			if ( $change ) {
				$change->describe( array( 'nothing_changed' => true ) );
			}
			return $report + array( 'note' => 'Nothing to change.' );
		}
		foreach ( $plan as $id => $item ) {
			$protected = $change ? $change->protect( 'product', $id ) : true;
			if ( is_wp_error( $protected ) ) {
				return $protected;
			}
			$product = wc_get_product( $id );
			foreach ( $item['edits'] as $field => $pair ) {
				if ( 'regular_price' === $field ) {
					$product->set_regular_price( $pair[1] );
				} elseif ( 'sale_price' === $field ) {
					$product->set_sale_price( $pair[1] );
				} else {
					$product->set_stock_quantity( (int) $pair[1] );
				}
			}
			$product->save();
		}
		if ( $change ) {
			$change->describe(
				array(
					'summary' => sprintf( 'Prices imported: %d products', count( $plan ) ),
					'before'  => implode(
						"\n",
						array_map(
							static function ( array $item ): string {
								return $item['name'] . ': ' . implode( ', ', array_map( 'strval', array_column( $item['edits'], 0 ) ) );
							},
							$plan
						)
					),
					'after'   => implode( "\n", $lines ),
				)
			);
		}
		return $report + array( 'dry_run' => false );
	}
}
