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
	 * Settings a hub may copy from one site to another (policy templates).
	 * Site-specific ones (pages, people, addresses) are left out.
	 */
	public const POLICY_KEYS = array( 'approval_lock', 'injection_shield', 'quiet_from', 'quiet_to', 'two_person_front' );

	/**
	 * Defaults.
	 *
	 * @return array<string,mixed>
	 */
	public static function defaults(): array {
		return array(
			'agency_name'      => '',
			'agency_url'       => '',
			'agency_logo'      => '',
			'client_name'      => '',
			'report_locale'    => '',
			'approval_lock'    => true,
			'injection_shield' => true,
			'quiet_from'       => '',
			'quiet_to'         => '',
			'two_person_front' => false,
			'two_person_ids'   => array(),
			'approval_email'   => '',
			'approval_user'    => 0,
			'watch_urls'       => '',
			'mask_personal'    => true,
			'report_email'     => '',
			'brand_name'       => '',
			'brand_owner'      => 0,
			'brand_hide_pro'   => false,
			'legal_hold'       => false,
			'export_redact'    => false,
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
			'agency_name'      => mb_substr( sanitize_text_field( (string) ( $raw['agency_name'] ?? '' ) ), 0, 80 ),
			'agency_url'       => esc_url_raw( (string) ( $raw['agency_url'] ?? '' ), array( 'https', 'http' ) ),
			'agency_logo'      => esc_url_raw( (string) ( $raw['agency_logo'] ?? '' ), array( 'https', 'http' ) ),
			'client_name'      => mb_substr( sanitize_text_field( (string) ( $raw['client_name'] ?? '' ) ), 0, 80 ),
			'report_locale'    => in_array( $locale, self::REPORT_LOCALES, true ) ? $locale : '',
			'approval_lock'    => array_key_exists( 'approval_lock', $raw ) ? (bool) $raw['approval_lock'] : $defaults['approval_lock'],
			'injection_shield' => array_key_exists( 'injection_shield', $raw ) ? (bool) $raw['injection_shield'] : $defaults['injection_shield'],
			'quiet_from'       => self::time( $raw['quiet_from'] ?? '' ),
			'quiet_to'         => self::time( $raw['quiet_to'] ?? '' ),
			'two_person_front' => ! empty( $raw['two_person_front'] ),
			'two_person_ids'   => array_values( array_unique( array_filter( array_map( 'absint', is_array( $raw['two_person_ids'] ?? null ) ? $raw['two_person_ids'] : wp_parse_id_list( (string) ( $raw['two_person_ids'] ?? '' ) ) ) ) ) ),
			'approval_email'   => sanitize_email( (string) ( $raw['approval_email'] ?? '' ) ),
			'approval_user'    => absint( $raw['approval_user'] ?? 0 ),
			'mask_personal'    => array_key_exists( 'mask_personal', $raw ) ? (bool) $raw['mask_personal'] : $defaults['mask_personal'],
			'report_email'     => sanitize_email( (string) ( $raw['report_email'] ?? '' ) ),
			'brand_name'       => mb_substr( sanitize_text_field( (string) ( $raw['brand_name'] ?? '' ) ), 0, 40 ),
			'brand_owner'      => absint( $raw['brand_owner'] ?? 0 ),
			'brand_hide_pro'   => ! empty( $raw['brand_hide_pro'] ),
			'legal_hold'       => ! empty( $raw['legal_hold'] ),
			'export_redact'    => ! empty( $raw['export_redact'] ),
			'watch_urls'       => implode( "\n", array_slice( array_filter( array_map( 'esc_url_raw', preg_split( '/\s+/', (string) ( $raw['watch_urls'] ?? '' ) ) ) ), 0, 15 ) ),
		);
	}

	/**
	 * "HH:MM" or "".
	 *
	 * @param mixed $value Value.
	 */
	private static function time( $value ): string {
		$value = (string) $value;
		return preg_match( '/^([01]\d|2[0-3]):[0-5]\d$/', $value ) ? $value : '';
	}
}
