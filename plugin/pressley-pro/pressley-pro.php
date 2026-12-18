<?php
/**
 * Plugin Name:       BeNexe Pressley Pro
 * Description:       Adds to Pressley the record agencies answer for: who approved each AI change, with which role, and whether an assistant touched it again afterwards, plus exports and monthly client reports.
 * Version:           0.5.5
 * Requires at least: 6.9
 * Requires PHP:      8.1
 * Requires Plugins:  benexe-pressley
 * Author:            BeNexe
 * Author URI:        https://www.ne-xe.com
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       pressley-pro
 * Domain Path:       /languages
 * Update URI:        https://updates.ne-xe.com/pressley-pro
 *
 * @package Pressley\Pro
 */

defined( 'ABSPATH' ) || exit;

define( 'PRESSLEY_PRO_VERSION', '0.5.5' );
define( 'PRESSLEY_PRO_FILE', __FILE__ );
define( 'PRESSLEY_PRO_DIR', plugin_dir_path( __FILE__ ) );
define( 'PRESSLEY_PRO_URL', plugin_dir_url( __FILE__ ) );

/*
 * Lowest PRESSLEY_API_VERSION of the free plugin this add-on works with. The
 * comparison is on this integer, never on the version string.
 */
define( 'PRESSLEY_PRO_REQUIRED_API', 3 );

require_once PRESSLEY_PRO_DIR . 'includes/class-autoloader.php';
Pressley\Pro\Autoloader::register();

add_action(
	'init',
	static function (): void {
		// The add-on is not on WordPress.org, so it carries its own translations.
		load_plugin_textdomain( 'pressley-pro', false, dirname( plugin_basename( PRESSLEY_PRO_FILE ) ) . '/languages' );
	}
);

// The licence client must start early, whether or not the free plugin can run.
Pressley\Pro\License::boot();

// The daily licence check comes back by itself when the add-on is activated again.
register_deactivation_hook(
	__FILE__,
	static function (): void {
		wp_clear_scheduled_hook( Pressley\Pro\License\Portal::EVENT );
	}
);

// Pressley fires this at the end of its own boot, on plugins_loaded.
add_action( 'pressley_booted', array( Pressley\Pro\Plugin::class, 'boot' ) );

add_action(
	'plugins_loaded',
	static function (): void {
		$problem = Pressley\Pro\Plugin::compatibility_problem();
		if ( '' === $problem ) {
			return;
		}
		// Soft gate: say what is missing, never refuse activation or break the site.
		add_action(
			'admin_notices',
			static function () use ( $problem ): void {
				if ( current_user_can( 'activate_plugins' ) ) {
					printf( '<div class="notice notice-warning is-dismissible"><p>%s</p></div>', esc_html( $problem ) );
				}
			}
		);
	},
	20
);
