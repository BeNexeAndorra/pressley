<?php
/**
 * Base class for a group of tools.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * A group returns tool definitions:
 *
 *   name        string   Tool name; the ability is `pressley/<name>`.
 *   label       string   Short human label.
 *   description string   What it does and when to use it (read by the model).
 *   area        string   content | design | store | system.
 *   write       bool     Whether it changes anything.
 *   structural  bool     Templates, global styles and similar (staging first).
 *   destructive bool     Whether it removes something.
 *   input       array    JSON Schema properties.
 *   required    string[] Required properties.
 *   callback    callable function( array $input, ?\Pressley\Change $change ).
 */
abstract class Tools {

	/**
	 * Tool definitions of this group.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	abstract public function definitions(): array;

	/**
	 * Integer property schema.
	 *
	 * @param string $description Description.
	 * @param int    $minimum     Minimum value.
	 * @return array<string,mixed>
	 */
	protected static function integer( string $description, int $minimum = 1 ): array {
		return array(
			'type'        => 'integer',
			'description' => $description,
			'minimum'     => $minimum,
		);
	}

	/**
	 * String property schema.
	 *
	 * @param string   $description Description.
	 * @param string[] $options     Allowed values, if restricted.
	 * @return array<string,mixed>
	 */
	protected static function string( string $description, array $options = array() ): array {
		$schema = array(
			'type'        => 'string',
			'description' => $description,
		);
		if ( $options ) {
			$schema['enum'] = $options;
		}
		return $schema;
	}

	/**
	 * Boolean property schema.
	 *
	 * @param string $description Description.
	 * @return array<string,mixed>
	 */
	protected static function boolean( string $description ): array {
		return array(
			'type'        => 'boolean',
			'description' => $description,
		);
	}

	/**
	 * Schema for a list of exact text replacements.
	 *
	 * @return array<string,mixed>
	 */
	protected static function replacements(): array {
		return array(
			'type'        => 'array',
			'description' => 'Exact text replacements, applied in order. Preferred for small edits: it leaves the rest of the page untouched and can be undone without affecting later changes.',
			'minItems'    => 1,
			'maxItems'    => 50,
			'items'       => array(
				'type'                 => 'object',
				'properties'           => array(
					'search'  => self::string( 'Text exactly as it appears now (copy it from a read tool). Must match once unless "all" is true.' ),
					'replace' => self::string( 'New text.' ),
					'all'     => self::boolean( 'Replace every occurrence instead of requiring a single match.' ),
				),
				'required'             => array( 'search', 'replace' ),
				'additionalProperties' => false,
			),
		);
	}

	/**
	 * Applies replacements to a text.
	 *
	 * @param string                         $text         Current text.
	 * @param array<int,array<string,mixed>> $replacements Replacements.
	 * @return array{text:string,ops:array<int,array<string,mixed>>}|WP_Error
	 */
	protected static function apply_replacements( string $text, array $replacements ) {
		$ops = array();
		foreach ( $replacements as $item ) {
			$search  = (string) ( $item['search'] ?? '' );
			$replace = (string) ( $item['replace'] ?? '' );
			if ( '' === $search ) {
				return new WP_Error( 'pressley_bad_replacement', 'A replacement needs a non-empty "search" text.', array( 'status' => 400 ) );
			}
			$count = substr_count( $text, $search );
			if ( 0 === $count ) {
				return new WP_Error(
					'pressley_text_not_found',
					sprintf( 'The text "%s" was not found. Read the current content first and copy the text exactly, including punctuation and spaces.', \Pressley\Differ::clip( $search, 80 ) ),
					array( 'status' => 404 )
				);
			}
			if ( $count > 1 && empty( $item['all'] ) ) {
				return new WP_Error(
					'pressley_text_ambiguous',
					sprintf( 'The text "%1$s" appears %2$d times. Include more of the surrounding text so it matches once, or set "all" to true to replace every occurrence.', \Pressley\Differ::clip( $search, 80 ), $count ),
					array( 'status' => 409 )
				);
			}
			$text  = str_replace( $search, $replace, $text );
			$ops[] = array(
				'search'  => $search,
				'replace' => $replace,
				'count'   => substr_count( $text, $replace ),
			);
		}
		return array(
			'text' => $text,
			'ops'  => $ops,
		);
	}

	/**
	 * Clamps a "per_page" input.
	 *
	 * @param array<string,mixed> $input   Tool input.
	 * @param int                 $default Default page size.
	 * @param int                 $max     Maximum page size.
	 */
	protected static function per_page( array $input, int $default = 20, int $max = 50 ): int {
		return max( 1, min( $max, (int) ( $input['per_page'] ?? $default ) ) );
	}
}
