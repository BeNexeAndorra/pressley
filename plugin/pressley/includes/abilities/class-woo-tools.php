<?php
/**
 * WooCommerce: products, prices and stock. Orders are read-only.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Html_Guard;
use Pressley\Settings;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * products-list, product-get, product-update and orders-list.
 *
 * Everything goes through WooCommerce's own data API, so prices, stock and
 * lookup tables stay consistent. Orders never include customer details.
 */
final class Woo_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'products-list',
				'label'       => 'List products',
				'description' => 'Lists shop products with price, stock and status.',
				'area'        => 'store',
				'write'       => false,
				'input'       => array(
					'search'       => self::string( 'Only products whose name or SKU contains this.' ),
					'stock_status' => self::string( 'Only this stock status.', array( 'instock', 'outofstock', 'onbackorder' ) ),
					'page'         => self::integer( 'Page of results.' ),
					'per_page'     => self::integer( 'Items per page (max 50).' ),
				),
				'callback'    => array( $this, 'list_products' ),
			),
			array(
				'name'        => 'product-get',
				'label'       => 'Read a product',
				'description' => 'One product with its descriptions and, for variable products, its variations (each has its own ID, price and stock).',
				'area'        => 'store',
				'write'       => false,
				'input'       => array(
					'id' => self::integer( 'Product ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'get_product' ),
			),
			array(
				'name'        => 'product-update',
				'label'       => 'Update a product',
				'description' => 'Changes the name, prices, stock, status or descriptions of a product or of one variation (use the variation ID). Prices are plain numbers in the shop currency, as text, e.g. "16" or "16.50"; pass "" to remove a sale price.',
				'area'        => 'store',
				'write'       => true,
				'input'       => array(
					'id'                => self::integer( 'Product or variation ID.' ),
					'name'              => self::string( 'New name.' ),
					'regular_price'     => self::string( 'New regular price.' ),
					'sale_price'        => self::string( 'New sale price, or "" for none.' ),
					'stock_quantity'    => array(
						'type'        => 'integer',
						'description' => 'New stock quantity (turns stock management on).',
					),
					'stock_status'      => self::string( 'New stock status.', array( 'instock', 'outofstock', 'onbackorder' ) ),
					'status'            => self::string( 'New status.', array( 'publish', 'draft', 'private' ) ),
					'description'       => self::string( 'New long description.' ),
					'short_description' => self::string( 'New short description.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'update_product' ),
			),
			array(
				'name'        => 'orders-list',
				'label'       => 'List recent orders',
				'description' => 'Recent shop orders: number, date, status, total and items. Read-only, and without customer names, addresses or contact details.',
				'area'        => 'store',
				'write'       => false,
				'input'       => array(
					'status'   => self::string( 'Only this status, e.g. processing, completed, on-hold.' ),
					'per_page' => self::integer( 'Number of orders (max 50).' ),
				),
				'callback'    => array( $this, 'list_orders' ),
			),
		);
	}

	/**
	 * Lists products.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>
	 */
	public function list_products( array $input ): array {
		$args = array(
			'limit'    => self::per_page( $input ),
			'page'     => max( 1, (int) ( $input['page'] ?? 1 ) ),
			'paginate' => true,
			'orderby'  => 'modified',
			'order'    => 'DESC',
			'status'   => array( 'publish', 'draft', 'private', 'pending' ),
		);
		if ( ! empty( $input['search'] ) ) {
			$args['s'] = sanitize_text_field( (string) $input['search'] );
		}
		if ( ! empty( $input['stock_status'] ) ) {
			$args['stock_status'] = (string) $input['stock_status'];
		}
		$result = wc_get_products( $args );
		return array(
			'items'    => array_map( array( __CLASS__, 'summarize' ), $result->products ),
			'total'    => (int) $result->total,
			'currency' => get_woocommerce_currency(),
		);
	}

	/**
	 * Reads a product.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>|WP_Error
	 */
	public function get_product( array $input ) {
		$product = wc_get_product( (int) $input['id'] );
		if ( ! $product ) {
			return new WP_Error( 'pressley_not_found', 'There is no product with that ID.', array( 'status' => 404 ) );
		}
		$item                      = self::summarize( $product );
		$item['description']       = $product->get_description( 'edit' );
		$item['short_description'] = $product->get_short_description( 'edit' );
		$item['currency']          = get_woocommerce_currency();
		if ( $product->is_type( 'variable' ) ) {
			$item['variations'] = array();
			foreach ( array_slice( $product->get_children(), 0, 100 ) as $child_id ) {
				$variation = wc_get_product( $child_id );
				if ( $variation ) {
					$summary               = self::summarize( $variation );
					$summary['attributes'] = $variation->get_attributes();
					$item['variations'][]  = $summary;
				}
			}
		}
		return $item;
	}

	/**
	 * Updates a product.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update_product( array $input, Change $change ) {
		$product = wc_get_product( (int) $input['id'] );
		if ( ! $product ) {
			return new WP_Error( 'pressley_not_found', 'There is no product with that ID.', array( 'status' => 404 ) );
		}
		$id        = $product->get_id();
		$parent_id = $product->get_parent_id();
		if ( Settings::is_locked( $id ) || ( $parent_id && Settings::is_locked( $parent_id ) ) ) {
			return new WP_Error( 'pressley_page_locked', __( 'This product is locked: the assistant can never modify it.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		if ( ! current_user_can( 'edit_post', $parent_id ? $parent_id : $id ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change this product.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}

		if ( $product->is_type( 'variable' ) && ( isset( $input['regular_price'] ) || isset( $input['sale_price'] ) ) ) {
			return new WP_Error( 'pressley_variable_price', 'This is a variable product: its prices belong to its variations. Read it with pressley/product-get and change the price of each variation by its own ID.', array( 'status' => 400 ) );
		}

		$props = array();
		foreach ( array( 'regular_price', 'sale_price' ) as $price ) {
			if ( isset( $input[ $price ] ) ) {
				$value = trim( (string) $input[ $price ] );
				if ( '' !== $value && ( ! is_numeric( $value ) || (float) $value < 0 ) ) {
					return new WP_Error( 'pressley_bad_price', sprintf( '%s must be a plain non-negative number such as "16" or "16.50".', $price ), array( 'status' => 400 ) );
				}
				$props[ $price ] = '' === $value ? '' : wc_format_decimal( $value );
			}
		}
		$regular = $props['regular_price'] ?? (string) $product->get_regular_price( 'edit' );
		$sale    = $props['sale_price'] ?? (string) $product->get_sale_price( 'edit' );
		if ( '' !== $sale && ( '' === $regular || (float) $sale >= (float) $regular ) && ( isset( $props['sale_price'] ) || isset( $props['regular_price'] ) ) ) {
			return new WP_Error( 'pressley_bad_price', sprintf( 'The sale price (%1$s) must be lower than the regular price (%2$s). Change both, or pass "" as sale_price to remove the sale.', $sale, '' === $regular ? 'none' : $regular ), array( 'status' => 400 ) );
		}
		if ( isset( $input['name'] ) ) {
			$props['name'] = sanitize_text_field( (string) $input['name'] );
		}
		if ( isset( $input['stock_quantity'] ) ) {
			$props['manage_stock']   = true;
			$props['stock_quantity'] = (int) $input['stock_quantity'];
		}
		if ( isset( $input['stock_status'] ) ) {
			$props['stock_status'] = (string) $input['stock_status'];
		}
		if ( isset( $input['status'] ) ) {
			$props['status'] = (string) $input['status'];
		}
		foreach ( array( 'description', 'short_description' ) as $text ) {
			if ( isset( $input[ $text ] ) ) {
				$getter = 'get_' . $text;
				$valid  = Html_Guard::validate_change( (string) $product->$getter( 'edit' ), (string) $input[ $text ] );
				if ( is_wp_error( $valid ) ) {
					return $valid;
				}
				$props[ $text ] = (string) $input[ $text ];
			}
		}
		if ( ! $props ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give at least one value to change.', array( 'status' => 400 ) );
		}

		$protected = $change->protect( 'product', $id );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}

		$before = array();
		$after  = array();
		foreach ( $props as $prop => $value ) {
			$getter = 'get_' . $prop;
			$setter = 'set_' . $prop;
			if ( in_array( $prop, array( 'description', 'short_description', 'manage_stock' ), true ) ) {
				$product->$setter( $value );
				continue;
			}
			$before[] = self::label( $prop, $product->$getter( 'edit' ) );
			$product->$setter( $value );
			$after[]  = self::label( $prop, $value );
		}
		Html_Guard::without_kses( static fn() => $product->save() );

		// WooCommerce works the stock status out from the stock when it manages
		// it, so a stock change can also change the status (a product sold out
		// by hand becomes "in stock"). Undo and Apply again must put it back too.
		$fields = array_keys( $props );
		if ( isset( $props['manage_stock'] ) || isset( $props['stock_quantity'] ) ) {
			$fields[] = 'stock_status';
		}

		$change->describe(
			array(
				'object_type'  => 'product',
				'object_id'    => $id,
				'object_title' => $product->get_name(),
				'before'       => implode( ' · ', $before ),
				'after'        => implode( ' · ', $after ),
				'fields'       => array_values( array_unique( $fields ) ),
			)
		);
		return self::summarize( wc_get_product( $id ) );
	}

	/**
	 * Lists recent orders without personal data.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>
	 */
	public function list_orders( array $input ): array {
		$args = array(
			'limit'   => self::per_page( $input, 10 ),
			'orderby' => 'date',
			'order'   => 'DESC',
			'type'    => 'shop_order',
		);
		if ( ! empty( $input['status'] ) ) {
			$args['status'] = sanitize_key( (string) $input['status'] );
		}
		$orders = array();
		foreach ( wc_get_orders( $args ) as $order ) {
			$items = array();
			foreach ( $order->get_items() as $item ) {
				$items[] = array(
					'name'     => $item->get_name(),
					'quantity' => (int) $item->get_quantity(),
				);
			}
			$created  = $order->get_date_created();
			$orders[] = array(
				'number'   => $order->get_order_number(),
				'date'     => $created ? $created->date( 'c' ) : '',
				'status'   => $order->get_status(),
				'total'    => $order->get_total(),
				'currency' => $order->get_currency(),
				'items'    => $items,
			);
		}
		return array(
			'orders' => $orders,
			'note'   => 'Customer details are never included.',
		);
	}

	/**
	 * Short description of a product.
	 *
	 * @param \WC_Product $product Product.
	 * @return array<string,mixed>
	 */
	private static function summarize( $product ): array {
		return array(
			'id'             => $product->get_id(),
			'name'           => $product->get_name(),
			'type'           => $product->get_type(),
			'status'         => $product->get_status(),
			'sku'            => $product->get_sku(),
			'regular_price'  => $product->get_regular_price( 'edit' ),
			'sale_price'     => $product->get_sale_price( 'edit' ),
			// What a customer pays now; for a variable product, the lowest variation price.
			'price'          => (string) $product->get_price(),
			'stock_status'   => $product->get_stock_status(),
			'stock_quantity' => $product->get_stock_quantity(),
			'link'           => $product->get_permalink(),
			'locked'         => Settings::is_locked( $product->get_id() ),
		);
	}

	/**
	 * "Price: 16" style label for the change log.
	 *
	 * @param string $prop  Property name.
	 * @param mixed  $value Value.
	 */
	private static function label( string $prop, $value ): string {
		$names = array(
			'name'           => __( 'Name', 'benexe-pressley' ),
			'regular_price'  => __( 'Price', 'benexe-pressley' ),
			'sale_price'     => __( 'Sale price', 'benexe-pressley' ),
			'stock_quantity' => __( 'Stock', 'benexe-pressley' ),
			'stock_status'   => __( 'Stock status', 'benexe-pressley' ),
			'status'         => __( 'Status', 'benexe-pressley' ),
		);
		$text  = ( null === $value || '' === $value ) ? '—' : (string) $value;
		return ( $names[ $prop ] ?? $prop ) . ': ' . $text;
	}
}
