<?php
/**
 * The owner's own rules for abilities registered by other plugins.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Policy;

use Pressley\Foreign_Abilities;
use Pressley\Pro\Features;

defined( 'ABSPATH' ) || exit;

/**
 * Pressley already judges other plugins' abilities with a fixed policy. The
 * bridge adds the owner's decisions on top: block any ability by name, and
 * keep every ability that appears after a plugin update blocked until the
 * owner has looked at it (an update can add public abilities silently).
 *
 * It only adds names to the "blocked" list of Pressley's policy, so it can
 * never allow what Pressley refuses.
 */
final class Bridge {

	public const BLOCKED_OPTION = 'pressley_pro_bridge_blocked';
	public const KNOWN_OPTION   = 'pressley_pro_bridge_known';

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_filter( 'pressley_foreign_ability_policy', array( __CLASS__, 'policy' ), 20 );
	}

	/**
	 * Adds the owner's blocks and the unreviewed abilities to Pressley's policy.
	 *
	 * @param array<string,mixed> $policy Policy.
	 * @return array<string,mixed>
	 */
	public static function policy( $policy ): array {
		$policy = is_array( $policy ) ? $policy : array();
		if ( ! Features::enabled( 'bridge' ) ) {
			return $policy;
		}
		$blocked           = array_merge( (array) ( $policy['blocked'] ?? array() ), self::blocked(), self::unreviewed() );
		$policy['blocked'] = array_values( array_unique( array_map( 'strval', $blocked ) ) );
		return $policy;
	}

	/**
	 * Abilities the owner blocked.
	 *
	 * @return string[]
	 */
	public static function blocked(): array {
		return array_map( 'strval', (array) get_option( self::BLOCKED_OPTION, array() ) );
	}

	/**
	 * Abilities registered now by other plugins, with Pressley's verdict.
	 *
	 * @return array<int,array{name:string,label:string,readonly:bool,verdict:string,reason:string,blocked:bool,new:bool}>
	 */
	public static function inventory(): array {
		if ( ! function_exists( 'wp_get_abilities' ) ) {
			return array();
		}
		$base    = Foreign_Abilities::defaults();
		$blocked = self::blocked();
		$known   = self::known();
		$out     = array();
		foreach ( wp_get_abilities() as $ability ) {
			$name = (string) $ability->get_name();
			if ( str_starts_with( $name, 'pressley/' ) || str_starts_with( $name, 'mcp-adapter/' ) ) {
				continue;
			}
			$meta     = (array) $ability->get_meta();
			$readonly = ! empty( $meta['annotations']['readonly'] );
			$decision = Foreign_Abilities::decide( $name, $readonly, $base );
			$out[]    = array(
				'name'     => $name,
				'label'    => (string) $ability->get_label(),
				'readonly' => $readonly,
				'verdict'  => $decision['verdict'],
				'reason'   => $decision['reason'],
				'blocked'  => in_array( $name, $blocked, true ),
				'new'      => ! in_array( $name, $known, true ),
			);
		}
		usort(
			$out,
			static function ( array $a, array $b ): int {
				return strcmp( $a['name'], $b['name'] );
			}
		);
		return $out;
	}

	/**
	 * Saves the owner's review: the blocked list, and every ability listed now as known.
	 *
	 * @param string[] $blocked Names to block.
	 */
	public static function save( array $blocked ): void {
		$names = wp_list_pluck( self::inventory(), 'name' );
		update_option( self::BLOCKED_OPTION, array_values( array_intersect( array_map( 'strval', $blocked ), $names ) ), false );
		update_option( self::KNOWN_OPTION, array_values( array_unique( array_merge( self::known(), $names ) ) ), false );
	}

	/**
	 * Names the owner has reviewed. Empty until the first review, when every
	 * ability present counts as reviewed (nothing is blocked retroactively).
	 *
	 * @return string[]
	 */
	public static function known(): array {
		$known = get_option( self::KNOWN_OPTION, null );
		return is_array( $known ) ? array_map( 'strval', $known ) : array();
	}

	/**
	 * Abilities that appeared after the owner's first review.
	 *
	 * @return string[]
	 */
	private static function unreviewed(): array {
		if ( null === get_option( self::KNOWN_OPTION, null ) || ! function_exists( 'wp_get_abilities' ) ) {
			return array();
		}
		$known = self::known();
		$new   = array();
		foreach ( wp_get_abilities() as $ability ) {
			$name = (string) $ability->get_name();
			if ( ! str_starts_with( $name, 'pressley/' ) && ! str_starts_with( $name, 'mcp-adapter/' ) && ! in_array( $name, $known, true ) ) {
				$new[] = $name;
			}
		}
		return $new;
	}
}
