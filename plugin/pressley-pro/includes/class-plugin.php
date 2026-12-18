<?php
/**
 * Add-on bootstrap.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro;

defined( 'ABSPATH' ) || exit;

/**
 * Wires the Pro services on top of a running Pressley.
 */
final class Plugin {

	/**
	 * Whether boot() already ran.
	 *
	 * @var bool
	 */
	private static bool $booted = false;

	/**
	 * Why the add-on cannot run here, or an empty string.
	 */
	public static function compatibility_problem(): string {
		if ( ! defined( 'PRESSLEY_VERSION' ) ) {
			return __( 'BeNexe Pressley Pro needs the free BeNexe Pressley plugin. Install and activate it from Plugins → Add New.', 'pressley-pro' );
		}
		if ( ! defined( 'PRESSLEY_API_VERSION' ) || (int) PRESSLEY_API_VERSION < PRESSLEY_PRO_REQUIRED_API ) {
			/* translators: %s: version of the free plugin that is installed. */
			return sprintf( __( 'BeNexe Pressley Pro needs BeNexe Pressley 0.5 or newer, and this site has %s. Update BeNexe Pressley; until then the Pro features stay off and nothing else changes.', 'pressley-pro' ), (string) PRESSLEY_VERSION );
		}
		return '';
	}

	/**
	 * Registers every hook. Runs on `pressley_booted`, so only when the free
	 * plugin is active and its requirements are met.
	 */
	public static function boot(): void {
		if ( self::$booted || '' !== self::compatibility_problem() ) {
			return;
		}
		self::$booted = true;

		Dossier\Dossier::register();
		Policy\Policy::register();
		Policy\Bridge::register();
		Jobs\Menu::register();
		Jobs\Hours::register();
		Jobs\Tools::register();
		Design\Theme_Tools::register();
		Images\Providers::register();
		Reliability\Watch::register();
		Operations\Approval_Links::register();
		Hub\Child::register();
		Privacy\Masking::register();
		Operations\Schedule::register();
		Dossier\Mailer::register();
		Branding\White_Label::register();
		if ( is_admin() ) {
			Admin\Admin::register();
			Dossier\Export::register();
			Operations\Restore_Points::register();
			Hub\Panel::register();
		}
	}
}
