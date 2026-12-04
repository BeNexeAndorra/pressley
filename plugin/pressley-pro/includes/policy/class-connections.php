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
 *            "read"   the assistant may read but not change anything
 *   expires  Unix timestamp after which the connection stops working; 0 = never
 *   budget   changes allowed per day; 0 = no limit
 */
final class Connections {

	public const OPTION   = 'pressley_pro_connections';
	public const PROFILES = array( 'full', 'review', 'read' );

	/**
	 * Stored rules, keyed by connection ID.
	 *
	 * @return array<string,array{profile:string,expires:int,budget:int}>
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
	 * @return array{profile:string,expires:int,budget:int}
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
	 * @return array{profile:string,expires:int,budget:int}
	 */
	private static function sanitize( array $rule ): array {
		$profile = (string) ( $rule['profile'] ?? 'full' );
		return array(
			'profile' => in_array( $profile, self::PROFILES, true ) ? $profile : 'full',
			'expires' => max( 0, (int) ( $rule['expires'] ?? 0 ) ),
			'budget'  => max( 0, min( 10000, (int) ( $rule['budget'] ?? 0 ) ) ),
		);
	}
}
