<?php
/**
 * OAuth 2.1 authorization server for the remote connector.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;
use WP_REST_Request;
use WP_REST_Response;
use WP_REST_Server;

defined( 'ABSPATH' ) || exit;

/**
 * Lets an AI app (Claude, ChatGPT…) connect to this site with nothing but the
 * connector address: the app registers itself, the site owner signs in to
 * WordPress and clicks "Authorize", and the app receives a short-lived token
 * that acts as the Pressley assistant user.
 *
 * Implements what MCP clients expect:
 *
 *   - Protected Resource Metadata (RFC 9728) for the MCP endpoint.
 *   - Authorization Server Metadata (RFC 8414).
 *   - Dynamic Client Registration (RFC 7591), public and confidential clients.
 *   - Authorization code with PKCE S256 (required), refresh tokens with
 *     rotation, token revocation (RFC 7009).
 *
 * Tokens are random and stored only as SHA-256 hashes. Every grant belongs to
 * the assistant connection: revoking access in Pressley deletes them all.
 */
final class OAuth {

	private const NS             = 'pressley/v1';
	private const CLIENTS_OPTION = 'pressley_oauth_clients';
	private const GRANTS_OPTION  = 'pressley_oauth_grants';
	private const SEEN_OPTION    = 'pressley_oauth_seen';
	private const EPOCH_OPTION   = 'pressley_oauth_epoch';
	private const RATE_PREFIX    = 'pressley_oauth_reg_';
	private const MAX_URI        = 500;
	private const MAX_BODY       = 8192;
	private const REG_LIMIT      = 10;
	private const REFRESH_GRACE  = MINUTE_IN_SECONDS;
	private const CODE_PREFIX    = 'pressley_oauth_code_';
	private const MAX_CLIENTS    = 100;
	private const MAX_GRANTS     = 20;
	private const CODE_TTL       = 10 * MINUTE_IN_SECONDS;
	private const ACCESS_TTL     = HOUR_IN_SECONDS;
	private const REFRESH_TTL    = 90 * DAY_IN_SECONDS;
	public const AUTHORIZE_ACTION = 'pressley_authorize';
	public const DECISION_ACTION  = 'pressley_authorize_decision';

	/**
	 * Hooks the endpoints.
	 */
	public static function register(): void {
		add_action( 'rest_api_init', array( __CLASS__, 'register_routes' ) );
		add_action( 'init', array( __CLASS__, 'serve_well_known' ), 0 );
		add_action( 'admin_post_' . self::AUTHORIZE_ACTION, array( __CLASS__, 'authorize_page' ) );
		add_action( 'admin_post_nopriv_' . self::AUTHORIZE_ACTION, array( __CLASS__, 'authorize_login' ) );
		add_action( 'admin_post_' . self::DECISION_ACTION, array( __CLASS__, 'authorize_decision' ) );
		add_filter( 'rest_authentication_errors', array( __CLASS__, 'keep_routes_open' ), 999 );
		add_filter( 'rest_exposed_cors_headers', array( __CLASS__, 'cors_exposed' ) );
		add_filter( 'rest_allowed_cors_headers', array( __CLASS__, 'cors_allowed' ) );
	}

	/* ------------------------------------------------------------------ *
	 * Addresses.
	 * ------------------------------------------------------------------ */

	/**
	 * Whether the remote connector can work here (apps refuse plain HTTP).
	 */
	public static function available(): bool {
		// Plain permalinks put "?rest_route=" in every address, which OAuth discovery cannot use.
		$allowed = '' !== (string) get_option( 'permalink_structure' )
			&& ( 'https' === wp_parse_url( rest_url(), PHP_URL_SCHEME ) || 'local' === wp_get_environment_type() );
		/**
		 * Filters whether the remote connector (OAuth + MCP endpoint) is offered.
		 *
		 * @param bool $allowed Whether it is offered.
		 */
		return (bool) apply_filters( 'pressley_connector_available', $allowed );
	}

	/**
	 * The MCP endpoint: the address the owner pastes into the AI app.
	 */
	public static function resource(): string {
		return rest_url( self::NS . '/mcp' );
	}

	/**
	 * Issuer identifier of the authorization server.
	 */
	public static function issuer(): string {
		return untrailingslashit( rest_url( self::NS . '/oauth' ) );
	}

	/**
	 * Where the Protected Resource Metadata is served (advertised in 401s).
	 */
	public static function resource_metadata_url(): string {
		return rest_url( self::NS . '/oauth/protected-resource' );
	}

	/**
	 * Where apps look for the authorization server (RFC 8414): the first
	 * address the Connection screen checks from the owner's browser.
	 */
	public static function discovery_url(): string {
		$parts = wp_parse_url( self::issuer() );
		$port  = isset( $parts['port'] ) ? ':' . $parts['port'] : '';
		return $parts['scheme'] . '://' . $parts['host'] . $port . '/.well-known/oauth-authorization-server' . untrailingslashit( $parts['path'] ?? '' );
	}

	/**
	 * Authorization endpoint: a dashboard page, so WordPress handles sign-in.
	 */
	public static function authorize_url(): string {
		return admin_url( 'admin-post.php?action=' . self::AUTHORIZE_ACTION );
	}

	/**
	 * Protected Resource Metadata (RFC 9728).
	 *
	 * @return array<string,mixed>
	 */
	public static function resource_metadata(): array {
		return array(
			'resource'                 => self::resource(),
			'authorization_servers'    => array( self::issuer() ),
			'bearer_methods_supported' => array( 'header' ),
			'scopes_supported'         => array( 'pressley' ),
			'resource_name'            => 'BeNexe Pressley · ' . wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES ),
		);
	}

	/**
	 * Authorization Server Metadata (RFC 8414).
	 *
	 * @return array<string,mixed>
	 */
	public static function server_metadata(): array {
		return array(
			'issuer'                                => self::issuer(),
			'authorization_endpoint'                => self::authorize_url(),
			'token_endpoint'                        => rest_url( self::NS . '/oauth/token' ),
			'registration_endpoint'                 => rest_url( self::NS . '/oauth/register' ),
			'revocation_endpoint'                   => rest_url( self::NS . '/oauth/revoke' ),
			'response_types_supported'              => array( 'code' ),
			'response_modes_supported'              => array( 'query' ),
			'grant_types_supported'                 => array( 'authorization_code', 'refresh_token' ),
			'code_challenge_methods_supported'      => array( 'S256' ),
			'token_endpoint_auth_methods_supported' => array( 'none', 'client_secret_post', 'client_secret_basic' ),
			'revocation_endpoint_auth_methods_supported' => array( 'none', 'client_secret_post', 'client_secret_basic' ),
			'scopes_supported'                      => array( 'pressley' ),
			'authorization_response_iss_parameter_supported' => true,
			'service_documentation'                 => 'https://www.ne-xe.com',
		);
	}

	/* ------------------------------------------------------------------ *
	 * Routes.
	 * ------------------------------------------------------------------ */

	/**
	 * Registers the OAuth REST routes. They are public: each does its own checks.
	 */
	public static function register_routes(): void {
		$open = '__return_true';
		register_rest_route(
			self::NS,
			'/oauth/protected-resource',
			array(
				'methods'             => WP_REST_Server::READABLE,
				'callback'            => static fn() => self::json( self::resource_metadata() ),
				'permission_callback' => $open,
			)
		);
		// Path-appended discovery, the form some clients try: <issuer>/.well-known/….
		foreach ( array( 'oauth-authorization-server', 'openid-configuration' ) as $doc ) {
			register_rest_route(
				self::NS,
				'/oauth/.well-known/' . $doc,
				array(
					'methods'             => WP_REST_Server::READABLE,
					'callback'            => static fn() => self::json( self::server_metadata() ),
					'permission_callback' => $open,
				)
			);
		}
		register_rest_route(
			self::NS,
			'/oauth/register',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( __CLASS__, 'register_client' ),
				'permission_callback' => $open,
			)
		);
		register_rest_route(
			self::NS,
			'/oauth/token',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( __CLASS__, 'token' ),
				'permission_callback' => $open,
			)
		);
		register_rest_route(
			self::NS,
			'/oauth/revoke',
			array(
				'methods'             => WP_REST_Server::CREATABLE,
				'callback'            => array( __CLASS__, 'revoke_token' ),
				'permission_callback' => $open,
			)
		);
	}

	/**
	 * Serves the root `/.well-known/…` documents (RFC 8414 / RFC 9728 path
	 * insertion), which never reach the REST API.
	 */
	public static function serve_well_known(): void {
		$uri  = isset( $_SERVER['REQUEST_URI'] ) ? esc_url_raw( wp_unslash( $_SERVER['REQUEST_URI'] ) ) : '';
		$path = (string) wp_parse_url( $uri, PHP_URL_PATH );
		if ( ! str_contains( $path, '/.well-known/' ) ) {
			return;
		}
		$home = untrailingslashit( (string) wp_parse_url( home_url( '/' ), PHP_URL_PATH ) );
		if ( '' !== $home && str_starts_with( $path, $home . '/' ) ) {
			$path = substr( $path, strlen( $home ) );
		}
		$path = untrailingslashit( $path );

		$issuer_path   = untrailingslashit( (string) wp_parse_url( self::issuer(), PHP_URL_PATH ) );
		$resource_path = untrailingslashit( (string) wp_parse_url( self::resource(), PHP_URL_PATH ) );
		$documents     = array(
			'/.well-known/oauth-protected-resource' . $resource_path => 'resource',
			'/.well-known/oauth-authorization-server' . $issuer_path => 'server',
			'/.well-known/openid-configuration' . $issuer_path       => 'server',
		);
		// Clients that only know the site address look at the root documents.
		// Answer them only when nothing else on the site claims these addresses.
		if ( self::available() && (bool) apply_filters( 'pressley_serve_root_well_known', true ) ) {
			$documents['/.well-known/oauth-protected-resource']   = 'resource';
			$documents['/.well-known/oauth-authorization-server'] = 'server';
		}
		if ( ! isset( $documents[ $path ] ) || ! self::available() ) {
			return;
		}
		$body = 'resource' === $documents[ $path ] ? self::resource_metadata() : self::server_metadata();
		nocache_headers();
		status_header( 200 );
		header( 'Content-Type: application/json; charset=utf-8' );
		header( 'Access-Control-Allow-Origin: *' );
		echo wp_json_encode( $body, JSON_UNESCAPED_SLASHES ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON document.
		exit;
	}

	/**
	 * Security plugins that close the REST API to anonymous visitors would
	 * also close these routes, which authenticate on their own.
	 *
	 * @param mixed $result Authentication result so far.
	 * @return mixed
	 */
	public static function keep_routes_open( $result ) {
		if ( ! is_wp_error( $result ) || ! self::available() ) {
			return $result;
		}
		$route = untrailingslashit( self::current_route() );
		if ( str_starts_with( $route, '/' . self::NS . '/oauth/' ) || '/' . self::NS . '/mcp' === $route ) {
			// These routes check their own credentials (client secrets, our Bearer tokens).
			return null;
		}
		return $result;
	}

	/**
	 * Headers browser-based MCP clients need to read.
	 *
	 * @param string[] $headers Exposed headers.
	 * @return string[]
	 */
	public static function cors_exposed( $headers ): array {
		return array_values( array_unique( array_merge( (array) $headers, array( 'WWW-Authenticate', 'Mcp-Session-Id' ) ) ) );
	}

	/**
	 * Headers browser-based MCP clients send.
	 *
	 * @param string[] $headers Allowed headers.
	 * @return string[]
	 */
	public static function cors_allowed( $headers ): array {
		return array_values( array_unique( array_merge( (array) $headers, array( 'Authorization', 'Mcp-Protocol-Version', 'Mcp-Session-Id' ) ) ) );
	}

	/* ------------------------------------------------------------------ *
	 * Dynamic client registration.
	 * ------------------------------------------------------------------ */

	/**
	 * RFC 7591 registration.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public static function register_client( WP_REST_Request $request ): WP_REST_Response {
		if ( ! self::available() ) {
			return self::error( 'temporarily_unavailable', 'This site does not offer the remote connector (it needs HTTPS).', 503 );
		}
		if ( strlen( (string) $request->get_body() ) > self::MAX_BODY ) {
			return self::error( 'invalid_client_metadata', 'The registration request is too large.', 413 );
		}
		if ( ! self::registration_allowed() ) {
			return self::error( 'temporarily_unavailable', 'Too many registrations from this address. Try again in a few minutes.', 429 );
		}
		$body          = (array) ( $request->get_json_params() ?: $request->get_body_params() );
		$redirect_uris = array_values( array_filter( (array) ( $body['redirect_uris'] ?? array() ), 'is_string' ) );
		if ( ! $redirect_uris || count( $redirect_uris ) > 10 ) {
			return self::error( 'invalid_redirect_uri', 'Give between one and ten redirect_uris.' );
		}
		foreach ( $redirect_uris as $uri ) {
			// Stored only as esc_url_raw() leaves it, so the authorization request
			// (sanitized the same way) can match it exactly.
			if ( strlen( $uri ) > self::MAX_URI || esc_url_raw( $uri, array( 'https', 'http' ) ) !== $uri || ! self::valid_redirect_uri( $uri ) ) {
				return self::error( 'invalid_redirect_uri', 'Redirect URIs must use https, or http on localhost, and be at most 500 characters.' );
			}
		}
		$grant_types = array_values( array_intersect( array_filter( (array) ( $body['grant_types'] ?? array( 'authorization_code', 'refresh_token' ) ), 'is_string' ), array( 'authorization_code', 'refresh_token' ) ) );
		if ( ! in_array( 'authorization_code', $grant_types, true ) ) {
			$grant_types[] = 'authorization_code';
		}
		$method = is_string( $body['token_endpoint_auth_method'] ?? 'none' ) ? ( $body['token_endpoint_auth_method'] ?? 'none' ) : '';
		if ( ! in_array( $method, array( 'none', 'client_secret_post', 'client_secret_basic' ), true ) ) {
			return self::error( 'invalid_client_metadata', 'token_endpoint_auth_method must be none, client_secret_post or client_secret_basic.' );
		}
		$name = is_string( $body['client_name'] ?? null ) ? sanitize_text_field( $body['client_name'] ) : '';
		if ( '' === $name ) {
			$name = (string) wp_parse_url( $redirect_uris[0], PHP_URL_HOST );
		}
		$name = Differ::cut( $name, 80 );

		$client_id = 'prs_' . self::random( 16 );
		$secret    = 'none' === $method ? '' : self::random( 32 );
		$client    = array(
			'name'          => $name,
			'redirect_uris' => $redirect_uris,
			'grant_types'   => $grant_types,
			'auth_method'   => $method,
			'secret_hash'   => '' === $secret ? '' : hash( 'sha256', $secret ),
			'created'       => time(),
		);
		$clients               = self::clients();
		$clients[ $client_id ] = $client;
		self::save_clients( self::prune_clients( $clients ) );

		$response = array(
			'client_id'                  => $client_id,
			'client_id_issued_at'        => $client['created'],
			'client_name'                => $name,
			'redirect_uris'              => $redirect_uris,
			'grant_types'                => $grant_types,
			'response_types'             => array( 'code' ),
			'token_endpoint_auth_method' => $method,
			'scope'                      => 'pressley',
		);
		if ( '' !== $secret ) {
			$response['client_secret']            = $secret;
			$response['client_secret_expires_at'] = 0;
		}
		return self::json( $response, 201 );
	}

	/* ------------------------------------------------------------------ *
	 * Authorization page.
	 * ------------------------------------------------------------------ */

	/**
	 * Not signed in yet: go through the WordPress login and come back.
	 */
	public static function authorize_login(): void {
		$back = add_query_arg( self::authorize_params(), self::authorize_url() );
		wp_safe_redirect( wp_login_url( $back ) );
		exit;
	}

	/**
	 * Consent screen: "Claude wants to connect to Restaurant El Roure".
	 */
	public static function authorize_page(): void {
		// First of all: nobody but an administrator is ever shown or sent anywhere.
		if ( ! current_user_can( 'manage_options' ) || Assistant_User::is_current() ) {
			self::render_message(
				__( 'Only an administrator can connect an assistant', 'benexe-pressley' ),
				__( 'Sign in with an administrator account of this site and try again.', 'benexe-pressley' )
			);
		}
		$params = self::authorize_params();
		$check  = self::check_authorize_request( $params );
		if ( is_wp_error( $check ) ) {
			self::fail_authorization( $check, $params );
		}
		self::render_consent( $check, $params );
	}

	/**
	 * Handles "Authorize" / "Cancel".
	 */
	public static function authorize_decision(): void {
		check_admin_referer( self::DECISION_ACTION );
		if ( ! current_user_can( 'manage_options' ) || Assistant_User::is_current() ) {
			wp_die( esc_html__( 'Only an administrator can connect an assistant.', 'benexe-pressley' ), '', array( 'response' => 403 ) );
		}
		$params = self::authorize_params( 'post' );
		$check  = self::check_authorize_request( $params );
		if ( is_wp_error( $check ) ) {
			self::fail_authorization( $check, $params );
		}
		if ( empty( $_POST['approve'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Missing -- check_admin_referer() above.
			self::redirect_with( $params['redirect_uri'], array( 'error' => 'access_denied', 'error_description' => 'The site owner cancelled.' ), $params['state'] );
		}

		$activated = Assistant_User::activate_for_connector( self::assistant_id( $check['name'] ) );
		if ( is_wp_error( $activated ) ) {
			self::render_message( __( 'The assistant could not be connected', 'benexe-pressley' ), $activated->get_error_message() );
		}

		$code = self::random( 32 );
		set_transient(
			self::CODE_PREFIX . hash( 'sha256', $code ),
			array(
				'client_id'      => $params['client_id'],
				'redirect_uri'   => $params['redirect_uri'],
				'code_challenge' => $params['code_challenge'],
				'resource'       => $params['resource'],
				'approved_by'    => get_current_user_id(),
				'epoch'          => self::epoch(),
				'expires'        => time() + self::CODE_TTL,
			),
			self::CODE_TTL
		);
		self::redirect_with( $params['redirect_uri'], array( 'code' => $code ), $params['state'] );
	}

	/**
	 * Authorization request parameters, from the query string or the consent
	 * form, each sanitized as it is read: the two addresses with
	 * esc_url_raw(), everything else with sanitize_text_field(), and the
	 * client and PKCE values further narrowed to the characters they are made of.
	 *
	 * @param string $from "get" for the query string, "post" for the consent form.
	 * @return array<string,string>
	 */
	private static function authorize_params( string $from = 'get' ): array {
		$params = array();
		// phpcs:disable WordPress.Security.NonceVerification -- an OAuth request is validated against the registered client; the consent form's nonce is checked by the caller.
		foreach ( array( 'redirect_uri', 'resource' ) as $key ) {
			if ( 'post' === $from ) {
				$value = isset( $_POST[ $key ] ) && is_string( $_POST[ $key ] ) ? esc_url_raw( wp_unslash( $_POST[ $key ] ), array( 'https', 'http' ) ) : '';
			} else {
				$value = isset( $_GET[ $key ] ) && is_string( $_GET[ $key ] ) ? esc_url_raw( wp_unslash( $_GET[ $key ] ), array( 'https', 'http' ) ) : '';
			}
			$params[ $key ] = strlen( $value ) <= self::MAX_URI ? $value : '';
		}
		foreach ( array( 'response_type', 'client_id', 'state', 'code_challenge', 'code_challenge_method', 'scope' ) as $key ) {
			if ( 'post' === $from ) {
				$value = isset( $_POST[ $key ] ) && is_string( $_POST[ $key ] ) ? sanitize_text_field( wp_unslash( $_POST[ $key ] ) ) : '';
			} else {
				$value = isset( $_GET[ $key ] ) && is_string( $_GET[ $key ] ) ? sanitize_text_field( wp_unslash( $_GET[ $key ] ) ) : '';
			}
			if ( in_array( $key, array( 'response_type', 'client_id', 'code_challenge', 'code_challenge_method' ), true ) ) {
				// RFC 3986 unreserved characters: all these values are made of.
				$value = substr( (string) preg_replace( '/[^A-Za-z0-9._~-]/', '', $value ), 0, 128 );
			}
			$params[ $key ] = Differ::cut( $value, 'state' === $key ? 500 : 200 );
		}
		// phpcs:enable WordPress.Security.NonceVerification
		return $params;
	}

	/**
	 * Validates an authorization request.
	 *
	 * Errors with data "redirect" => true may be sent back to the client;
	 * the others (unknown client, wrong redirect URI) must be shown here.
	 *
	 * @param array<string,string> $params Request parameters.
	 * @return array<string,mixed>|WP_Error The client.
	 */
	private static function check_authorize_request( array $params ) {
		if ( ! self::available() ) {
			return new WP_Error( 'temporarily_unavailable', __( 'This site cannot offer the connector because it does not use HTTPS.', 'benexe-pressley' ) );
		}
		$client = self::clients()[ $params['client_id'] ] ?? null;
		if ( ! $client ) {
			return new WP_Error( 'invalid_client', __( 'This app is not registered with this site. Remove the connector in the app and add it again.', 'benexe-pressley' ) );
		}
		if ( ! in_array( $params['redirect_uri'], (array) $client['redirect_uris'], true ) ) {
			return new WP_Error( 'invalid_request', __( 'The app sent an unexpected return address. Remove the connector in the app and add it again.', 'benexe-pressley' ) );
		}
		if ( 'code' !== $params['response_type'] ) {
			return new WP_Error( 'unsupported_response_type', 'Only response_type=code is supported.', array( 'redirect' => true ) );
		}
		if ( '' === $params['code_challenge'] || 'S256' !== $params['code_challenge_method'] ) {
			return new WP_Error( 'invalid_request', 'PKCE with code_challenge_method=S256 is required.', array( 'redirect' => true ) );
		}
		if ( '' !== $params['resource'] && ! self::same_resource( $params['resource'] ) ) {
			return new WP_Error( 'invalid_target', 'The resource must be this site\'s Pressley connector address.', array( 'redirect' => true ) );
		}
		return $client;
	}

	/**
	 * Sends a redirectable error back to the app, or shows it here.
	 *
	 * @param WP_Error             $error  Error.
	 * @param array<string,string> $params Request parameters.
	 * @return never
	 */
	private static function fail_authorization( WP_Error $error, array $params ): void {
		$data = $error->get_error_data();
		if ( is_array( $data ) && ! empty( $data['redirect'] ) ) {
			self::redirect_with(
				$params['redirect_uri'],
				array(
					'error'             => $error->get_error_code(),
					'error_description' => $error->get_error_message(),
				),
				$params['state']
			);
		}
		self::render_message( __( 'The connection could not start', 'benexe-pressley' ), $error->get_error_message() );
	}

	/**
	 * Redirects to the app with query parameters.
	 *
	 * @param string               $uri   Registered redirect URI.
	 * @param array<string,string> $args  Parameters.
	 * @param string               $state State to echo back.
	 * @return never
	 */
	private static function redirect_with( string $uri, array $args, string $state ): void {
		if ( '' !== $state ) {
			$args['state'] = $state;
		}
		$args['iss'] = self::issuer();
		$target      = $uri . ( str_contains( $uri, '?' ) ? '&' : '?' ) . http_build_query( $args, '', '&', PHP_QUERY_RFC3986 );
		nocache_headers();
		// phpcs:ignore WordPress.Security.SafeRedirect.wp_redirect_wp_redirect -- the URI was registered by the client and matched exactly.
		header( 'Location: ' . $target, true, 302 );
		exit;
	}

	/**
	 * Which assistant the client is, for the Home screen.
	 *
	 * @param string $name Client name.
	 */
	private static function assistant_id( string $name ): string {
		$lower = strtolower( $name );
		foreach ( array( 'claude', 'chatgpt', 'openai', 'gemini', 'cursor' ) as $known ) {
			if ( str_contains( $lower, $known ) ) {
				return 'openai' === $known ? 'chatgpt' : $known;
			}
		}
		return 'other';
	}

	/* ------------------------------------------------------------------ *
	 * Token endpoint.
	 * ------------------------------------------------------------------ */

	/**
	 * Exchanges a code or a refresh token for tokens.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public static function token( WP_REST_Request $request ): WP_REST_Response {
		if ( ! self::available() ) {
			return self::error( 'temporarily_unavailable', 'This site does not offer the remote connector (it needs HTTPS).', 503 );
		}
		$params = self::form_params( $request );
		$client = self::authenticate_client( $request, $params );
		if ( is_wp_error( $client ) ) {
			return self::error( 'invalid_client', $client->get_error_message(), 401 );
		}
		$grant_type = (string) ( $params['grant_type'] ?? '' );
		if ( 'authorization_code' === $grant_type ) {
			return self::exchange_code( $client, $params );
		}
		if ( 'refresh_token' === $grant_type ) {
			return self::exchange_refresh( $client, $params );
		}
		return self::error( 'unsupported_grant_type', 'grant_type must be authorization_code or refresh_token.' );
	}

	/**
	 * authorization_code grant.
	 *
	 * @param array<string,mixed> $client Client, with "id".
	 * @param array<string,mixed> $params Form parameters.
	 */
	private static function exchange_code( array $client, array $params ): WP_REST_Response {
		$code = (string) ( $params['code'] ?? '' );
		$key  = self::CODE_PREFIX . hash( 'sha256', $code );
		$data = '' !== $code ? get_transient( $key ) : false;
		delete_transient( $key ); // One use only, whatever happens next.
		if ( ! is_array( $data ) || (int) $data['expires'] < time() || (int) ( $data['epoch'] ?? 0 ) !== self::epoch() ) {
			return self::error( 'invalid_grant', 'The authorization code is invalid or has expired.' );
		}
		if ( $data['client_id'] !== $client['id'] ) {
			return self::error( 'invalid_grant', 'The authorization code was issued to another client.' );
		}
		if ( isset( $params['redirect_uri'] ) && (string) $params['redirect_uri'] !== $data['redirect_uri'] ) {
			return self::error( 'invalid_grant', 'redirect_uri does not match the authorization request.' );
		}
		// RFC 8707: a resource named here must be this connector and, when the
		// authorization request named one, that same resource.
		$resource = (string) ( $params['resource'] ?? '' );
		if ( '' !== $resource ) {
			$authorized = (string) ( $data['resource'] ?? '' );
			if ( ! self::same_resource( $resource ) || ( '' !== $authorized && self::normalize_resource( $resource ) !== self::normalize_resource( $authorized ) ) ) {
				return self::error( 'invalid_target', 'The resource must be this site\'s BeNexe Pressley connector address.' );
			}
		}
		$verifier = (string) ( $params['code_verifier'] ?? '' );
		if ( ! preg_match( '/^[A-Za-z0-9\-._~]{43,128}$/', $verifier ) || ! hash_equals( $data['code_challenge'], self::base64url( hash( 'sha256', $verifier, true ) ) ) ) {
			return self::error( 'invalid_grant', 'code_verifier does not match the code challenge.' );
		}
		if ( ! Assistant_User::is_active() ) {
			return self::error( 'invalid_grant', 'Access for the assistant has been revoked on this site.' );
		}

		$grant_id = self::random( 12 );
		// Connecting the same app again replaces its previous connection.
		$grants = array_filter( self::grants(), static fn( $grant ) => $grant['client_id'] !== $client['id'] );
		$grants[ $grant_id ] = array(
			'client_id'   => $client['id'],
			'client_name' => (string) $client['name'],
			'approved_by' => (int) $data['approved_by'],
			'epoch'       => self::epoch(),
			'created'     => time(),
			'last_used'   => 0,
		);
		return self::issue( $grant_id, $grants );
	}

	/**
	 * refresh_token grant, with rotation.
	 *
	 * @param array<string,mixed> $client Client, with "id".
	 * @param array<string,mixed> $params Form parameters.
	 */
	private static function exchange_refresh( array $client, array $params ): WP_REST_Response {
		$parsed = self::parse_token( (string) ( $params['refresh_token'] ?? '' ), 'rt' );
		$grants = self::grants();
		$grant  = $parsed ? ( $grants[ $parsed['grant'] ] ?? null ) : null;
		$hash   = $parsed ? hash( 'sha256', $parsed['secret'] ) : '';
		if ( $grant && self::current( $grant ) && ! empty( $grant['prev_refresh_hash'] ) && hash_equals( $grant['prev_refresh_hash'], $hash ) ) {
			if ( (int) $grant['prev_refresh_until'] < time() ) {
				// A refresh token that was already exchanged comes back late: it may
				// have been copied, so the whole connection is closed.
				unset( $grants[ $parsed['grant'] ] );
				self::save_grants( $grants );
				return self::error( 'invalid_grant', 'This refresh token was already used. Connect again.' );
			}
			// The answer to the previous exchange was probably lost on the way: issue again.
			$grant['refresh_hash'] = $hash;
		}
		if ( ! $grant || ! self::current( $grant ) || empty( $grant['refresh_hash'] ) || ! hash_equals( $grant['refresh_hash'], $hash ) ) {
			return self::error( 'invalid_grant', 'The refresh token is invalid or has been revoked.' );
		}
		if ( $grant['client_id'] !== $client['id'] ) {
			return self::error( 'invalid_grant', 'The refresh token was issued to another client.' );
		}
		if ( (int) $grant['refresh_expires'] < time() ) {
			unset( $grants[ $parsed['grant'] ] );
			self::save_grants( $grants );
			return self::error( 'invalid_grant', 'The refresh token has expired. Connect again.' );
		}
		if ( ! Assistant_User::is_active() ) {
			return self::error( 'invalid_grant', 'Access for the assistant has been revoked on this site.' );
		}
		return self::issue( $parsed['grant'], $grants );
	}

	/**
	 * Issues a fresh access and refresh token for a grant and saves it.
	 *
	 * @param string                             $grant_id Grant ID.
	 * @param array<string,array<string,mixed>> $grants   All grants, including this one.
	 */
	private static function issue( string $grant_id, array $grants ): WP_REST_Response {
		$access  = self::random( 32 );
		$refresh = self::random( 32 );
		$grants[ $grant_id ] = array_merge(
			$grants[ $grant_id ],
			array(
				'prev_refresh_hash'  => (string) ( $grants[ $grant_id ]['refresh_hash'] ?? '' ),
				'prev_refresh_until' => time() + self::REFRESH_GRACE,
				'access_hash'     => hash( 'sha256', $access ),
				'access_expires'  => time() + self::ACCESS_TTL,
				'refresh_hash'    => hash( 'sha256', $refresh ),
				'refresh_expires' => time() + self::REFRESH_TTL,
			)
		);
		self::save_grants( self::prune_grants( $grants, $grant_id ) );
		return self::json(
			array(
				'access_token'  => 'prs_at.' . $grant_id . '.' . $access,
				'token_type'    => 'Bearer',
				'expires_in'    => self::ACCESS_TTL,
				'refresh_token' => 'prs_rt.' . $grant_id . '.' . $refresh,
				'scope'         => 'pressley',
			)
		);
	}

	/**
	 * RFC 7009 revocation. Always answers 200, as the RFC asks.
	 *
	 * @param WP_REST_Request $request Request.
	 */
	public static function revoke_token( WP_REST_Request $request ): WP_REST_Response {
		$params = self::form_params( $request );
		$client = self::authenticate_client( $request, $params );
		$token  = (string) ( $params['token'] ?? '' );
		$parsed = self::parse_token( $token, 'at' ) ?? self::parse_token( $token, 'rt' );
		if ( ! is_wp_error( $client ) && $parsed ) {
			$grants = self::grants();
			$grant  = $grants[ $parsed['grant'] ] ?? null;
			$hash   = hash( 'sha256', $parsed['secret'] );
			if ( $grant && $grant['client_id'] === $client['id'] && ( hash_equals( (string) ( $grant['access_hash'] ?? '' ), $hash ) || hash_equals( (string) ( $grant['refresh_hash'] ?? '' ), $hash ) ) ) {
				unset( $grants[ $parsed['grant'] ] );
				self::save_grants( $grants );
			}
		}
		return self::json( array() );
	}

	/* ------------------------------------------------------------------ *
	 * Used by the MCP endpoint and the dashboard.
	 * ------------------------------------------------------------------ */

	/**
	 * Checks a Bearer access token.
	 *
	 * @param string $token Token from the Authorization header.
	 * @return array<string,mixed>|null The grant, with "id", or null.
	 */
	public static function verify_access_token( string $token ): ?array {
		$parsed = self::parse_token( $token, 'at' );
		if ( ! $parsed ) {
			return null;
		}
		$grants = self::grants();
		$grant  = $grants[ $parsed['grant'] ] ?? null;
		if ( ! $grant || ! self::current( $grant ) || empty( $grant['access_hash'] ) || ! hash_equals( $grant['access_hash'], hash( 'sha256', $parsed['secret'] ) ) || (int) $grant['access_expires'] < time() ) {
			return null;
		}
		// "Last used" lives in its own option: writing the grants here could
		// overwrite a token rotation or a revocation made by a parallel request.
		$seen = self::seen();
		if ( time() - (int) ( $seen[ $parsed['grant'] ] ?? 0 ) > MINUTE_IN_SECONDS ) {
			$seen[ $parsed['grant'] ] = time();
			update_option( self::SEEN_OPTION, array_intersect_key( $seen, $grants ), false );
		}
		$grant['id'] = $parsed['grant'];
		return $grant;
	}

	/**
	 * The Bearer token of the current request, if any.
	 *
	 * @param WP_REST_Request|null $request Request.
	 */
	public static function bearer( ?WP_REST_Request $request = null ): string {
		$header = $request ? (string) $request->get_header( 'authorization' ) : '';
		if ( '' === $header ) {
			return self::bearer_from_server();
		}
		return preg_match( '/^Bearer\s+(\S+)$/i', trim( $header ), $match ) ? $match[1] : '';
	}

	/**
	 * Connected apps, for the dashboard.
	 *
	 * @return array<int,array<string,mixed>>
	 */
	public static function connections(): array {
		$list = array();
		$seen = self::seen();
		foreach ( self::grants() as $id => $grant ) {
			if ( ! self::current( $grant ) || (int) ( $grant['refresh_expires'] ?? 0 ) < time() ) {
				continue;
			}
			$used   = (int) ( $seen[ $id ] ?? 0 );
			$list[] = array(
				'id'        => (string) $id,
				'name'      => (string) $grant['client_name'],
				'created'   => gmdate( 'c', (int) $grant['created'] ),
				'last_used' => $used ? gmdate( 'c', $used ) : '',
			);
		}
		return $list;
	}

	/**
	 * Disconnects one app.
	 *
	 * @param string $grant_id Grant ID.
	 */
	public static function revoke_grant( string $grant_id ): bool {
		$grants = self::grants();
		if ( ! isset( $grants[ $grant_id ] ) ) {
			return false;
		}
		unset( $grants[ $grant_id ] );
		self::save_grants( $grants );
		return true;
	}

	/**
	 * Disconnects every app (used when access is revoked).
	 */
	public static function revoke_all(): void {
		// The epoch goes first: tokens and codes issued before it are dead even
		// if a parallel request writes the old grants back a moment later.
		update_option( self::EPOCH_OPTION, self::epoch() + 1, false );
		delete_option( self::GRANTS_OPTION );
		delete_option( self::SEEN_OPTION );
	}

	/**
	 * Removes everything on uninstall.
	 */
	public static function uninstall(): void {
		foreach ( array( self::GRANTS_OPTION, self::CLIENTS_OPTION, self::SEEN_OPTION, self::EPOCH_OPTION ) as $option ) {
			delete_option( $option );
		}
	}

	/* ------------------------------------------------------------------ *
	 * Helpers.
	 * ------------------------------------------------------------------ */

	/**
	 * Registered clients.
	 *
	 * @return array<string,array<string,mixed>>
	 */
	private static function clients(): array {
		$clients = get_option( self::CLIENTS_OPTION, array() );
		return is_array( $clients ) ? $clients : array();
	}

	/**
	 * Saves clients.
	 *
	 * @param array<string,array<string,mixed>> $clients Clients.
	 */
	private static function save_clients( array $clients ): void {
		update_option( self::CLIENTS_OPTION, $clients, false );
	}

	/**
	 * Keeps the client list bounded: drops the oldest clients without a grant.
	 *
	 * @param array<string,array<string,mixed>> $clients Clients.
	 * @return array<string,array<string,mixed>>
	 */
	private static function prune_clients( array $clients ): array {
		if ( count( $clients ) <= self::MAX_CLIENTS ) {
			return $clients;
		}
		$in_use = array_column( self::grants(), 'client_id' );
		uasort( $clients, static fn( $a, $b ) => (int) $a['created'] <=> (int) $b['created'] );
		foreach ( array_keys( $clients ) as $id ) {
			if ( count( $clients ) <= self::MAX_CLIENTS ) {
				break;
			}
			// An app that has just registered is waiting for the owner to click Authorize.
			if ( ! in_array( $id, $in_use, true ) && time() - (int) $clients[ $id ]['created'] > 15 * MINUTE_IN_SECONDS ) {
				unset( $clients[ $id ] );
			}
		}
		return $clients;
	}

	/**
	 * Grants (one per connected app).
	 *
	 * @return array<string,array<string,mixed>>
	 */
	private static function grants(): array {
		// Always the stored value, never a copy cached earlier in a long request.
		wp_cache_delete( self::GRANTS_OPTION, 'options' );
		$grants = get_option( self::GRANTS_OPTION, array() );
		return is_array( $grants ) ? $grants : array();
	}

	/**
	 * Revocation counter: it goes up every time access is revoked.
	 */
	private static function epoch(): int {
		wp_cache_delete( self::EPOCH_OPTION, 'options' );
		return (int) get_option( self::EPOCH_OPTION, 0 );
	}

	/**
	 * Whether a grant was issued after the last revocation.
	 *
	 * @param array<string,mixed> $grant Grant.
	 */
	private static function current( array $grant ): bool {
		return (int) ( $grant['epoch'] ?? 0 ) === self::epoch();
	}

	/**
	 * When each grant was last used.
	 *
	 * @return array<string,int>
	 */
	private static function seen(): array {
		$seen = get_option( self::SEEN_OPTION, array() );
		return is_array( $seen ) ? $seen : array();
	}

	/**
	 * At most ten registrations per address every ten minutes.
	 */
	private static function registration_allowed(): bool {
		$ip    = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
		$key   = self::RATE_PREFIX . substr( hash( 'sha256', $ip ), 0, 20 );
		$count = (int) get_transient( $key );
		if ( $count >= self::REG_LIMIT ) {
			return false;
		}
		set_transient( $key, $count + 1, 10 * MINUTE_IN_SECONDS );
		return true;
	}

	/**
	 * Saves grants.
	 *
	 * @param array<string,array<string,mixed>> $grants Grants.
	 */
	private static function save_grants( array $grants ): void {
		update_option( self::GRANTS_OPTION, $grants, false );
	}

	/**
	 * Drops expired grants and keeps the newest ones within the limit.
	 *
	 * @param array<string,array<string,mixed>> $grants Grants.
	 * @param string                            $keep   Grant that must stay.
	 * @return array<string,array<string,mixed>>
	 */
	private static function prune_grants( array $grants, string $keep ): array {
		$grants = array_filter( $grants, static fn( $grant, $id ) => $id === $keep || (int) ( $grant['refresh_expires'] ?? 0 ) >= time(), ARRAY_FILTER_USE_BOTH );
		if ( count( $grants ) > self::MAX_GRANTS ) {
			uasort( $grants, static fn( $a, $b ) => max( (int) $b['last_used'], (int) $b['created'] ) <=> max( (int) $a['last_used'], (int) $a['created'] ) );
			$kept   = array_slice( $grants, 0, self::MAX_GRANTS, true );
			$kept[ $keep ] = $grants[ $keep ];
			$grants = $kept;
		}
		return $grants;
	}

	/**
	 * Client authentication at the token and revocation endpoints.
	 *
	 * @param WP_REST_Request     $request Request.
	 * @param array<string,mixed> $params  Form parameters.
	 * @return array<string,mixed>|WP_Error Client with "id".
	 */
	private static function authenticate_client( WP_REST_Request $request, array $params ) {
		$client_id = (string) ( $params['client_id'] ?? '' );
		$secret    = (string) ( $params['client_secret'] ?? '' );
		$basic     = (string) $request->get_header( 'authorization' );
		if ( preg_match( '/^Basic\s+(\S+)$/i', $basic, $match ) ) {
			$decoded = base64_decode( $match[1], true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- HTTP Basic credentials.
			if ( false !== $decoded && str_contains( $decoded, ':' ) ) {
				list( $client_id, $secret ) = array_map( 'rawurldecode', explode( ':', $decoded, 2 ) );
			}
		}
		$client = self::clients()[ $client_id ] ?? null;
		if ( ! $client ) {
			return new WP_Error( 'invalid_client', 'Unknown client_id.' );
		}
		if ( 'none' !== $client['auth_method'] && ( '' === $secret || ! hash_equals( (string) $client['secret_hash'], hash( 'sha256', $secret ) ) ) ) {
			return new WP_Error( 'invalid_client', 'Client authentication failed.' );
		}
		$client['id'] = $client_id;
		return $client;
	}

	/**
	 * Form-encoded parameters (falls back to JSON for lenient clients).
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>
	 */
	private static function form_params( WP_REST_Request $request ): array {
		$params = $request->get_body_params();
		if ( ! $params ) {
			$params = (array) $request->get_json_params();
		}
		if ( ! $params ) {
			parse_str( (string) $request->get_body(), $params );
		}
		return array_map( static fn( $value ) => is_scalar( $value ) ? (string) $value : '', (array) $params );
	}

	/**
	 * Splits "prs_at.<grant>.<secret>".
	 *
	 * @param string $token Token.
	 * @param string $kind  "at" or "rt".
	 * @return array{grant:string,secret:string}|null
	 */
	private static function parse_token( string $token, string $kind ): ?array {
		if ( ! preg_match( '/^prs_' . $kind . '\.([A-Za-z0-9_-]{8,40})\.([A-Za-z0-9_-]{20,100})$/', $token, $match ) ) {
			return null;
		}
		return array(
			'grant'  => $match[1],
			'secret' => $match[2],
		);
	}

	/**
	 * Whether a requested resource is this connector: the same origin (scheme,
	 * host and port) and the same path. Only the case of the scheme and host,
	 * a default port written out (443 for https, 80 for http) and a trailing
	 * slash are ignored. Addresses with credentials or a fragment never match.
	 *
	 * @param string $resource Requested resource.
	 */
	private static function same_resource( string $resource ): bool {
		$wanted = self::normalize_resource( $resource );
		if ( '' === $wanted ) {
			return false;
		}
		foreach ( array( self::resource(), home_url( '/' ) ) as $own ) {
			$own = self::normalize_resource( $own );
			if ( '' !== $own && hash_equals( $own, $wanted ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Canonical form of an absolute http(s) address used as an OAuth resource
	 * indicator (RFC 8707), or '' when it is not one.
	 *
	 * @param string $url Address.
	 */
	private static function normalize_resource( string $url ): string {
		$parts = wp_parse_url( trim( $url ) );
		if ( ! is_array( $parts ) || empty( $parts['scheme'] ) || empty( $parts['host'] ) || isset( $parts['user'] ) || isset( $parts['pass'] ) || isset( $parts['fragment'] ) ) {
			return '';
		}
		$scheme = strtolower( $parts['scheme'] );
		if ( ! in_array( $scheme, array( 'https', 'http' ), true ) ) {
			return '';
		}
		$port = isset( $parts['port'] ) ? (int) $parts['port'] : ( 'https' === $scheme ? 443 : 80 );
		return $scheme . '://' . strtolower( $parts['host'] ) . ':' . $port
			. untrailingslashit( $parts['path'] ?? '' )
			. ( isset( $parts['query'] ) ? '?' . $parts['query'] : '' );
	}

	/**
	 * https anywhere, or http on the local machine (desktop apps).
	 *
	 * @param string $uri Redirect URI.
	 */
	private static function valid_redirect_uri( string $uri ): bool {
		$parts = wp_parse_url( $uri );
		if ( ! is_array( $parts ) || empty( $parts['scheme'] ) || empty( $parts['host'] ) || isset( $parts['fragment'] ) ) {
			return false;
		}
		if ( 'https' === $parts['scheme'] ) {
			return true;
		}
		return 'http' === $parts['scheme'] && in_array( $parts['host'], array( 'localhost', '127.0.0.1', '[::1]', '::1' ), true );
	}

	/**
	 * Bearer token straight from the server variables (before REST parses headers).
	 * Only the RFC 6750 token alphabet is accepted.
	 */
	private static function bearer_from_server(): string {
		foreach ( array( 'HTTP_AUTHORIZATION', 'REDIRECT_HTTP_AUTHORIZATION' ) as $key ) {
			$header = isset( $_SERVER[ $key ] ) ? sanitize_text_field( wp_unslash( $_SERVER[ $key ] ) ) : '';
			if ( '' !== $header && preg_match( '#^Bearer\s+([A-Za-z0-9._~+/-]{1,512}=*)$#i', $header, $match ) ) {
				return $match[1];
			}
		}
		return '';
	}

	/**
	 * REST route of the current request, before the REST server has parsed it.
	 */
	private static function current_route(): string {
		global $wp;
		if ( isset( $GLOBALS['wp']->query_vars['rest_route'] ) ) {
			return '/' . ltrim( (string) $wp->query_vars['rest_route'], '/' );
		}
		if ( isset( $_GET['rest_route'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- routing only.
			return '/' . ltrim( sanitize_text_field( wp_unslash( $_GET['rest_route'] ) ), '/' ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- routing only.
		}
		return '';
	}

	/**
	 * Random URL-safe string.
	 *
	 * @param int $bytes Bytes of entropy.
	 */
	private static function random( int $bytes ): string {
		return self::base64url( random_bytes( $bytes ) );
	}

	/**
	 * URL-safe base64 without padding.
	 *
	 * @param string $data Data.
	 */
	private static function base64url( string $data ): string {
		return rtrim( strtr( base64_encode( $data ), '+/', '-_' ), '=' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- token encoding.
	}

	/**
	 * Plain JSON response that is never cached.
	 *
	 * @param array<string,mixed> $data   Body.
	 * @param int                 $status HTTP status.
	 */
	private static function json( array $data, int $status = 200 ): WP_REST_Response {
		$response = new WP_REST_Response( (object) $data, $status );
		$response->header( 'Cache-Control', 'no-store' );
		$response->header( 'Pragma', 'no-cache' );
		return $response;
	}

	/**
	 * OAuth error response.
	 *
	 * @param string $code        Error code.
	 * @param string $description Description.
	 * @param int    $status      HTTP status.
	 */
	private static function error( string $code, string $description, int $status = 400 ): WP_REST_Response {
		return self::json(
			array(
				'error'             => $code,
				'error_description' => $description,
			),
			$status
		);
	}

	/* ------------------------------------------------------------------ *
	 * Pages.
	 * ------------------------------------------------------------------ */

	/**
	 * The consent screen.
	 *
	 * @param array<string,mixed>  $client Client.
	 * @param array<string,string> $params Request parameters.
	 * @return never
	 */
	private static function render_consent( array $client, array $params ): void {
		$site   = wp_specialchars_decode( get_bloginfo( 'name' ), ENT_QUOTES );
		$host   = (string) wp_parse_url( $params['redirect_uri'], PHP_URL_HOST );
		$client['name'] = self::display_name( (string) $client['name'], $host );
		$user   = wp_get_current_user();
		$active = Assistant_User::is_active();
		ob_start();
		?>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="<?php echo esc_attr( self::DECISION_ACTION ); ?>">
			<?php wp_nonce_field( self::DECISION_ACTION ); ?>
			<?php foreach ( $params as $key => $value ) : ?>
				<input type="hidden" name="<?php echo esc_attr( $key ); ?>" value="<?php echo esc_attr( $value ); ?>">
			<?php endforeach; ?>
			<h1>
				<?php
				/* translators: 1: app name, e.g. "Claude". 2: site name. */
				echo esc_html( sprintf( __( '%1$s wants to connect to %2$s', 'benexe-pressley' ), $client['name'], $site ) );
				?>
			</h1>
			<p><?php esc_html_e( 'It will be able to read the site and make changes within the limits you set in BeNexe Pressley → Permissions. Every change is copied first, logged and can be undone.', 'benexe-pressley' ); ?></p>
			<ul>
				<li><?php esc_html_e( 'It works as the Pressley assistant, not with your account.', 'benexe-pressley' ); ?></li>
				<?php if ( ! $active ) : ?>
					<li><?php esc_html_e( 'It gets every Pressley tool. What it may actually touch is what you allow in Permissions.', 'benexe-pressley' ); ?></li>
				<?php endif; ?>
				<li><?php esc_html_e( 'You can disconnect it at any time in Pressley.', 'benexe-pressley' ); ?></li>
				<?php if ( $active ) : ?>
					<li><?php esc_html_e( 'Apps that are already connected keep working.', 'benexe-pressley' ); ?></li>
				<?php endif; ?>
			</ul>
			<p class="pressley-auth__meta">
				<?php
				/* translators: 1: user name. 2: web address the app returns to, e.g. "claude.ai". */
				echo esc_html( sprintf( __( 'Signed in as %1$s · you will return to %2$s', 'benexe-pressley' ), $user->display_name, $host ) );
				?>
			</p>
			<div class="pressley-auth__actions">
				<button type="submit" name="cancel" value="1" class="pressley-auth__secondary"><?php esc_html_e( 'Cancel', 'benexe-pressley' ); ?></button>
				<button type="submit" name="approve" value="1" class="pressley-auth__primary"><?php esc_html_e( 'Authorize', 'benexe-pressley' ); ?></button>
			</div>
		</form>
		<?php
		self::render_page( __( 'Connect an assistant', 'benexe-pressley' ), (string) ob_get_clean() );
	}

	/**
	 * The name shown on the consent screen. Anyone can register an app under
	 * any name, so the name is only shown alone when the address the owner
	 * returns to belongs to that brand; otherwise the address is what counts.
	 *
	 * @param string $name Name the app registered with.
	 * @param string $host Host of its return address.
	 */
	private static function display_name( string $name, string $host ): string {
		$host   = strtolower( $host );
		$brands = array(
			'claude'    => array( 'claude.ai', 'claude.com', 'anthropic.com' ),
			'anthropic' => array( 'claude.ai', 'claude.com', 'anthropic.com' ),
			'chatgpt'   => array( 'chatgpt.com', 'openai.com' ),
			'openai'    => array( 'chatgpt.com', 'openai.com' ),
			'gemini'    => array( 'google.com' ),
			'google'    => array( 'google.com' ),
			'copilot'   => array( 'microsoft.com', 'github.com' ),
			'microsoft' => array( 'microsoft.com' ),
		);
		$belongs = static function ( array $domains ) use ( $host ): bool {
			foreach ( $domains as $domain ) {
				if ( $host === $domain || str_ends_with( $host, '.' . $domain ) ) {
					return true;
				}
			}
			return false;
		};
		$local = in_array( $host, array( 'localhost', '127.0.0.1', '[::1]', '::1' ), true );
		foreach ( $brands as $brand => $domains ) {
			if ( str_contains( strtolower( $name ), $brand ) ) {
				if ( $belongs( $domains ) ) {
					return $name;
				}
				// Claims a known name from somewhere else: show only where it really goes.
				return $local ? sprintf( '%s (%s)', $name, $host ) : $host;
			}
		}
		return sprintf( '%s (%s)', $name, $host );
	}

	/**
	 * A message page (errors, wrong account).
	 *
	 * @param string $title Title.
	 * @param string $text  Message.
	 * @return never
	 */
	private static function render_message( string $title, string $text ): void {
		self::render_page( $title, '<h1>' . esc_html( $title ) . '</h1><p>' . esc_html( $text ) . '</p>' );
	}

	/**
	 * Standalone page in Pressley's style.
	 *
	 * @param string $title Document title.
	 * @param string $body  Escaped HTML.
	 * @return never
	 */
	private static function render_page( string $title, string $body ): void {
		nocache_headers();
		header( 'Content-Type: text/html; charset=utf-8' );
		header( 'X-Frame-Options: DENY' );
		header( "Content-Security-Policy: frame-ancestors 'none'" );
		$logo = PRESSLEY_DIR . 'assets/logo.svg';
		?>
<!DOCTYPE html>
<html <?php language_attributes(); ?>>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title><?php echo esc_html( $title . ' · BeNexe Pressley' ); ?></title>
<style>
	body { margin: 0; background: #FAF7F0; color: #0E1A2B; font: 16px/1.55 Inter, -apple-system, "Segoe UI", Roboto, sans-serif; }
	main { max-width: 520px; margin: 8vh auto; padding: 0 20px; }
	.pressley-auth__brand { display: flex; align-items: center; gap: 12px; margin-bottom: 24px; font: 600 22px/1 Fraunces, Georgia, serif; }
	.pressley-auth__brand svg { width: 40px; height: 40px; }
	.pressley-auth__card { background: #fff; border: 1px solid #E7E1D4; border-radius: 12px; padding: 32px; }
	h1 { font: 600 24px/1.3 Fraunces, Georgia, serif; margin: 0 0 12px; }
	ul { padding-left: 20px; margin: 16px 0; }
	li { margin: 6px 0; }
	.pressley-auth__meta { color: #5E574A; font-size: 14px; }
	.pressley-auth__actions { display: flex; justify-content: flex-end; gap: 12px; margin-top: 24px; flex-wrap: wrap; }
	button { font: 600 16px/1 Inter, -apple-system, "Segoe UI", Roboto, sans-serif; padding: 14px 22px; border-radius: 8px; cursor: pointer; }
	.pressley-auth__primary { background: #0E1A2B; color: #fff; border: 1px solid #0E1A2B; }
	.pressley-auth__secondary { background: #fff; color: #0E1A2B; border: 1px solid #C9C2B2; }
	button:focus-visible { outline: 3px solid #C9A24A; outline-offset: 2px; }
</style>
</head>
<body>
<main>
	<div class="pressley-auth__brand">
		<?php
		if ( is_readable( $logo ) ) {
			echo file_get_contents( $logo ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped, WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- the plugin's own SVG.
		}
		?>
		<span>BeNexe Pressley</span>
	</div>
	<div class="pressley-auth__card">
		<?php echo $body; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- escaped by the callers. ?>
	</div>
</main>
</body>
</html>
		<?php
		exit;
	}
}
