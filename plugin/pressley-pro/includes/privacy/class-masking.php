<?php
/**
 * Personal data kept away from the assistant.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Privacy;

use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * Masks e-mail addresses, phone numbers, IBANs and card numbers in what other
 * plugins' abilities (orders, form entries, comments) hand to the assistant,
 * before it leaves the site. A hosted assistant keeps what it reads, so the
 * safest personal data is the one it never sees.
 *
 * Pressley's own tools are left alone: they return the site's public content,
 * and masking a phone number in a page the assistant then rewrites would
 * damage the page.
 */
final class Masking {

	/**
	 * Registers the filter.
	 */
	public static function register(): void {
		add_filter( 'pressley_tool_result', array( __CLASS__, 'filter' ), 10, 2 );
	}

	/**
	 * Masks a foreign ability's result.
	 *
	 * @param mixed               $result Result.
	 * @param array<string,mixed> $tool   Tool definition (name only for foreign abilities).
	 * @return mixed
	 */
	public static function filter( $result, $tool ) {
		$name = (string) ( $tool['name'] ?? '' );
		if ( ! Features::enabled( 'data_masking' ) || ! Settings::get( 'mask_personal' ) || ! str_contains( $name, '/' ) || str_starts_with( $name, 'pressley/' ) ) {
			return $result;
		}
		return self::walk( $result );
	}

	/**
	 * Masks every string in a value.
	 *
	 * @param mixed $value Value.
	 * @return mixed
	 */
	public static function walk( $value ) {
		if ( is_string( $value ) ) {
			return self::mask( $value );
		}
		if ( is_array( $value ) ) {
			foreach ( $value as $key => $item ) {
				$value[ $key ] = self::walk( $item );
			}
			return $value;
		}
		if ( is_object( $value ) ) {
			foreach ( get_object_vars( $value ) as $key => $item ) {
				$value->$key = self::walk( $item );
			}
		}
		return $value;
	}

	/**
	 * Masks personal data in one string.
	 *
	 * @param string $text Text.
	 */
	public static function mask( string $text ): string {
		// E-mail: keep the domain, which is rarely personal and helps the assistant.
		$text = (string) preg_replace_callback(
			'/\b([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/',
			static function ( array $m ): string {
				return $m[1] . '•••@' . $m[2];
			},
			$text
		);
		// IBAN.
		$text = (string) preg_replace( '/\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){2,7}(?:[ ]?[A-Z0-9]{1,4})?\b/', '[IBAN]', $text );
		// Card numbers: 13 to 19 digits, optionally grouped.
		$text = (string) preg_replace( '/\b(?:\d[ -]?){12,18}\d\b/', '[CARD]', $text );
		// Phone numbers: at least 9 digits, with optional + and separators; keep the last two digits.
		$text = (string) preg_replace_callback(
			'/(?<![\w\/])\+?\d[\d .()-]{7,}\d(?![\w\/])/',
			static function ( array $m ): string {
				$digits = preg_replace( '/\D/', '', $m[0] );
				return strlen( (string) $digits ) >= 9 ? '•••' . substr( (string) $digits, -2 ) : $m[0];
			},
			$text
		);
		return $text;
	}
}
