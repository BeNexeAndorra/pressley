<?php
/**
 * Tools that describe the site.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Site_Detector;

defined( 'ABSPATH' ) || exit;

/**
 * site-detect and site-status.
 */
final class Site_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'site-detect',
				'label'       => 'Detect how the site is built',
				'description' => 'Call this first on any site. Returns the page builder (Elementor, block editor, classic…), theme type, whether WooCommerce is active, which areas the owner allows (content, design, store, system) and whether structural changes must go to staging first.',
				'area'        => 'content',
				'write'       => false,
				'callback'    => static fn() => Site_Detector::detect(),
			),
			array(
				'name'        => 'site-status',
				'label'       => 'Site health and pending updates',
				'description' => 'WordPress and PHP versions, active plugins with pending updates, theme, HTTPS and debug status. Read-only. Updates themselves are applied by the operator, not from here.',
				'area'        => 'content',
				'write'       => false,
				'callback'    => array( $this, 'status' ),
			),
		);
	}

	/**
	 * Site status.
	 *
	 * @return array<string,mixed>
	 */
	public function status(): array {
		if ( ! function_exists( 'get_plugins' ) ) {
			require_once ABSPATH . 'wp-admin/includes/plugin.php';
		}
		$updates = get_site_transient( 'update_plugins' );
		$pending = is_object( $updates ) && ! empty( $updates->response ) ? (array) $updates->response : array();
		$plugins = array();
		foreach ( get_plugins() as $file => $data ) {
			if ( ! is_plugin_active( $file ) ) {
				continue;
			}
			$plugins[] = array(
				'name'             => $data['Name'],
				'version'          => $data['Version'],
				'update_available' => isset( $pending[ $file ]->new_version ) ? (string) $pending[ $file ]->new_version : '',
			);
		}

		$core         = get_site_transient( 'update_core' );
		$core_update  = '';
		$core_offers  = is_object( $core ) && ! empty( $core->updates ) ? (array) $core->updates : array();
		$core_current = get_bloginfo( 'version' );
		foreach ( $core_offers as $offer ) {
			if ( isset( $offer->response, $offer->current ) && 'upgrade' === $offer->response && version_compare( $offer->current, $core_current, '>' ) ) {
				$core_update = (string) $offer->current;
				break;
			}
		}

		$themes        = get_site_transient( 'update_themes' );
		$theme         = wp_get_theme();
		$theme_pending = is_object( $themes ) && isset( $themes->response[ $theme->get_stylesheet() ]['new_version'] )
			? (string) $themes->response[ $theme->get_stylesheet() ]['new_version']
			: '';

		return array(
			'wordpress'       => array(
				'version'          => $core_current,
				'update_available' => $core_update,
			),
			'php'             => PHP_VERSION,
			'https'           => is_ssl() || str_starts_with( home_url(), 'https://' ),
			'environment'     => \Pressley\Settings::environment(),
			'debug_mode'      => defined( 'WP_DEBUG' ) && WP_DEBUG,
			'theme'           => array(
				'name'             => $theme->get( 'Name' ),
				'version'          => $theme->get( 'Version' ),
				'update_available' => $theme_pending,
			),
			'plugins'         => $plugins,
			'pending_updates' => count( array_filter( array_column( $plugins, 'update_available' ) ) ) + ( '' !== $core_update ? 1 : 0 ) + ( '' !== $theme_pending ? 1 : 0 ),
			'content'         => array(
				'pages' => (int) wp_count_posts( 'page' )->publish,
				'posts' => (int) wp_count_posts( 'post' )->publish,
			),
		);
	}
}
