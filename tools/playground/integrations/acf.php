<?php
/**
 * Demo data for the ACF tools: a "Restaurant details" field group shown on
 * every page, with values filled in on the "Menu" page, plus fields the site
 * hides from the assistant (an administrators-only "Owner notes" group, two
 * fields hidden with acf/prepare_field by a small mu-plugin, and, where ACF
 * has the repeater type, a repeater with a password sub-field).
 *
 * Runs once when the integrations Playground boots, after seed.php. Safe on
 * sites without ACF (does nothing) and safe to run twice. Not shipped with
 * the plugin.
 *
 * @package Pressley
 */

if ( ! defined( 'ABSPATH' ) ) {
	return;
}

( static function () {
	if ( ! function_exists( 'acf_import_field_group' ) || ! function_exists( 'acf_get_field_group' ) || ! function_exists( 'update_field' ) ) {
		return;
	}
	if ( get_option( 'pressley_acf_seeded' ) ) {
		return;
	}
	try {
		wp_set_current_user( 1 );

		if ( ! acf_get_field_group( 'group_pressley_restaurant' ) ) {
			acf_import_field_group(
				array(
					'key'      => 'group_pressley_restaurant',
					'title'    => 'Restaurant details',
					'fields'   => array(
						array(
							'key'          => 'field_pressley_opening_hours',
							'label'        => 'Opening hours',
							'name'         => 'opening_hours',
							'type'         => 'text',
							'instructions' => 'When the restaurant is open, as shown on the page.',
							'maxlength'    => 120,
						),
						array(
							'key'   => 'field_pressley_allergens',
							'label' => 'Allergens',
							'name'  => 'allergens',
							'type'  => 'textarea',
						),
						array(
							'key'   => 'field_pressley_menu_price',
							'label' => 'Menu price',
							'name'  => 'menu_price',
							'type'  => 'number',
							'min'   => 0,
							'max'   => 200,
							'step'  => 0.5,
						),
						array(
							'key'   => 'field_pressley_booking_url',
							'label' => 'Booking link',
							'name'  => 'booking_url',
							'type'  => 'url',
						),
						array(
							'key'   => 'field_pressley_terrace_open',
							'label' => 'Terrace open',
							'name'  => 'terrace_open',
							'type'  => 'true_false',
							'ui'    => 1,
						),
						array(
							'key'     => 'field_pressley_price_range',
							'label'   => 'Price range',
							'name'    => 'price_range',
							'type'    => 'select',
							'choices' => array(
								'budget'  => 'Budget',
								'mid'     => 'Mid-range',
								'premium' => 'Premium',
							),
						),
						array(
							'key'            => 'field_pressley_season_start',
							'label'          => 'Season starts',
							'name'           => 'season_start',
							'type'           => 'date_picker',
							'display_format' => 'd/m/Y',
							'return_format'  => 'd/m/Y',
						),
						array(
							'key'   => 'field_pressley_chef_note',
							'label' => 'Chef\'s note',
							'name'  => 'chef_note',
							'type'  => 'wysiwyg',
						),
						array(
							'key'           => 'field_pressley_hero_image',
							'label'         => 'Hero image',
							'name'          => 'hero_image',
							'type'          => 'image',
							'return_format' => 'id',
						),
						array(
							'key'        => 'field_pressley_reservations',
							'label'      => 'Reservations',
							'name'       => 'reservations',
							'type'       => 'group',
							'layout'     => 'block',
							'sub_fields' => array(
								array(
									'key'   => 'field_pressley_res_phone',
									'label' => 'Phone',
									'name'  => 'phone',
									'type'  => 'text',
								),
								array(
									'key'   => 'field_pressley_res_email',
									'label' => 'Email',
									'name'  => 'email',
									'type'  => 'email',
								),
								array(
									'key'   => 'field_pressley_res_max_guests',
									'label' => 'Largest table',
									'name'  => 'max_guests',
									'type'  => 'number',
									'min'   => 1,
									'max'   => 20,
									'step'  => 1,
								),
								array(
									'key'            => 'field_pressley_res_kitchen_closes',
									'label'          => 'Kitchen closes',
									'name'           => 'kitchen_closes',
									'type'           => 'time_picker',
									'display_format' => 'H:i',
									'return_format'  => 'H:i',
								),
								// Hidden from everyone but administrators by the mu-plugin below.
								array(
									'key'   => 'field_pressley_res_door_code',
									'label' => 'Back door code',
									'name'  => 'door_code',
									'type'  => 'text',
								),
							),
						),
						array(
							'key'       => 'field_pressley_related_pages',
							'label'     => 'Related pages',
							'name'      => 'related_pages',
							'type'      => 'relationship',
							'post_type' => array( 'page' ),
						),
					),
					'location' => array(
						array(
							array(
								'param'    => 'post_type',
								'operator' => '==',
								'value'    => 'page',
							),
						),
					),
					'active'   => true,
				)
			);
		}

		// Shown on pages, but only to administrators (location rule on the user role).
		if ( ! acf_get_field_group( 'group_pressley_owner_notes' ) ) {
			acf_import_field_group(
				array(
					'key'      => 'group_pressley_owner_notes',
					'title'    => 'Owner notes',
					'fields'   => array(
						array(
							'key'   => 'field_pressley_internal_notes',
							'label' => 'Internal notes',
							'name'  => 'internal_notes',
							'type'  => 'text',
						),
					),
					'location' => array(
						array(
							array(
								'param'    => 'post_type',
								'operator' => '==',
								'value'    => 'page',
							),
							array(
								'param'    => 'current_user_role',
								'operator' => '==',
								'value'    => 'administrator',
							),
						),
					),
					'active'   => true,
				)
			);
		}

		// Shown on pages; "kitchen_code" is hidden from non-administrators by the
		// mu-plugin below. "staff" is a repeater with a password sub-field. ACF
		// free has no repeater type: there the field is still defined and its
		// value stored as ACF Pro would return it (rows keyed by sub-field key),
		// so the tools see the same raw value either way.
		$pressley_has_repeater = function_exists( 'acf_get_field_type' ) && acf_get_field_type( 'repeater' );
		if ( ! acf_get_field_group( 'group_pressley_kitchen' ) ) {
			$pressley_kitchen = array(
				array(
					'key'   => 'field_pressley_kitchen_code',
					'label' => 'Kitchen alarm code',
					'name'  => 'kitchen_code',
					'type'  => 'text',
				),
			);
			$pressley_staff = array(
				'key'   => 'field_pressley_staff',
				'label' => 'Staff',
				'name'  => 'staff',
				'type'  => 'repeater',
			);
			if ( $pressley_has_repeater ) {
				$pressley_staff['sub_fields'] = array(
					array(
						'key'   => 'field_pressley_staff_name',
						'label' => 'Name',
						'name'  => 'staff_name',
						'type'  => 'text',
					),
					array(
						'key'   => 'field_pressley_staff_wifi',
						'label' => 'Wi-Fi password',
						'name'  => 'wifi_pass',
						'type'  => 'password',
					),
				);
			}
			$pressley_kitchen[] = $pressley_staff;
			acf_import_field_group(
				array(
					'key'      => 'group_pressley_kitchen',
					'title'    => 'Kitchen',
					'fields'   => $pressley_kitchen,
					'location' => array(
						array(
							array(
								'param'    => 'post_type',
								'operator' => '==',
								'value'    => 'page',
							),
						),
					),
					'active'   => true,
				)
			);
		}

		// The documented way to hide a field from some users: return false from acf/prepare_field.
		if ( defined( 'WPMU_PLUGIN_DIR' ) && wp_mkdir_p( WPMU_PLUGIN_DIR ) && ! file_exists( WPMU_PLUGIN_DIR . '/pressley-acf-demo.php' ) ) {
			$pressley_hide = "<?php\n// Pressley ACF demo (tools/playground/integrations/acf.php): hides two demo fields from non-administrators.\n"
				. "foreach ( array( 'kitchen_code', 'door_code' ) as \$pressley_hidden ) {\n"
				. "\tadd_filter( 'acf/prepare_field/name=' . \$pressley_hidden, static function ( \$field ) { return current_user_can( 'manage_options' ) ? \$field : false; } );\n"
				. "}\n";
			file_put_contents( WPMU_PLUGIN_DIR . '/pressley-acf-demo.php', $pressley_hide ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- demo seed, never shipped.
		}

		$menu = get_page_by_path( 'menu', OBJECT, 'page' );
		if ( $menu instanceof WP_Post ) {
			$values = array(
				'field_pressley_opening_hours'  => '12–16 h and 20–23 h',
				'field_pressley_allergens'      => 'Ask us about gluten and nuts.',
				'field_pressley_menu_price'     => '15',
				'field_pressley_booking_url'    => 'https://elroure.example/book',
				'field_pressley_terrace_open'   => 0,
				'field_pressley_price_range'    => 'mid',
				'field_pressley_season_start'   => '20260401',
				'field_pressley_chef_note'      => '<p>Try the <strong>grilled river trout</strong>.</p>',
				'field_pressley_reservations'   => array(
					'field_pressley_res_phone'          => '+376 000 000',
					'field_pressley_res_email'          => 'hola@elroure.example',
					'field_pressley_res_max_guests'     => '8',
					'field_pressley_res_kitchen_closes' => '22:30:00',
					'field_pressley_res_door_code'      => 'door-7731',
				),
				'field_pressley_internal_notes' => 'Supplier PIN 4417',
				'field_pressley_kitchen_code'   => 'alarm-5590',
			);
			foreach ( $values as $key => $value ) {
				update_field( $key, $value, $menu->ID );
			}
			$pressley_rows = array(
				array(
					'field_pressley_staff_name' => 'Marta',
					'field_pressley_staff_wifi' => 'trout-wifi-8812',
				),
			);
			if ( $pressley_has_repeater ) {
				update_field( 'field_pressley_staff', $pressley_rows, $menu->ID );
			} else {
				update_post_meta( $menu->ID, 'staff', $pressley_rows );
				update_post_meta( $menu->ID, '_staff', 'field_pressley_staff' );
			}
		}

		update_option( 'pressley_acf_seeded', 1, false );
	} catch ( \Throwable $error ) {
		error_log( 'Pressley ACF seed: ' . $error->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- demo seed, never shipped.
	}
} )();
