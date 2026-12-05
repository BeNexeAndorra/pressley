<?php
/**
 * Classic themes: customizer values, widgets and additional CSS.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Differ;
use Pressley\Html_Guard;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * theme-mods-get, theme-mods-update, widgets-list, widget-update,
 * custom-css-get and custom-css-update.
 */
final class Theme_Tools extends Tools {

	/**
	 * Widget types whose text can be edited, and the field that holds it.
	 */
	private const WIDGET_FIELDS = array(
		'block'       => 'content',
		'text'        => 'text',
		'custom_html' => 'content',
	);

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'theme-mods-get',
				'label'       => 'Read theme options',
				'description' => 'Customizer values of the active (classic) theme: colours, logo, header and footer options, as the theme stores them.',
				'area'        => 'design',
				'write'       => false,
				'callback'    => array( $this, 'mods_get' ),
			),
			array(
				'name'        => 'theme-mods-update',
				'label'       => 'Change theme options',
				'description' => 'Sets customizer values of the active theme. Only keys that already exist can be changed, and only to text, numbers or true/false. Affects the whole site: a structural change.',
				'area'        => 'design',
				'write'       => true,
				'structural'  => true,
				'input'       => array(
					'mods' => array(
						'type'        => 'object',
						'description' => 'Values to set, e.g. {"header_textcolor":"0e1a2b"}. Read theme-mods-get first for the exact keys.',
					),
				),
				'required'    => array( 'mods' ),
				'callback'    => array( $this, 'mods_update' ),
			),
			array(
				'name'        => 'widgets-list',
				'label'       => 'List widgets',
				'description' => 'Widget areas (footer, sidebar…) of a classic theme and the widgets in them, with their text. Opening hours and contact details in a footer usually live here.',
				'area'        => 'design',
				'write'       => false,
				'callback'    => array( $this, 'widgets_list' ),
			),
			array(
				'name'        => 'widget-update',
				'label'       => 'Edit a widget',
				'description' => 'Edits the text of a block, text or custom HTML widget, by exact replacement or by giving new content. Also sets its title when it has one.',
				'area'        => 'design',
				'write'       => true,
				'input'       => array(
					'widget_id'    => self::string( 'Widget ID from widgets-list, e.g. block-7.' ),
					'replacements' => self::replacements(),
					'content'      => self::string( 'Full new content of the widget.' ),
					'title'        => self::string( 'New widget title.' ),
				),
				'required'    => array( 'widget_id' ),
				'callback'    => array( $this, 'widget_update' ),
			),
			array(
				'name'        => 'custom-css-get',
				'label'       => 'Read additional CSS',
				'description' => 'The "Additional CSS" of the active theme.',
				'area'        => 'design',
				'write'       => false,
				'callback'    => static fn() => array( 'css' => (string) wp_get_custom_css() ),
			),
			array(
				'name'        => 'custom-css-update',
				'label'       => 'Change additional CSS',
				'description' => 'Replaces the "Additional CSS" of the active theme. Plain CSS only. Affects the whole site: a structural change.',
				'area'        => 'design',
				'write'       => true,
				'structural'  => true,
				'input'       => array(
					'css' => self::string( 'Complete new CSS.' ),
				),
				'required'    => array( 'css' ),
				'callback'    => array( $this, 'css_update' ),
			),
		);
	}

	/**
	 * Reads theme mods.
	 *
	 * @return array<string,mixed>
	 */
	public function mods_get(): array {
		$mods = array();
		foreach ( (array) get_theme_mods() as $key => $value ) {
			if ( is_scalar( $value ) || is_array( $value ) ) {
				$mods[ $key ] = $value;
			}
		}
		return array(
			'theme' => get_stylesheet(),
			'mods'  => $mods,
			'note'  => wp_is_block_theme() ? 'This is a block theme: most of its design lives in global styles (global-styles-get), not here.' : '',
		);
	}

	/**
	 * Updates theme mods.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function mods_update( array $input, Change $change ) {
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change theme options.', 'pressley' ), array( 'status' => 403 ) );
		}
		$current = (array) get_theme_mods();
		$clean   = array();
		foreach ( (array) $input['mods'] as $key => $value ) {
			$key = (string) $key;
			if ( ! array_key_exists( $key, $current ) ) {
				return new WP_Error( 'pressley_unknown_mod', sprintf( 'This theme has no option called "%s". Read theme-mods-get for the exact keys.', $key ), array( 'status' => 400 ) );
			}
			if ( ! is_scalar( $value ) || ! is_scalar( $current[ $key ] ) && null !== $current[ $key ] ) {
				return new WP_Error( 'pressley_bad_mod', sprintf( 'The option "%s" is not a simple value and cannot be changed from here.', $key ), array( 'status' => 400 ) );
			}
			if ( is_string( $value ) ) {
				$valid = Html_Guard::validate_change( is_string( $current[ $key ] ) ? $current[ $key ] : '', $value );
				if ( is_wp_error( $valid ) ) {
					return $valid;
				}
				$valid = Html_Guard::validate_url( $value );
				if ( is_wp_error( $valid ) ) {
					return $valid;
				}
			}
			$clean[ $key ] = $value;
		}
		if ( ! $clean ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give at least one option to change.', array( 'status' => 400 ) );
		}
		$protected = $change->protect( 'option', 'theme_mods_' . get_stylesheet() );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$before = array();
		foreach ( $clean as $key => $value ) {
			$before[ $key ] = $current[ $key ];
			set_theme_mod( $key, $value );
		}
		$change->describe(
			array(
				'object_type'  => 'option',
				'object_id'    => 'theme_mods_' . get_stylesheet(),
				'object_title' => __( 'Theme options', 'pressley' ),
				'before'       => Differ::clip( (string) wp_json_encode( $before ), 200 ),
				'after'        => Differ::clip( (string) wp_json_encode( $clean ), 200 ),
			)
		);
		return array( 'updated' => array_keys( $clean ) );
	}

	/**
	 * Lists widgets.
	 *
	 * @return array<string,mixed>
	 */
	public function widgets_list(): array {
		global $wp_registered_sidebars;
		$areas = array();
		// The option, not wp_get_sidebars_widgets(): that function is private to core.
		$assigned = get_option( 'sidebars_widgets', array() );
		unset( $assigned['array_version'] );
		foreach ( (array) $assigned as $sidebar => $widget_ids ) {
			if ( 'wp_inactive_widgets' === $sidebar || ! is_array( $widget_ids ) ) {
				continue;
			}
			$widgets = array();
			foreach ( $widget_ids as $widget_id ) {
				$instance = $this->widget( (string) $widget_id );
				if ( null === $instance ) {
					continue;
				}
				$field     = self::WIDGET_FIELDS[ $instance['base'] ] ?? '';
				$widgets[] = array(
					'widget_id' => $widget_id,
					'type'      => $instance['base'],
					'title'     => (string) ( $instance['data']['title'] ?? '' ),
					'text'      => '' !== $field ? Differ::clip( Differ::plain( (string) ( $instance['data'][ $field ] ?? '' ) ), 400 ) : '',
					'editable'  => '' !== $field,
				);
			}
			$areas[] = array(
				'area'    => $sidebar,
				'name'    => (string) ( $wp_registered_sidebars[ $sidebar ]['name'] ?? $sidebar ),
				'widgets' => $widgets,
			);
		}
		return array( 'areas' => $areas );
	}

	/**
	 * Updates a widget.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function widget_update( array $input, Change $change ) {
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to edit widgets.', 'pressley' ), array( 'status' => 403 ) );
		}
		$widget = $this->widget( (string) $input['widget_id'] );
		if ( null === $widget ) {
			return new WP_Error( 'pressley_not_found', 'There is no widget with that ID. Call widgets-list first.', array( 'status' => 404 ) );
		}
		$field = self::WIDGET_FIELDS[ $widget['base'] ] ?? '';
		$data  = $widget['data'];
		$old   = '' !== $field ? (string) ( $data[ $field ] ?? '' ) : '';
		$new   = $old;

		if ( isset( $input['replacements'] ) || isset( $input['content'] ) ) {
			if ( '' === $field ) {
				return new WP_Error( 'pressley_widget_not_editable', 'Only block, text and custom HTML widgets have text that can be edited from here.', array( 'status' => 409 ) );
			}
			if ( isset( $input['replacements'] ) ) {
				$applied = self::apply_replacements( $old, (array) $input['replacements'] );
				if ( is_wp_error( $applied ) ) {
					return $applied;
				}
				$new = $applied['text'];
			} else {
				$new = (string) $input['content'];
			}
			$valid = Html_Guard::validate_change( $old, $new );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			$data[ $field ] = $new;
		}
		if ( isset( $input['title'] ) ) {
			$data['title'] = sanitize_text_field( (string) $input['title'] );
		}
		if ( $data === $widget['data'] ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Nothing would change.', array( 'status' => 409 ) );
		}

		$option    = 'widget_' . $widget['base'];
		$protected = $change->protect( 'option', $option );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$all                      = (array) get_option( $option, array() );
		$all[ $widget['number'] ] = $data;
		update_option( $option, $all );

		list( $before, $after ) = Differ::excerpt_pair( $old, $new );
		$change->describe(
			array(
				'object_type'  => 'option',
				'object_id'    => $option,
				'object_title' => __( 'Widgets', 'pressley' ),
				'before'       => $before,
				'after'        => $after,
			)
		);
		return array(
			'widget_id' => (string) $input['widget_id'],
			'text'      => Differ::clip( Differ::plain( $new ), 400 ),
		);
	}

	/**
	 * Replaces the additional CSS.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function css_update( array $input, Change $change ) {
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change the CSS.', 'pressley' ), array( 'status' => 403 ) );
		}
		$css = (string) $input['css'];
		if ( preg_match( '#</?\w|<!--|@import|expression\s*\(|javascript\s*:|behaviou?r\s*:|-moz-binding#i', $css ) ) {
			return new WP_Error( 'pressley_unsafe_css', 'The CSS contains something that is not allowed here (HTML tags, @import or script-like values). Nothing was changed.', array( 'status' => 400 ) );
		}
		$old      = (string) wp_get_custom_css();
		$existing = wp_get_custom_css_post();
		if ( $existing ) {
			$protected = $change->protect( 'post', $existing->ID );
			if ( is_wp_error( $protected ) ) {
				return $protected;
			}
		}
		$post = wp_update_custom_css_post( $css );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( ! $existing ) {
			$change->created( 'post', $post->ID );
		}
		list( $before, $after ) = Differ::excerpt_pair( $old, $css );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => __( 'Additional CSS', 'pressley' ),
				'before'       => $before,
				'after'        => $after,
				'fields'       => array( 'post_content' ),
			)
		);
		return array( 'length' => strlen( $css ) );
	}

	/**
	 * Resolves a widget ID such as "block-7" to its stored instance.
	 *
	 * @param string $widget_id Widget ID.
	 * @return array{base:string,number:int,data:array<string,mixed>}|null
	 */
	private function widget( string $widget_id ): ?array {
		if ( ! preg_match( '/^(.+)-(\d+)$/', $widget_id, $parts ) ) {
			return null;
		}
		$all = get_option( 'widget_' . $parts[1] );
		if ( ! is_array( $all ) || ! isset( $all[ (int) $parts[2] ] ) || ! is_array( $all[ (int) $parts[2] ] ) ) {
			return null;
		}
		return array(
			'base'   => $parts[1],
			'number' => (int) $parts[2],
			'data'   => $all[ (int) $parts[2] ],
		);
	}
}
