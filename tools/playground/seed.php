<?php
/**
 * Demo content for the local Playground site: a small restaurant website,
 * matching the examples used in the mockups and the guide.
 *
 * Runs once when the Playground boots. Not shipped with the plugin.
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

// Test helpers (development only): copied into mu-plugins so they load on every request.
if ( defined( 'WPMU_PLUGIN_DIR' ) && wp_mkdir_p( WPMU_PLUGIN_DIR ) ) {
	foreach ( glob( __DIR__ . '/mu-plugins/*.php' ) ?: array() as $pressley_helper ) {
		copy( $pressley_helper, WPMU_PLUGIN_DIR . '/' . basename( $pressley_helper ) );
	}
}

if ( get_option( 'pressley_demo_seeded' ) ) {
	return;
}

// Act as the site owner: administrators may save embeds, as on a real site.
wp_set_current_user( 1 );

wp_update_user(
	array(
		'ID'           => 1,
		'display_name' => 'Anna',
		'first_name'   => 'Anna',
	)
);

$pressley_page = static function ( string $title, string $content, string $status = 'publish' ): int {
	return (int) wp_insert_post(
		wp_slash(
			array(
				'post_type'    => 'page',
				'post_title'   => $title,
				'post_content' => $content,
				'post_status'  => $status,
			)
		)
	);
};

$pressley_home = $pressley_page(
	'Home',
	"<!-- wp:heading {\"level\":1} -->\n<h1 class=\"wp-block-heading\">Restaurant El Roure</h1>\n<!-- /wp:heading -->\n\n<!-- wp:paragraph -->\n<p>Mountain cooking, by the same family since 1998.</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:paragraph -->\n<p>Open every day from 12 to 16 h and from 20 to 23 h.</p>\n<!-- /wp:paragraph -->"
);

$pressley_page(
	'Menu',
	"<!-- wp:heading -->\n<h2 class=\"wp-block-heading\">Our menu</h2>\n<!-- /wp:heading -->\n\n<!-- wp:paragraph -->\n<p>Lunch menu: 15 €</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:paragraph -->\n<p>Tasting menu: 42 €</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:list -->\n<ul class=\"wp-block-list\"><!-- wp:list-item -->\n<li>Trinxat with black pudding</li>\n<!-- /wp:list-item -->\n\n<!-- wp:list-item -->\n<li>Grilled river trout</li>\n<!-- /wp:list-item -->\n\n<!-- wp:list-item -->\n<li>Crema catalana</li>\n<!-- /wp:list-item --></ul>\n<!-- /wp:list -->"
);

$pressley_page(
	'About us',
	"<!-- wp:paragraph -->\n<p>Family restaurant since 1998.</p>\n<!-- /wp:paragraph -->\n\n<!-- wp:html -->\n<iframe src=\"https://www.openstreetmap.org/export/embed.html?bbox=1.5,42.5,1.6,42.6\" width=\"600\" height=\"300\" title=\"Map\"></iframe>\n<!-- /wp:html -->"
);

$pressley_page( 'Contact', "<!-- wp:paragraph -->\n<p>Call us on +376 000 000 or write to hola@elroure.example.</p>\n<!-- /wp:paragraph -->" );

$pressley_legal   = $pressley_page( 'Legal notice', "<!-- wp:paragraph -->\n<p>Legal information about this website.</p>\n<!-- /wp:paragraph -->" );
$pressley_privacy = $pressley_page( 'Privacy policy', "<!-- wp:paragraph -->\n<p>How we treat your personal data.</p>\n<!-- /wp:paragraph -->" );

update_option( 'show_on_front', 'page' );
update_option( 'page_on_front', $pressley_home );

Pressley\Settings::update( array( 'locked_posts' => array( $pressley_legal, $pressley_privacy ) ) );

update_option( 'pressley_demo_seeded', 1, false );
