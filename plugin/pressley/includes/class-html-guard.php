<?php
/**
 * Keeps model output from adding executable HTML.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;
use WP_HTML_Tag_Processor;

defined( 'ABSPATH' ) || exit;

/**
 * The assistant has no `unfiltered_html`. Letting WordPress run its usual
 * filter on save would be safe but destructive: it would also strip the map
 * embed or tracking snippet an administrator put on the page years ago.
 *
 * So instead of filtering the whole document, this compares before and after:
 * every tag that was already there is trusted as it stands, and every tag the
 * change introduces must survive `wp_kses_post()` untouched. If one does not,
 * the whole change is refused. Tags are read the way a browser reads them
 * (WP_HTML_Tag_Processor), not with regular expressions.
 */
final class Html_Guard {

	/**
	 * Elements whose text content is part of what makes them dangerous.
	 */
	private const TEXT_ELEMENTS = array( 'SCRIPT', 'STYLE', 'TEXTAREA', 'TITLE' );

	/**
	 * Whether output written through the tools needs checking.
	 *
	 * Always: no tool writes scripts, event handlers or other code, whoever
	 * runs it. Holding `unfiltered_html` (an administrator calling an ability
	 * directly, or any other user given that capability) does not lift the
	 * check; code has to be added by a person in the WordPress editor.
	 */
	public static function needed(): bool {
		return true;
	}

	/**
	 * Validates that turning $old into $new adds no disallowed HTML.
	 *
	 * @param string $old Markup before the change ('' for new content).
	 * @param string $new Markup after the change.
	 * @return true|WP_Error
	 */
	public static function validate_change( string $old, string $new ) {
		if ( $old === $new || ! str_contains( $new, '<' ) ) {
			return true;
		}

		$known     = array();
		$processor = new WP_HTML_Tag_Processor( $old );
		while ( $processor->next_tag() ) {
			$key           = self::fingerprint( $processor );
			$known[ $key ] = ( $known[ $key ] ?? 0 ) + 1;
		}
		$old_incomplete = $processor->paused_at_incomplete_token();

		$processor = new WP_HTML_Tag_Processor( $new );
		while ( $processor->next_tag() ) {
			$key = self::fingerprint( $processor );
			if ( ! empty( $known[ $key ] ) ) {
				--$known[ $key ];
				continue;
			}
			if ( ! self::is_allowed( $processor ) ) {
				return self::refusal( strtolower( (string) $processor->get_tag() ) );
			}
		}
		if ( $processor->paused_at_incomplete_token() && ! $old_incomplete ) {
			return self::refusal( '' );
		}
		return true;
	}

	/**
	 * Validates a URL-like value written by the assistant.
	 *
	 * @param string $url Value of a link, image or similar setting.
	 * @return true|WP_Error
	 */
	public static function validate_url( string $url ) {
		$probe = strtolower( preg_replace( '/[\x00-\x20\x7f]+/', '', $url ) ?? '' );
		foreach ( array( 'javascript:', 'vbscript:', 'data:', 'file:' ) as $scheme ) {
			if ( str_starts_with( $probe, $scheme ) ) {
				return self::refusal( $scheme );
			}
		}
		return true;
	}

	/**
	 * Runs a save with WordPress's blanket HTML filter suspended. Only call
	 * this after validate_change() accepted the content being saved.
	 *
	 * @template T
	 * @param callable():T $save The save to run.
	 * @return T
	 */
	public static function without_kses( callable $save ) {
		$active = false !== has_filter( 'content_save_pre', 'wp_filter_post_kses' );
		if ( $active ) {
			kses_remove_filters();
		}
		try {
			return $save();
		} finally {
			if ( $active ) {
				kses_init_filters();
			}
		}
	}

	/**
	 * Identity of a tag: its name, every attribute and, for script-like
	 * elements, its text.
	 *
	 * @param WP_HTML_Tag_Processor $processor Processor positioned on a tag.
	 */
	private static function fingerprint( WP_HTML_Tag_Processor $processor ): string {
		$tag   = (string) $processor->get_tag();
		$names = $processor->get_attribute_names_with_prefix( '' ) ?? array();
		sort( $names );
		$parts = array( $tag );
		foreach ( $names as $name ) {
			$value   = $processor->get_attribute( $name );
			$parts[] = $name . '=' . ( true === $value ? '' : (string) $value );
		}
		if ( in_array( $tag, self::TEXT_ELEMENTS, true ) ) {
			$parts[] = 'text=' . md5( $processor->get_modifiable_text() );
		}
		return implode( "\x1f", $parts );
	}

	/**
	 * Whether WordPress would let a user without `unfiltered_html` write this
	 * tag exactly as it is.
	 *
	 * @param WP_HTML_Tag_Processor $processor Processor positioned on a tag.
	 */
	private static function is_allowed( WP_HTML_Tag_Processor $processor ): bool {
		$tag = strtolower( (string) $processor->get_tag() );
		if ( in_array( strtoupper( $tag ), self::TEXT_ELEMENTS, true ) ) {
			return false;
		}

		$attributes = array();
		foreach ( $processor->get_attribute_names_with_prefix( '' ) ?? array() as $name ) {
			$attributes[ $name ] = $processor->get_attribute( $name );
		}

		$html = '<' . $tag;
		foreach ( $attributes as $name => $value ) {
			if ( ! preg_match( '/^[a-z0-9_:.-]+$/', $name ) ) {
				return false;
			}
			$html .= ' ' . $name . ( true === $value ? '' : '="' . esc_attr( (string) $value ) . '"' );
		}
		$html .= '>';

		$clean = new WP_HTML_Tag_Processor( wp_kses_post( $html ) );
		if ( ! $clean->next_tag() || strtolower( (string) $clean->get_tag() ) !== $tag ) {
			return false;
		}
		foreach ( $attributes as $name => $value ) {
			if ( 'style' === $name ) {
				// Inline CSS is not a script vector; WordPress merely reformats it. Refuse only the known-bad constructs.
				if ( preg_match( '/expression\s*\(|javascript\s*:|vbscript\s*:|behaviou?r\s*:|-moz-binding|@import/i', (string) $value ) ) {
					return false;
				}
				continue;
			}
			$kept = $clean->get_attribute( $name );
			if ( null === $kept ) {
				return false;
			}
			$original = true === $value ? '' : trim( (string) $value );
			$kept     = true === $kept ? '' : trim( (string) $kept );
			if ( $original !== $kept ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Builds the refusal shown to the assistant.
	 *
	 * @param string $what Offending tag or scheme, when known.
	 */
	private static function refusal( string $what ): WP_Error {
		$message = '' !== $what
			/* translators: %s: HTML tag or URL scheme, e.g. "script". */
			? sprintf( __( 'This change adds code the assistant is not allowed to write (%s). Nothing was changed. Embedded code such as scripts, iframes and event handlers has to be added by the site owner.', 'benexe-pressley' ), $what )
			: __( 'This change contains unfinished HTML. Nothing was changed.', 'benexe-pressley' );
		return new WP_Error( 'pressley_unsafe_html', $message, array( 'status' => 400 ) );
	}
}
