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
		return $tools;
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
