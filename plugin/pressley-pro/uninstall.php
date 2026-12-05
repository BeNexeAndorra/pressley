<?php
/**
 * Removes the add-on's own settings. The dossier lives in Pressley's change
 * log and stays there; it goes only when Pressley itself is deleted.
 *
 * @package Pressley\Pro
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

delete_option( 'pressley_pro_settings' );
delete_option( 'pressley_pro_approved_items' );
delete_option( 'pressley_pro_license' );
wp_clear_scheduled_hook( 'pressley_pro_license_check' );
delete_site_transient( 'pressley_pro_update_info' );
