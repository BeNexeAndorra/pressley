<?php
/**
 * Updates of the add-on from BeNexe's licence server.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\License;

defined( 'ABSPATH' ) || exit;

/**
 * BeNexe Pressley Pro is not on WordPress.org, so its updates come from the licence
 * server (POST /api/v1/updates/check). Only sites with a stored licence key
 * ask; the answer is cached for CACHE_HOURS, and the server is only called
 * while WordPress itself checks for updates, never on a normal page load.
 *
 * Without an active licence the server sends no download address: WordPress
 * still shows that a new version exists, with "Automatic update is
 * unavailable for this plugin". The download address is short-lived, so a
 * fresh one is asked for when the update actually starts.
 */
final class Updater {

	public const SLUG        = 'pressley-pro';
	public const CACHE       = 'pressley_pro_update_info';
	public const CACHE_HOURS = 12;

	/**
	 * Seconds to wait for the server while WordPress checks for updates.
	 */
	private const TIMEOUT = 5;

	/**
	 * Whether register() already ran.
	 *
	 * @var bool
	 */
	private static bool $registered = false;

	/**
	 * Hooks into WordPress's update checks and the "View details" window.
	 */
	public static function register(): void {
		if ( self::$registered ) {
			return;
		}
		self::$registered = true;
		add_filter( 'pre_set_site_transient_update_plugins', array( __CLASS__, 'inject' ) );
		add_filter( 'plugins_api', array( __CLASS__, 'details' ), 10, 3 );
		add_filter( 'upgrader_package_options', array( __CLASS__, 'fresh_package' ) );
	}

	/**
	 * Forgets the cached answer (on key activation and deactivation).
	 */
	public static function flush(): void {
		delete_site_transient( self::CACHE );
	}

	/**
	 * Plugin file relative to the plugins folder.
	 */
	private static function basename(): string {
		return plugin_basename( PRESSLEY_PRO_FILE );
	}

	/**
	 * Adds the add-on to WordPress's list of available updates.
	 *
	 * @param mixed $transient Value of the update_plugins site transient being saved.
	 * @return mixed
	 */
	public static function inject( $transient ) {
		// WordPress saves this transient several times; only the save after a real check lists the installed plugins.
		if ( ! is_object( $transient ) || empty( $transient->checked ) || ! Portal::has_key() ) {
			return $transient;
		}
		$info = self::info();
		if ( null === $info ) {
			return $transient;
		}
		$item = (object) array(
			'id'           => self::SLUG,
			'slug'         => self::SLUG,
			'plugin'       => self::basename(),
			'new_version'  => $info['version'],
			'url'          => Portal::server(),
			'package'      => $info['download_url'],
			'tested'       => $info['tested'],
			'requires'     => $info['requires'],
			'requires_php' => $info['requires_php'],
		);
		if ( version_compare( $info['version'], PRESSLEY_PRO_VERSION, '>' ) ) {
			if ( ! isset( $transient->response ) || ! is_array( $transient->response ) ) {
				$transient->response = array();
			}
			$transient->response[ self::basename() ] = $item;
		} else {
			$item->new_version = PRESSLEY_PRO_VERSION;
			$item->package     = '';
			if ( ! isset( $transient->no_update ) || ! is_array( $transient->no_update ) ) {
				$transient->no_update = array();
			}
			$transient->no_update[ self::basename() ] = $item;
			if ( isset( $transient->response ) && is_array( $transient->response ) ) {
				unset( $transient->response[ self::basename() ] );
			}
		}
		return $transient;
	}

	/**
	 * The "View details" window for the add-on.
	 *
	 * @param mixed  $result Result so far (false to let WordPress.org answer).
	 * @param string $action plugins_api action.
	 * @param mixed  $args   Request arguments.
	 * @return mixed
	 */
	public static function details( $result, $action, $args ) {
		if ( 'plugin_information' !== $action || ! is_object( $args ) || ! isset( $args->slug ) || self::SLUG !== $args->slug || ! Portal::has_key() ) {
			return $result;
		}
		$info = self::info();
		if ( null === $info ) {
			return $result;
		}
		return (object) array(
			'name'          => 'BeNexe Pressley Pro',
			'slug'          => self::SLUG,
			'version'       => $info['version'],
			'author'        => '<a href="https://www.ne-xe.com">BeNexe</a>',
			'homepage'      => Portal::server(),
			'requires'      => $info['requires'],
			'requires_php'  => $info['requires_php'],
			'tested'        => $info['tested'],
			'last_updated'  => $info['last_updated'],
			'download_link' => $info['download_url'],
			'sections'      => array(
				'changelog' => wp_kses_post( $info['changelog_html'] ),
			),
		);
	}

	/**
	 * Asks for a new download address when the add-on's update starts: the
	 * one in the cached answer may have expired.
	 *
	 * @param mixed $options Upgrader options.
	 * @return mixed
	 */
	public static function fresh_package( $options ) {
		if ( ! is_array( $options ) || empty( $options['hook_extra']['plugin'] ) || self::basename() !== $options['hook_extra']['plugin'] || ! Portal::has_key() ) {
			return $options;
		}
		$info = self::fetch( 15 );
		if ( null !== $info && '' !== $info['download_url'] ) {
			$options['package'] = $info['download_url'];
		}
		return $options;
	}

	/**
	 * Latest release as the server describes it, from the cache when fresh.
	 *
	 * @return array{version:string,requires:string,requires_php:string,tested:string,last_updated:string,changelog_html:string,download_url:string}|null
	 */
	private static function info(): ?array {
		$cached = get_site_transient( self::CACHE );
		if ( is_array( $cached ) && array_key_exists( 'info', $cached ) ) {
			return is_array( $cached['info'] ) ? $cached['info'] : null;
		}
		return self::fetch( self::TIMEOUT );
	}

	/**
	 * Asks the server and caches the answer: CACHE_HOURS after an answer, one
	 * hour when the server could not be reached.
	 *
	 * @param int $timeout Seconds.
	 * @return array<string,string>|null
	 */
	private static function fetch( int $timeout ): ?array {
		$data   = Portal::stored();
		$result = Portal::request(
			'updates/check',
			array(
				'key'         => $data['key'],
				'instance_id' => $data['instance_id'],
				'slug'        => self::SLUG,
				'version'     => PRESSLEY_PRO_VERSION,
			),
			$timeout
		);
		$info   = '' === $result['error'] ? self::info_from( $result['data'] ) : null;
		$hours  = ( null === $info && in_array( $result['error'], array( '', 'unreachable', 'server_error' ), true ) ) ? 1 : self::CACHE_HOURS;
		set_site_transient( self::CACHE, array( 'info' => $info ), $hours * HOUR_IN_SECONDS );
		return $info;
	}

	/**
	 * Release details, cleaned.
	 *
	 * @param mixed $value Decoded answer.
	 * @return array{version:string,requires:string,requires_php:string,tested:string,last_updated:string,changelog_html:string,download_url:string}|null
	 */
	private static function info_from( $value ): ?array {
		if ( ! is_array( $value ) ) {
			return null;
		}
		$text    = static function ( string $field ) use ( $value ): string {
			return isset( $value[ $field ] ) && is_scalar( $value[ $field ] ) ? sanitize_text_field( (string) $value[ $field ] ) : '';
		};
		$version = $text( 'version' );
		if ( ! preg_match( '/^\d+(\.\d+){0,3}([-.][0-9A-Za-z.]+)?$/', $version ) ) {
			return null;
		}
		$changelog = isset( $value['changelog_html'] ) && is_string( $value['changelog_html'] ) ? wp_kses_post( $value['changelog_html'] ) : '';
		$download  = isset( $value['download_url'] ) && is_string( $value['download_url'] ) ? esc_url_raw( $value['download_url'], array( 'https', 'http' ) ) : '';
		return array(
			'version'        => $version,
			'requires'       => $text( 'requires' ),
			'requires_php'   => $text( 'requires_php' ),
			'tested'         => $text( 'tested' ),
			'last_updated'   => $text( 'last_updated' ),
			'changelog_html' => $changelog,
			'download_url'   => $download,
		);
	}
}
