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
 *
 * Styling comes from the theme, never from custom CSS: a new `style`
 * attribute is only accepted when every declaration survives WordPress's own
 * CSS filter (safecss_filter_attr) unchanged and its value is made only of
 * the theme's presets (var(--wp--preset--…)), which is what the block
 * editor writes for preset colours, font sizes and spacing. Anything else
 * (a hex colour, a pixel size, a font name) is refused with a hint to use
 * the theme's presets or block attributes instead.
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

		if ( ! self::block_styles_allowed( $old, $new ) ) {
			return self::style_refusal();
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
			$style = $processor->get_attribute( 'style' );
			if ( null !== $style && ! self::style_allowed( true === $style ? '' : (string) $style ) ) {
				return self::style_refusal();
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
				// Judged on its own by style_allowed(): WordPress reformats it, so it cannot be compared as text here.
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
	 * Whether a new inline style only uses the theme's presets.
	 *
	 * Every declaration must be kept by safecss_filter_attr() exactly as
	 * written, and its value may only consist of var(--wp--preset--…)
	 * references, so no colour, size, font or URL of the assistant's own
	 * choosing ever reaches the page. An empty style attribute is harmless.
	 *
	 * @param string $style Value of the style attribute.
	 */
	private static function style_allowed( string $style ): bool {
		$declarations = self::declarations( $style );
		if ( ! $declarations ) {
			return '' === trim( $style, " \t\n\r\0\x0B;" );
		}
		if ( self::declarations( safecss_filter_attr( $style ) ) !== $declarations ) {
			return false;
		}
		foreach ( $declarations as $declaration ) {
			$value = trim( substr( $declaration, (int) strpos( $declaration, ':' ) + 1 ) );
			$rest  = preg_replace( '/var\(\s*--wp--preset--[a-z0-9-]+\s*\)/', '', $value );
			if ( '' === $value || null === $rest || '' !== trim( $rest ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Whether the block comments the change adds only style blocks with the
	 * theme's presets. A block's "style" attribute (custom colour, size,
	 * spacing…) may only hold preset references such as
	 * "var:preset|color|primary"; block comments that were already there are
	 * left alone.
	 *
	 * @param string $old Markup before the change.
	 * @param string $new Markup after the change.
	 */
	private static function block_styles_allowed( string $old, string $new ): bool {
		if ( ! str_contains( $new, '<!-- wp:' ) ) {
			return true;
		}
		$pattern = '/<!--\s+wp:[a-z0-9\/-]+\s+(\{.*?\})\s+\/?-->/s';
		preg_match_all( $pattern, $old, $before );
		$known = array_count_values( $before[1] ?? array() );
		preg_match_all( $pattern, $new, $after );
		foreach ( $after[1] ?? array() as $json ) {
			if ( ! empty( $known[ $json ] ) ) {
				--$known[ $json ];
				continue;
			}
			$attributes = json_decode( $json, true );
			if ( ! is_array( $attributes ) || ! isset( $attributes['style'] ) ) {
				continue;
			}
			if ( ! self::preset_values_only( $attributes['style'] ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Whether every value inside a block's "style" attribute is a theme preset.
	 *
	 * @param mixed $value Style attribute or part of it.
	 */
	private static function preset_values_only( $value ): bool {
		if ( is_array( $value ) ) {
			foreach ( $value as $item ) {
				if ( ! self::preset_values_only( $item ) ) {
					return false;
				}
			}
			return true;
		}
		if ( null === $value || '' === $value ) {
			return true;
		}
		return is_string( $value ) && 1 === preg_match( '/^(var:preset\|[a-z0-9-]+\|[a-z0-9-]+|var\(\s*--wp--preset--[a-z0-9-]+\s*\))$/', $value );
	}

	/**
	 * Declarations of an inline style, normalised for comparison.
	 *
	 * @param string $style Inline style.
	 * @return string[] "property:value" pairs, lower-case property, trimmed.
	 */
	private static function declarations( string $style ): array {
		$out = array();
		foreach ( explode( ';', $style ) as $part ) {
			$part = trim( $part );
			if ( '' === $part || ! str_contains( $part, ':' ) ) {
				if ( '' !== $part ) {
					$out[] = "\x00" . $part; // Not a declaration: never matches what the filter keeps.
				}
				continue;
			}
			$property = strtolower( trim( strtok( $part, ':' ) ) );
			$value    = preg_replace( '/\s+/', ' ', trim( substr( $part, strpos( $part, ':' ) + 1 ) ) );
			$out[]    = $property . ':' . $value;
		}
		return $out;
	}

	/**
	 * Refusal for an inline style that is not made of theme presets.
	 */
	private static function style_refusal(): WP_Error {
		return new WP_Error(
			'pressley_inline_style',
			__( 'This change adds custom inline CSS (a style attribute). Nothing was changed. Use the theme\'s styles instead: block attributes with the theme\'s colours, font sizes and spacing (such as textColor, backgroundColor, fontSize or var(--wp--preset--…) values), or the theme\'s classes. Custom styling belongs in the theme (Appearance → Editor → Styles), set up by the site owner.', 'benexe-pressley' ),
			array( 'status' => 400 )
		);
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
