<?php
/**
 * Plugin Name:       Pressley
 * Plugin URI:        https://github.com/BeNexeAndorra/pressley
 * Description:       The butler for your website. Connect an AI assistant to WordPress safely: you decide what it may touch, every change is logged and can be undone.
 * Version:           0.5.0
 * Requires at least: 6.9
 * Requires PHP:      8.1
 * Author:            Nexe
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/gpl-2.0.html
 * Text Domain:       pressley
 * Domain Path:       /languages
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

define( 'PRESSLEY_VERSION', '0.5.0' );

/*
 * Contract with add-ons (Pressley Pro). It moves only when a hook, filter or
 * public method that add-ons rely on changes, not on every release.
 */
define( 'PRESSLEY_API_VERSION', 3 );
define( 'PRESSLEY_DB_VERSION', '1' );
define( 'PRESSLEY_FILE', __FILE__ );
define( 'PRESSLEY_DIR', plugin_dir_path( __FILE__ ) );
define( 'PRESSLEY_URL', plugin_dir_url( __FILE__ ) );
define( 'PRESSLEY_MIN_PHP', '8.1' );
define( 'PRESSLEY_MIN_WP', '6.9' );

/**
 * Tells whether this site can run Pressley, and why not when it cannot.
 *
 * The Abilities API (WordPress 6.9) is what every tool is built on, so the
 * plugin stays inert on older versions instead of failing half-way.
 *
 * @return string Empty when requirements are met, otherwise a reason.
 */
function pressley_requirements_problem(): string {
	if ( version_compare( PHP_VERSION, PRESSLEY_MIN_PHP, '<' ) ) {
		/* translators: 1: required PHP version, 2: current PHP version. */
		return sprintf( __( 'Pressley needs PHP %1$s or newer. This site runs PHP %2$s.', 'pressley' ), PRESSLEY_MIN_PHP, PHP_VERSION );
	}
	if ( ! function_exists( 'wp_register_ability' ) ) {
		/* translators: %s: required WordPress version. */
		return sprintf( __( 'Pressley needs WordPress %s or newer.', 'pressley' ), PRESSLEY_MIN_WP );
	}
	return '';
}

require_once PRESSLEY_DIR . 'includes/class-autoloader.php';
Pressley\Autoloader::register();

register_activation_hook( __FILE__, array( 'Pressley\Installer', 'activate' ) );
register_deactivation_hook( __FILE__, array( 'Pressley\Installer', 'deactivate' ) );

add_action(
	'init',
	static function (): void {
		// Bundled translations (ca, es_ES, fr_FR); translations from WordPress.org take precedence when present.
		load_plugin_textdomain( 'pressley', false, dirname( plugin_basename( PRESSLEY_FILE ) ) . '/languages' );
	}
);

add_action(
	'plugins_loaded',
	static function (): void {
		$problem = pressley_requirements_problem();
		if ( '' !== $problem ) {
			add_action(
				'admin_notices',
				static function () use ( $problem ): void {
					if ( current_user_can( 'activate_plugins' ) ) {
						printf( '<div class="notice notice-error"><p>%s</p></div>', esc_html( $problem ) );
					}
				}
			);
			return;
		}
		Pressley\Plugin::instance()->boot();
	}
);
