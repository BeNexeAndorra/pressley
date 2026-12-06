<?php
/**
 * Readable before/after excerpts for the change log.
 *
 * @package Pressley
 */

namespace Pressley;

defined( 'ABSPATH' ) || exit;

/**
 * Turns two versions of a text into the short pair a person reads in the
 * change log: "Lunch menu: 15 €" → "Lunch menu: 16 €".
 */
final class Differ {

	private const CONTEXT = 40;

	/**
	 * Plain text of a piece of markup.
	 *
	 * @param string $html Markup, block markup or plain text.
	 */
	public static function plain( string $html ): string {
		$text = preg_replace( '/<!--.*?-->/s', ' ', $html ) ?? $html;
		$text = preg_replace( '/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr)\b[^>]*>/i', ' ', $text ) ?? $text;
		$text = wp_strip_all_tags( $text );
		$text = html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		return trim( preg_replace( '/\s+/u', ' ', $text ) ?? $text );
	}

	/**
	 * Shortens a text to a maximum number of characters.
	 *
	 * @param string $text Text.
	 * @param int    $max  Maximum length.
	 */
	public static function clip( string $text, int $max = 200 ): string {
		$chars = self::chars( $text );
		if ( count( $chars ) <= $max ) {
			return $text;
		}
		return rtrim( implode( '', array_slice( $chars, 0, $max - 1 ) ) ) . '…';
	}

	/**
	 * The first $max characters of a text, without an ellipsis. Counts
	 * characters, not bytes, and needs no mbstring.
	 *
	 * @param string $text Text.
	 * @param int    $max  Maximum number of characters.
	 */
	public static function cut( string $text, int $max ): string {
		if ( strlen( $text ) <= $max ) {
			return $text;
		}
		return implode( '', array_slice( self::chars( $text ), 0, max( 0, $max ) ) );
	}

	/**
	 * Number of characters in a text, without mbstring.
	 *
	 * @param string $text Text.
	 */
	public static function length( string $text ): int {
		return count( self::chars( $text ) );
	}

	/**
	 * Lower-case version of a text for case-insensitive comparisons; uses
	 * mbstring where available and plain ASCII lower-casing otherwise.
	 *
	 * @param string $text Text.
	 */
	public static function lower( string $text ): string {
		return function_exists( 'mb_strtolower' ) ? mb_strtolower( $text, 'UTF-8' ) : strtolower( $text );
	}

	/**
	 * Where a query first appears in a text, ignoring case: the text before
	 * the match and the match itself, or null. Needs no mbstring.
	 *
	 * @param string $text  Text.
	 * @param string $query Query.
	 * @return array{0:string,1:string}|null
	 */
	public static function find_ci( string $text, string $query ): ?array {
		if ( '' === $query || ! preg_match( '/' . preg_quote( $query, '/' ) . '/iu', $text, $match, PREG_OFFSET_CAPTURE ) ) {
			return null;
		}
		return array( substr( $text, 0, (int) $match[0][1] ), (string) $match[0][0] );
	}

	/**
	 * Whether a text contains a query, ignoring case. Needs no mbstring.
	 *
	 * @param string $text  Text.
	 * @param string $query Query.
	 */
	public static function contains_ci( string $text, string $query ): bool {
		return null !== self::find_ci( $text, $query );
	}

	/**
	 * The visible text of a piece of markup, one entry per paragraph, heading,
	 * list item or other block-level piece.
	 *
	 * @param string $html Markup, block markup or plain text.
	 * @return string[]
	 */
	public static function lines( string $html ): array {
		$text  = preg_replace( '/<!--.*?-->/s', "\n", $html ) ?? $html;
		$text  = preg_replace( '/<(br|\/p|\/div|\/h[1-6]|\/li|\/tr|\/blockquote|\/figure|\/section)\b[^>]*>/i', "\n", $text ) ?? $text;
		$text  = html_entity_decode( wp_strip_all_tags( $text ), ENT_QUOTES | ENT_HTML5, 'UTF-8' );
		$lines = array();
		foreach ( preg_split( '/\R+/u', $text ) ?: array() as $line ) {
			$line = trim( preg_replace( '/\s+/u', ' ', $line ) ?? $line );
			if ( '' !== $line ) {
				$lines[] = $line;
			}
		}
		return $lines;
	}

	/**
	 * What changed, as a person would describe it: the paragraphs (or other
	 * block-level pieces) that differ, before and after. When a single long
	 * paragraph changed, only the part around the change is kept.
	 *
	 * @param string $before Version before the change (markup or text).
	 * @param string $after  Version after the change.
	 * @param int    $max    Maximum length of each excerpt.
	 * @return array{0:string,1:string} Empty strings when the visible text did not change.
	 */
	public static function excerpt_pair( string $before, string $after, int $max = 200 ): array {
		$a = self::lines( $before );
		$b = self::lines( $after );
		if ( $a === $b ) {
			return array( '', '' );
		}
		$limit  = min( count( $a ), count( $b ) );
		$prefix = 0;
		while ( $prefix < $limit && $a[ $prefix ] === $b[ $prefix ] ) {
			++$prefix;
		}
		$suffix = 0;
		while ( $suffix < $limit - $prefix && $a[ count( $a ) - 1 - $suffix ] === $b[ count( $b ) - 1 - $suffix ] ) {
			++$suffix;
		}
		$old = implode( ' · ', array_slice( $a, $prefix, count( $a ) - $prefix - $suffix ) );
		$new = implode( ' · ', array_slice( $b, $prefix, count( $b ) - $prefix - $suffix ) );
		if ( count( self::chars( $old ) ) <= $max && count( self::chars( $new ) ) <= $max ) {
			return array( $old, $new );
		}
		return self::window( $old, $new, $max );
	}

	/**
	 * The part that differs between two long texts, with a little context.
	 *
	 * @param string $before Text before.
	 * @param string $after  Text after.
	 * @param int    $max    Maximum length of each excerpt.
	 * @return array{0:string,1:string}
	 */
	private static function window( string $before, string $after, int $max ): array {
		$a = self::chars( $before );
		$b = self::chars( $after );

		$len_a  = count( $a );
		$len_b  = count( $b );
		$prefix = 0;
		$limit  = min( $len_a, $len_b );
		while ( $prefix < $limit && $a[ $prefix ] === $b[ $prefix ] ) {
			++$prefix;
		}
		$suffix = 0;
		while ( $suffix < $limit - $prefix && $a[ $len_a - 1 - $suffix ] === $b[ $len_b - 1 - $suffix ] ) {
			++$suffix;
		}

		$start = self::word_start( $a, max( 0, $prefix - self::CONTEXT ), $prefix );
		$tail  = self::word_end( $a, $len_a - $suffix, min( $len_a, $len_a - $suffix + self::CONTEXT ) ) - ( $len_a - $suffix );

		return array(
			self::slice( $a, $start, $len_a - $suffix + $tail, $max ),
			self::slice( $b, $start, $len_b - $suffix + $tail, $max ),
		);
	}

	/**
	 * Splits a string into characters (UTF-8 aware).
	 *
	 * @param string $text Text.
	 * @return string[]
	 */
	private static function chars( string $text ): array {
		$chars = preg_split( '//u', $text, -1, PREG_SPLIT_NO_EMPTY );
		return false === $chars ? str_split( $text ) : $chars;
	}

	/**
	 * Moves a start index back to the beginning of a word.
	 *
	 * @param string[] $chars Characters.
	 * @param int      $from  Earliest index allowed.
	 * @param int      $to    Index where the difference starts.
	 */
	private static function word_start( array $chars, int $from, int $to ): int {
		if ( 0 === $from ) {
			return 0;
		}
		for ( $i = $from; $i < $to; $i++ ) {
			if ( ' ' === $chars[ $i ] ) {
				return $i + 1;
			}
		}
		return $from;
	}

	/**
	 * Moves an end index forward to the end of a word.
	 *
	 * @param string[] $chars Characters.
	 * @param int      $from  Index where the common tail starts.
	 * @param int      $to    Latest index allowed.
	 */
	private static function word_end( array $chars, int $from, int $to ): int {
		if ( $to >= count( $chars ) ) {
			return count( $chars );
		}
		for ( $i = $to; $i > $from; $i-- ) {
			if ( ' ' === $chars[ $i - 1 ] ) {
				return $i - 1;
			}
		}
		return $to;
	}

	/**
	 * Builds one excerpt with ellipses where text was left out.
	 *
	 * @param string[] $chars Characters.
	 * @param int      $start Start index.
	 * @param int      $end   End index (exclusive).
	 * @param int      $max   Maximum length.
	 */
	private static function slice( array $chars, int $start, int $end, int $max ): string {
		$end   = max( $start, min( $end, count( $chars ) ) );
		$piece = trim( implode( '', array_slice( $chars, $start, $end - $start ) ) );
		$piece = self::clip( $piece, $max );
		if ( $start > 0 && '' !== $piece ) {
			$piece = '…' . $piece;
		}
		if ( $end < count( $chars ) && ! str_ends_with( $piece, '…' ) ) {
			$piece .= '…';
		}
		return $piece;
	}
}
