<?php
/**
 * Site-owner settings: what the assistant may touch.
 *
 * @package Pressley
 */

namespace Pressley;

defined( 'ABSPATH' ) || exit;

/**
 * Reads and writes the `pressley_settings` option.
 *
 * Defaults are least-privilege: only the Content area is on.
 */
final class Settings {

	public const OPTION = 'pressley_settings';

	/**
	 * Areas a site owner can switch on and off.
	 */
	public const AREAS = array( 'content', 'design', 'store', 'system' );

	/**
	 * Per-request cache.
	 *
	 * @var array<string,mixed>|null
	 */
	private static ?array $cache = null;

	/**
	 * Default settings.
	 *
	 * @return array<string,mixed>
	 */
	public static function defaults(): array {
		return array(
			'areas'                    => array(
				'content' => true,
				'design'  => false,
				'store'   => false,
				'system'  => false,
			),
			'locked_posts'             => array(),
			'retention_days'           => 30,
			'allow_structural_on_live' => false,
			'environment'              => '',
			'write_limit'              => 60,
			'require_approval'         => false,
		);
	}

	/**
	 * All settings, sanitized and merged with defaults.
	 *
	 * @return array<string,mixed>
	 */
	public static function all(): array {
		if ( null === self::$cache ) {
			$stored      = get_option( self::OPTION, array() );
			self::$cache = self::sanitize( is_array( $stored ) ? $stored : array() );
		}
		return self::$cache;
	}

	/**
	 * One setting.
	 *
	 * @param string $key Setting key.
	 * @return mixed
	 */
	public static function get( string $key ) {
		return self::all()[ $key ] ?? null;
	}

	/**
	 * Applies a partial update and returns the full, sanitized settings.
	 *
	 * @param array<string,mixed> $changes Partial settings.
	 * @return array<string,mixed>
	 */
	public static function update( array $changes ): array {
		$current = self::all();
		if ( isset( $changes['areas'] ) && is_array( $changes['areas'] ) ) {
			$changes['areas'] = array_merge( $current['areas'], $changes['areas'] );
		}
		$next = self::sanitize( array_merge( $current, $changes ) );
		update_option( self::OPTION, $next, false );
		self::$cache = $next;
		return $next;
	}

	/**
	 * How long copies and waiting proposals are kept, in days.
	 */
	public static function retention_days(): int {
		/**
		 * Filters how many days copies of changes are kept. The owner's setting
		 * is the starting point; add-ons may only lengthen it.
		 *
		 * @param int $days Days from the Permissions screen.
		 */
		$days = (int) apply_filters( 'pressley_retention_days', (int) self::get( 'retention_days' ) );
		return max( (int) self::get( 'retention_days' ), min( 3650, $days ) );
	}

	/**
	 * Forgets the per-request cache (used by tests and after uninstall).
	 */
	public static function flush(): void {
		self::$cache = null;
	}

	/**
	 * Whether the owner switched an area on. The connection mode chosen in the
	 * wizard narrows this further: "light" only ever allows Content.
	 *
	 * @param string $area One of self::AREAS.
	 */
	public static function area_enabled( string $area ): bool {
		if ( ! in_array( $area, self::AREAS, true ) ) {
			return false;
		}
		if ( 'content' !== $area && 'light' === Assistant_User::connection()['mode'] ) {
			return false;
		}
		return ! empty( self::all()['areas'][ $area ] );
	}

	/**
	 * IDs of the pages the assistant can never modify.
	 *
	 * @return int[]
	 */
	public static function locked_posts(): array {
		return self::all()['locked_posts'];
	}

	/**
	 * Whether a post is locked.
	 *
	 * @param int $post_id Post ID.
	 */
	public static function is_locked( int $post_id ): bool {
		return in_array( $post_id, self::locked_posts(), true );
	}

	/**
	 * "production" or "staging". Anything that is not explicitly production
	 * (staging, development, local) counts as a safe place to experiment.
	 */
	public static function environment(): string {
		$override = self::all()['environment'];
		if ( '' !== $override ) {
			return $override;
		}
		return 'production' === wp_get_environment_type() ? 'production' : 'staging';
	}

	/**
	 * Whether this is the live site.
	 */
	public static function is_live(): bool {
		return 'production' === self::environment();
	}

	/**
	 * Sanitizes a full settings array.
	 *
	 * @param array<string,mixed> $raw Raw values.
	 * @return array<string,mixed>
	 */
	private static function sanitize( array $raw ): array {
		$defaults = self::defaults();
		$areas    = array();
		foreach ( self::AREAS as $area ) {
			$areas[ $area ] = isset( $raw['areas'][ $area ] ) ? (bool) $raw['areas'][ $area ] : $defaults['areas'][ $area ];
		}
		$locked = array();
		if ( isset( $raw['locked_posts'] ) && is_array( $raw['locked_posts'] ) ) {
			$locked = array_values( array_unique( array_filter( array_map( 'absint', $raw['locked_posts'] ) ) ) );
		}
		$environment = isset( $raw['environment'] ) ? (string) $raw['environment'] : '';
		if ( ! in_array( $environment, array( '', 'production', 'staging' ), true ) ) {
			$environment = '';
		}
		return array(
			'areas'                    => $areas,
			'locked_posts'             => $locked,
			'retention_days'           => max( 1, min( 365, absint( $raw['retention_days'] ?? $defaults['retention_days'] ) ) ),
			'allow_structural_on_live' => ! empty( $raw['allow_structural_on_live'] ),
			'environment'              => $environment,
			'write_limit'              => max( 1, min( 1000, absint( $raw['write_limit'] ?? $defaults['write_limit'] ) ) ),
			'require_approval'         => ! empty( $raw['require_approval'] ),
		);
	}
}
