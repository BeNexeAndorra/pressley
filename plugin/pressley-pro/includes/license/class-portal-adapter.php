<?php
/**
 * Licence keys sold by BeNexe.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\License;

defined( 'ABSPATH' ) || exit;

/**
 * Answers from the licence the server last described (License\Portal), so a
 * normal page load never makes a network call.
 *
 * In use when a key is stored on the site and no Freemius SDK is installed.
 * A licence the server called active counts as expired once the day after
 * its expiry date begins (UTC), even if the daily check could not reach the
 * server; a revoked licence, or a key or activation the server no longer
 * knows, counts as no licence.
 */
final class Portal_Adapter implements Adapter {

	/**
	 * {@inheritDoc}
	 */
	public function boot(): void {
		Portal::register();
	}

	/**
	 * Licence last described by the server, or null.
	 *
	 * @return array<string,mixed>|null
	 */
	private function license(): ?array {
		return Portal::is_activated() ? Portal::stored()['license'] : null;
	}

	/**
	 * {@inheritDoc}
	 */
	public function plan(): string {
		$license = $this->license();
		return null === $license ? '' : (string) $license['plan'];
	}

	/**
	 * {@inheritDoc}
	 */
	public function status(): string {
		$license = $this->license();
		if ( null === $license || '' === $license['plan'] ) {
			return 'none';
		}
		if ( 'expired' === $license['status'] ) {
			return 'expired';
		}
		if ( 'active' === $license['status'] ) {
			$end = $this->end_of( $license );
			return ( $end > 0 && $end <= time() ) ? 'expired' : 'active';
		}
		return 'none';
	}

	/**
	 * {@inheritDoc}
	 */
	public function expired_at(): int {
		if ( 'expired' !== $this->status() ) {
			return 0;
		}
		$end = $this->end_of( (array) $this->license() );
		// Expired without a date: count the grace period from the check that said so.
		return $end > 0 ? $end : (int) Portal::stored()['last_checked'];
	}

	/**
	 * First second after the licence's last day (UTC), or 0 without an end date.
	 *
	 * @param array<string,mixed> $license Licence.
	 */
	private function end_of( array $license ): int {
		if ( empty( $license['expires_at'] ) ) {
			return 0;
		}
		$day = strtotime( (string) $license['expires_at'] . ' 00:00:00 UTC' );
		return $day ? (int) $day + DAY_IN_SECONDS : 0;
	}

	/**
	 * {@inheritDoc}
	 */
	public function account_url(): string {
		return Portal::server();
	}

	/**
	 * {@inheritDoc}
	 */
	public function name(): string {
		return 'BeNexe';
	}
}
