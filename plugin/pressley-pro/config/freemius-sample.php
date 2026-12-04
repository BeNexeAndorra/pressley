<?php
/**
 * Freemius product configuration.
 *
 * Copy to config/freemius.php once the product exists in the Freemius
 * dashboard, and put the Freemius WordPress SDK in vendor/freemius/
 * (composer require freemius/wordpress-sdk). Until both are present the
 * add-on reads the licence from wp-config.php (see class-constant-adapter.php).
 *
 * Plan names in the dashboard must be: Solo, Studio, Agency, Agency 200.
 *
 * @package Pressley\Pro
 */

defined( 'ABSPATH' ) || exit;

return array(
	'id'         => '',      // Product ID, e.g. '12345'.
	'public_key' => '',      // Public key, e.g. 'pk_…'. The secret key never goes in the plugin.
);
