<?php
/**
 * Class autoloader.
 *
 * @package Pressley
 */

namespace Pressley;

defined( 'ABSPATH' ) || exit;

/**
 * Maps `Pressley\Abilities\Content_Tools` to
 * `includes/abilities/class-content-tools.php` (WordPress file naming).
 */
final class Autoloader {

	/**
	 * Registers the autoloader.
	 */
	public static function register(): void {
		spl_autoload_register( array( __CLASS__, 'load' ) );
	}

	/**
	 * Loads one class file.
	 *
	 * @param string $class_name Fully qualified class name.
	 */
	public static function load( string $class_name ): void {
		if ( ! str_starts_with( $class_name, __NAMESPACE__ . '\\' ) ) {
			return;
		}
		$relative = substr( $class_name, strlen( __NAMESPACE__ ) + 1 );
		$parts    = explode( '\\', $relative );
		$class    = array_pop( $parts );
		$dir      = $parts ? strtolower( implode( '/', $parts ) ) . '/' : '';
		$file     = PRESSLEY_DIR . 'includes/' . $dir . 'class-' . strtolower( str_replace( '_', '-', $class ) ) . '.php';
		if ( is_readable( $file ) ) {
			require_once $file;
		}
	}
}
