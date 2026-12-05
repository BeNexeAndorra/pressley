<?php
/**
 * Removes everything Pressley stored when the plugin is deleted.
 *
 * @package Pressley
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

require_once __DIR__ . '/includes/class-autoloader.php';
if ( ! defined( 'PRESSLEY_DIR' ) ) {
	define( 'PRESSLEY_DIR', plugin_dir_path( __FILE__ ) );
}
Pressley\Autoloader::register();

global $wpdb;

Pressley\Assistant_User::delete();

foreach ( Pressley\Installer::tables() as $pressley_table ) {
	$wpdb->query( $wpdb->prepare( 'DROP TABLE IF EXISTS %i', $pressley_table ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.DirectDatabaseQuery.SchemaChange -- removing the plugin's own tables on uninstall.
}

foreach ( array( 'pressley_settings', 'pressley_connection', 'pressley_db_version', 'pressley_images', 'pressley_images_usage' ) as $pressley_option ) {
	delete_option( $pressley_option );
}

wp_clear_scheduled_hook( 'pressley_daily' );
