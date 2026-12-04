<?php
/**
 * Rules for each connection.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Policy;

use Pressley\Assistant_User;
use Pressley\OAuth;

defined( 'ABSPATH' ) || exit;

/**
 * Each connection (an app connected with the connector address, or the access
 * key) has a profile, an optional expiry and an optional daily budget.
 *
 * Fields:
 *   profile  "full"   the owner's Permissions apply as usual
 *            "review" every change waits for approval
 *            "drafts" the assistant may only work on drafts, never on what is published
 *            "read"   the assistant may read but not change anything
 *   areas    permission areas this connection may use (empty = all the owner allows)
 *   ips      addresses the connection may call from (empty = any)
 *   expires  Unix timestamp after which the connection stops working; 0 = never
 *   budget   changes allowed per day; 0 = no limit
 */
final class Connections {

	public const OPTION   = 'pressley_pro_connections';
	public const PROFILES = array( 'full', 'review', 'drafts', 'read' );
	public const AREAS    = array( 'content', 'design', 'store', 'system' );

	/**
	 * Stored rules, keyed by connection ID.
	 *
	 * @return array<string,array<string,mixed>>
	 */
	public static function all(): array {
		$stored = get_option( self::OPTION, array() );
		$out    = array();
		foreach ( is_array( $stored ) ? $stored : array() as $id => $rule ) {
			$out[ (string) $id ] = self::sanitize( is_array( $rule ) ? $rule : array() );
		}
		return $out;
	}

	/**
	 * Rules of one connection (defaults when none were set).
	 *
	 * @param string $id Connection ID ("oauth:…" or "key").
	 * @return array<string,mixed>
	 */
	public static function get( string $id ): array {
		return self::all()[ $id ] ?? self::sanitize( array() );
	}

	/**
	 * Saves the rules of one connection.
	 *
	 * @param string              $id   Connection ID.
	 * @param array<string,mixed> $rule Rules.
	 */
	public static function set( string $id, array $rule ): void {
		$all        = self::all();
		$all[ $id ] = self::sanitize( $rule );
		update_option( self::OPTION, $all, false );
	}

	/**
	 * Connections that exist now, with a label, for the dashboard.
	 *
	 * @return array<int,array{id:string,label:string,last_used:string}>
	 */
	public static function existing(): array {
		$list = array();
		foreach ( OAuth::connections() as $app ) {
			$list[] = array(
				'id'        => 'oauth:' . $app['id'],
				'label'     => (string) $app['name'],
				'last_used' => (string) $app['last_used'],
			);
		}
		if ( Assistant_User::is_active() ) {
			$list[] = array(
				'id'        => 'key',
				'label'     => __( 'Access key (Claude Code, Cursor, local models)', 'pressley-pro' ),
				'last_used' => '',
			);
		}
		return $list;
	}

	/**
	 * Sanitizes one rule.
	 *
	 * @param array<string,mixed> $rule Raw rule.
	 * @return array<string,mixed>
	 */
	private static function sanitize( array $rule ): array {
		$profile = (string) ( $rule['profile'] ?? 'full' );
		$ips     = is_array( $rule['ips'] ?? null ) ? $rule['ips'] : preg_split( '/[\s,]+/', (string) ( $rule['ips'] ?? '' ) );
		return array(
			'profile' => in_array( $profile, self::PROFILES, true ) ? $profile : 'full',
			'expires' => max( 0, (int) ( $rule['expires'] ?? 0 ) ),
			'budget'  => max( 0, min( 10000, (int) ( $rule['budget'] ?? 0 ) ) ),
			'areas'   => array_values( array_intersect( self::AREAS, array_map( 'strval', (array) ( $rule['areas'] ?? array() ) ) ) ),
			'ips'     => array_values(
				array_filter(
					array_map( 'trim', array_slice( (array) $ips, 0, 20 ) ),
					static function ( string $ip ): bool {
						$parts = explode( '/', $ip );
						return false !== filter_var( $parts[0], FILTER_VALIDATE_IP ) && ( ! isset( $parts[1] ) || ctype_digit( $parts[1] ) );
					}
				)
			),
		);
	}

	/**
	 * Whether an address matches one of the allowed ones (exact or CIDR).
	 *
	 * @param string   $ip      Caller's address.
	 * @param string[] $allowed Allowed addresses or ranges.
	 */
	public static function ip_allowed( string $ip, array $allowed ): bool {
		if ( ! $allowed ) {
			return true;
		}
		$packed = @inet_pton( $ip ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- invalid input returns false.
		if ( false === $packed ) {
			return false;
		}
		foreach ( $allowed as $range ) {
			$parts = explode( '/', $range );
			$net   = @inet_pton( $parts[0] ); // phpcs:ignore WordPress.PHP.NoSilencedErrors.Discouraged -- invalid input returns false.
			if ( false === $net || strlen( $net ) !== strlen( $packed ) ) {
				continue;
			}
			$bits = isset( $parts[1] ) ? min( (int) $parts[1], strlen( $net ) * 8 ) : strlen( $net ) * 8;
			$full = intdiv( $bits, 8 );
			if ( substr( $packed, 0, $full ) !== substr( $net, 0, $full ) ) {
				continue;
			}
			$rest = $bits % 8;
			if ( 0 === $rest || ( ( ord( $packed[ $full ] ) ^ ord( $net[ $full ] ) ) & ( 0xFF << ( 8 - $rest ) ) & 0xFF ) === 0 ) {
				return true;
			}
		}
		return false;
	}
}
