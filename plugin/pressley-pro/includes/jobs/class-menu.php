<?php
/**
 * A menu or price list kept as data.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Jobs;

use Pressley\Pro\Features;

defined( 'ABSPATH' ) || exit;

/**
 * The menu of a page lives in the page's meta as sections of items (name,
 * description, price) and is shown with the [pressley_menu] shortcode.
 * Keeping it as data is what makes a readable diff possible: "Paella
 * 16 € → 18 €, 2 dishes removed", instead of a wall of changed HTML.
 */
final class Menu {

	public const META = '_pressley_pro_menu';

	/**
	 * Registers the shortcode.
	 */
	public static function register(): void {
		add_shortcode( 'pressley_menu', array( __CLASS__, 'shortcode' ) );
	}

	/**
	 * The stored menu of a page.
	 *
	 * @param int $post_id Page ID.
	 * @return array{currency:string,sections:array<int,array{title:string,items:array<int,array{name:string,description:string,price:string}>}>}
	 */
	public static function get( int $post_id ): array {
		$stored = get_post_meta( $post_id, self::META, true );
		return self::sanitize( is_array( $stored ) ? $stored : array() );
	}

	/**
	 * Sanitizes a menu.
	 *
	 * @param array<string,mixed> $raw Raw menu.
	 * @return array{currency:string,sections:array<int,array{title:string,items:array<int,array{name:string,description:string,price:string}>}>}
	 */
	public static function sanitize( array $raw ): array {
		$sections = array();
		foreach ( array_slice( (array) ( $raw['sections'] ?? array() ), 0, 40 ) as $section ) {
			$items = array();
			foreach ( array_slice( (array) ( $section['items'] ?? array() ), 0, 200 ) as $item ) {
				$name = sanitize_text_field( (string) ( $item['name'] ?? '' ) );
				if ( '' === $name ) {
					continue;
				}
				$items[] = array(
					'name'        => mb_substr( $name, 0, 160 ),
					'description' => mb_substr( sanitize_text_field( (string) ( $item['description'] ?? '' ) ), 0, 400 ),
					'price'       => mb_substr( sanitize_text_field( (string) ( $item['price'] ?? '' ) ), 0, 40 ),
				);
			}
			$sections[] = array(
				'title' => mb_substr( sanitize_text_field( (string) ( $section['title'] ?? '' ) ), 0, 120 ),
				'items' => $items,
			);
		}
		return array(
			'currency' => mb_substr( sanitize_text_field( (string) ( $raw['currency'] ?? '€' ) ), 0, 8 ),
			'sections' => $sections,
		);
	}

	/**
	 * What changed between two menus, in words: one line per change.
	 *
	 * @param array<string,mixed> $old Old menu.
	 * @param array<string,mixed> $new New menu.
	 * @return array{lines:string[],prices:int,added:int,removed:int,edited:int}
	 */
	public static function diff( array $old, array $new ): array {
		$index  = static function ( array $menu ): array {
			$out = array();
			foreach ( $menu['sections'] as $section ) {
				foreach ( $section['items'] as $item ) {
					$out[ mb_strtolower( $item['name'] ) ] = $item;
				}
			}
			return $out;
		};
		$before = $index( $old );
		$after  = $index( $new );
		$lines  = array();
		$counts = array_fill_keys( array( 'prices', 'added', 'removed', 'edited' ), 0 );
		foreach ( $after as $key => $item ) {
			if ( ! isset( $before[ $key ] ) ) {
				$lines[] = '+ ' . self::line( $item );
				++$counts['added'];
				continue;
			}
			if ( $before[ $key ]['price'] !== $item['price'] ) {
				$lines[] = sprintf( '%s: %s → %s', $item['name'], $before[ $key ]['price'], $item['price'] );
				++$counts['prices'];
			} elseif ( $before[ $key ]['description'] !== $item['description'] ) {
				$lines[] = sprintf( '%s: %s', $item['name'], $item['description'] );
				++$counts['edited'];
			}
		}
		foreach ( $before as $key => $item ) {
			if ( ! isset( $after[ $key ] ) ) {
				$lines[] = '− ' . self::line( $item );
				++$counts['removed'];
			}
		}
		return array( 'lines' => $lines ) + $counts;
	}

	/**
	 * One item as a line of text.
	 *
	 * @param array{name:string,description:string,price:string} $item Item.
	 */
	public static function line( array $item ): string {
		return trim( $item['name'] . ( '' !== $item['price'] ? ' — ' . $item['price'] : '' ) );
	}

	/**
	 * The whole menu as plain text (for the change log).
	 *
	 * @param array<string,mixed> $menu Menu.
	 */
	public static function text( array $menu ): string {
		$lines = array();
		foreach ( $menu['sections'] as $section ) {
			if ( '' !== $section['title'] ) {
				$lines[] = $section['title'];
			}
			foreach ( $section['items'] as $item ) {
				$lines[] = '  ' . self::line( $item );
			}
		}
		return implode( "\n", $lines );
	}

	/**
	 * Renders [pressley_menu] or [pressley_menu id="12"].
	 *
	 * @param array<string,string>|string $atts Attributes.
	 */
	public static function shortcode( $atts ): string {
		$atts    = shortcode_atts( array( 'id' => '' ), (array) $atts, 'pressley_menu' );
		$post_id = '' !== $atts['id'] ? absint( $atts['id'] ) : (int) get_the_ID();
		$menu    = $post_id ? self::get( $post_id ) : self::sanitize( array() );
		if ( ! $menu['sections'] ) {
			return '';
		}
		$html = '<div class="pressley-menu">';
		foreach ( $menu['sections'] as $section ) {
			$html .= '<section class="pressley-menu__section">';
			if ( '' !== $section['title'] ) {
				$html .= '<h3 class="pressley-menu__title">' . esc_html( $section['title'] ) . '</h3>';
			}
			$html .= '<ul class="pressley-menu__items">';
			foreach ( $section['items'] as $item ) {
				$html .= '<li class="pressley-menu__item"><span class="pressley-menu__name">' . esc_html( $item['name'] ) . '</span>';
				if ( '' !== $item['price'] ) {
					$html .= ' <span class="pressley-menu__price">' . esc_html( $item['price'] ) . '</span>';
				}
				if ( '' !== $item['description'] ) {
					$html .= '<br><span class="pressley-menu__description">' . esc_html( $item['description'] ) . '</span>';
				}
				$html .= '</li>';
			}
			$html .= '</ul></section>';
		}
		return $html . '</div>';
	}

	/**
	 * Whether the job is available.
	 */
	public static function enabled(): bool {
		return Features::enabled( 'menu' );
	}
}
