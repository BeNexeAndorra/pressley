<?php
/**
 * Licence keys sold by BeNexe: storage, server calls, daily check and the
 * licence form's handler.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\License;

defined( 'ABSPATH' ) || exit;

/**
 * Client of the licence server (PRESSLEY_PRO_LICENSE_SERVER, or
 * https://portal.ne-xe.com).
 *
 * Everything the add-on knows about the key lives in one option that is not
 * autoloaded: the key, this site's instance ID, the last licence the server
 * described, and when it last answered. Normal page loads only read that
 * option; the server is called when the owner activates, checks or
 * deactivates the key, and once a day from WP-Cron.
 *
 * Only a definite answer from the server changes what the add-on believes:
 * when the server cannot be reached the last known licence stays in force,
 * and after STALE_DAYS the licence screen says so.
 */
final class Portal {

	public const OPTION      = 'pressley_pro_license';
	public const EVENT       = 'pressley_pro_license_check';
	public const ACTION      = 'pressley_pro_license';
	public const STALE_DAYS  = 7;
	public const KEY_PATTERN = '/^PRSLY(-[A-Z0-9]{4}){4}$/';

	private const DEFAULT_SERVER = 'https://portal.ne-xe.com';

	/**
	 * Stored state, read once per request.
	 *
	 * @var array<string,mixed>|null
	 */
	private static ?array $data = null;

	/**
	 * Whether register() already ran.
	 *
	 * @var bool
	 */
	private static bool $registered = false;

	/**
	 * Hooks the daily check and the form handler. Runs while the plugin file
	 * loads, whether or not the free plugin can run.
	 */
	public static function register(): void {
		if ( self::$registered ) {
			return;
		}
		self::$registered = true;
		add_action( self::EVENT, array( __CLASS__, 'scheduled_check' ) );
		add_action( 'init', array( __CLASS__, 'ensure_schedule' ) );
		Updater::register();
		if ( is_admin() ) {
			add_action( 'admin_post_' . self::ACTION, array( __CLASS__, 'handle' ) );
		}
	}

	/**
	 * Address of the licence server, without a trailing slash.
	 */
	public static function server(): string {
		$base = defined( 'PRESSLEY_PRO_LICENSE_SERVER' ) ? esc_url_raw( (string) constant( 'PRESSLEY_PRO_LICENSE_SERVER' ) ) : '';
		return untrailingslashit( '' !== $base ? $base : self::DEFAULT_SERVER );
	}

	/**
	 * Stored state.
	 *
	 * @return array{key:string,instance_id:string,license:array<string,mixed>|null,last_checked:int,last_attempt:int,last_error:string}
	 */
	public static function stored(): array {
		if ( null === self::$data ) {
			$raw        = get_option( self::OPTION, array() );
			self::$data = self::normalise( is_array( $raw ) ? $raw : array() );
		}
		return self::$data;
	}

	/**
	 * Whether a key is stored on this site.
	 */
	public static function has_key(): bool {
		return '' !== self::stored()['key'];
	}

	/**
	 * Whether the stored key is activated for this site.
	 */
	public static function is_activated(): bool {
		$data = self::stored();
		return '' !== $data['key'] && '' !== $data['instance_id'];
	}

	/**
	 * Whether the server has not answered for more than STALE_DAYS.
	 */
	public static function is_stale(): bool {
		$data = self::stored();
		return self::is_activated() && '' !== $data['last_error'] && $data['last_checked'] < time() - self::STALE_DAYS * DAY_IN_SECONDS;
	}

	/**
	 * Key as typed or pasted, upper-cased and without spaces.
	 *
	 * @param string $key Key.
	 */
	public static function clean_key( string $key ): string {
		return strtoupper( (string) preg_replace( '/\s+/', '', $key ) );
	}

	/**
	 * Key with only its last group visible.
	 *
	 * @param string $key Key.
	 */
	public static function masked_key( string $key ): string {
		return '' === $key ? '' : 'PRSLY-····-····-····-' . substr( $key, -4 );
	}

	/**
	 * Activates a key for this site.
	 *
	 * @param string $key Key as pasted.
	 * @return array{code:string,sites_used?:int,sites_limit?:int}
	 */
	public static function activate( string $key ): array {
		$key = self::clean_key( $key );
		if ( ! preg_match( self::KEY_PATTERN, $key ) ) {
			return array( 'code' => 'invalid_key' );
		}
		$result   = self::request(
			'licenses/activate',
			array(
				'key'            => $key,
				'site_url'       => home_url(),
				'site_name'      => wp_specialchars_decode( (string) get_bloginfo( 'name' ), ENT_QUOTES ),
				'wp_version'     => (string) get_bloginfo( 'version' ),
				'plugin_version' => PRESSLEY_PRO_VERSION,
			)
		);
		$license  = self::license_in( $result['data'] );
		$instance = isset( $result['data']['instance_id'] ) && is_scalar( $result['data']['instance_id'] ) ? sanitize_text_field( (string) $result['data']['instance_id'] ) : '';

		if ( '' === $result['error'] ) {
			if ( null === $license || '' === $instance ) {
				return array( 'code' => 'server_error' );
			}
			self::save(
				array(
					'key'          => $key,
					'instance_id'  => $instance,
					'license'      => $license,
					'last_checked' => time(),
					'last_attempt' => time(),
					'last_error'   => '',
				)
			);
			self::schedule();
			Updater::flush();
			return array( 'code' => 'activated' );
		}

		$answer = array( 'code' => $result['error'] );
		if ( null !== $license && $license['sites_limit'] > 0 ) {
			$answer['sites_used']  = $license['sites_used'];
			$answer['sites_limit'] = $license['sites_limit'];
		}
		return $answer;
	}

	/**
	 * Asks the server for the licence's current state and stores the answer.
	 *
	 * @return string "checked" or an error code.
	 */
	public static function check(): string {
		if ( ! self::is_activated() ) {
			return 'activation_not_found';
		}
		$data   = self::stored();
		$result = self::request(
			'licenses/check',
			array(
				'key'         => $data['key'],
				'instance_id' => $data['instance_id'],
			)
		);
		$data['last_attempt'] = time();
		$license              = self::license_in( $result['data'] );
		$error                = $result['error'];

		if ( '' === $error && null !== $license ) {
			$data['license']      = $license;
			$data['last_checked'] = time();
			$data['last_error']   = '';
		} elseif ( 'license_revoked' === $error ) {
			$data['license']           = $license ?? $data['license'] ?? self::license_from( array() );
			$data['license']['status'] = 'revoked';
			$data['last_checked']      = time();
			$data['last_error']        = $error;
		} elseif ( 'license_expired' === $error ) {
			$data['license']           = $license ?? $data['license'] ?? self::license_from( array() );
			$data['license']['status'] = 'expired';
			$data['last_checked']      = time();
			$data['last_error']        = '';
		} elseif ( in_array( $error, array( 'license_not_found', 'activation_not_found' ), true ) ) {
			// The key or this site's activation is gone: keep the key so the owner can activate it again.
			$data['instance_id']  = '';
			$data['license']      = null;
			$data['last_checked'] = time();
			$data['last_error']   = $error;
			wp_clear_scheduled_hook( self::EVENT );
		} else {
			// Not a definite answer: the last known licence stays in force.
			$data['last_error'] = '' === $error ? 'server_error' : $error;
		}
		self::save( $data );
		if ( '' === $error ) {
			return null !== $license ? 'checked' : 'server_error';
		}
		return $error;
	}

	/**
	 * Releases this site's activation and forgets the key.
	 *
	 * @return string "deactivated", or "deactivated_offline" when the server
	 *                could not be told (the key is forgotten here anyway).
	 */
	public static function deactivate(): string {
		$reached = true;
		if ( self::is_activated() ) {
			$data    = self::stored();
			$result  = self::request(
				'licenses/deactivate',
				array(
					'key'         => $data['key'],
					'instance_id' => $data['instance_id'],
				)
			);
			$reached = ! in_array( $result['error'], array( 'unreachable', 'server_error' ), true );
		}
		self::forget();
		return $reached ? 'deactivated' : 'deactivated_offline';
	}

	/**
	 * Removes everything stored here and the daily check.
	 */
	public static function forget(): void {
		delete_option( self::OPTION );
		wp_clear_scheduled_hook( self::EVENT );
		self::$data = null;
		Updater::flush();
	}

	/**
	 * WP-Cron: the daily check.
	 */
	public static function scheduled_check(): void {
		if ( self::is_activated() ) {
			self::check();
		}
	}

	/**
	 * Puts the daily check back if it went missing (for example after the
	 * add-on was deactivated and activated again).
	 */
	public static function ensure_schedule(): void {
		if ( self::is_activated() ) {
			self::schedule();
		}
	}

	/**
	 * Schedules the daily check once.
	 */
	private static function schedule(): void {
		if ( ! wp_next_scheduled( self::EVENT ) ) {
			wp_schedule_event( time() + DAY_IN_SECONDS, 'daily', self::EVENT );
		}
	}

	/**
	 * Handles the licence form (admin-post.php).
	 */
	public static function handle(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'pressley-pro' ), 403 );
		}
		check_admin_referer( self::ACTION );
		$do = isset( $_POST['license_action'] ) ? sanitize_key( wp_unslash( $_POST['license_action'] ) ) : '';
		switch ( $do ) {
			case 'activate':
				$key    = isset( $_POST['license_key'] ) ? sanitize_text_field( wp_unslash( $_POST['license_key'] ) ) : '';
				$notice = self::activate( $key );
				break;
			case 'check':
				$notice = array( 'code' => self::check() );
				break;
			case 'deactivate':
				$notice = array( 'code' => self::deactivate() );
				break;
			default:
				$notice = array( 'code' => 'invalid_request' );
		}
		set_transient( self::notice_key(), $notice, 5 * MINUTE_IN_SECONDS );
		wp_safe_redirect( admin_url( 'admin.php?page=pressley-pro' ) );
		exit;
	}

	/**
	 * Result of the last form action for the current user, read once.
	 *
	 * @return array{code:string,sites_used?:int,sites_limit?:int}|null
	 */
	public static function take_notice(): ?array {
		$notice = get_transient( self::notice_key() );
		if ( false === $notice ) {
			return null;
		}
		delete_transient( self::notice_key() );
		return ( is_array( $notice ) && isset( $notice['code'] ) ) ? $notice : null;
	}

	/**
	 * Transient name of the current user's notice.
	 */
	private static function notice_key(): string {
		return 'pressley_pro_license_notice_' . get_current_user_id();
	}

	/**
	 * Calls the server.
	 *
	 * @param string              $endpoint Path under /api/v1/, e.g. "licenses/check".
	 * @param array<string,mixed> $body     JSON body.
	 * @param int                 $timeout  Seconds.
	 * @return array{data:array<string,mixed>|null,error:string} error is "" on success,
	 *         the server's error code, "unreachable" or "server_error".
	 */
	public static function request( string $endpoint, array $body, int $timeout = 15 ): array {
		$response = wp_remote_post(
			self::server() . '/api/v1/' . $endpoint,
			array(
				'timeout'     => $timeout,
				'redirection' => 2,
				'headers'     => array(
					'Content-Type' => 'application/json',
					'Accept'       => 'application/json',
				),
				'body'        => (string) wp_json_encode( $body ),
				'user-agent'  => 'PressleyPro/' . PRESSLEY_PRO_VERSION . '; ' . home_url( '/' ),
			)
		);
		if ( is_wp_error( $response ) ) {
			return array(
				'data'  => null,
				'error' => 'unreachable',
			);
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		$data = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		$data = is_array( $data ) ? $data : null;

		if ( 200 === $code && null !== $data ) {
			return array(
				'data'  => $data,
				'error' => '',
			);
		}
		if ( $code >= 500 || 429 === $code ) {
			$error = 'unreachable';
		} elseif ( null !== $data && isset( $data['error']['code'] ) && is_string( $data['error']['code'] ) ) {
			$error = sanitize_key( $data['error']['code'] );
		} else {
			$error = 'server_error';
		}
		return array(
			'data'  => $data,
			'error' => '' !== $error ? $error : 'server_error',
		);
	}

	/**
	 * Licence carried by a server answer: at the top level, or next to an
	 * error's code (license_expired, site_limit_reached).
	 *
	 * @param array<string,mixed>|null $data Decoded answer.
	 * @return array<string,mixed>|null
	 */
	private static function license_in( ?array $data ): ?array {
		if ( null === $data ) {
			return null;
		}
		if ( isset( $data['license'] ) && is_array( $data['license'] ) ) {
			return self::license_from( $data['license'] );
		}
		return isset( $data['error']['license'] ) && is_array( $data['error']['license'] ) ? self::license_from( $data['error']['license'] ) : null;
	}

	/**
	 * Licence as the server describes it, cleaned for storage.
	 *
	 * @param mixed $value Value from the server or from storage.
	 * @return array{plan:string,plan_name:string,status:string,expires_at:string|null,sites_limit:int,sites_used:int,licensee:string,licensee_email:string}|null
	 */
	public static function license_from( $value ): ?array {
		if ( ! is_array( $value ) ) {
			return null;
		}
		$text    = static function ( string $field ) use ( $value ): string {
			return isset( $value[ $field ] ) && is_scalar( $value[ $field ] ) ? sanitize_text_field( (string) $value[ $field ] ) : '';
		};
		$plan    = strtolower( $text( 'plan' ) );
		$status  = strtolower( $text( 'status' ) );
		$expires = $text( 'expires_at' );
		return array(
			'plan'           => in_array( $plan, \Pressley\Pro\License::PLANS, true ) ? $plan : '',
			'plan_name'      => $text( 'plan_name' ),
			'status'         => in_array( $status, array( 'active', 'expired', 'revoked' ), true ) ? $status : '',
			'expires_at'     => preg_match( '/^\d{4}-\d{2}-\d{2}$/', $expires ) ? $expires : null,
			'sites_limit'    => isset( $value['sites_limit'] ) && is_numeric( $value['sites_limit'] ) ? absint( $value['sites_limit'] ) : 0,
			'sites_used'     => isset( $value['sites_used'] ) && is_numeric( $value['sites_used'] ) ? absint( $value['sites_used'] ) : 0,
			'licensee'       => $text( 'licensee' ),
			'licensee_email' => $text( 'licensee_email' ),
		);
	}

	/**
	 * Stores the state.
	 *
	 * @param array<string,mixed> $data State.
	 */
	private static function save( array $data ): void {
		self::$data = self::normalise( $data );
		update_option( self::OPTION, self::$data, false );
	}

	/**
	 * Fills in and cleans the stored state.
	 *
	 * @param array<string,mixed> $raw Raw state.
	 * @return array{key:string,instance_id:string,license:array<string,mixed>|null,last_checked:int,last_attempt:int,last_error:string}
	 */
	private static function normalise( array $raw ): array {
		$key = isset( $raw['key'] ) && is_string( $raw['key'] ) ? self::clean_key( $raw['key'] ) : '';
		return array(
			'key'          => preg_match( self::KEY_PATTERN, $key ) ? $key : '',
			'instance_id'  => isset( $raw['instance_id'] ) && is_scalar( $raw['instance_id'] ) ? sanitize_text_field( (string) $raw['instance_id'] ) : '',
			'license'      => self::license_from( $raw['license'] ?? null ),
			'last_checked' => isset( $raw['last_checked'] ) ? absint( $raw['last_checked'] ) : 0,
			'last_attempt' => isset( $raw['last_attempt'] ) ? absint( $raw['last_attempt'] ) : 0,
			'last_error'   => isset( $raw['last_error'] ) && is_string( $raw['last_error'] ) ? sanitize_key( $raw['last_error'] ) : '',
		);
	}
}
