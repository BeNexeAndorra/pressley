<?php
/**
 * Add-on settings.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro;

defined( 'ABSPATH' ) || exit;

/**
 * Settings of the add-on, in one option, separate from Pressley's own.
 */
final class Settings {

	public const OPTION = 'pressley_pro_settings';

	/**
	 * Languages a report can be written in (WordPress locales).
	 */
	public const REPORT_LOCALES = array( 'en_US', 'ca', 'es_ES', 'fr_FR' );

	/**
	 * Defaults.
	 *
	 * @return array<string,mixed>
	 */
	public static function defaults(): array {
		return array(
			'agency_name'   => '',
			'agency_url'    => '',
			'agency_logo'   => '',
			'client_name'   => '',
			'report_locale' => '',
			'approval_lock' => true,
		);
	}

	/**
	 * All settings, sanitized.
	 *
	 * @return array<string,mixed>
	 */
	public static function all(): array {
		$stored = get_option( self::OPTION, array() );
		return self::sanitize( is_array( $stored ) ? $stored : array() );
	}

	/**
	 * One setting.
	 *
	 * @param string $key Key.
	 * @return mixed
	 */
	public static function get( string $key ) {
		return self::all()[ $key ] ?? null;
	}

	/**
	 * Saves a partial update.
	 *
	 * @param array<string,mixed> $changes Values.
	 */
	public static function update( array $changes ): void {
		update_option( self::OPTION, self::sanitize( array_merge( self::all(), $changes ) ), false );
	}

	/**
	 * Language of the client report: the setting, or the site's language when
	 * it is one of the supported ones, or English.
	 */
	public static function report_locale(): string {
		$chosen = (string) self::get( 'report_locale' );
		if ( in_array( $chosen, self::REPORT_LOCALES, true ) ) {
			return $chosen;
		}
		$site = get_locale();
		return in_array( $site, self::REPORT_LOCALES, true ) ? $site : 'en_US';
	}

	/**
	 * Sanitizes a full settings array.
	 *
	 * @param array<string,mixed> $raw Raw values.
	 * @return array<string,mixed>
	 */
	private static function sanitize( array $raw ): array {
		$defaults = self::defaults();
		$locale   = isset( $raw['report_locale'] ) ? (string) $raw['report_locale'] : '';
		return array(
			'agency_name'   => mb_substr( sanitize_text_field( (string) ( $raw['agency_name'] ?? '' ) ), 0, 80 ),
			'agency_url'    => esc_url_raw( (string) ( $raw['agency_url'] ?? '' ), array( 'https', 'http' ) ),
			'agency_logo'   => esc_url_raw( (string) ( $raw['agency_logo'] ?? '' ), array( 'https', 'http' ) ),
			'client_name'   => mb_substr( sanitize_text_field( (string) ( $raw['client_name'] ?? '' ) ), 0, 80 ),
			'report_locale' => in_array( $locale, self::REPORT_LOCALES, true ) ? $locale : '',
			'approval_lock' => array_key_exists( 'approval_lock', $raw ) ? (bool) $raw['approval_lock'] : $defaults['approval_lock'],
		);
	}
}
