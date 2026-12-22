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
 * Styling comes from the theme, never from custom CSS. A `style` attribute
 * the change introduces, inline or in a block's attributes, is only accepted
 * when it is one of these:
 *
 *   - the theme's own presets (var(--wp--preset--…), "var:preset|…"), or no
 *     spacing at all (0);
 *   - the size of a core block, on the element and property where the block
 *     editor writes it (a column's width, a spacer's height, an image's
 *     proportions), with a plain number, percentage or keyword as its value;
 *   - styling this page already has, or that a pattern registered on this
 *     site (theme or plugin code) carries.
 *
 * Inline declarations must also survive WordPress's own CSS filter
 * (safecss_filter_attr) unchanged. Anything else (a colour, a position, a
 * font of the assistant's choosing) is refused with a hint to use the theme's
 * presets instead, and so are the "custom CSS" attributes of any block.
 */
final class Html_Guard {

	/**
	 * Elements whose text content is part of what makes them dangerous.
	 */
	private const TEXT_ELEMENTS = array( 'SCRIPT', 'STYLE', 'TEXTAREA', 'TITLE' );

	/**
	 * A theme preset, as written in inline styles and in block attributes.
	 */
	private const PRESET = '/^(?:var:preset\|[a-z0-9-]+\|[a-z0-9-]+|var\(\s*--wp--preset--[a-z0-9-]+\s*\))$/D';

	/**
	 * Values of the sizes the block editor writes. They describe one number or
	 * keyword each: nothing that could hold a second declaration, a function
	 * or an address.
	 */
	private const SIZE_VALUES = array(
		'zero'    => '/^0(?:px|em|rem|%)?$/D',
		'length'  => '/^(?:0|\d{1,4}(?:\.\d{1,16})?(?:px|%|em|rem|vh|vw|svh|dvh))$/D',
		'media'   => '/^(?:auto|0|\d{1,4}(?:\.\d{1,16})?(?:px|%|em|rem|vh|vw))$/D',
		'ratio'   => '/^(?:auto|\d{1,4}(?:\.\d{1,16})?(?:\s?\/\s?\d{1,4}(?:\.\d{1,16})?)?)$/D',
		'fit'     => '/^(?:cover|contain)$/D',
		'focus'   => '/^\d{1,3}(?:\.\d{1,16})?% \d{1,3}(?:\.\d{1,16})?%$/D',
		'columns' => '/^(?:auto \d{1,3}(?:\.\d{1,16})?%|\d{1,3}(?:\.\d{1,16})?% auto)$/D',
		'stretch' => '/^(?:fit|fill|fixed|fixedNoShrink|max)$/D',
		'number'  => '/^\d{1,2}$/D',
	);

	/**
	 * Inline sizes the block editor writes, by the element (upper case) or the
	 * core block class that carries them: property => kind of value.
	 */
	private const INLINE_SIZES = array(
		'IMG'                 => array(
			'width'           => 'media',
			'height'          => 'media',
			'aspect-ratio'    => 'ratio',
			'object-fit'      => 'fit',
			'object-position' => 'focus',
		),
		'VIDEO'               => array(
			'aspect-ratio'    => 'ratio',
			'object-position' => 'focus',
		),
		'wp-block-column'     => array( 'flex-basis' => 'length' ),
		'wp-block-spacer'     => array(
			'height' => 'length',
			'width'  => 'length',
		),
		'wp-block-cover'      => array(
			'min-height'   => 'length',
			'aspect-ratio' => 'ratio',
		),
		'wp-block-group'      => array( 'min-height' => 'length' ),
		'wp-block-media-text' => array( 'grid-template-columns' => 'columns' ),
	);

	/**
	 * Sizes inside a block's "style" attribute: path => kind of value.
	 */
	private const BLOCK_SIZES = array(
		'dimensions.minHeight'   => 'length',
		'dimensions.aspectRatio' => 'ratio',
		'layout.selfStretch'     => 'stretch',
		'layout.flexSize'        => 'length',
		'layout.columnSpan'      => 'number',
		'layout.rowSpan'         => 'number',
		'layout.columnStart'     => 'number',
		'layout.rowStart'        => 'number',
	);

	/**
	 * Styling found in the block patterns registered on this site, read once
	 * per request and only when a change needs it.
	 *
	 * @var array<string,bool>|null
	 */
	private static ?array $pattern_styling = null;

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
	 * @param string $old         Markup before the change ('' for new content).
	 * @param string $new         Markup after the change.
	 * @param string $styled_like Markup already on the site whose styling the new
	 *                            content may repeat (the original of a translation).
	 *                            Only its styling is trusted, never its tags.
	 * @return true|WP_Error
	 */
	public static function validate_change( string $old, string $new, string $styled_like = '' ) {
		if ( $old === $new || ! str_contains( $new, '<' ) ) {
			return true;
		}

		$styling = self::styling( $old );
		if ( '' !== $styled_like ) {
			$styling += self::styling( $styled_like );
		}
		if ( ! self::block_styles_allowed( $new, $styling ) ) {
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
			if ( null !== $style && ! self::style_allowed( $processor, true === $style ? '' : (string) $style, $styling ) ) {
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
	 * Whether a new inline style is one the assistant may write: see the
	 * description of this class.
	 *
	 * @param WP_HTML_Tag_Processor $processor Processor positioned on the tag.
	 * @param string                $style     Value of its style attribute.
	 * @param array<string,bool>    $styling   Styling already on the page.
	 */
	private static function style_allowed( WP_HTML_Tag_Processor $processor, string $style, array $styling ): bool {
		$declarations = self::declarations( $style );
		if ( ! $declarations ) {
			return true; // Empty: nothing but spaces and semicolons.
		}
		if ( self::is_known( self::inline_key( (string) $processor->get_tag(), $declarations ), $styling ) ) {
			return true;
		}
		if ( self::declarations( safecss_filter_attr( $style ) ) !== $declarations ) {
			return false;
		}
		$sizes = self::INLINE_SIZES[ (string) $processor->get_tag() ] ?? array();
		foreach ( self::INLINE_SIZES as $class => $properties ) {
			if ( str_starts_with( $class, 'wp-block-' ) && $processor->has_class( $class ) ) {
				$sizes += $properties;
			}
		}
		foreach ( $declarations as $declaration ) {
			list( $property, $value ) = explode( ':', $declaration, 2 );
			if ( self::only_presets( $value ) ) {
				continue;
			}
			$kind = $sizes[ $property ] ?? ( preg_match( '/^(?:margin|padding)(?:-(?:top|right|bottom|left))?$/D', $property ) ? 'zero' : '' );
			if ( '' === $kind || ! preg_match( self::SIZE_VALUES[ $kind ], $value ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Whether a CSS value consists of theme presets and nothing else. Several
	 * may follow each other, as in "padding:var(…) var(…)".
	 *
	 * @param string $value Value of a declaration.
	 */
	private static function only_presets( string $value ): bool {
		$rest = preg_replace( '/var\(\s*--wp--preset--[a-z0-9-]+\s*\)/', '', $value );
		return '' !== $value && null !== $rest && '' === trim( $rest );
	}

	/**
	 * Whether the blocks of the new markup carry only styling the assistant
	 * may write. Blocks are read with WordPress's own parser, so a comment
	 * written in an unusual way (extra spaces, line breaks) is seen exactly as
	 * WordPress will see it when it renders the page.
	 *
	 * @param string             $markup  Markup after the change.
	 * @param array<string,bool> $styling Styling already on the page.
	 */
	private static function block_styles_allowed( string $markup, array $styling ): bool {
		foreach ( self::blocks( $markup ) as $block ) {
			foreach ( self::code_attributes( $block['name'], $block['attrs'] ) as $key ) {
				if ( ! self::is_known( $key, $styling ) ) {
					return false;
				}
			}
			$style = $block['attrs']['style'] ?? null;
			if ( null === $style || self::block_style_allowed( $style ) ) {
				continue;
			}
			if ( ! self::is_known( self::block_key( $style ), $styling ) ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Whether every value in a block's "style" attribute is a theme preset, no
	 * spacing, or one of the sizes the editor offers.
	 *
	 * @param mixed  $value Style attribute, or a part of it.
	 * @param string $path  Where that part is, e.g. "spacing.padding.top".
	 */
	private static function block_style_allowed( $value, string $path = '' ): bool {
		if ( is_array( $value ) ) {
			foreach ( $value as $key => $item ) {
				if ( ! self::block_style_allowed( $item, '' === $path ? (string) $key : $path . '.' . $key ) ) {
					return false;
				}
			}
			return true;
		}
		if ( null === $value || '' === $value || is_bool( $value ) ) {
			return true;
		}
		$value = (string) $value;
		if ( '' === $path ) {
			// Not WordPress's style attribute but a block's own option of that
			// name ("solid", "rounded"): a single word, never a declaration.
			return 1 === preg_match( '/^[a-z0-9_-]{1,40}$/iD', $value );
		}
		if ( preg_match( self::PRESET, $value ) ) {
			return true;
		}
		$kind = self::BLOCK_SIZES[ $path ] ?? ( str_starts_with( $path, 'spacing.' ) ? 'zero' : '' );
		return '' !== $kind && 1 === preg_match( self::SIZE_VALUES[ $kind ], $value );
	}

	/**
	 * Keys of the custom CSS or JavaScript a block carries in its own
	 * attributes, as many block libraries offer ("customCSS", "css"…).
	 *
	 * @param string       $name  Block name.
	 * @param array<mixed> $attrs Attributes, or a part of them.
	 * @return string[]
	 */
	private static function code_attributes( string $name, array $attrs ): array {
		$found = array();
		foreach ( $attrs as $key => $value ) {
			$plain = strtolower( (string) preg_replace( '/[^a-z]/i', '', (string) $key ) );
			if ( preg_match( '/^(?:css|js|javascript)$|(?:custom|additional|extra|raw|inline|block|advanced)(?:css|js|javascript|script)(?:code)?$/D', $plain ) ) {
				if ( ! in_array( $value, array( null, '', false, true, array() ), true ) ) {
					$found[] = 'code|' . $name . '|' . $plain . '|' . wp_json_encode( $value );
				}
			} elseif ( is_array( $value ) ) {
				$found = array_merge( $found, self::code_attributes( $name, $value ) );
			}
		}
		return $found;
	}

	/**
	 * Whether a piece of styling is already on the page or comes with a
	 * pattern registered on this site.
	 *
	 * @param string             $key     Key from inline_key(), block_key() or code_attributes().
	 * @param array<string,bool> $styling Styling already on the page.
	 */
	private static function is_known( string $key, array $styling ): bool {
		if ( isset( $styling[ $key ] ) ) {
			return true;
		}
		if ( null === self::$pattern_styling ) {
			self::$pattern_styling = array();
			foreach ( \WP_Block_Patterns_Registry::get_instance()->get_all_registered() as $pattern ) {
				self::$pattern_styling += self::styling( (string) ( $pattern['content'] ?? '' ) );
			}
		}
		return isset( self::$pattern_styling[ $key ] );
	}

	/**
	 * All the styling some markup carries: inline styles with the tag they are
	 * on, block "style" attributes and custom code attributes.
	 *
	 * @param string $markup Markup.
	 * @return array<string,bool> Keys, for is_known().
	 */
	private static function styling( string $markup ): array {
		$out       = array();
		$processor = new WP_HTML_Tag_Processor( $markup );
		while ( $processor->next_tag() ) {
			$style = $processor->get_attribute( 'style' );
			if ( is_string( $style ) ) {
				$out[ self::inline_key( (string) $processor->get_tag(), self::declarations( $style ) ) ] = true;
			}
		}
		foreach ( self::blocks( $markup ) as $block ) {
			if ( isset( $block['attrs']['style'] ) ) {
				$out[ self::block_key( $block['attrs']['style'] ) ] = true;
			}
			foreach ( self::code_attributes( $block['name'], $block['attrs'] ) as $key ) {
				$out[ $key ] = true;
			}
		}
		return $out;
	}

	/**
	 * Every block in some markup, nested ones included.
	 *
	 * @param string $markup Markup.
	 * @return array<int,array{name:string,attrs:array<mixed>}>
	 */
	private static function blocks( string $markup ): array {
		// Looser than the parser on purpose: this only skips markup with no block comment at all.
		if ( ! str_contains( $markup, '<!--' ) || ! str_contains( $markup, 'wp:' ) ) {
			return array();
		}
		$out   = array();
		$queue = parse_blocks( $markup );
		while ( $queue ) {
			$block = array_pop( $queue );
			if ( null !== $block['blockName'] ) {
				$out[] = array(
					'name'  => (string) $block['blockName'],
					'attrs' => (array) $block['attrs'],
				);
			}
			foreach ( $block['innerBlocks'] as $inner ) {
				$queue[] = $inner;
			}
		}
		return $out;
	}

	/**
	 * Key of an inline style, for is_known().
	 *
	 * @param string   $tag          Tag name.
	 * @param string[] $declarations Declarations, from declarations().
	 */
	private static function inline_key( string $tag, array $declarations ): string {
		return 'inline|' . $tag . '|' . implode( ';', $declarations );
	}

	/**
	 * Key of a block's "style" attribute, for is_known().
	 *
	 * @param mixed $style Style attribute.
	 */
	private static function block_key( $style ): string {
		return 'block|' . wp_json_encode( $style );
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
