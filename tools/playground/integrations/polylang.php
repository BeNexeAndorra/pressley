<?php
/**
 * Multilingual demo data for the integrations Playground (Polylang):
 * Catalan (default), Spanish and English; the seeded pages in Catalan; the
 * "Menu" page translated into Spanish ("Menú") and linked; one page with no
 * language yet; and one Elementor page in Catalan.
 *
 * Runs after tools/playground/seed.php. Defensive and idempotent: it does
 * nothing when Polylang is missing, runs once, and never stops the boot.
 * Not shipped with the plugin.
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

if ( get_option( 'pressley_polylang_seeded' ) || ! class_exists( 'PLL_Model' ) || ! class_exists( '\WP_Syntex\Polylang\Options\Options' ) ) {
	return;
}

try {
	wp_set_current_user( 1 );

	// This boot request has no Polylang context (there were no languages when
	// it started), so work with a model of our own.
	$pressley_pll_options = new \WP_Syntex\Polylang\Options\Options();
	$pressley_pll         = new PLL_Model( $pressley_pll_options );
	$pressley_pll->set_languages_ready();

	foreach (
		array(
			array(
				'locale'     => 'ca',
				'slug'       => 'ca',
				'term_group' => 0,
			),
			array(
				'locale'     => 'es_ES',
				'slug'       => 'es',
				'term_group' => 1,
			),
			array(
				'locale'     => 'en_US',
				'slug'       => 'en',
				'term_group' => 2,
			),
		) as $pressley_pll_language
	) {
		if ( ! $pressley_pll->languages->get( $pressley_pll_language['slug'] ) ) {
			unset( $pressley_pll_language['slug'] ); // Name, code and flag come from Polylang's own list.
			$pressley_pll_added = $pressley_pll->languages->add( $pressley_pll_language );
			if ( is_wp_error( $pressley_pll_added ) ) {
				throw new RuntimeException( $pressley_pll_added->get_error_message() );
			}
		}
	}
	if ( 'ca' !== $pressley_pll_options->get( 'default_lang' ) ) {
		$pressley_pll_options->set( 'default_lang', 'ca' );
	}
	$pressley_pll_options->save();
	$pressley_pll->languages->clean_cache();
	// Polylang's own options object saves at shutdown too; make sure ours wins.
	add_action(
		'shutdown',
		static function () {
			$stored = get_option( 'polylang' );
			if ( is_array( $stored ) && 'ca' !== ( $stored['default_lang'] ?? '' ) ) {
				$stored['default_lang'] = 'ca';
				update_option( 'polylang', $stored );
			}
		},
		1001
	);

	// Every page that exists now is Catalan.
	$pressley_pll_pages = get_posts(
		array(
			'post_type'      => 'page',
			'post_status'    => array( 'publish', 'draft', 'private', 'pending' ),
			'posts_per_page' => -1,
			'fields'         => 'ids',
		)
	);
	foreach ( $pressley_pll_pages as $pressley_pll_page ) {
		if ( ! $pressley_pll->post->get_language( (int) $pressley_pll_page ) ) {
			$pressley_pll->post->set_language( (int) $pressley_pll_page, 'ca' );
		}
	}

	$pressley_pll_insert = static function ( string $title, string $content ): int {
		$id = wp_insert_post(
			wp_slash(
				array(
					'post_type'    => 'page',
					'post_title'   => $title,
					'post_content' => $content,
					'post_status'  => 'publish',
				)
			),
			true
		);
		return is_wp_error( $id ) ? 0 : (int) $id;
	};

	// The Menu page and its Spanish translation, linked.
	$pressley_pll_menu = get_posts(
		array(
			'post_type'      => 'page',
			'title'          => 'Menu',
			'posts_per_page' => 1,
			'fields'         => 'ids',
		)
	);
	if ( $pressley_pll_menu ) {
		$pressley_pll_menu = (int) $pressley_pll_menu[0];
		$pressley_pll_es   = $pressley_pll_insert(
			'Menú',
			"<!-- wp:heading -->\n<h2 class=\"wp-block-heading\">Nuestro menú</h2>\n<!-- /wp:heading -->\n\n<!-- wp:paragraph -->\n<p>Menú del día: 15 €</p>\n<!-- /wp:paragraph -->"
		);
		if ( $pressley_pll_es ) {
			$pressley_pll->post->set_language( $pressley_pll_es, 'es' );
			$pressley_pll->post->save_translations(
				$pressley_pll_menu,
				array(
					'ca' => $pressley_pll_menu,
					'es' => $pressley_pll_es,
				)
			);
		}
	}

	// A page nobody assigned a language to yet.
	$pressley_pll_insert( 'Summer opening hours', "<!-- wp:paragraph -->\n<p>From June to September we also open on Monday evenings.</p>\n<!-- /wp:paragraph -->" );

	// An Elementor page in Catalan (only when Elementor is active).
	if ( defined( 'ELEMENTOR_VERSION' ) ) {
		$pressley_pll_wine = $pressley_pll_insert( 'Wine list', '<p>Red and white wines from the Pyrenees.</p>' );
		if ( $pressley_pll_wine ) {
			$pressley_pll_data = array(
				array(
					'id'       => 'a1b2c3d',
					'elType'   => 'container',
					'settings' => array(),
					'elements' => array(
						array(
							'id'         => 'e4f5a6b',
							'elType'     => 'widget',
							'widgetType' => 'text-editor',
							'settings'   => array( 'editor' => '<p>Red and white wines from the Pyrenees.</p>' ),
							'elements'   => array(),
						),
					),
				),
			);
			update_post_meta( $pressley_pll_wine, '_elementor_edit_mode', 'builder' );
			update_post_meta( $pressley_pll_wine, '_elementor_template_type', 'wp-page' );
			update_post_meta( $pressley_pll_wine, '_elementor_version', ELEMENTOR_VERSION );
			update_post_meta( $pressley_pll_wine, '_elementor_data', wp_slash( (string) wp_json_encode( $pressley_pll_data ) ) );
			$pressley_pll->post->set_language( $pressley_pll_wine, 'ca' );
		}
	}

	update_option( 'pressley_polylang_seeded', 1, false );
} catch ( \Throwable $pressley_pll_error ) {
	error_log( 'Pressley Polylang seed: ' . $pressley_pll_error->getMessage() ); // phpcs:ignore WordPress.PHP.DevelopmentFunctions.error_log_error_log -- Playground seed only.
}
