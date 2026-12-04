<?php
/**
 * Plugin bootstrap.
 *
 * @package Pressley
 */

namespace Pressley;

defined( 'ABSPATH' ) || exit;

/**
 * Wires the services together.
 */
final class Plugin {

	/**
	 * Singleton instance.
	 *
	 * @var Plugin|null
	 */
	private static ?Plugin $instance = null;

	/**
	 * Returns the instance.
	 */
	public static function instance(): Plugin {
		if ( null === self::$instance ) {
			self::$instance = new self();
		}
		return self::$instance;
	}

	/**
	 * Registers every hook. Called once, on `plugins_loaded`.
	 */
	public function boot(): void {
		Installer::maybe_upgrade();
		Assistant_User::register();
		Recorder::register();
		if ( class_exists( Foreign_Abilities::class ) ) {
			Foreign_Abilities::register();
		}
		Abilities\Registry::register();
		Abilities\Elementor_Tools::register_hooks();

		// Expire stale proposals first, so their copies are released before pruning.
		add_action( Installer::CRON_HOOK, array( Changes::class, 'daily' ), 5 );
		add_action( Installer::CRON_HOOK, array( Snapshots::class, 'prune' ), 10 );
		add_action( 'rest_api_init', array( new Rest\Admin_Controller(), 'register_routes' ) );
		OAuth::register();
		Mcp_Server::register();

		if ( is_admin() ) {
			( new Admin\Admin() )->register();
		}

		/**
		 * Fires once Pressley has registered everything. Add-ons hook in here
		 * after checking PRESSLEY_API_VERSION.
		 */
		do_action( 'pressley_booted' );
	}
}
