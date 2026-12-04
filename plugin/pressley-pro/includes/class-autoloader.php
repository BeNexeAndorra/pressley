<?php
/**
 * Class autoloader.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro;

defined( 'ABSPATH' ) || exit;

/**
 * Maps `Pressley\Pro\Dossier\Export` to `includes/dossier/class-export.php`
 * and `Pressley\Pro\License\Adapter` to `includes/license/interface-adapter.php`.
 */
final class Autoloader {

	/**
	 * Registers the autoloader.
	 */
	public static function register(): void {
		spl_autoload_register( array( __CLASS__, 'load' ) );
	}

	/**
	 * Loads one class or interface file.
	 *
	 * @param string $class_name Fully qualified class name.
	 */
	public static function load( string $class_name ): void {
		if ( ! str_starts_with( $class_name, __NAMESPACE__ . '\\' ) ) {
			return;
		}
		$relative = substr( $class_name, strlen( __NAMESPACE__ ) + 1 );
		$parts    = explode( '\\', $relative );
		$class    = strtolower( str_replace( '_', '-', array_pop( $parts ) ) );
		$dir      = PRESSLEY_PRO_DIR . 'includes/' . ( $parts ? strtolower( implode( '/', $parts ) ) . '/' : '' );
		foreach ( array( 'class-', 'interface-' ) as $prefix ) {
			$file = $dir . $prefix . $class . '.php';
			if ( is_readable( $file ) ) {
				require_once $file;
				return;
			}
		}
	}
}
