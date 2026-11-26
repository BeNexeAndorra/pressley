<?php
/**
 * Pressley e2e clock helper. Installed only in the local Playground by
 * tools/playground/seed.php; never shipped with the plugin.
 *
 * Lets the tests make a change look older and run the daily housekeeping,
 * so expiry and retention can be tested without waiting for days.
 * Administrators only.
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

add_action(
	'rest_api_init',
	static function (): void {
		$admin_only = static function (): bool {
			return current_user_can( 'manage_options' );
		};

		register_rest_route(
			'pressley-e2e/v1',
			'/ping',
			array(
				'methods'             => 'GET',
				'permission_callback' => $admin_only,
				'callback'            => static fn() => array( 'ok' => true ),
			)
		);

		register_rest_route(
			'pressley-e2e/v1',
			'/age',
			array(
				'methods'             => 'POST',
				'permission_callback' => $admin_only,
				'callback'            => static function ( WP_REST_Request $request ) {
					global $wpdb;
					$change = absint( $request->get_param( 'change' ) );
					$days   = absint( $request->get_param( 'days' ) );
					if ( ! $change || ! $days || ! class_exists( 'Pressley\Installer' ) ) {
						return new WP_Error( 'bad_request', 'change and days are required', array( 'status' => 400 ) );
					}
					$tables = Pressley\Installer::tables();
					$shift  = static function ( ?string $date ) use ( $days ): ?string {
						if ( null === $date || '' === $date || str_starts_with( $date, '9999' ) ) {
							return $date;
						}
						return gmdate( 'Y-m-d H:i:s', strtotime( $date . ' UTC' ) - $days * DAY_IN_SECONDS );
					};

					// phpcs:disable WordPress.DB -- test helper on plugin tables.
					$row = $wpdb->get_row( $wpdb->prepare( "SELECT created_gmt FROM {$tables['changes']} WHERE id = %d", $change ), ARRAY_A );
					if ( ! $row ) {
						return new WP_Error( 'not_found', 'no such change', array( 'status' => 404 ) );
					}
					$wpdb->update( $tables['changes'], array( 'created_gmt' => $shift( $row['created_gmt'] ) ), array( 'id' => $change ) );
					$snapshots = $wpdb->get_results( $wpdb->prepare( "SELECT id, created_gmt, expires_gmt FROM {$tables['snapshots']} WHERE change_id = %d", $change ), ARRAY_A );
					foreach ( (array) $snapshots as $snapshot ) {
						$wpdb->update(
							$tables['snapshots'],
							array(
								'created_gmt' => $shift( $snapshot['created_gmt'] ),
								'expires_gmt' => $shift( $snapshot['expires_gmt'] ),
							),
							array( 'id' => (int) $snapshot['id'] )
						);
					}
					// phpcs:enable
					return array(
						'change'    => $change,
						'days'      => $days,
						'snapshots' => count( (array) $snapshots ),
					);
				},
			)
		);

		register_rest_route(
			'pressley-e2e/v1',
			'/daily',
			array(
				'methods'             => 'POST',
				'permission_callback' => $admin_only,
				'callback'            => static function () {
					do_action( 'pressley_daily' );
					return array( 'ok' => true );
				},
			)
		);
	}
);
