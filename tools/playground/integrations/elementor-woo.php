<?php
/**
 * Demo data for the Elementor and WooCommerce tools (integrations blueprint).
 *
 * Creates, once:
 *   - "Elementor menu": a classic Elementor page (container + heading, text
 *     editor and button widgets);
 *   - "Wine cellar": an Elementor page made of atomic (V4) elements;
 *   - "Gift voucher 50 €": a simple product, price 50, managed stock 20;
 *   - "Tasting box": a simple product sold out by hand (stock not managed);
 *   - "Menu of the day": a variable product with two variations;
 *   - one order from a fake customer;
 *   - a test-only mu-plugin with an administrator route that reports
 *     Elementor's "last editor" record of a page.
 *
 * Runs after seed.php in every Playground that uses the integrations
 * blueprint, next to other seed files: it is idempotent, never fatal, and
 * does nothing when Elementor or WooCommerce is missing. Not shipped with the
 * plugin.
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

if ( ! get_option( 'pressley_seed_elementor_woo' ) ) {
	$pressley_ew_log = static function ( string $message ): void {
		if ( defined( 'WP_DEBUG_LOG' ) && WP_DEBUG_LOG ) {
			error_log( 'Pressley seed (elementor-woo): ' . $message ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- development seed.
		}
	};

	$pressley_ew_previous_user = get_current_user_id();
	wp_set_current_user( 1 );

	// Elementor pages.
	if ( defined( 'ELEMENTOR_VERSION' ) ) {
		try {
			$pressley_ew_page = static function ( string $title, array $elements ): int {
				$existing = get_posts(
					array(
						'post_type'      => 'page',
						'title'          => $title,
						'post_status'    => 'any',
						'posts_per_page' => 1,
						'fields'         => 'ids',
					)
				);
				if ( $existing ) {
					return (int) $existing[0];
				}
				$id = wp_insert_post(
					array(
						'post_type'   => 'page',
						'post_title'  => $title,
						'post_status' => 'publish',
					),
					true
				);
				if ( is_wp_error( $id ) ) {
					return 0;
				}
				update_post_meta( $id, '_elementor_edit_mode', 'builder' );
				update_post_meta( $id, '_elementor_template_type', 'wp-page' );
				update_post_meta( $id, '_elementor_version', ELEMENTOR_VERSION );
				update_post_meta( $id, '_elementor_data', wp_slash( (string) wp_json_encode( $elements ) ) );
				if ( class_exists( '\Elementor\Plugin' ) && isset( \Elementor\Plugin::$instance->db ) ) {
					\Elementor\Plugin::$instance->db->save_plain_text( $id );
				}
				return (int) $id;
			};

			$pressley_ew_page(
				'Elementor menu',
				array(
					array(
						'id'       => 'c0a1b2c',
						'elType'   => 'container',
						'isInner'  => false,
						'settings' => array(
							'content_width'  => 'boxed',
							'flex_direction' => 'column',
						),
						'elements' => array(
							array(
								'id'         => 'e1a2d3f',
								'elType'     => 'widget',
								'widgetType' => 'heading',
								'settings'   => array(
									'title'       => 'Our menu',
									'header_size' => 'h2',
									'align'       => 'center',
									// Written by the owner: the @import must not block later edits of this CSS.
									'custom_css'  => "@import url(https://fonts.googleapis.com/css2?family=Lora);\nselector h2 { color: #7a1f1f; }",
								),
								'elements'   => array(),
							),
							array(
								'id'         => 'e4b5c6d',
								'elType'     => 'widget',
								'widgetType' => 'text-editor',
								'settings'   => array(
									'editor' => '<p>Lunch menu: 15 €</p><p>Tasting menu: 42 €</p>',
								),
								'elements'   => array(),
							),
							array(
								'id'         => 'e7f8a9b',
								'elType'     => 'widget',
								'widgetType' => 'button',
								'settings'   => array(
									'text'  => 'Book a table',
									'link'  => array(
										'url'               => 'https://elroure.example/book',
										'is_external'       => '',
										'nofollow'          => '',
										'custom_attributes' => '',
									),
									'align' => 'center',
								),
								'elements'   => array(),
							),
						),
					),
				)
			);

			// Atomic (V4) elements: every setting is a {"$$type", "value"} pair.
			$pressley_ew_atomic = static function ( string $id, string $type, array $settings ): array {
				return array(
					'id'              => $id,
					'elType'          => 'widget',
					'widgetType'      => $type,
					'settings'        => $settings,
					'elements'        => array(),
					'styles'          => array(),
					'editor_settings' => array(),
					'version'         => '0.4',
				);
			};
			$pressley_ew_page(
				'Wine cellar',
				array(
					array(
						'id'              => 'f1e2a3b',
						'elType'          => 'e-flexbox',
						'isInner'         => false,
						'settings'        => array(),
						'styles'          => array(),
						'editor_settings' => array(),
						'version'         => '0.4',
						'elements'        => array(
							$pressley_ew_atomic(
								'a1b2c3d',
								'e-heading',
								array(
									'title' => array(
										'$$type' => 'escaped-html',
										'value'  => 'Wine cellar',
									),
								)
							),
							$pressley_ew_atomic(
								'a4b5c6d',
								'e-paragraph',
								array(
									'paragraph' => array(
										'$$type' => 'escaped-html',
										'value'  => 'House red: 18 € a bottle',
									),
								)
							),
							$pressley_ew_atomic(
								'a7b8c9d',
								'e-button',
								array(
									'text' => array(
										'$$type' => 'escaped-html',
										'value'  => 'See the cellar',
									),
									'link' => array(
										'$$type' => 'link',
										'value'  => array(
											'destination'   => array(
												'$$type' => 'url',
												'value'  => 'https://elroure.example/cellar',
											),
											'isTargetBlank' => array(
												'$$type' => 'boolean',
												'value'  => false,
											),
										),
									),
								)
							),
						),
					),
				)
			);
		} catch ( \Throwable $error ) {
			$pressley_ew_log( 'Elementor pages: ' . $error->getMessage() );
		}

		// Test helper: lets an administrator read whom Elementor trusts as the
		// last editor of a page (the meta is protected, so REST hides it).
		try {
			if ( defined( 'WPMU_PLUGIN_DIR' ) && wp_mkdir_p( WPMU_PLUGIN_DIR ) && ! file_exists( WPMU_PLUGIN_DIR . '/pressley-elementor-e2e.php' ) ) {
				$pressley_ew_helper = <<<'PHP'
<?php
// Pressley e2e helper (tools/playground/integrations/elementor-woo.php). Never shipped.
add_action(
	'rest_api_init',
	static function () {
		register_rest_route(
			'pressley-e2e/v1',
			'/elementor-trust/(?P<id>\d+)',
			array(
				'methods'             => 'GET',
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( $request ) {
					$id     = (int) $request['id'];
					$exists = metadata_exists( 'post', $id, '_elementor_data_last_editor' );
					$user   = $exists ? get_userdata( (int) get_post_meta( $id, '_elementor_data_last_editor', true ) ) : false;
					$trust  = '\Elementor\Modules\AtomicWidgets\Utils\Custom_Attributes_Trust';
					return array(
						'exists'  => $exists,
						'login'   => $user ? $user->user_login : '',
						'trusted' => class_exists( $trust ) ? $trust::is_post_trusted( $id ) : null,
					);
				},
			)
		);
		// Stores a document as the owner's editor would have left it, past every tool.
		register_rest_route(
			'pressley-e2e/v1',
			'/elementor-data/(?P<id>\d+)',
			array(
				'methods'             => 'POST',
				'permission_callback' => static function () {
					return current_user_can( 'manage_options' );
				},
				'callback'            => static function ( $request ) {
					$id       = (int) $request['id'];
					$previous = (string) get_post_meta( $id, '_elementor_data', true );
					update_post_meta( $id, '_elementor_data', wp_slash( (string) $request['data'] ) );
					return array( 'previous' => $previous );
				},
			)
		);
	}
);
PHP;
				file_put_contents( WPMU_PLUGIN_DIR . '/pressley-elementor-e2e.php', $pressley_ew_helper ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- development seed, never shipped.
			}
		} catch ( \Throwable $error ) {
			$pressley_ew_log( 'Elementor test helper: ' . $error->getMessage() );
		}
	}

	// WooCommerce products and an order.
	if ( class_exists( 'WooCommerce' ) && function_exists( 'wc_get_product' ) ) {
		try {
			$pressley_ew_find = static function ( string $name ): int {
				$ids = get_posts(
					array(
						'post_type'      => 'product',
						'title'          => $name,
						'post_status'    => 'any',
						'posts_per_page' => 1,
						'fields'         => 'ids',
					)
				);
				return $ids ? (int) $ids[0] : 0;
			};

			$pressley_ew_voucher = $pressley_ew_find( 'Gift voucher 50 €' );
			if ( ! $pressley_ew_voucher ) {
				$product = new \WC_Product_Simple();
				$product->set_name( 'Gift voucher 50 €' );
				$product->set_status( 'publish' );
				$product->set_sku( 'VOUCHER-50' );
				$product->set_regular_price( '50' );
				$product->set_manage_stock( true );
				$product->set_stock_quantity( 20 );
				$product->set_short_description( 'A gift voucher for a meal at El Roure.' );
				$pressley_ew_voucher = (int) $product->save();
			}

			// Sold out by hand: stock not managed, status set to "out of stock".
			if ( ! $pressley_ew_find( 'Tasting box' ) ) {
				$product = new \WC_Product_Simple();
				$product->set_name( 'Tasting box' );
				$product->set_status( 'publish' );
				$product->set_sku( 'TASTING-BOX' );
				$product->set_regular_price( '30' );
				$product->set_manage_stock( false );
				$product->set_stock_status( 'outofstock' );
				$product->save();
			}

			$pressley_ew_menu = $pressley_ew_find( 'Menu of the day' );
			if ( ! $pressley_ew_menu ) {
				$attribute = new \WC_Product_Attribute();
				$attribute->set_name( 'Size' );
				$attribute->set_options( array( 'Half', 'Full' ) );
				$attribute->set_visible( true );
				$attribute->set_variation( true );

				$product = new \WC_Product_Variable();
				$product->set_name( 'Menu of the day' );
				$product->set_status( 'publish' );
				$product->set_sku( 'MENU-DAY' );
				$product->set_attributes( array( $attribute ) );
				$pressley_ew_menu = (int) $product->save();

				foreach ( array(
					'Half' => '9',
					'Full' => '15',
				) as $size => $price ) {
					$variation = new \WC_Product_Variation();
					$variation->set_parent_id( $pressley_ew_menu );
					$variation->set_attributes( array( 'size' => $size ) );
					$variation->set_regular_price( $price );
					$variation->set_sku( 'MENU-DAY-' . strtoupper( $size ) );
					$variation->save();
				}
				\WC_Product_Variable::sync( $pressley_ew_menu );
			}

			$pressley_ew_orders = wc_get_orders(
				array(
					'limit'  => 1,
					'return' => 'ids',
				)
			);
			if ( ! $pressley_ew_orders && $pressley_ew_voucher ) {
				$order   = wc_create_order( array( 'customer_id' => 0 ) );
				$address = array(
					'first_name' => 'Marta',
					'last_name'  => 'Puig',
					'email'      => 'marta.puig@example.com',
					'phone'      => '+376 111 222',
					'address_1'  => 'Carrer Major 1',
					'city'       => 'Andorra la Vella',
					'postcode'   => 'AD500',
					'country'    => 'AD',
				);
				$order->set_address( $address, 'billing' );
				$order->set_address( $address, 'shipping' );
				$order->add_product( wc_get_product( $pressley_ew_voucher ), 1 );
				$order->calculate_totals();
				$order->save();
				// Keep the seeded stock at 20: this order must not reduce it.
				$order->get_data_store()->set_stock_reduced( $order->get_id(), true );
				$order->set_status( 'processing' );
				$order->save();
			}
		} catch ( \Throwable $error ) {
			$pressley_ew_log( 'WooCommerce data: ' . $error->getMessage() );
		}
	}

	wp_set_current_user( $pressley_ew_previous_user );
	update_option( 'pressley_seed_elementor_woo', 1, false );
}
