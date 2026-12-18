<?php
/**
 * This site, seen from an agency's hub.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Hub;

use Pressley\Changes;
use Pressley\Pro\Features;
use Pressley\Pro\Reliability\Watch;
use Pressley\Pro\Settings;
use WP_Error;
use WP_REST_Request;
use WP_REST_Response;

defined( 'ABSPATH' ) || exit;

/**
 * A site that an agency's hub may read and act on. The owner creates a hub
 * key in BeNexe Pressley → Pro → Hub; the key is shown once and stored only as a
 * hash, tied to the administrator who created it. With it the hub can read a
 * summary (waiting changes, this month's figures, site check), approve or
 * reject waiting changes as that administrator, and apply a policy template.
 * Nothing else: no content, no settings of Pressley itself.
 */
final class Child {

	public const KEY_OPTION = 'pressley_pro_hub_key';
	public const NAMESPACE  = 'pressley-pro/v1';

	/**
	 * Registers the routes.
	 */
	public static function register(): void {
		add_action( 'rest_api_init', array( __CLASS__, 'routes' ) );
	}

	/**
	 * REST routes.
	 */
	public static function routes(): void {
		$auth = array( __CLASS__, 'authenticate' );
		register_rest_route(
			self::NAMESPACE,
			'/hub/summary',
			array(
				'methods'             => 'GET',
				'callback'            => array( __CLASS__, 'summary' ),
				'permission_callback' => $auth,
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/hub/changes/(?P<id>\d+)/(?P<decision>approve|reject)',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'decide' ),
				'permission_callback' => $auth,
			)
		);
		register_rest_route(
			self::NAMESPACE,
			'/hub/policy',
			array(
				'methods'             => 'POST',
				'callback'            => array( __CLASS__, 'apply_policy' ),
				'permission_callback' => $auth,
			)
		);
	}

	/**
	 * Creates a new key (replacing the old one) and returns it once.
	 */
	public static function create_key(): string {
		$key = 'phub_' . bin2hex( random_bytes( 24 ) );
		update_option(
			self::KEY_OPTION,
			array(
				'hash'    => hash( 'sha256', $key ),
				'user'    => get_current_user_id(),
				'created' => time(),
			),
			false
		);
		return $key;
	}

	/**
	 * Removes the key: the hub loses access at once.
	 */
	public static function revoke_key(): void {
		delete_option( self::KEY_OPTION );
	}

	/**
	 * Whether a key exists.
	 */
	public static function has_key(): bool {
		$stored = get_option( self::KEY_OPTION );
		return is_array( $stored ) && ! empty( $stored['hash'] );
	}

	/**
	 * Checks the X-Pressley-Hub header and acts as the key's administrator.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return true|WP_Error
	 */
	public static function authenticate( WP_REST_Request $request ) {
		$stored = get_option( self::KEY_OPTION );
		$key    = (string) $request->get_header( 'x_pressley_hub' );
		if ( ! Features::enabled( 'hub' ) || ! is_array( $stored ) || '' === $key || ! hash_equals( (string) $stored['hash'], hash( 'sha256', $key ) ) ) {
			return new WP_Error( 'pressley_pro_hub_denied', 'Invalid hub key, or this site has no BeNexe Pressley Pro licence with the hub.', array( 'status' => 401 ) );
		}
		$user = get_userdata( (int) $stored['user'] );
		if ( ! $user || ! user_can( $user, 'manage_options' ) ) {
			return new WP_Error( 'pressley_pro_hub_denied', 'The administrator who created the hub key no longer has access.', array( 'status' => 401 ) );
		}
		wp_set_current_user( $user->ID );
		return true;
	}

	/**
	 * Summary for the hub.
	 */
	public static function summary(): WP_REST_Response {
		$pending  = Changes::query(
			array(
				'status'   => 'pending',
				'per_page' => 50,
			)
		);
		$recent   = Changes::query( array( 'per_page' => 10 ) );
		$problems = array();
		foreach ( Watch::state() as $url => $entry ) {
			if ( '' !== (string) ( $entry['problem'] ?? '' ) ) {
				$problems[] = array(
					'url'     => $url,
					'problem' => $entry['problem'],
				);
			}
		}
		$brief = static function ( array $row ): array {
			return array(
				'id'      => (int) $row['id'],
				'summary' => (string) $row['summary'],
				'item'    => (string) $row['object_title'],
				'status'  => (string) $row['status'],
				'when'    => (string) $row['created_gmt'],
				'by'      => (string) $row['requested_by'],
				'via'     => (string) $row['origin'],
			);
		};
		return new WP_REST_Response(
			array(
				'name'      => get_bloginfo( 'name' ),
				'url'       => home_url( '/' ),
				'admin'     => admin_url( 'admin.php?page=pressley-changes' ),
				'pressley'  => defined( 'PRESSLEY_VERSION' ) ? PRESSLEY_VERSION : '',
				'pro'       => PRESSLEY_PRO_VERSION,
				'month'     => Changes::month_stats(),
				'pending'   => array_map( $brief, $pending['items'] ),
				'recent'    => array_map( $brief, $recent['items'] ),
				'problems'  => $problems,
				'connected' => \Pressley\Assistant_User::is_active(),
			)
		);
	}

	/**
	 * Approves or rejects a waiting change.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public static function decide( WP_REST_Request $request ) {
		$id     = (int) $request['id'];
		$result = 'approve' === $request['decision'] ? Changes::approve( $id ) : Changes::reject( $id );
		return is_wp_error( $result ) ? $result : new WP_REST_Response( array( 'status' => $result['status'] ?? '' ) );
	}

	/**
	 * Applies a policy template sent by the hub.
	 *
	 * @param WP_REST_Request $request Request.
	 * @return WP_REST_Response|WP_Error
	 */
	public static function apply_policy( WP_REST_Request $request ) {
		if ( ! Features::enabled( 'policy_templates' ) ) {
			return new WP_Error( 'pressley_pro_plan', 'Policy templates need the Agency plan on this site.', array( 'status' => 403 ) );
		}
		$template = (array) $request->get_json_params();
		Settings::update( array_intersect_key( $template, array_flip( Settings::POLICY_KEYS ) ) );
		return new WP_REST_Response( array( 'applied' => array_keys( array_intersect_key( $template, array_flip( Settings::POLICY_KEYS ) ) ) ) );
	}
}
