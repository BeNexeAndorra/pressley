<?php
/**
 * Remote MCP endpoint (Streamable HTTP, JSON responses).
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Ability;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'ABSPATH' ) || exit;

/**
 * `POST /wp-json/pressley/v1/mcp`: the connector address the site owner
 * pastes into Claude, ChatGPT or any MCP client. Authenticated with OAuth
 * tokens issued by {@see OAuth}; every call runs as the Pressley assistant
 * user, so permissions, copies, the change log and the rate limit all apply
 * exactly as with the local server.
 *
 * The tool set matches the local `pressley-mcp` server in plugin mode: one
 * `wp_<name>` tool per `pressley/*` ability, plus `abilities_list`,
 * `ability_info` and `ability_run` for abilities of other plugins.
 *
 * Stateless: no session ID, no server-sent events.
 */
final class Mcp_Server {

	private const NS        = 'pressley/v1';
	private const PROTOCOLS = array( '2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05' );
	private const NAME      = '/^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/';

	private const INSTRUCTIONS = 'Pressley connects you to this WordPress site safely. Start with wp_site_detect. Read before you write: find the text (wp_content_find), read the page (wp_content_get), then change it with exact replacements. Every change is copied first and can be undone; always pass "summary", a short change-log title in the site owner\'s language. When a tool refuses, its message says why and what to do: follow it, do not try to work around it.';

	private const SUMMARY = 'Short title for the change log, written for the site owner in their language, e.g. "Lunch menu price updated". Always provide it.';

	/**
	 * Hooks the route.
	 */
	public static function register(): void {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_filter( 'rest_post_dispatch', array( __CLASS__, 'refusal_response' ), 10, 3 );
	}

	/**
	 * Registers the endpoint. can_connect() verifies the bearer token before
	 * any callback runs; refusal_response() turns its refusal into the 401 +
	 * WWW-Authenticate that starts OAuth.
	 */
	public static function register_routes(): void {
		register_rest_route(
			self::NS,
			'/mcp',
			array(
				array(
					'methods'             => WP_REST_Server::CREATABLE,
					'callback'            => array( __CLASS__, 'handle' ),
					'permission_callback' => array( __CLASS__, 'can_connect' ),
				),
				array(
					'methods'             => array( 'GET', 'DELETE' ),
					'callback'            => array( __CLASS__, 'no_stream' ),
					'permission_callback' => array( __CLASS__, 'can_connect' ),
				),
			)
		);
	}

	/**
	 * Permission callback of the endpoint: only an app the site owner
	 * authorized, with a valid access token, while the assistant's access is
	 * switched on. What each tool may then do is decided by that tool's own
	 * permission callback, for the assistant's user (see run()).
	 *
	 * @param WP_REST_Request $request Request.
	 * @return true|WP_Error
	 */
	public static function can_connect( WP_REST_Request $request ) {
		if ( ! OAuth::available() ) {
			return new WP_Error( 'pressley_connector_unavailable', 'This site does not offer the remote connector because it does not use HTTPS.', array( 'status' => 503 ) );
		}
		$sent = '' !== OAuth::bearer( $request );
		if ( ! self::authenticate( $request ) ) {
			return new WP_Error(
				'pressley_connector_unauthorized',
				$sent ? 'The access token is invalid or has expired.' : 'Sign in to use this connector.',
				array(
					'status'     => 401,
					'token_sent' => $sent,
				)
			);
		}
		if ( ! Assistant_User::is_active() || ! Assistant_User::id() ) {
			return new WP_Error(
				'pressley_connector_unauthorized',
				'Access for the assistant has been revoked on this site.',
				array(
					'status'     => 401,
					'token_sent' => true,
				)
			);
		}
		return true;
	}

	/**
	 * `rest_post_dispatch`: gives a refusal of can_connect() the form MCP
	 * clients expect, with the header that tells them where to sign in.
	 *
	 * @param mixed            $response Response.
	 * @param \WP_REST_Server  $server   Server instance.
	 * @param WP_REST_Request  $request  Request.
	 * @return mixed
	 */
	public static function refusal_response( $response, $server, $request ) {
		unset( $server );
		if ( ! $response instanceof WP_REST_Response || ! $response->is_error() || '/' . self::NS . '/mcp' !== untrailingslashit( (string) $request->get_route() ) ) {
			return $response;
		}
		$error = $response->as_error();
		$data  = (array) $error->get_error_data();
		switch ( $error->get_error_code() ) {
			case 'pressley_connector_unavailable':
				return self::plain_error( 503, $error->get_error_message() );
			case 'pressley_connector_unauthorized':
				return self::unauthorized( $error->get_error_message(), ! empty( $data['token_sent'] ) );
		}
		return $response;
	}

	/**
	 * GET (event stream) and DELETE (end session) are not offered.
	 */
	public static function no_stream(): WP_REST_Response {
		$response = new WP_REST_Response( null, 405 );
		$response->header( 'Allow', 'POST' );
		return $response;
	}

	/**
	 * Handles one JSON-RPC message (or a batch).
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public static function handle( WP_REST_Request $request ): WP_REST_Response {
		// can_connect() already checked the token; this reads whose it is.
		$grant = self::authenticate( $request );
		if ( ! $grant || ! Assistant_User::id() ) {
			return self::unauthorized( 'The access token is invalid or has expired.' );
		}

		wp_set_current_user( Assistant_User::id() );
		Request_Context::force(
			array(
				'client'     => (string) $grant['client_name'],
				'channel'    => 'assistant',
				'connection' => 'oauth:' . (string) $grant['id'],
			)
		);
		Assistant_User::touch( wp_get_current_user() );

		$body = json_decode( (string) $request->get_body(), true );
		if ( ! is_array( $body ) ) {
			return self::rpc_response( self::rpc_error( null, -32700, 'Parse error: the body must be a JSON-RPC message.' ) );
		}
		if ( array_is_list( $body ) ) {
			if ( ! $body ) {
				return self::rpc_response( self::rpc_error( null, -32600, 'Invalid request: empty batch.' ) );
			}
			$replies = array();
			foreach ( array_slice( $body, 0, 20 ) as $message ) {
				$reply = is_array( $message ) ? self::dispatch( $message ) : self::rpc_error( null, -32600, 'Invalid request.' );
				if ( null !== $reply ) {
					$replies[] = $reply;
				}
			}
			return $replies ? self::rpc_response( $replies ) : new WP_REST_Response( null, 202 );
		}
		$reply = self::dispatch( $body );
		return null === $reply ? new WP_REST_Response( null, 202 ) : self::rpc_response( $reply );
	}

	/**
	 * Routes one message. Returns null for notifications and responses.
	 *
	 * @param array<string,mixed> $message JSON-RPC message.
	 * @return array<string,mixed>|null
	 */
	private static function dispatch( array $message ): ?array {
		$has_id = array_key_exists( 'id', $message );
		$id     = $has_id ? $message['id'] : null;
		$method = isset( $message['method'] ) && is_string( $message['method'] ) ? $message['method'] : '';
		if ( '' === $method ) {
			// A response to a server request (we send none) or garbage.
			return $has_id && ! isset( $message['result'] ) && ! isset( $message['error'] ) ? self::rpc_error( $id, -32600, 'Invalid request: missing method.' ) : null;
		}
		if ( ! $has_id ) {
			return null; // Notifications (initialized, cancelled…) need no answer.
		}
		$params = isset( $message['params'] ) && is_array( $message['params'] ) ? $message['params'] : array();

		switch ( $method ) {
			case 'initialize':
				return self::rpc_result( $id, self::initialize( $params ) );
			case 'ping':
				return self::rpc_result( $id, new \stdClass() );
			case 'tools/list':
				return self::rpc_result( $id, array( 'tools' => self::tools() ) );
			case 'tools/call':
				$name = isset( $params['name'] ) && is_string( $params['name'] ) ? $params['name'] : '';
				$args = isset( $params['arguments'] ) && is_array( $params['arguments'] ) ? $params['arguments'] : array();
				$result = self::call( $name, $args );
				return is_wp_error( $result )
					? self::rpc_error( $id, -32602, $result->get_error_message() )
					: self::rpc_result( $id, $result );
			case 'resources/list':
				return self::rpc_result( $id, array( 'resources' => array() ) );
			case 'resources/templates/list':
				return self::rpc_result( $id, array( 'resourceTemplates' => array() ) );
			case 'prompts/list':
				return self::rpc_result( $id, array( 'prompts' => array() ) );
			default:
				return self::rpc_error( $id, -32601, 'Method not found: ' . Differ::cut( $method, 80 ) );
		}
	}

	/**
	 * initialize: agrees on a protocol version and describes the server.
	 *
	 * @param array<string,mixed> $params Params.
	 * @return array<string,mixed>
	 */
	private static function initialize( array $params ): array {
		$asked   = isset( $params['protocolVersion'] ) && is_string( $params['protocolVersion'] ) ? $params['protocolVersion'] : '';
		$version = in_array( $asked, self::PROTOCOLS, true ) ? $asked : self::PROTOCOLS[1];
		return array(
			'protocolVersion' => $version,
			'capabilities'    => array( 'tools' => array( 'listChanged' => false ) ),
			'serverInfo'      => array(
				'name'    => 'pressley',
				'title'   => 'BeNexe Pressley',
				'version' => PRESSLEY_VERSION,
			),
			'instructions'    => self::INSTRUCTIONS,
		);
	}

	/* ------------------------------------------------------------------ *
	 * Tools.
	 * ------------------------------------------------------------------ */

	/**
	 * Every tool offered to the assistant.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	public static function tools(): array {
		$tools = array();
		foreach ( self::own_abilities() as $ability ) {
			$tools[] = self::ability_tool( $ability );
		}
		foreach ( self::static_tools() as $name => $tool ) {
			$tools[] = array_merge( array( 'name' => $name ), $tool );
		}
		return $tools;
	}

	/**
	 * Runs a tool.
	 *
	 * @param string              $name Tool name.
	 * @param array<string,mixed> $args Arguments.
	 * @return array<string,mixed>|WP_Error Tool result, or a protocol error for unknown tools.
	 */
	private static function call( string $name, array $args ) {
		if ( 'abilities_list' === $name ) {
			return self::text_result( self::abilities_list( $args ) );
		}
		if ( 'ability_info' === $name ) {
			$ability = self::find_ability( (string) ( $args['name'] ?? '' ) );
			return is_wp_error( $ability ) ? self::error_result( $ability ) : self::text_result( self::ability_info( $ability ) );
		}
		if ( 'ability_run' === $name ) {
			self::apply_request_context( $args['request'] ?? null );
			$ability = self::find_ability( (string) ( $args['name'] ?? '' ) );
			if ( is_wp_error( $ability ) ) {
				return self::error_result( $ability );
			}
			$input = isset( $args['input'] ) && is_array( $args['input'] ) ? $args['input'] : array();
			return self::run( $ability, $input );
		}
		foreach ( self::own_abilities() as $ability ) {
			if ( self::tool_name( $ability->get_name() ) === $name ) {
				self::apply_request_context( $args['request'] ?? null );
				unset( $args['request'] );
				return self::run( $ability, $args );
			}
		}
		return new WP_Error( 'unknown_tool', 'Unknown tool: ' . Differ::cut( $name, 80 ) . '. Call tools/list to see the tools.' );
	}

	/**
	 * Runs an ability through WP_Ability::execute(), so input validation,
	 * permissions, Pressley's policy for other plugins' abilities, the copy
	 * and the change log all apply.
	 *
	 * @param WP_Ability          $ability Ability.
	 * @param array<string,mixed> $input   Input.
	 * @return array<string,mixed>
	 */
	private static function run( WP_Ability $ability, array $input ): array {
		$name = $ability->get_name();

		$schema = $ability->get_input_schema();
		$object = is_array( $schema ) && 'object' === ( $schema['type'] ?? '' ) && ! array_key_exists( 'default', $schema );
		$raw    = $input || $object ? $input : null;

		// The bearer token only says who is calling. Whether that user may run
		// this ability is the ability's own permission_callback, checked here
		// explicitly before anything else (execute() checks it again), so it
		// applies even if some other plugin short-circuits execute().
		$permitted = self::check_permission( $ability, $raw );
		if ( is_wp_error( $permitted ) ) {
			return self::error_result( $permitted );
		}

		if ( str_starts_with( $name, 'pressley/' ) ) {
			$result = $ability->execute( $raw );
			return is_wp_error( $result ) ? self::error_result( $result ) : self::text_result( $result );
		}

		// Another plugin's ability: Pressley's policy for these is applied here
		// directly, because the core filters it hangs on only exist from WordPress 7.0.
		$refusal = Foreign_Abilities::enforce( $ability, $input );
		if ( $refusal ) {
			return self::error_result( $refusal );
		}
		try {
			$result = $ability->execute( $raw );
		} finally {
			// Whatever happened, the mark enforce() left must not outlive this call.
			Foreign_Abilities::release( $name );
		}
		/**
		 * Fires after the assistant ran another plugin's ability through the
		 * connector. Its output may contain text written by visitors.
		 *
		 * @param string $name   Ability name.
		 * @param mixed  $result Result or WP_Error.
		 */
		do_action( 'pressley_foreign_ability_ran', $name, $result );
		if ( ! is_wp_error( $result ) ) {
			/** This filter is documented in includes/class-recorder.php */
			$result = apply_filters( 'pressley_tool_result', $result, array( 'name' => $name ) );
		}
		return is_wp_error( $result ) ? self::error_result( $result ) : self::text_result( $result );
	}

	/**
	 * Runs an ability's own permission_callback for the current user.
	 *
	 * In the order WordPress itself follows (WP_Ability::execute() and the
	 * Abilities REST API): defaults from the schema first, then validation,
	 * and only then permissions, so the callback always receives input of the
	 * shape its author declared.
	 *
	 * @param WP_Ability $ability Ability.
	 * @param mixed      $input   Input, as it will be passed to execute().
	 * @return true|WP_Error
	 */
	private static function check_permission( WP_Ability $ability, $input ) {
		$input = $ability->normalize_input( $input );
		if ( is_wp_error( $input ) ) {
			return $input;
		}
		$valid = $ability->validate_input( $input );
		if ( is_wp_error( $valid ) ) {
			return $valid;
		}
		try {
			$result = $ability->check_permissions( $input );
		} catch ( \Throwable $error ) {
			$result = false; // WordPress 6.9 does not catch what a callback throws.
		}
		if ( true === $result ) {
			return true;
		}
		if ( is_wp_error( $result ) && str_starts_with( $result->get_error_code(), 'pressley_' ) ) {
			return $result;
		}
		return new WP_Error(
			'pressley_ability_forbidden',
			sprintf(
				/* translators: %s: ability name. */
				__( 'The assistant is not allowed to run %s on this site. Nothing was changed.', 'benexe-pressley' ),
				$ability->get_name()
			),
			array( 'status' => 403 )
		);
	}

	/**
	 * Pressley's own abilities, as the assistant sees them.
	 *
	 * @return WP_Ability[]
	 */
	private static function own_abilities(): array {
		$own = array();
		foreach ( self::all_abilities() as $ability ) {
			if ( str_starts_with( $ability->get_name(), 'pressley/' ) ) {
				$own[] = $ability;
			}
		}
		return $own;
	}

	/**
	 * Every ability exposed over REST (the same list the Abilities API serves).
	 *
	 * @return WP_Ability[]
	 */
	private static function all_abilities(): array {
		$list = array();
		foreach ( (array) wp_get_abilities() as $ability ) {
			if ( ! $ability instanceof WP_Ability || ! preg_match( self::NAME, $ability->get_name() ) ) {
				continue;
			}
			$meta = (array) $ability->get_meta();
			if ( empty( $meta['show_in_rest'] ) ) {
				continue;
			}
			$list[] = $ability;
		}
		return $list;
	}

	/**
	 * Finds an ability by name.
	 *
	 * @param string $name Ability name.
	 * @return WP_Ability|WP_Error
	 */
	private static function find_ability( string $name ) {
		if ( ! preg_match( self::NAME, $name ) ) {
			return new WP_Error( 'ability_name_invalid', sprintf( '"%s" is not an ability name; names look like "pressley/content-update". Use abilities_list to see them.', Differ::cut( $name, 80 ) ) );
		}
		foreach ( self::all_abilities() as $ability ) {
			if ( $ability->get_name() === $name ) {
				return $ability;
			}
		}
		return new WP_Error( 'ability_not_found', sprintf( 'The site has no ability named "%s" available to the assistant. Use abilities_list to see what exists.', $name ) );
	}

	/**
	 * "pressley/content-update" → "wp_content_update" (same as the local server).
	 *
	 * @param string $ability_name Ability name.
	 */
	private static function tool_name( string $ability_name ): string {
		return 'wp_' . strtolower( (string) preg_replace( '/[^a-z0-9]+/i', '_', (string) preg_replace( '/^pressley\//', '', $ability_name ) ) );
	}

	/**
	 * MCP tool for one of Pressley's abilities.
	 *
	 * @param WP_Ability $ability Ability.
	 * @return array<string,mixed>
	 */
	private static function ability_tool( WP_Ability $ability ): array {
		$write = self::is_write( $ability );
		$meta  = (array) $ability->get_meta();
		$area  = (string) ( $meta['pressley']['area'] ?? '' );
		$notes = array( $write ? 'Changes the site (a copy is kept first; it can be undone). Always pass "summary": a short title for the change log, written for the site owner in their language, e.g. "Lunch menu price updated".' : 'Read-only.' );
		if ( '' !== $area ) {
			$notes[] = 'Permission area: ' . $area . '.';
		}
		$label = $ability->get_label() ? $ability->get_label() : $ability->get_name();
		return array(
			'name'        => self::tool_name( $ability->get_name() ),
			'title'       => $label,
			'description' => trim( ( $ability->get_description() ? $ability->get_description() : $label ) . ' ' . implode( ' ', $notes ) ),
			'inputSchema' => self::input_schema( $ability ),
			'annotations' => array(
				'title'           => $label,
				'readOnlyHint'    => ! $write,
				'destructiveHint' => $write && ! empty( $meta['annotations']['destructive'] ),
				'idempotentHint'  => ! empty( $meta['annotations']['idempotent'] ),
				'openWorldHint'   => false,
			),
			'_meta'       => array( 'pressley/ability' => $ability->get_name() ),
		);
	}

	/**
	 * Whether an ability changes anything.
	 *
	 * @param WP_Ability $ability Ability.
	 */
	private static function is_write( WP_Ability $ability ): bool {
		$meta = (array) $ability->get_meta();
		return empty( $meta['annotations']['readonly'] );
	}

	/**
	 * Ability input schema → MCP input schema (always an object schema).
	 *
	 * @param WP_Ability $ability Ability.
	 * @return array<string,mixed>|\stdClass
	 */
	private static function input_schema( WP_Ability $ability ) {
		$schema = $ability->get_input_schema();
		if ( ! is_array( $schema ) || 'object' !== ( $schema['type'] ?? '' ) ) {
			return array(
				'type'                 => 'object',
				'properties'           => new \stdClass(),
				'additionalProperties' => false,
			);
		}
		unset( $schema['default'] ); // WordPress uses `"default": []` for "no input", which is not an object.
		return self::objects( $schema );
	}

	/**
	 * Turns empty PHP arrays that JSON Schema expects as objects into objects.
	 *
	 * @param array<string,mixed> $schema Schema.
	 * @return array<string,mixed>
	 */
	private static function objects( array $schema ): array {
		foreach ( array( 'properties', 'patternProperties', '$defs', 'definitions' ) as $key ) {
			if ( array_key_exists( $key, $schema ) && is_array( $schema[ $key ] ) ) {
				$map = array();
				foreach ( $schema[ $key ] as $name => $child ) {
					$map[ $name ] = is_array( $child ) ? self::objects( $child ) : $child;
				}
				$schema[ $key ] = $map ? $map : new \stdClass();
			}
		}
		foreach ( array( 'items', 'additionalProperties', 'not', 'if', 'then', 'else' ) as $key ) {
			if ( isset( $schema[ $key ] ) && is_array( $schema[ $key ] ) && ! array_is_list( $schema[ $key ] ) ) {
				$schema[ $key ] = self::objects( $schema[ $key ] );
			}
		}
		foreach ( array( 'anyOf', 'oneOf', 'allOf' ) as $key ) {
			if ( isset( $schema[ $key ] ) && is_array( $schema[ $key ] ) ) {
				$schema[ $key ] = array_map( static fn( $child ) => is_array( $child ) ? self::objects( $child ) : $child, $schema[ $key ] );
			}
		}
		return $schema;
	}

	/**
	 * abilities_list.
	 *
	 * @param array<string,mixed> $args Arguments.
	 * @return array<string,mixed>
	 */
	private static function abilities_list( array $args ): array {
		$namespace = isset( $args['namespace'] ) && is_string( $args['namespace'] ) ? rtrim( $args['namespace'], '/' ) : '';
		$list      = array();
		foreach ( self::all_abilities() as $ability ) {
			if ( '' !== $namespace && ! str_starts_with( $ability->get_name(), $namespace . '/' ) ) {
				continue;
			}
			$list[] = self::summarize( $ability );
		}
		return array(
			'count'     => count( $list ),
			'abilities' => $list,
		);
	}

	/**
	 * ability_info.
	 *
	 * @param WP_Ability $ability Ability.
	 * @return array<string,mixed>
	 */
	private static function ability_info( WP_Ability $ability ): array {
		$info = array_merge(
			self::summarize( $ability ),
			array(
				'description'   => (string) $ability->get_description(),
				'input_schema'  => self::input_schema( $ability ),
				'output_schema' => $ability->get_output_schema() ? $ability->get_output_schema() : null,
			)
		);
		if ( str_starts_with( $ability->get_name(), 'pressley/' ) ) {
			$info['tool'] = self::tool_name( $ability->get_name() );
		}
		return $info;
	}

	/**
	 * Short description of an ability.
	 *
	 * @param WP_Ability $ability Ability.
	 * @return array<string,mixed>
	 */
	private static function summarize( WP_Ability $ability ): array {
		$meta        = (array) $ability->get_meta();
		$description = (string) $ability->get_description();
		return array(
			'name'        => $ability->get_name(),
			'label'       => (string) $ability->get_label(),
			'description' => Differ::clip( $description, 400 ),
			'category'    => method_exists( $ability, 'get_category' ) ? (string) $ability->get_category() : '',
			'area'        => $meta['pressley']['area'] ?? null,
			'readonly'    => ! self::is_write( $ability ),
			'destructive' => ! empty( $meta['annotations']['destructive'] ),
		);
	}

	/**
	 * abilities_list, ability_info and ability_run.
	 *
	 * @return array<string,array<string,mixed>>
	 */
	private static function static_tools(): array {
		$request = array(
			'type'                 => 'object',
			'description'          => 'Optional: who asked for this change, recorded in the change log. Omit it when the person you are talking to asked.',
			'properties'           => array(
				'channel'      => array(
					'type'        => 'string',
					'enum'        => array( 'assistant', 'email', 'whatsapp', 'form', 'portal' ),
					'description' => 'How the request reached the operator: assistant (default), email, whatsapp, form or portal.',
				),
				'requested_by' => array(
					'type'        => 'string',
					'maxLength'   => 80,
					'description' => 'Name of the person who asked for the change, e.g. "Anna".',
				),
				'request_ref'  => array(
					'type'        => 'string',
					'maxLength'   => 80,
					'description' => 'Portal request number this change belongs to, if any.',
				),
			),
			'additionalProperties' => false,
		);
		return array(
			'abilities_list' => array(
				'title'       => 'List abilities of the site',
				'description' => 'Lists the abilities (tools) the WordPress site offers: Pressley\'s own (pressley/*) and those of other plugins such as Elementor. Returns name, label, description, area and whether it only reads. Then use ability_info for the input schema and ability_run to run one.',
				'inputSchema' => array(
					'type'                 => 'object',
					'properties'           => array(
						'namespace' => array(
							'type'        => 'string',
							'maxLength'   => 60,
							'description' => 'Only abilities of this namespace, e.g. "pressley" or "elementor".',
						),
					),
					'additionalProperties' => false,
				),
				'annotations' => array(
					'readOnlyHint'  => true,
					'openWorldHint' => false,
				),
			),
			'ability_info'   => array(
				'title'       => 'Describe an ability',
				'description' => 'Returns the full description and JSON input schema of one ability, so you can build the input for ability_run.',
				'inputSchema' => array(
					'type'                 => 'object',
					'properties'           => array(
						'name' => array(
							'type'        => 'string',
							'minLength'   => 3,
							'maxLength'   => 120,
							'description' => 'Ability name, e.g. "pressley/content-update".',
						),
					),
					'required'             => array( 'name' ),
					'additionalProperties' => false,
				),
				'annotations' => array(
					'readOnlyHint'  => true,
					'openWorldHint' => false,
				),
			),
			'ability_run'    => array(
				'title'       => 'Run an ability',
				'description' => 'Runs one ability on the site with the given input. The site enforces the owner\'s permissions, keeps a copy before every change and logs it; errors explain what to do. For abilities that change something, always put a "summary" (short change-log title in the owner\'s language) in the input.',
				'inputSchema' => array(
					'type'                 => 'object',
					'properties'           => array(
						'name'    => array(
							'type'        => 'string',
							'minLength'   => 3,
							'maxLength'   => 120,
							'description' => 'Ability name from abilities_list, e.g. "pressley/content-update" or "elementor/…".',
						),
						'input'   => array(
							'type'                 => 'object',
							'additionalProperties' => true,
							'description'          => 'Input object matching the ability\'s input schema (see ability_info). For abilities that change the site, include "summary".',
						),
						'request' => $request,
					),
					'required'             => array( 'name' ),
					'additionalProperties' => false,
				),
				'annotations' => array(
					'readOnlyHint'    => false,
					'destructiveHint' => true,
					'openWorldHint'   => false,
				),
			),
		);
	}

	/**
	 * Records who asked for the change (descriptive only, as the headers of the local server).
	 *
	 * @param mixed $request The "request" argument.
	 */
	private static function apply_request_context( $request ): void {
		if ( ! is_array( $request ) ) {
			return;
		}
		$values = array();
		foreach ( array( 'channel', 'requested_by', 'request_ref' ) as $key ) {
			if ( isset( $request[ $key ] ) && is_string( $request[ $key ] ) && '' !== $request[ $key ] ) {
				$values[ $key ] = $request[ $key ];
			}
		}
		if ( isset( $values['channel'] ) && ! in_array( $values['channel'], Request_Context::CHANNELS, true ) ) {
			unset( $values['channel'] );
		}
		if ( $values ) {
			Request_Context::force( $values );
		}
	}

	/* ------------------------------------------------------------------ *
	 * Responses.
	 * ------------------------------------------------------------------ */

	/**
	 * Tool result with a JSON or text body.
	 *
	 * @param mixed $value Result.
	 * @return array<string,mixed>
	 */
	private static function text_result( $value ): array {
		$text = is_string( $value ) ? $value : (string) wp_json_encode( $value, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
		return array(
			'content' => array(
				array(
					'type' => 'text',
					'text' => $text,
				),
			),
		);
	}

	/**
	 * Tool error the model can read and act on.
	 *
	 * @param WP_Error $error Error.
	 * @return array<string,mixed>
	 */
	private static function error_result( WP_Error $error ): array {
		return array(
			'content' => array(
				array(
					'type' => 'text',
					'text' => $error->get_error_message(),
				),
			),
			'isError' => true,
		);
	}

	/**
	 * JSON-RPC success.
	 *
	 * @param mixed $id     Request ID.
	 * @param mixed $result Result.
	 * @return array<string,mixed>
	 */
	private static function rpc_result( $id, $result ): array {
		return array(
			'jsonrpc' => '2.0',
			'id'      => $id,
			'result'  => $result,
		);
	}

	/**
	 * JSON-RPC error.
	 *
	 * @param mixed  $id      Request ID.
	 * @param int    $code    Error code.
	 * @param string $message Message.
	 * @return array<string,mixed>
	 */
	private static function rpc_error( $id, int $code, string $message ): array {
		return array(
			'jsonrpc' => '2.0',
			'id'      => $id,
			'error'   => array(
				'code'    => $code,
				'message' => $message,
			),
		);
	}

	/**
	 * HTTP response carrying JSON-RPC.
	 *
	 * @param array<mixed> $data Message or batch.
	 */
	private static function rpc_response( array $data ): WP_REST_Response {
		$response = new WP_REST_Response( $data, 200 );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}

	/**
	 * Plain error that is not JSON-RPC.
	 *
	 * @param int    $status  HTTP status.
	 * @param string $message Message.
	 */
	private static function plain_error( int $status, string $message ): WP_REST_Response {
		return new WP_REST_Response(
			array(
				'error'             => 'unavailable',
				'error_description' => $message,
			),
			$status
		);
	}

	/**
	 * Valid OAuth grant of the request, or null.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|null
	 */
	private static function authenticate( WP_REST_Request $request ): ?array {
		$token = OAuth::bearer( $request );
		return '' === $token ? null : OAuth::verify_access_token( $token );
	}

	/**
	 * 401 that tells the client where to start OAuth (RFC 9728).
	 *
	 * @param string $message    Description.
	 * @param bool   $token_sent Whether the client sent a token (that failed).
	 */
	private static function unauthorized( string $message, bool $token_sent = true ): WP_REST_Response {
		$response = new WP_REST_Response(
			array(
				'error'             => 'invalid_token',
				'error_description' => $message,
			),
			401
		);
		$challenge = sprintf( 'Bearer realm="Pressley", resource_metadata="%s"', OAuth::resource_metadata_url() );
		if ( $token_sent ) {
			$challenge .= sprintf( ', error="invalid_token", error_description="%s"', str_replace( array( '"', '\\' ), "'", $message ) );
		}
		$response->header( 'WWW-Authenticate', $challenge );
		$response->header( 'Cache-Control', 'no-store' );
		return $response;
	}
}
