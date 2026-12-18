<?php
/**
 * Licence declared in wp-config.php.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\License;

defined( 'ABSPATH' ) || exit;

/**
 * Used when no licensing SDK is installed: development, staging, and BeNexe's own sites.
 *
 * Example, in wp-config.php:
 *
 *   define( 'PRESSLEY_PRO_PLAN', 'studio' );                 // solo, studio, agency, agency200
 *   define( 'PRESSLEY_PRO_EXPIRED', '2026-12-01' );          // optional: test the expired state
 *
 * Without PRESSLEY_PRO_PLAN there is no licence and the Pro features stay off.
 */
final class Constant_Adapter implements Adapter {

	/**
	 * {@inheritDoc}
	 */
	public function boot(): void {}

	/**
	 * {@inheritDoc}
	 */
	public function plan(): string {
		$plan = defined( 'PRESSLEY_PRO_PLAN' ) ? strtolower( (string) constant( 'PRESSLEY_PRO_PLAN' ) ) : '';
		return in_array( $plan, \Pressley\Pro\License::PLANS, true ) ? $plan : '';
	}

	/**
	 * {@inheritDoc}
	 */
	public function status(): string {
		if ( '' === $this->plan() ) {
			return 'none';
		}
		return $this->expired_at() > 0 ? 'expired' : 'active';
	}

	/**
	 * {@inheritDoc}
	 */
	public function expired_at(): int {
		if ( ! defined( 'PRESSLEY_PRO_EXPIRED' ) ) {
			return 0;
		}
		$when = strtotime( (string) constant( 'PRESSLEY_PRO_EXPIRED' ) . ' UTC' );
		return ( $when && $when <= time() ) ? (int) $when : 0;
	}

	/**
	 * {@inheritDoc}
	 */
	public function account_url(): string {
		return '';
	}

	/**
	 * {@inheritDoc}
	 */
	public function name(): string {
		return 'wp-config.php';
	}
}
