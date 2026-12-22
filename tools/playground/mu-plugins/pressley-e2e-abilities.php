<?php
/**
 * Abilities of "another plugin" for the e2e tests. Installed only in the local
 * Playground by tools/playground/seed.php; never shipped with the plugin.
 *
 * They check that the connector asks each ability for permission with the
 * input WordPress itself would give it.
 *
 * @package Pressley
 */

defined( 'ABSPATH' ) || exit;

// The assistant may read what these return, so only their own permission callback decides.
add_filter(
	'pressley_ability_area',
	static fn( $area, $name ) => str_starts_with( (string) $name, 'pressley-e2e/' ) ? 'content' : $area,
	10,
	2
);

add_action(
	'wp_abilities_api_categories_init',
	static function (): void {
		wp_register_ability_category(
			'pressley-e2e',
			array(
				'label'       => 'Pressley e2e',
				'description' => 'Test abilities.',
			)
		);
	}
);

add_action(
	'wp_abilities_api_init',
	static function (): void {
		$register = static function ( string $name, array $schema, callable $permission ): void {
			wp_register_ability(
				'pressley-e2e/' . $name,
				array(
					'label'               => $name,
					'description'         => 'Test ability.',
					'category'            => 'pressley-e2e',
					'input_schema'        => $schema,
					'execute_callback'    => static fn( $input ) => array(
						'ran'   => true,
						'input' => $input,
					),
					'permission_callback' => $permission,
					'meta'                => array(
						'show_in_rest' => true,
						'annotations'  => array( 'readonly' => true ),
					),
				)
			);
		};
		$optional = array(
			'type'       => 'object',
			'properties' => array( 'limit' => array( 'type' => 'integer' ) ),
			'default'    => array( 'limit' => 5 ),
		);
		// Relies on the default: refuses, or fails, when it does not receive it.
		$register( 'with-default', $optional, static fn( array $input ): bool => 5 === $input['limit'] );
		$register( 'forbidden', $optional, static fn( array $input ): bool => false );
		$register( 'broken', $optional, static function (): bool {
			throw new RuntimeException( 'secret detail' );
		} );
		$register(
			'needs-id',
			array(
				'type'       => 'object',
				'properties' => array( 'id' => array( 'type' => 'integer' ) ),
				'required'   => array( 'id' ),
			),
			static fn( array $input ): bool => 7 === $input['id']
		);
	}
);
