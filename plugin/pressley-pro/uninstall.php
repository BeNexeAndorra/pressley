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
