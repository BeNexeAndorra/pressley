<?php
/**
 * SEO demo data for the integrations Playground (tests/e2e/seo.test.mjs).
 *
 * Two pages: one with SEO settings stored for both Yoast SEO and Rank Math,
 * one with no title or description (so the audit has something to find). Runs after seed.php;
 * idempotent, and never stops the boot if something goes wrong.
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

if ( ! function_exists( 'wp_insert_post' ) || get_option( 'pressley_seo_seeded' ) ) {
	return;
}

try {
	wp_set_current_user( 1 );

	$pressley_seo_page = static function ( string $title, string $content ): int {
		$existing = get_page_by_path( sanitize_title( $title ), OBJECT, 'page' );
		if ( $existing ) {
			return (int) $existing->ID;
		}
		$id = (int) wp_insert_post(
			wp_slash(
				array(
					'post_type'    => 'page',
					'post_title'   => $title,
					'post_name'    => sanitize_title( $title ),
					'post_content' => $content,
					'post_status'  => 'publish',
				)
			)
		);
		if ( $id && function_exists( 'pll_set_post_language' ) && function_exists( 'pll_default_language' ) && pll_default_language() ) {
			pll_set_post_language( $id, pll_default_language() );
		}
		return $id;
	};

	$pressley_seo_hours = $pressley_seo_page(
		'SEO Opening hours',
		"<!-- wp:paragraph -->\n<p>We are open every day: lunch from 12 to 16 h, dinner from 20 to 23 h.</p>\n<!-- /wp:paragraph -->"
	);
	$pressley_seo_dining = $pressley_seo_page(
		'SEO Private dining',
		"<!-- wp:paragraph -->\n<p>A private room for up to twenty guests, for family celebrations and company dinners.</p>\n<!-- /wp:paragraph -->"
	);

	if ( $pressley_seo_hours ) {
		$pressley_seo_title       = 'Opening hours | Restaurant El Roure';
		$pressley_seo_description = 'Opening hours of Restaurant El Roure: lunch from 12 to 16 h and dinner from 20 to 23 h, every day of the year. Book online.';
		$pressley_seo_meta        = array(
			// Yoast SEO.
			'_yoast_wpseo_title'      => $pressley_seo_title,
			'_yoast_wpseo_metadesc'   => $pressley_seo_description,
			'_yoast_wpseo_focuskw'    => 'opening hours',
			// Rank Math (installed but inactive at boot; the tests switch to it).
			'rank_math_title'         => $pressley_seo_title,
			'rank_math_description'   => $pressley_seo_description,
			'rank_math_focus_keyword' => 'opening hours,restaurant andorra',
		);
		foreach ( $pressley_seo_meta as $pressley_seo_key => $pressley_seo_value ) {
			update_post_meta( $pressley_seo_hours, $pressley_seo_key, wp_slash( $pressley_seo_value ) );
		}
		update_post_meta( $pressley_seo_hours, 'rank_math_robots', array( 'index' ) );
	}
	if ( $pressley_seo_dining ) {
		// "Always index" chosen explicitly in Yoast (same effect as the page default);
		// no Rank Math robots at all. Asking for noindex:false must change nothing.
		update_post_meta( $pressley_seo_dining, '_yoast_wpseo_meta-robots-noindex', '2' );
	}

	// Rank Math stays dormant until its registration step is done or skipped,
	// as a site owner does in its setup wizard. Only Rank Math reads this option.
	if ( false === get_option( 'rank_math_registration_skip', false ) ) {
		add_option( 'rank_math_registration_skip', true );
	}

	if ( $pressley_seo_hours && $pressley_seo_dining ) {
		update_option( 'pressley_seo_seeded', 1, false );
	}
} catch ( \Throwable $pressley_seo_error ) {
	error_log( 'Pressley SEO seed: ' . $pressley_seo_error->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- seed diagnostics.
}
