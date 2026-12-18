<?php
/**
 * REST API used by the dashboard screens.
 *
 * @package Pressley
 */

namespace Pressley\Rest;

use Pressley\Assistant_User;
use Pressley\Changes;
use Pressley\Guard;
use Pressley\Images;
use Pressley\OAuth;
use Pressley\Request_Context;
use Pressley\Settings;
use Pressley\Site_Detector;
use WP_Error;
use WP_Query;
use WP_REST_Request;
use WP_REST_Server;

defined( 'ABSPATH' ) || exit;

/**
 * `pressley/v1`: administrators only, authenticated by the dashboard cookie
 * and its REST nonce. The assistant user can never call these routes.
 */
final class Admin_Controller {

	private const NS = 'pressley/v1';

	/**
	 * Registers the routes.
	 */
	public function register_routes(): void {
		$routes = array(
			array( '/status', WP_REST_Server::READABLE, 'status' ),
			array( '/settings', WP_REST_Server::CREATABLE, 'save_settings' ),
			array( '/changes', WP_REST_Server::READABLE, 'changes' ),
			array( '/changes/(?P<id>\d+)', WP_REST_Server::READABLE, 'change' ),
			array( '/changes/(?P<id>\d+)/undo', WP_REST_Server::CREATABLE, 'undo' ),
			array( '/changes/(?P<id>\d+)/redo', WP_REST_Server::CREATABLE, 'redo' ),
			array( '/changes/(?P<id>\d+)/approve', WP_REST_Server::CREATABLE, 'approve' ),
			array( '/changes/(?P<id>\d+)/reject', WP_REST_Server::CREATABLE, 'reject' ),
			array( '/connect', WP_REST_Server::CREATABLE, 'connect' ),
			array( '/connect/test', WP_REST_Server::CREATABLE, 'test' ),
			array( '/revoke', WP_REST_Server::CREATABLE, 'revoke' ),
			array( '/connectors/(?P<id>[A-Za-z0-9_-]+)/revoke', WP_REST_Server::CREATABLE, 'revoke_connector' ),
			array( '/pages', WP_REST_Server::READABLE, 'pages' ),
			array( '/images', WP_REST_Server::READABLE, 'images' ),
			array( '/images', WP_REST_Server::CREATABLE, 'save_images' ),
			array( '/images/generate', WP_REST_Server::CREATABLE, 'generate_image' ),
		);
		foreach ( $routes as $route ) {
			register_rest_route(
				self::NS,
				$route[0],
				array(
					'methods'             => $route[1],
					'callback'            => array( $this, $route[2] ),
					'permission_callback' => array( $this, 'can_manage' ),
				)
			);
		}
	}

	/**
	 * Only administrators, and never the assistant.
	 */
	public function can_manage(): bool {
		return current_user_can( 'manage_options' ) && ! Assistant_User::is_current();
	}

	/**
	 * Everything the Home, Connection and Permissions screens need.
	 *
	 * @return array<string,mixed>
	 */
	public function status(): array {
		$connection = Assistant_User::connection();
		$site       = Site_Detector::detect();
		$stats      = Changes::month_stats();
		$settings   = Settings::all();
		$locked     = array();
		foreach ( $settings['locked_posts'] as $post_id ) {
			$post = get_post( $post_id );
			if ( $post ) {
				$locked[] = array(
					'id'    => $post->ID,
					'title' => Guard::title( $post ),
				);
			}
		}
		$user = wp_get_current_user();
		return array(
			'version'      => PRESSLEY_VERSION,
			'connection'   => array(
				'status'      => $connection['status'],
				'assistant'   => $connection['assistant'],
				'mode'        => $connection['mode'],
				'created'     => self::iso( $connection['created_gmt'] ),
				'last_seen'   => self::iso( $connection['last_seen_gmt'] ),
				'last_client' => $connection['last_client'],
				'apps'        => OAuth::connections(),
			),
			'site'         => array(
				'name'           => $site['name'],
				'builder'        => $site['builder'],
				'builder_label'  => $site['builder_label'],
				'visual_editing' => $site['visual_editing'],
				'woocommerce'    => $site['woocommerce']['active'],
				'elementor'      => $site['elementor']['active'],
				'mcp_adapter'    => $site['mcp_adapter'],
				'environment'    => $site['environment'],
			),
			'stats'        => array(
				'applied'  => $stats['applied'],
				'undone'   => $stats['undone'],
				'rejected' => $stats['rejected'],
				'pending'  => $stats['pending'],
				'last'     => self::iso( $stats['last_gmt'] ),
			),
			'settings'     => array_merge(
				$settings,
				array(
					'locked'          => $locked,
					'available_areas' => Settings::available_areas(),
					'max_retention'   => Settings::MAX_RETENTION_DAYS,
				)
			),
			'requirements' => array(
				'app_passwords' => wp_is_application_passwords_available(),
			),
			'links'        => array(
				'extension' => self::extension_url(),
				'hosted'    => self::hosted_url(),
				'discovery' => OAuth::available() && ! defined( 'PRESSLEY_HOSTED_URL' ) ? OAuth::discovery_url() : '',
				'adapter'   => $site['mcp_adapter'] ? rest_url( 'mcp/mcp-adapter-default-server' ) : '',
			),
			'images'       => Images::public_state(),
			'user'         => $user->display_name,
		);
	}

	/**
	 * Saves the Permissions screen.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>
	 */
	public function save_settings( WP_REST_Request $request ): array {
		$body    = (array) $request->get_json_params();
		$allowed = array_intersect_key( $body, array_flip( array( 'areas', 'locked_posts', 'retention_days', 'allow_structural_on_live', 'environment', 'write_limit', 'require_approval' ) ) );
		if ( isset( $allowed['locked_posts'] ) && is_array( $allowed['locked_posts'] ) ) {
			$allowed['locked_posts'] = array_values( array_filter( array_map( 'absint', $allowed['locked_posts'] ), 'get_post' ) );
		}
		Settings::update( $allowed );
		return $this->status();
	}

	/**
	 * Lists changes.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>
	 */
	public function changes( WP_REST_Request $request ): array {
		$result = Changes::query(
			array(
				'period'   => sanitize_key( (string) $request->get_param( 'period' ) ),
				'status'   => sanitize_key( (string) $request->get_param( 'status' ) ),
				'search'   => sanitize_text_field( (string) $request->get_param( 'search' ) ),
				'page'     => (int) $request->get_param( 'page' ),
				'per_page' => 20,
			)
		);
		return array(
			'items'   => array_map( array( Changes::class, 'present' ), $result['items'] ),
			'total'   => $result['total'],
			'pending' => Changes::pending_count(),
		);
	}

	/**
	 * One change with its undo preview.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function change( WP_REST_Request $request ) {
		$row = Changes::get( (int) $request['id'] );
		if ( ! $row ) {
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		return Changes::present( $row, true );
	}

	/**
	 * Undoes a change from the dashboard.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function undo( WP_REST_Request $request ) {
		$this->as_admin();
		$row = Changes::undo( (int) $request['id'] );
		return is_wp_error( $row ) ? $row : Changes::present( $row, true );
	}

	/**
	 * Applies an undone change again from the dashboard.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function redo( WP_REST_Request $request ) {
		$this->as_admin();
		$row = Changes::redo( (int) $request['id'] );
		return is_wp_error( $row ) ? $row : Changes::present( $row, true );
	}

	/**
	 * Approves a change the assistant proposed, putting it live. Permissions
	 * are checked again, as they are now.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function approve( WP_REST_Request $request ) {
		$row = Changes::approve( (int) $request['id'] );
		return is_wp_error( $row ) ? $row : Changes::present( $row, true );
	}

	/**
	 * Rejects a change the assistant proposed. It never goes live.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function reject( WP_REST_Request $request ) {
		$row = Changes::reject( (int) $request['id'] );
		return is_wp_error( $row ) ? $row : Changes::present( $row, true );
	}

	/**
	 * Step 2 of the wizard: issues the access key. This is the only time the
	 * secret leaves the server, and only to the administrator who asked.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function connect( WP_REST_Request $request ) {
		$body      = (array) $request->get_json_params();
		$assistant = sanitize_key( (string) ( $body['assistant'] ?? 'claude' ) );
		$mode      = 'light' === ( $body['mode'] ?? 'full' ) ? 'light' : 'full';
		$access    = Assistant_User::generate_access( $assistant, $mode );
		if ( is_wp_error( $access ) ) {
			return $access;
		}

		$site_url = home_url( '/' );
		$code     = 'pressley1.' . self::base64url(
			(string) wp_json_encode(
				array(
					'u' => $site_url,
					'n' => $access['username'],
					'p' => $access['password'],
				)
			)
		);
		/**
		 * Filters the npm package the generated configurations run.
		 *
		 * @param string $package Package name.
		 */
		$package = (string) apply_filters( 'pressley_mcp_package', 'pressley-mcp' );
		$local   = array(
			'mcpServers' => array(
				'pressley' => array(
					'command' => 'npx',
					'args'    => array( '-y', $package ),
					'env'     => array( 'PRESSLEY_CONNECTION' => $code ),
				),
			),
		);

		nocache_headers();
		return array(
			'site_url'        => $site_url,
			'username'        => $access['username'],
			'password'        => $access['password'],
			'connection_code' => $code,
			'configs'         => array(
				'local'       => (string) wp_json_encode( $local, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES ),
				'claude_code' => sprintf( 'claude mcp add pressley --env PRESSLEY_CONNECTION=%s -- npx -y %s', $code, $package ),
			),
			'status'          => $this->status(),
		);
	}

	/**
	 * "Test the connection": has the assistant reached the site since the
	 * access key was created?
	 *
	 * @return array<string,mixed>
	 */
	public function test(): array {
		$connection = Assistant_User::connection();
		$connected  = 'active' === $connection['status']
			&& '' !== $connection['last_seen_gmt']
			&& strtotime( $connection['last_seen_gmt'] ) >= strtotime( $connection['created_gmt'] );
		return array(
			'connected'   => $connected,
			'last_seen'   => self::iso( $connection['last_seen_gmt'] ),
			'last_client' => $connection['last_client'],
		);
	}

	/**
	 * Revokes access at once.
	 *
	 * @return array<string,mixed>
	 */
	public function revoke(): array {
		Assistant_User::revoke();
		return $this->status();
	}

	/**
	 * Disconnects one app connected through the connector. The assistant
	 * stays connected through the others.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function revoke_connector( WP_REST_Request $request ) {
		if ( ! OAuth::revoke_grant( (string) $request['id'] ) ) {
			return new WP_Error( 'pressley_not_found', __( 'That app is no longer connected.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		return $this->status();
	}

	/**
	 * Page search for the "locked pages" picker.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<int,array<string,mixed>>
	 */
	public function pages( WP_REST_Request $request ): array {
		$types = array( 'page', 'post' );
		if ( Site_Detector::has_woocommerce() ) {
			$types[] = 'product';
		}
		$query = new WP_Query(
			array(
				'post_type'      => $types,
				'post_status'    => array( 'publish', 'draft', 'private', 'pending', 'future' ),
				's'              => sanitize_text_field( (string) $request->get_param( 'search' ) ),
				'posts_per_page' => 20,
				'orderby'        => 'title',
				'order'          => 'ASC',
				'no_found_rows'  => true,
			)
		);
		$items = array();
		foreach ( $query->posts as $post ) {
			$type    = get_post_type_object( $post->post_type );
			$items[] = array(
				'id'    => $post->ID,
				'title' => Guard::title( $post ),
				'type'  => $type ? $type->labels->singular_name : $post->post_type,
			);
		}
		return $items;
	}

	/**
	 * Image generation settings (never the key).
	 *
	 * @return array<string,mixed>
	 */
	public function images(): array {
		return Images::public_state();
	}

	/**
	 * Saves image generation settings.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function save_images( WP_REST_Request $request ) {
		$saved = Images::save( (array) $request->get_json_params() );
		return is_wp_error( $saved ) ? $saved : Images::public_state();
	}

	/**
	 * Generates an image from the dashboard.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return array<string,mixed>|WP_Error
	 */
	public function generate_image( WP_REST_Request $request ) {
		if ( ! current_user_can( 'upload_files' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'You are not allowed to add images.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$body  = (array) $request->get_json_params();
		$media = Images::generate( array_intersect_key( $body, array_flip( array( 'prompt', 'aspect', 'alt', 'title' ) ) ) );
		if ( is_wp_error( $media ) ) {
			return $media;
		}
		$media['edit_url'] = (string) get_edit_post_link( $media['id'], 'raw' );
		$media['state']    = Images::public_state();
		return $media;
	}

	/**
	 * Marks what follows as done by a person in the dashboard.
	 */
	private function as_admin(): void {
		Request_Context::force(
			array(
				'client'       => 'Dashboard',
				'channel'      => 'admin',
				'requested_by' => wp_get_current_user()->display_name,
			)
		);
	}

	/**
	 * Where the Claude Desktop extension can be downloaded: bundled with the
	 * plugin when the release build put it there.
	 */
	private static function extension_url(): string {
		$url = is_readable( PRESSLEY_DIR . 'assets/pressley.mcpb' ) ? PRESSLEY_URL . 'assets/pressley.mcpb' : '';
		/**
		 * Filters the download address of the Claude Desktop extension.
		 *
		 * @param string $url URL, or '' when not available.
		 */
		return (string) apply_filters( 'pressley_extension_url', $url );
	}

	/**
	 * Connector address: this site's own MCP endpoint, unless the managed
	 * service sets another one. Empty when the site cannot offer it (no HTTPS).
	 */
	private static function hosted_url(): string {
		if ( defined( 'PRESSLEY_HOSTED_URL' ) ) {
			$url = (string) constant( 'PRESSLEY_HOSTED_URL' );
		} else {
			$url = OAuth::available() ? OAuth::resource() : '';
		}
		/**
		 * Filters the address of the hosted MCP connector for this site.
		 *
		 * @param string $url URL, or '' when the site cannot offer a connector.
		 */
		return esc_url_raw( (string) apply_filters( 'pressley_hosted_url', $url ) );
	}

	/**
	 * URL-safe base64 without padding.
	 *
	 * @param string $data Data.
	 */
	private static function base64url( string $data ): string {
		return rtrim( strtr( base64_encode( $data ), '+/', '-_' ), '=' ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- transport encoding of the connection code.
	}

	/**
	 * MySQL GMT datetime to ISO 8601, or '' when empty.
	 *
	 * @param string $gmt Datetime in GMT.
	 */
	private static function iso( string $gmt ): string {
		$time = '' !== $gmt ? strtotime( $gmt . ' UTC' ) : false;
		return $time ? gmdate( 'c', $time ) : '';
	}
}
