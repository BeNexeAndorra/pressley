<?php
/**
 * System maintenance that is safe to run from inside WordPress.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;

defined( 'ABSPATH' ) || exit;

/**
 * cache-flush. Updates and other system work run over WP-CLI from the MCP
 * server: the assistant user never holds the capabilities to install or
 * update code.
 */
final class System_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'cache-flush',
				'label'       => 'Clear the cache',
				'description' => 'Clears the WordPress object cache and the page cache of the common caching plugins, so visitors see the latest version.',
				'area'        => 'system',
				'write'       => true,
				'callback'    => array( $this, 'flush' ),
			),
		);
	}

	/**
	 * Clears every cache layer it knows about.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>
	 */
	public function flush( array $input, Change $change ): array {
		$cleared = array();

		wp_cache_flush();
		$cleared[] = 'object cache';

		$purgers = array(
			'WP Rocket'        => 'rocket_clean_domain',
			'W3 Total Cache'   => 'w3tc_flush_all',
			'WP Super Cache'   => 'wp_cache_clear_cache',
			'SiteGround'       => 'sg_cachepress_purge_cache',
			'WP Fastest Cache' => 'wpfc_clear_all_cache',
		);
		foreach ( $purgers as $name => $function ) {
			if ( function_exists( $function ) ) {
				$function();
				$cleared[] = $name;
			}
		}
		if ( has_action( 'litespeed_purge_all' ) ) {
			do_action( 'litespeed_purge_all' ); // phpcs:ignore WordPress.NamingConventions.PrefixAllGlobals.NonPrefixedHooknameFound -- LiteSpeed Cache's own hook.
			$cleared[] = 'LiteSpeed Cache';
		}
		if ( class_exists( 'autoptimizeCache' ) ) {
			\autoptimizeCache::clearall();
			$cleared[] = 'Autoptimize';
		}
		if ( Elementor_Tools::clear_css() ) {
			$cleared[] = 'Elementor CSS';
		}

		/**
		 * Fires when Pressley clears caches, so hosts and other plugins can clear theirs.
		 */
		do_action( 'pressley_flush_cache' );

		$change->describe(
			array(
				'object_type'  => 'system',
				'object_title' => __( 'Cache', 'benexe-pressley' ),
				'after'        => implode( ', ', $cleared ),
				'summary'      => __( 'Cache cleared', 'benexe-pressley' ),
			)
		);
		return array( 'cleared' => $cleared );
	}
}
