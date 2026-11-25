<?php
/**
 * Detects how a site is built.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Post;

defined( 'ABSPATH' ) || exit;

/**
 * Works out which page builder a site (and each page) uses, so the right
 * tools are offered and the wrong ones are not.
 */
final class Site_Detector {

	/**
	 * Builder names shown to people.
	 */
	private const LABELS = array(
		'elementor' => 'Elementor',
		'divi'      => 'Divi',
		'wpbakery'  => 'WPBakery',
		'bricks'    => 'Bricks',
		'beaver'    => 'Beaver Builder',
		'blocks'    => 'Block editor',
		'classic'   => 'Classic editor',
	);

	/**
	 * Summary of the site.
	 *
	 * @return array<string,mixed>
	 */
	public static function detect(): array {
		$builder = self::site_builder();
		$theme   = wp_get_theme();
		return array(
			'builder'          => $builder,
			'builder_label'    => self::LABELS[ $builder ],
			'visual_editing'   => in_array( $builder, array( 'elementor', 'blocks', 'classic' ), true ),
			'theme'            => array(
				'name'    => $theme->get( 'Name' ),
				'version' => $theme->get( 'Version' ),
				'type'    => wp_is_block_theme() ? 'block' : 'classic',
				'parent'  => $theme->parent() ? $theme->parent()->get( 'Name' ) : '',
			),
			'elementor'        => array(
				'active'  => self::has_elementor(),
				'version' => defined( 'ELEMENTOR_VERSION' ) ? ELEMENTOR_VERSION : '',
				'pro'     => defined( 'ELEMENTOR_PRO_VERSION' ),
			),
			'woocommerce'      => array(
				'active'  => self::has_woocommerce(),
				'version' => defined( 'WC_VERSION' ) ? WC_VERSION : '',
			),
			'mcp_adapter'      => self::has_mcp_adapter(),
			'image_generation' => Images::ready(),
			'modules'          => array_values(
				array_filter(
					array(
						'core',
						self::has_elementor() ? 'elementor' : '',
						self::has_woocommerce() ? 'woocommerce' : '',
					)
				)
			),
			'environment'      => Settings::environment(),
			'locale'           => get_locale(),
			'multisite'        => is_multisite(),
			'wordpress'        => get_bloginfo( 'version' ),
			'pressley'         => PRESSLEY_VERSION,
			'name'             => get_bloginfo( 'name' ),
			'url'              => home_url( '/' ),
			'areas'            => array_combine( Settings::AREAS, array_map( array( Settings::class, 'area_enabled' ), Settings::AREAS ) ),
			'structural_rule'  => Settings::is_live() && ! Settings::get( 'allow_structural_on_live' ) ? 'staging_first' : 'allowed',
			'unsupported_note' => in_array( $builder, array( 'divi', 'wpbakery', 'bricks', 'beaver' ), true )
				? 'Pages built with this builder can be listed and their titles, status and plain content managed, but their visual layout cannot be edited with these tools.'
				: '',
		);
	}

	/**
	 * Builder a single post was made with.
	 *
	 * @param WP_Post $post Post.
	 * @return string elementor, blocks or classic.
	 */
	public static function post_builder( WP_Post $post ): string {
		if ( 'builder' === get_post_meta( $post->ID, '_elementor_edit_mode', true ) ) {
			return 'elementor';
		}
		return has_blocks( $post->post_content ) ? 'blocks' : 'classic';
	}

	/**
	 * Whether Elementor is active.
	 */
	public static function has_elementor(): bool {
		return defined( 'ELEMENTOR_VERSION' );
	}

	/**
	 * Whether WooCommerce is active.
	 */
	public static function has_woocommerce(): bool {
		return class_exists( 'WooCommerce' );
	}

	/**
	 * Whether the official MCP Adapter is active on this site.
	 */
	public static function has_mcp_adapter(): bool {
		return class_exists( '\WP\MCP\Core\McpAdapter' ) || class_exists( '\WP\MCP\Plugin' );
	}

	/**
	 * The builder the site mainly uses.
	 */
	private static function site_builder(): string {
		if ( self::has_elementor() ) {
			return 'elementor';
		}
		if ( defined( 'ET_BUILDER_VERSION' ) || 'Divi' === wp_get_theme()->get_template() ) {
			return 'divi';
		}
		if ( defined( 'BRICKS_VERSION' ) ) {
			return 'bricks';
		}
		if ( defined( 'WPB_VC_VERSION' ) ) {
			return 'wpbakery';
		}
		if ( class_exists( 'FLBuilder' ) ) {
			return 'beaver';
		}
		if ( class_exists( 'Classic_Editor' ) ) {
			return 'classic';
		}
		return 'blocks';
	}
}
