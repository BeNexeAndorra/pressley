<?php
/**
 * The agency's name instead of Pressley.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Branding;

use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * Renames the Pressley menu to the agency's choice, and hides the Pro screen
 * and the Pro plugin from every administrator except the one who switched it
 * on, so the client's own administrators see a tool from their agency.
 * Pressley's safety screens (change log, permissions, connection) stay
 * visible to every administrator: hiding those would hide what the assistant
 * does from the site's owner.
 */
final class White_Label {

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ), 99 );
		add_filter( 'all_plugins', array( __CLASS__, 'plugins' ) );
	}

	/**
	 * Whether the label applies to the current user.
	 */
	private static function active(): bool {
		return Features::enabled( 'white_label' ) && '' !== (string) Settings::get( 'brand_name' );
	}

	/**
	 * Whether the current user is the one who set it up.
	 */
	public static function is_owner(): bool {
		return (int) Settings::get( 'brand_owner' ) === get_current_user_id();
	}

	/**
	 * Renames the menu and hides the Pro screen from other administrators.
	 */
	public static function menu(): void {
		global $menu, $submenu;
		if ( ! self::active() ) {
			return;
		}
		foreach ( (array) $menu as $index => $item ) {
			if ( isset( $item[2] ) && 'pressley' === $item[2] ) {
				$menu[ $index ][0] = esc_html( (string) Settings::get( 'brand_name' ) ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- renaming our own menu.
			}
		}
		if ( Settings::get( 'brand_hide_pro' ) && ! self::is_owner() && isset( $submenu['pressley'] ) ) {
			foreach ( $submenu['pressley'] as $index => $item ) {
				if ( isset( $item[2] ) && 'pressley-pro' === $item[2] ) {
					unset( $submenu['pressley'][ $index ] ); // phpcs:ignore WordPress.WP.GlobalVariablesOverride.Prohibited -- hiding our own screen.
				}
			}
		}
	}

	/**
	 * Hides BeNexe Pressley Pro from the Plugins screen for other administrators.
	 *
	 * @param array<string,array<string,string>> $plugins Plugins.
	 * @return array<string,array<string,string>>
	 */
	public static function plugins( $plugins ): array {
		$plugins = (array) $plugins;
		if ( self::active() && Settings::get( 'brand_hide_pro' ) && ! self::is_owner() ) {
			unset( $plugins[ plugin_basename( PRESSLEY_PRO_FILE ) ] );
		}
		return $plugins;
	}
}
