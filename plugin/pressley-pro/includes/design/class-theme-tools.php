<?php
/**
 * Site design tools: theme options, widgets, additional CSS and global styles.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Design;

use Pressley\Abilities\Tools as Base;
use Pressley\Change;
use Pressley\Differ;
use Pressley\Html_Guard;
use Pressley\Pro\Features;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * theme-mods-get, theme-mods-update, widgets-list, widget-update,
 * custom-css-get, custom-css-update, global-styles-get and
 * global-styles-update.
 *
 * These change the whole site rather than one piece of content, so they are
 * not part of the free plugin. Registered through Pressley's
 * pressley_tool_groups filter, each is a `pressley/<name>` ability with the
 * same permissions, copy before writing, approval mode, change log and Undo
 * as Pressley's own. They belong to the Design area, which this class also
 * makes available, and they need `edit_theme_options`, which it adds to the
 * assistant's role while the feature is enabled.
 */
final class Theme_Tools extends Base {

	/**
	 * Feature key in Features.
	 */
	public const FEATURE = 'design_tools';

	/**
	 * Widget types whose text can be edited, and the field that holds it.
	 */
	private const WIDGET_FIELDS = array(
		'block'       => 'content',
		'text'        => 'text',
		'custom_html' => 'content',
	);

	/**
	 * Adds the group, the Design area and the capability it needs.
	 */
	public static function register(): void {
		if ( class_exists( \Pressley\Abilities\Theme_Tools::class ) ) {
			// Pressley 0.5.1 and earlier still carry these tools themselves.
			return;
		}
		add_filter( 'pressley_tool_groups', array( __CLASS__, 'add_group' ) );
		add_filter( 'pressley_areas', array( __CLASS__, 'add_area' ) );
		add_filter( 'pressley_assistant_capabilities', array( __CLASS__, 'add_capabilities' ) );
	}

	/**
	 * `pressley_tool_groups`: adds this group.
	 *
	 * @param mixed $groups Tool groups.
	 * @return array<int,mixed>
	 */
	public static function add_group( $groups ): array {
		$groups = (array) $groups;
		if ( Features::enabled( self::FEATURE ) ) {
			$groups[] = new self();
		}
		return $groups;
	}

	/**
	 * `pressley_areas`: makes the Design area available on the Permissions screen.
	 *
	 * @param mixed $areas Available areas.
	 * @return string[]
	 */
	public static function add_area( $areas ): array {
		$areas = array_map( 'strval', (array) $areas );
		if ( Features::enabled( self::FEATURE ) && ! in_array( 'design', $areas, true ) ) {
			$areas[] = 'design';
		}
		return $areas;
	}

	/**
	 * `pressley_assistant_capabilities`: theme options need `edit_theme_options`.
	 * Pressley still removes it whenever the Content and Design areas are both off.
	 *
	 * @param mixed $caps Role capabilities.
	 * @return array<string,bool>
	 */
	public static function add_capabilities( $caps ): array {
		$caps = (array) $caps;
		if ( Features::enabled( self::FEATURE ) ) {
			$caps['edit_theme_options'] = true;
		}
		return $caps;
	}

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
			array(
				'name'        => 'global-styles-get',
				'label'       => 'Read global styles',
				'description' => 'Colours, fonts and other global styles of a block theme (theme.json plus the owner\'s customisations).',
				'area'        => 'design',
				'write'       => false,
				'callback'    => array( $this, 'styles_get' ),
			),
			array(
				'name'        => 'global-styles-update',
				'label'       => 'Change global styles',
				'description' => 'Changes global styles of a block theme by merging a partial theme.json ("settings" and/or "styles") into the owner\'s customisations. Affects the whole site: a structural change.',
				'area'        => 'design',
				'write'       => true,
				'structural'  => true,
				'input'       => array(
					'settings' => array(
						'type'        => 'object',
						'description' => 'Partial theme.json "settings", e.g. {"color":{"palette":{"custom":[…]}}}.',
					),
					'styles'   => array(
						'type'        => 'object',
						'description' => 'Partial theme.json "styles", e.g. {"color":{"background":"#fbf8f2"}}.',
					),
				),
				'callback'    => array( $this, 'styles_update' ),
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
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change theme options.', 'pressley-pro' ), array( 'status' => 403 ) );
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
				'object_title' => __( 'Theme options', 'pressley-pro' ),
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
		// Read the option directly: core's own accessor for it is private.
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
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to edit widgets.', 'pressley-pro' ), array( 'status' => 403 ) );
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
				'object_title' => __( 'Widgets', 'pressley-pro' ),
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
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change the CSS.', 'pressley-pro' ), array( 'status' => 403 ) );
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
				'object_title' => __( 'Additional CSS', 'pressley-pro' ),
				'before'       => $before,
				'after'        => $after,
				'fields'       => array( 'post_content' ),
			)
		);
		return array( 'length' => strlen( $css ) );
	}

	/**
	 * Reads global styles.
	 *
	 * @return array<string,mixed>|WP_Error
	 */
	public function styles_get() {
		if ( ! wp_theme_has_theme_json() ) {
			return new WP_Error( 'pressley_no_theme_json', 'This theme has no global styles (it is a classic theme). Use theme-mods-get instead.', array( 'status' => 409 ) );
		}
		$settings = wp_get_global_settings();
		return array(
			'palette'    => $settings['color']['palette'] ?? array(),
			'fonts'      => $settings['typography']['fontFamilies'] ?? array(),
			'font_sizes' => $settings['typography']['fontSizes'] ?? array(),
			'layout'     => $settings['layout'] ?? array(),
			'styles'     => wp_get_global_styles(),
			'custom'     => $this->user_styles()['config'],
		);
	}

	/**
	 * Updates global styles.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function styles_update( array $input, Change $change ) {
		if ( ! wp_theme_has_theme_json() ) {
			return new WP_Error( 'pressley_no_theme_json', 'This theme has no global styles (it is a classic theme). Use theme-mods-update instead.', array( 'status' => 409 ) );
		}
		if ( ! current_user_can( 'edit_theme_options' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change global styles.', 'pressley-pro' ), array( 'status' => 403 ) );
		}
		$patch = array_intersect_key( $input, array_flip( array( 'settings', 'styles' ) ) );
		if ( ! $patch ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give settings and/or styles to change.', array( 'status' => 400 ) );
		}
		$user = $this->user_styles();
		if ( ! $user['id'] ) {
			return new WP_Error( 'pressley_styles_unavailable', 'The global styles of this theme could not be loaded.', array( 'status' => 500 ) );
		}
		$protected = $change->protect( 'post', $user['id'] );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$config                                = array_replace_recursive( $user['config'], $patch );
		$config['version']                     = $config['version'] ?? \WP_Theme_JSON::LATEST_SCHEMA;
		$config['isGlobalStylesUserThemeJSON'] = true;

		// WordPress's own filter removes unsafe properties for users without unfiltered_html.
		$result = wp_update_post(
			wp_slash(
				array(
					'ID'           => $user['id'],
					'post_content' => (string) wp_json_encode( $config ),
				)
			),
			true
		);
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		wp_clean_theme_json_cache();
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $user['id'],
				'object_title' => __( 'Global styles', 'pressley-pro' ),
				'before'       => '',
				'after'        => Differ::clip( (string) wp_json_encode( $patch ), 200 ),
				'fields'       => array( 'post_content' ),
			)
		);
		return array(
			'updated' => array_keys( $patch ),
			'custom'  => $this->user_styles()['config'],
		);
	}

	/**
	 * The owner's global-styles customisations (post ID and decoded config).
	 *
	 * @return array{id:int,config:array<string,mixed>}
	 */
	private function user_styles(): array {
		$data   = \WP_Theme_JSON_Resolver::get_user_data_from_wp_global_styles( wp_get_theme(), true );
		$config = isset( $data['post_content'] ) ? json_decode( (string) $data['post_content'], true ) : array();
		return array(
			'id'     => (int) ( $data['ID'] ?? 0 ),
			'config' => is_array( $config ) ? $config : array(),
		);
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
