<?php
/**
 * Registers Pressley's tools as WordPress abilities.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Guard;
use Pressley\Recorder;
use Pressley\Site_Detector;

defined( 'ABSPATH' ) || exit;

/**
 * Every tool is an ability named `pressley/<tool>`. They are reachable over
 * the core Abilities REST API and, when the MCP Adapter is active, over MCP.
 */
final class Registry {

	public const CATEGORY = 'pressley';

	/**
	 * Hooks registration into the Abilities API.
	 */
	public static function register(): void {
		add_action( 'wp_abilities_api_categories_init', array( __CLASS__, 'register_category' ) );
		add_action( 'wp_abilities_api_init', array( __CLASS__, 'register_abilities' ) );
	}

	/**
	 * Registers the ability category.
	 */
	public static function register_category(): void {
		wp_register_ability_category(
			self::CATEGORY,
			array(
				'label'       => 'Pressley',
				'description' => 'Safe site maintenance: every change is copied first, logged and can be undone.',
			)
		);
	}

	/**
	 * Tool groups available on this site.
	 *
	 * @return Tools[]
	 */
	public static function groups(): array {
		$groups = array(
			new Site_Tools(),
			new Content_Tools(),
			new Media_Tools(),
			new Image_Tools(),
			new Menu_Tools(),
			new Block_Tools(),
			new Theme_Tools(),
			new Change_Tools(),
			new System_Tools(),
		);
		if ( Site_Detector::has_woocommerce() ) {
			$groups[] = new Woo_Tools();
		}
		if ( Site_Detector::has_elementor() ) {
			$groups[] = new Elementor_Tools();
		}
		// Integrations: each group exists only when its plugin is active.
		$optional = array(
			Seo_Tools::class         => '' !== Site_Detector::seo_plugin(),
			Acf_Tools::class         => Site_Detector::has_acf(),
			Translation_Tools::class => '' !== Site_Detector::multilingual_plugin(),
		);
		foreach ( $optional as $class => $active ) {
			if ( $active && class_exists( $class ) ) {
				$groups[] = new $class();
			}
		}
		/**
		 * Filters the tool groups. Add-ons add groups that extend
		 * Pressley\Abilities\Tools; their tools become `pressley/<name>`
		 * abilities and run through the same permissions, copies, approval
		 * mode and change log as Pressley's own.
		 *
		 * @param Tools[] $groups Tool groups.
		 */
		$filtered = (array) apply_filters( 'pressley_tool_groups', $groups );
		return array_values(
			array_filter(
				$filtered,
				static function ( $group ): bool {
					return $group instanceof Tools;
				}
			)
		);
	}

	/**
	 * Registers every tool.
	 */
	public static function register_abilities(): void {
		foreach ( self::groups() as $group ) {
			foreach ( $group->definitions() as $tool ) {
				self::register_tool( $tool );
			}
		}
	}

	/**
	 * Registers one tool.
	 *
	 * @param array<string,mixed> $tool Tool definition.
	 */
	private static function register_tool( array $tool ): void {
		$write      = ! empty( $tool['write'] );
		$properties = (array) ( $tool['input'] ?? array() );
		if ( $write ) {
			$properties['summary'] = array(
				'type'        => 'string',
				'description' => 'Short title for the change log, written for the site owner in their language, e.g. "Lunch menu price updated". Always provide it.',
				'maxLength'   => 200,
			);
		}

		$schema = array(
			'type'                 => 'object',
			'properties'           => $properties,
			'additionalProperties' => false,
		);
		if ( ! empty( $tool['required'] ) ) {
			$schema['required'] = array_values( (array) $tool['required'] );
		} else {
			$schema['default'] = array();
		}

		wp_register_ability(
			'pressley/' . $tool['name'],
			array(
				'label'               => (string) $tool['label'],
				'description'         => (string) $tool['description'],
				'category'            => self::CATEGORY,
				'input_schema'        => $schema,
				'execute_callback'    => static function ( $input = array() ) use ( $tool ) {
					return Recorder::run( $tool, is_array( $input ) ? $input : array(), $tool['callback'] );
				},
				'permission_callback' => array( Guard::class, 'can_use_tools' ),
				'meta'                => array(
					'public'       => true,
					'show_in_rest' => true,
					'annotations'  => array(
						// Undo and redo are not recorded as new changes, but they do modify the site.
						'readonly'    => ! $write && empty( $tool['undo'] ),
						'destructive' => ! empty( $tool['destructive'] ),
						'idempotent'  => false,
					),
					'mcp'          => array(
						'public' => true,
						'type'   => 'tool',
					),
					'pressley'     => array(
						'area'       => (string) $tool['area'],
						'structural' => ! empty( $tool['structural'] ),
					),
				),
			)
		);
	}
}
