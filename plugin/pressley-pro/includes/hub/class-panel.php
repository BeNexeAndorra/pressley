<?php
/**
 * The agency's hub: many sites in one screen.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Hub;

use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * Runs inside WordPress on the agency's own site, as MainWP does: no
 * service of ours in the middle. It keeps a list of client sites with their
 * hub keys (encrypted with this site's secret keys), reads each site's
 * summary, and approves or rejects waiting changes on them.
 */
final class Panel {

	public const SITES_OPTION = 'pressley_pro_hub_sites';
	public const ADD          = 'pressley_pro_hub_add';
	public const REMOVE       = 'pressley_pro_hub_remove';
	public const DECIDE       = 'pressley_pro_hub_decide';
	public const PUSH         = 'pressley_pro_hub_push';
	public const KEY          = 'pressley_pro_hub_key';

	/**
	 * Registers the admin handlers.
	 */
	public static function register(): void {
		foreach ( array( self::ADD, self::REMOVE, self::DECIDE, self::PUSH, self::KEY ) as $action ) {
			add_action( 'admin_post_' . $action, array( __CLASS__, 'handle' ) );
		}
	}

	/**
	 * Client sites: [ id => { label, url, key (encrypted) } ].
	 *
	 * @return array<string,array{label:string,url:string,key:string}>
	 */
	public static function sites(): array {
		$stored = get_option( self::SITES_OPTION, array() );
		return is_array( $stored ) ? $stored : array();
	}

	/**
	 * Summary of one site (cached five minutes), or an error message.
	 *
	 * @param string $id    Site ID.
	 * @param bool   $fresh Skip the cache.
	 * @return array<string,mixed>
	 */
	public static function summary( string $id, bool $fresh = false ): array {
		$cache = 'pressley_pro_hub_' . md5( $id );
		if ( ! $fresh ) {
			$cached = get_transient( $cache );
			if ( is_array( $cached ) ) {
				return $cached;
			}
		}
		$response = self::request( $id, 'GET', '/hub/summary' );
		set_transient( $cache, $response, 5 * MINUTE_IN_SECONDS );
		return $response;
	}

	/**
	 * Calls a client site.
	 *
	 * @param string                   $id     Site ID.
	 * @param string                   $method HTTP method.
	 * @param string                   $path   Route under pressley-pro/v1.
	 * @param array<string,mixed>|null $body   JSON body.
	 * @return array<string,mixed> Decoded body, or array( 'error' => message ).
	 */
	public static function request( string $id, string $method, string $path, ?array $body = null ): array {
		$site = self::sites()[ $id ] ?? null;
		if ( ! $site ) {
			return array( 'error' => __( 'Unknown site.', 'pressley-pro' ) );
		}
		$response = wp_remote_request(
			trailingslashit( $site['url'] ) . 'wp-json/' . Child::NAMESPACE . $path,
			array(
				'method'  => $method,
				'timeout' => 15,
				'headers' => array(
					'X-Pressley-Hub' => self::decrypt( $site['key'] ),
					'Content-Type'   => 'application/json',
				),
				'body'    => null === $body ? null : wp_json_encode( $body ),
			)
		);
		if ( is_wp_error( $response ) ) {
			return array( 'error' => $response->get_error_message() );
		}
		$data = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		$code = (int) wp_remote_retrieve_response_code( $response );
		if ( $code >= 400 || ! is_array( $data ) ) {
			return array( 'error' => is_array( $data ) && isset( $data['message'] ) ? (string) $data['message'] : sprintf( 'HTTP %d', $code ) );
		}
		return $data;
	}

	/**
	 * Handles every hub form.
	 */
	public static function handle(): void {
		$action = isset( $_REQUEST['action'] ) ? sanitize_key( wp_unslash( $_REQUEST['action'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- checked below.
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'pressley-pro' ), 403 );
		}
		check_admin_referer( $action );
		if ( ! Features::enabled( 'hub' ) ) {
			wp_die( esc_html__( 'This needs an active BeNexe Pressley Pro licence.', 'pressley-pro' ), 403 );
		}
		$field   = static function ( string $key ): string {
			return isset( $_POST[ $key ] ) ? sanitize_text_field( wp_unslash( $_POST[ $key ] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- checked above.
		};
		$message = '';
		if ( self::ADD === $action ) {
			$message = self::add_sites( isset( $_POST['sites'] ) ? sanitize_textarea_field( wp_unslash( $_POST['sites'] ) ) : '' ); // phpcs:ignore WordPress.Security.NonceVerification.Missing -- checked above.
		} elseif ( self::REMOVE === $action ) {
			$sites = self::sites();
			unset( $sites[ $field( 'site' ) ] );
			update_option( self::SITES_OPTION, $sites, false );
		} elseif ( self::DECIDE === $action ) {
			$decision = 'approve' === $field( 'decision' ) ? 'approve' : 'reject';
			$result   = self::request( $field( 'site' ), 'POST', '/hub/changes/' . absint( $field( 'change' ) ) . '/' . $decision );
			$message  = isset( $result['error'] ) ? $result['error'] : ( 'approve' === $decision ? __( 'Approved on the client site.', 'pressley-pro' ) : __( 'Rejected on the client site.', 'pressley-pro' ) );
			delete_transient( 'pressley_pro_hub_' . md5( $field( 'site' ) ) );
		} elseif ( self::PUSH === $action ) {
			$template = array_intersect_key( Settings::all(), array_flip( Settings::POLICY_KEYS ) );
			$failed   = array();
			foreach ( array_keys( self::sites() ) as $id ) {
				$result = self::request( $id, 'POST', '/hub/policy', $template );
				if ( isset( $result['error'] ) ) {
					$failed[] = self::sites()[ $id ]['label'] . ': ' . $result['error'];
				}
			}
			$message = $failed ? implode( ' · ', $failed ) : __( 'Policy applied to every site.', 'pressley-pro' );
		} elseif ( self::KEY === $action ) {
			if ( 'revoke' === $field( 'do' ) ) {
				Child::revoke_key();
				$message = __( 'Hub key removed. No hub can reach this site now.', 'pressley-pro' );
			} else {
				/* translators: %s: the key. */
				$message = sprintf( __( 'Hub key for this site (shown only now): %s', 'pressley-pro' ), Child::create_key() );
			}
		}
		set_transient( 'pressley_pro_hub_msg_' . get_current_user_id(), $message, 5 * MINUTE_IN_SECONDS );
		wp_safe_redirect( admin_url( 'admin.php?page=pressley-pro&tab=hub' ) );
		exit;
	}

	/**
	 * Adds sites from lines "Label | https://site | phub_…" (or "https://site | phub_…").
	 *
	 * @param string $text Lines.
	 */
	private static function add_sites( string $text ): string {
		$sites = self::sites();
		$added = 0;
		$bad   = array();
		foreach ( preg_split( '/\R/', $text ) as $line ) {
			$parts = array_map( 'trim', explode( '|', $line ) );
			if ( count( $parts ) < 2 || '' === $parts[0] ) {
				continue;
			}
			if ( 2 === count( $parts ) ) {
				array_unshift( $parts, '' );
			}
			list( $label, $url, $key ) = array_slice( $parts, 0, 3 );
			$url                       = esc_url_raw( $url, array( 'https' ) );
			if ( '' === $url || ! str_starts_with( $key, 'phub_' ) ) {
				$bad[] = $line;
				continue;
			}
			$host           = (string) wp_parse_url( $url, PHP_URL_HOST );
			$sites[ $host ] = array(
				'label' => '' !== $label ? mb_substr( $label, 0, 80 ) : $host,
				'url'   => untrailingslashit( $url ),
				'key'   => self::encrypt( $key ),
			);
			++$added;
		}
		update_option( self::SITES_OPTION, $sites, false );
		/* translators: %d: number of sites. */
		$message = sprintf( __( 'Sites added or updated: %d.', 'pressley-pro' ), $added );
		if ( $bad ) {
			/* translators: %s: lines that could not be read. */
			$message .= ' ' . sprintf( __( 'Not understood (each line needs an https address and a hub key): %s', 'pressley-pro' ), implode( ' / ', $bad ) );
		}
		return $message;
	}

	/**
	 * Encrypts a hub key with this site's secret keys.
	 *
	 * @param string $plain Key.
	 */
	private static function encrypt( string $plain ): string {
		$iv  = random_bytes( 12 );
		$tag = '';
		$out = openssl_encrypt( $plain, 'aes-256-gcm', hash( 'sha256', wp_salt( 'secure_auth' ), true ), OPENSSL_RAW_DATA, $iv, $tag );
		return false === $out ? '' : base64_encode( $iv . $tag . $out ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- storage encoding of ciphertext.
	}

	/**
	 * Decrypts a hub key.
	 *
	 * @param string $stored Stored value.
	 */
	private static function decrypt( string $stored ): string {
		$raw = base64_decode( $stored, true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- storage encoding of ciphertext.
		if ( false === $raw || strlen( $raw ) < 29 ) {
			return '';
		}
		$out = openssl_decrypt( substr( $raw, 28 ), 'aes-256-gcm', hash( 'sha256', wp_salt( 'secure_auth' ), true ), OPENSSL_RAW_DATA, substr( $raw, 0, 12 ), substr( $raw, 12, 16 ) );
		return false === $out ? '' : $out;
	}
}
