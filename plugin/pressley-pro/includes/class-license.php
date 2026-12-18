<?php
/**
 * Licence and plan.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro;

defined( 'ABSPATH' ) || exit;

/**
 * The single place the add-on asks what was bought. Features never call a
 * licensing SDK directly.
 *
 * What an expired licence does is decided here and in Features, not by the
 * SDK: the add-on stops adding new behaviour, keeps everything it recorded
 * readable, and lets the owner export it for GRACE_DAYS more. Pressley's own
 * safety features live in the free plugin and are never affected.
 */
final class License {

	/**
	 * Plans, lowest first.
	 */
	public const PLANS = array( 'solo', 'studio', 'agency', 'agency200' );

	/**
	 * Days after expiry during which recorded data can still be exported.
	 */
	public const GRACE_DAYS = 30;

	/**
	 * Provider in use.
	 *
	 * @var License\Adapter|null
	 */
	private static ?License\Adapter $adapter = null;

	/**
	 * Picks the provider and starts it. Runs while the plugin file loads.
	 */
	public static function boot(): void {
		$adapter = self::adapter();
		// Without Freemius the licence form is offered, so a key can be pasted at any time.
		if ( ! $adapter instanceof License\Freemius_Adapter ) {
			License\Portal::register();
		}
		$adapter->boot();
	}

	/**
	 * Provider in use, first match wins:
	 *   1. Freemius, when its SDK and configuration are installed;
	 *   2. a BeNexe licence key, when one is stored on the site;
	 *   3. the wp-config.php constants.
	 */
	public static function adapter(): License\Adapter {
		if ( null === self::$adapter ) {
			if ( License\Freemius_Adapter::available() ) {
				self::$adapter = new License\Freemius_Adapter();
			} elseif ( License\Portal::has_key() ) {
				self::$adapter = new License\Portal_Adapter();
			} else {
				self::$adapter = new License\Constant_Adapter();
			}
		}
		return self::$adapter;
	}

	/**
	 * "active", "trial", "expired" or "none".
	 */
	public static function status(): string {
		$status = self::adapter()->status();
		return in_array( $status, array( 'active', 'trial', 'expired', 'none' ), true ) ? $status : 'none';
	}

	/**
	 * Plan in force ("" without a working licence). Trials count as the plan tried.
	 */
	public static function tier(): string {
		return in_array( self::status(), array( 'active', 'trial' ), true ) ? self::adapter()->plan() : '';
	}

	/**
	 * Plan that was bought, even if expired.
	 */
	public static function plan(): string {
		return self::adapter()->plan();
	}

	/**
	 * Rank of a plan (0 for none).
	 *
	 * @param string $plan Plan name.
	 */
	public static function rank( string $plan ): int {
		$index = array_search( $plan, self::PLANS, true );
		return false === $index ? 0 : (int) $index + 1;
	}

	/**
	 * Whether an expired licence is still inside the export grace period.
	 */
	public static function in_grace(): bool {
		if ( 'expired' !== self::status() ) {
			return false;
		}
		$expired = self::adapter()->expired_at();
		return $expired > 0 && time() - $expired < self::GRACE_DAYS * DAY_IN_SECONDS;
	}
}
