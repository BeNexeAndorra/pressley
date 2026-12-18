<?php
/**
 * Copies taken before every write.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Captures the state of a post, product or option, stores it, and puts it
 * back. A snapshot belongs to one change and expires after the retention
 * period (30 days by default).
 */
final class Snapshots {

	/**
	 * Post fields that are captured and restored.
	 */
	private const POST_FIELDS = array( 'post_title', 'post_content', 'post_excerpt', 'post_status', 'post_name', 'post_parent', 'menu_order', 'comment_status' );

	/**
	 * Post meta captured with a post.
	 */
	private const META_KEYS = array(
		'_elementor_data',
		'_elementor_page_settings',
		'_elementor_edit_mode',
		'_elementor_template_type',
		'_elementor_version',
		'_wp_page_template',
		'_thumbnail_id',
		'_wp_attachment_image_alt',
		'_menu_item_type',
		'_menu_item_menu_item_parent',
		'_menu_item_object_id',
		'_menu_item_object',
		'_menu_item_target',
		'_menu_item_classes',
		'_menu_item_xfn',
		'_menu_item_url',
	);

	/**
	 * Product properties captured with a WooCommerce product.
	 */
	private const PRODUCT_PROPS = array( 'name', 'status', 'description', 'short_description', 'regular_price', 'sale_price', 'manage_stock', 'stock_quantity', 'stock_status', 'sku', 'catalog_visibility', 'featured' );

	/**
	 * True while a snapshot is being put back, so the data-layer hooks do not
	 * record the restore as a new change.
	 *
	 * @var bool
	 */
	public static bool $restoring = false;

	/**
	 * Meta keys captured with posts.
	 *
	 * @return string[]
	 */
	public static function meta_keys(): array {
		/**
		 * Filters the post meta keys included in a snapshot.
		 *
		 * @param string[] $keys Meta keys.
		 */
		return array_values( array_unique( (array) apply_filters( 'pressley_snapshot_meta_keys', self::META_KEYS ) ) );
	}

	/**
	 * Captures the current state of an object.
	 *
	 * @param string $type      "post", "product" or "option".
	 * @param string $object_id Post/product ID or option name.
	 * @return array<string,mixed>|WP_Error
	 */
	public static function capture( string $type, string $object_id ) {
		switch ( $type ) {
			case 'post':
				return self::capture_post( (int) $object_id );
			case 'product':
				return self::capture_product( (int) $object_id );
			case 'option':
				return self::capture_option( $object_id );
			case 'meta':
				return self::capture_meta( $object_id );
		}
		return new WP_Error( 'pressley_snapshot_type', __( 'This kind of item cannot be copied.', 'benexe-pressley' ), array( 'status' => 500 ) );
	}

	/**
	 * Stores a snapshot.
	 *
	 * @param int                 $change_id Change it belongs to.
	 * @param string              $kind      "before" or "after".
	 * @param string              $type      Object type.
	 * @param string              $object_id Object ID or name.
	 * @param array<string,mixed> $payload   Captured state.
	 * @return int|WP_Error Snapshot ID.
	 */
	public static function store( int $change_id, string $kind, string $type, string $object_id, array $payload ) {
		global $wpdb;
		$json = wp_json_encode( $payload );
		if ( false === $json ) {
			return new WP_Error( 'pressley_snapshot_failed', __( 'A copy could not be saved, so nothing was changed.', 'benexe-pressley' ), array( 'status' => 500 ) );
		}
		$days = Settings::retention_days();
		$ok   = $wpdb->insert( // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- custom table.
			Installer::tables()['snapshots'],
			array(
				'change_id'   => $change_id,
				'kind'        => $kind,
				'object_type' => $type,
				'object_id'   => $object_id,
				'payload'     => $json,
				'created_gmt' => gmdate( 'Y-m-d H:i:s' ),
				'expires_gmt' => gmdate( 'Y-m-d H:i:s', time() + $days * DAY_IN_SECONDS ),
			),
			array( '%d', '%s', '%s', '%s', '%s', '%s', '%s' )
		);
		if ( ! $ok ) {
			return new WP_Error( 'pressley_snapshot_failed', __( 'A copy could not be saved, so nothing was changed.', 'benexe-pressley' ), array( 'status' => 500 ) );
		}
		return (int) $wpdb->insert_id;
	}

	/**
	 * Snapshots of one change, oldest first.
	 *
	 * @param int    $change_id Change ID.
	 * @param string $kind      "before" or "after".
	 * @return array<int,array{id:int,object_type:string,object_id:string,payload:array<string,mixed>}>
	 */
	public static function for_change( int $change_id, string $kind = 'before' ): array {
		global $wpdb;
		$table = Installer::tables()['snapshots'];
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		$rows = $wpdb->get_results( $wpdb->prepare( 'SELECT id, object_type, object_id, payload FROM %i WHERE change_id = %d AND kind = %s ORDER BY id ASC', $table, $change_id, $kind ), ARRAY_A );
		$out  = array();
		foreach ( (array) $rows as $row ) {
			$payload = json_decode( (string) $row['payload'], true );
			if ( is_array( $payload ) ) {
				$out[] = array(
					'id'          => (int) $row['id'],
					'object_type' => (string) $row['object_type'],
					'object_id'   => (string) $row['object_id'],
					'payload'     => $payload,
				);
			}
		}
		return $out;
	}

	/**
	 * Deletes the snapshots of a change.
	 *
	 * @param int         $change_id Change ID.
	 * @param string|null $kind      Only this kind, or all when null.
	 */
	public static function delete_for_change( int $change_id, ?string $kind = null ): void {
		global $wpdb;
		$where = array( 'change_id' => $change_id );
		if ( null !== $kind ) {
			$where['kind'] = $kind;
		}
		$wpdb->delete( Installer::tables()['snapshots'], $where ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- custom table.
	}

	/**
	 * Removes expired snapshots. Runs daily.
	 *
	 * @return int Number of snapshots removed.
	 */
	public static function prune(): int {
		global $wpdb;
		$table = Installer::tables()['snapshots'];
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		return (int) $wpdb->query( $wpdb->prepare( 'DELETE FROM %i WHERE expires_gmt < %s', $table, gmdate( 'Y-m-d H:i:s' ) ) );
	}

	/**
	 * Puts a captured state back.
	 *
	 * @param string              $type      Object type.
	 * @param string              $object_id Object ID or name.
	 * @param array<string,mixed> $payload   Captured state.
	 * @param string[]|null       $fields    Only these fields ("post_content", "meta:_key", "terms:category", product props), or everything when null.
	 * @return true|WP_Error
	 */
	public static function restore( string $type, string $object_id, array $payload, ?array $fields = null ) {
		$was             = self::$restoring;
		self::$restoring = true;
		try {
			switch ( $type ) {
				case 'post':
					return self::restore_post( (int) $object_id, $payload, $fields );
				case 'product':
					return self::restore_product( (int) $object_id, $payload, $fields );
				case 'option':
					return self::restore_option( $object_id, $payload );
				case 'meta':
					return self::restore_meta( $object_id, $payload );
			}
			return new WP_Error( 'pressley_snapshot_type', __( 'This kind of item cannot be restored.', 'benexe-pressley' ), array( 'status' => 500 ) );
		} finally {
			self::$restoring = $was;
		}
	}

	/**
	 * Captures a post with its meta and terms.
	 *
	 * @param int $post_id Post ID.
	 * @return array<string,mixed>|WP_Error
	 */
	private static function capture_post( int $post_id ) {
		$post = get_post( $post_id );
		if ( ! $post ) {
			return new WP_Error( 'pressley_not_found', __( 'That item does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		$fields = array();
		foreach ( self::POST_FIELDS as $field ) {
			$fields[ $field ] = $post->$field;
		}
		$meta = array();
		foreach ( self::meta_keys() as $key ) {
			if ( metadata_exists( 'post', $post_id, $key ) ) {
				$meta[ $key ] = get_post_meta( $post_id, $key, false );
			}
		}
		$terms = array();
		foreach ( get_object_taxonomies( $post->post_type ) as $taxonomy ) {
			$ids = wp_get_object_terms( $post_id, $taxonomy, array( 'fields' => 'ids' ) );
			if ( ! is_wp_error( $ids ) ) {
				$terms[ $taxonomy ] = array_map( 'intval', $ids );
			}
		}
		return array(
			'post_type' => $post->post_type,
			'fields'    => $fields,
			'meta'      => $meta,
			'terms'     => $terms,
		);
	}

	/**
	 * Restores a post.
	 *
	 * @param int                 $post_id Post ID.
	 * @param array<string,mixed> $payload Captured state.
	 * @param string[]|null       $only    Field filter.
	 * @return true|WP_Error
	 */
	private static function restore_post( int $post_id, array $payload, ?array $only ) {
		$post = get_post( $post_id );
		if ( ! $post ) {
			return new WP_Error( 'pressley_gone', __( 'This item was deleted permanently and cannot be restored from here.', 'benexe-pressley' ), array( 'status' => 410 ) );
		}
		$wanted = static function ( string $field ) use ( $only ): bool {
			return null === $only || in_array( $field, $only, true );
		};

		$fields = (array) ( $payload['fields'] ?? array() );
		if ( 'trash' === $post->post_status && isset( $fields['post_status'] ) && 'trash' !== $fields['post_status'] && $wanted( 'post_status' ) ) {
			wp_untrash_post( $post_id );
		}

		$data = array();
		foreach ( self::POST_FIELDS as $field ) {
			if ( array_key_exists( $field, $fields ) && $wanted( $field ) ) {
				$data[ $field ] = $fields[ $field ];
			}
		}
		if ( $data ) {
			$data['ID'] = $post_id;
			$result     = Html_Guard::without_kses(
				static function () use ( $data ) {
					return wp_update_post( wp_slash( $data ), true );
				}
			);
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}

		$meta = (array) ( $payload['meta'] ?? array() );
		foreach ( self::meta_keys() as $key ) {
			if ( ! $wanted( 'meta:' . $key ) ) {
				continue;
			}
			delete_post_meta( $post_id, $key );
			foreach ( (array) ( $meta[ $key ] ?? array() ) as $value ) {
				add_post_meta( $post_id, $key, wp_slash( $value ) );
			}
		}

		foreach ( (array) ( $payload['terms'] ?? array() ) as $taxonomy => $ids ) {
			if ( $wanted( 'terms:' . $taxonomy ) && taxonomy_exists( $taxonomy ) ) {
				wp_set_object_terms( $post_id, array_map( 'intval', (array) $ids ), $taxonomy );
			}
		}

		clean_post_cache( $post_id );
		/**
		 * Fires after a post was restored from a snapshot.
		 *
		 * @param int                 $post_id Post ID.
		 * @param array<string,mixed> $payload Restored state.
		 */
		do_action( 'pressley_post_restored', $post_id, $payload );
		return true;
	}

	/**
	 * Captures a WooCommerce product through its data API.
	 *
	 * @param int $product_id Product or variation ID.
	 * @return array<string,mixed>|WP_Error
	 */
	private static function capture_product( int $product_id ) {
		$product = function_exists( 'wc_get_product' ) ? wc_get_product( $product_id ) : null;
		if ( ! $product ) {
			return new WP_Error( 'pressley_not_found', __( 'That product does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		$props = array();
		foreach ( self::PRODUCT_PROPS as $prop ) {
			$getter = 'get_' . $prop;
			if ( is_callable( array( $product, $getter ) ) ) {
				$props[ $prop ] = $product->$getter( 'edit' );
			}
		}
		return array( 'props' => $props );
	}

	/**
	 * Restores a WooCommerce product.
	 *
	 * @param int                 $product_id Product ID.
	 * @param array<string,mixed> $payload    Captured state.
	 * @param string[]|null       $only       Property filter.
	 * @return true|WP_Error
	 */
	private static function restore_product( int $product_id, array $payload, ?array $only ) {
		$product = function_exists( 'wc_get_product' ) ? wc_get_product( $product_id ) : null;
		if ( ! $product ) {
			return new WP_Error( 'pressley_gone', __( 'This product no longer exists and cannot be restored from here.', 'benexe-pressley' ), array( 'status' => 410 ) );
		}
		foreach ( (array) ( $payload['props'] ?? array() ) as $prop => $value ) {
			$setter = 'set_' . $prop;
			if ( ( null === $only || in_array( $prop, $only, true ) ) && is_callable( array( $product, $setter ) ) ) {
				$product->$setter( $value );
			}
		}
		$product->save();
		return true;
	}

	/**
	 * Captures an option. Only values that survive a JSON round trip are
	 * accepted; anything else cannot be restored faithfully, so the write that
	 * needed this copy is refused.
	 *
	 * @param string $name Option name.
	 * @return array<string,mixed>|WP_Error
	 */
	private static function capture_option( string $name ) {
		$missing = new \stdClass();
		$value   = get_option( $name, $missing );
		if ( $missing === $value ) {
			return array( 'exists' => false );
		}
		$json = wp_json_encode( $value );
		// phpcs:ignore Universal.Operators.StrictComparisons.LooseNotEqual -- value equality is what matters after decoding.
		if ( false === $json || json_decode( $json, true ) != $value ) {
			return new WP_Error( 'pressley_snapshot_failed', __( 'This setting cannot be copied safely, so it was not changed.', 'benexe-pressley' ), array( 'status' => 500 ) );
		}
		return array(
			'exists' => true,
			'value'  => $value,
		);
	}

	/**
	 * ID of a single post meta entry, for protect( 'meta', … ).
	 *
	 * @param int    $post_id  Post ID.
	 * @param string $meta_key Meta key.
	 */
	public static function meta_id( int $post_id, string $meta_key ): string {
		return $post_id . ':' . $meta_key;
	}

	/**
	 * Splits a meta snapshot ID ("123:_yoast_wpseo_title").
	 *
	 * @param string $object_id Meta snapshot ID.
	 * @return array{0:int,1:string}|null
	 */
	private static function parse_meta_id( string $object_id ): ?array {
		if ( ! preg_match( '/^(\d+):(.+)$/s', $object_id, $parts ) || '' === $parts[2] ) {
			return null;
		}
		return array( (int) $parts[1], $parts[2] );
	}

	/**
	 * Captures every value of one post meta key (SEO fields, custom fields).
	 * Like options, values must survive a JSON round trip to be restorable.
	 *
	 * @param string $object_id "post_id:meta_key".
	 * @return array<string,mixed>|WP_Error
	 */
	private static function capture_meta( string $object_id ) {
		$parsed = self::parse_meta_id( $object_id );
		if ( ! $parsed || ! get_post( $parsed[0] ) ) {
			return new WP_Error( 'pressley_not_found', __( 'That item does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		$values = get_post_meta( $parsed[0], $parsed[1], false );
		$json   = wp_json_encode( $values );
		// phpcs:ignore Universal.Operators.StrictComparisons.LooseNotEqual -- value equality is what matters after decoding.
		if ( false === $json || json_decode( $json, true ) != $values ) {
			return new WP_Error( 'pressley_snapshot_failed', __( 'This field cannot be copied safely, so it was not changed.', 'benexe-pressley' ), array( 'status' => 500 ) );
		}
		return array(
			'exists' => metadata_exists( 'post', $parsed[0], $parsed[1] ),
			'values' => $values,
		);
	}

	/**
	 * Restores every value of one post meta key.
	 *
	 * @param string              $object_id "post_id:meta_key".
	 * @param array<string,mixed> $payload   Captured state.
	 * @return true|WP_Error
	 */
	private static function restore_meta( string $object_id, array $payload ) {
		$parsed = self::parse_meta_id( $object_id );
		if ( ! $parsed || ! get_post( $parsed[0] ) ) {
			return new WP_Error( 'pressley_gone', __( 'This item was deleted permanently and cannot be restored from here.', 'benexe-pressley' ), array( 'status' => 410 ) );
		}
		delete_post_meta( $parsed[0], $parsed[1] );
		if ( ! empty( $payload['exists'] ) ) {
			foreach ( (array) ( $payload['values'] ?? array() ) as $value ) {
				add_post_meta( $parsed[0], $parsed[1], wp_slash( $value ) );
			}
		}
		clean_post_cache( $parsed[0] );
		return true;
	}

	/**
	 * Restores an option.
	 *
	 * @param string              $name    Option name.
	 * @param array<string,mixed> $payload Captured state.
	 * @return true
	 */
	private static function restore_option( string $name, array $payload ) {
		if ( empty( $payload['exists'] ) ) {
			delete_option( $name );
		} else {
			update_option( $name, $payload['value'] );
		}
		return true;
	}
}
