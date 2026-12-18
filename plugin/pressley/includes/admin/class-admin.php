<?php
/**
 * Dashboard menu and screens.
 *
 * @package Pressley
 */

namespace Pressley\Admin;

defined( 'ABSPATH' ) || exit;

/**
 * Adds the Pressley menu and loads the React app on its screens.
 */
final class Admin {

	private const SLUG = 'pressley';

	/**
	 * Hook suffixes of Pressley's own screens, filled in by menu().
	 *
	 * @var string[]
	 */
	private array $hooks = array();

	/**
	 * Screens: menu slug suffix => view name used by the app.
	 *
	 * @return array<string,array{view:string,label:string}>
	 */
	private static function screens(): array {
		return array(
			self::SLUG                  => array(
				'view'  => 'home',
				'label' => __( 'Home', 'benexe-pressley' ),
			),
			self::SLUG . '-connect'     => array(
				'view'  => 'connect',
				'label' => __( 'Connection', 'benexe-pressley' ),
			),
			self::SLUG . '-changes'     => array(
				'view'  => 'changes',
				'label' => __( 'Change log', 'benexe-pressley' ),
			),
			self::SLUG . '-permissions' => array(
				'view'  => 'permissions',
				'label' => __( 'Permissions', 'benexe-pressley' ),
			),
			self::SLUG . '-images'      => array(
				'view'  => 'images',
				'label' => __( 'Images', 'benexe-pressley' ),
			),
		);
	}

	/**
	 * Registers hooks.
	 */
	public function register(): void {
		add_action( 'admin_menu', array( $this, 'menu' ) );
		add_action( 'admin_enqueue_scripts', array( $this, 'assets' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( PRESSLEY_FILE ), array( $this, 'action_links' ) );
	}

	/**
	 * Adds the menu.
	 */
	public function menu(): void {
		$icon = 'data:image/svg+xml;base64,' . base64_encode( '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path fill="black" d="M2 5.5 8.6 8.8v2.4L2 14.5zM18 5.5l-6.6 3.3v2.4L18 14.5z"/><rect fill="black" x="8.2" y="7.8" width="3.6" height="4.4" rx="1"/></svg>' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- inline menu icon.
		$this->hooks[] = (string) add_menu_page( 'BeNexe Pressley', 'BeNexe Pressley', 'manage_options', self::SLUG, array( $this, 'render' ), $icon, 59 );
		foreach ( self::screens() as $slug => $screen ) {
			$this->hooks[] = (string) add_submenu_page( self::SLUG, 'BeNexe Pressley — ' . $screen['label'], $screen['label'], 'manage_options', $slug, array( $this, 'render' ) );
		}
		$this->hooks = array_values( array_filter( array_unique( $this->hooks ) ) );
	}

	/**
	 * Prints the mount point of the app.
	 */
	public function render(): void {
		$page    = isset( $_GET['page'] ) ? sanitize_key( wp_unslash( $_GET['page'] ) ) : self::SLUG; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- reading which screen to show.
		$screens = self::screens();
		$view    = $screens[ $page ]['view'] ?? 'home';
		printf(
			'<div class="wrap pressley-wrap"><h1 class="screen-reader-text">BeNexe Pressley</h1><div id="pressley-root" data-view="%s"><noscript>%s</noscript></div></div>',
			esc_attr( $view ),
			esc_html__( 'Pressley needs JavaScript to show this screen.', 'benexe-pressley' )
		);
	}

	/**
	 * Loads the app on Pressley's own screens only (not on add-on screens
	 * under the same menu, nor anywhere else in the dashboard).
	 *
	 * @param string $hook Current admin page hook.
	 */
	public function assets( $hook ): void {
		if ( ! in_array( (string) $hook, $this->hooks, true ) ) {
			return;
		}
		$asset_file = PRESSLEY_DIR . 'build/index.asset.php';
		if ( ! is_readable( $asset_file ) ) {
			add_action(
				'admin_notices',
				static function (): void {
					printf( '<div class="notice notice-error"><p>%s</p></div>', esc_html__( 'Pressley is missing its built files. Install the plugin from a release package, or run “npm run build” in the plugin folder.', 'benexe-pressley' ) );
				}
			);
			return;
		}
		$asset = require $asset_file;

		wp_enqueue_style( 'pressley-fonts', PRESSLEY_URL . 'assets/fonts/fonts.css', array(), PRESSLEY_VERSION );
		wp_enqueue_style( 'pressley-admin', PRESSLEY_URL . 'build/index.css', array( 'wp-components', 'pressley-fonts' ), $asset['version'] );
		wp_enqueue_script( 'pressley-admin', PRESSLEY_URL . 'build/index.js', $asset['dependencies'], $asset['version'], true );
		wp_set_script_translations( 'pressley-admin', 'benexe-pressley', PRESSLEY_DIR . 'languages' );

		$urls = array();
		foreach ( self::screens() as $slug => $screen ) {
			$urls[ $screen['view'] ] = admin_url( 'admin.php?page=' . $slug );
		}
		wp_add_inline_script(
			'pressley-admin',
			'window.pressleyAdmin = ' . wp_json_encode(
				array(
					'urls'    => $urls,
					'logo'    => PRESSLEY_URL . 'assets/logo.svg',
					'locale'  => str_replace( '_', '-', get_user_locale() ),
					'version' => PRESSLEY_VERSION,
				)
			) . ';',
			'before'
		);
	}

	/**
	 * Adds a "Connect" link on the Plugins screen.
	 *
	 * @param string[] $links Existing links.
	 * @return string[]
	 */
	public function action_links( $links ): array {
		array_unshift( $links, sprintf( '<a href="%s">%s</a>', esc_url( admin_url( 'admin.php?page=' . self::SLUG . '-connect' ) ), esc_html__( 'Connect an assistant', 'benexe-pressley' ) ) );
		return (array) $links;
	}
}
