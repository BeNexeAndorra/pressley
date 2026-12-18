<?php
/**
 * Checks key pages after updates.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Reliability;

use Pressley\Pro\Features;
use Pressley\Pro\Policy\Policy;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * After a plugin, theme or WordPress update (and once a day) the key pages
 * are loaded as a visitor would and compared with how they looked last time
 * they were fine: an error status, a critical-error page, or a page that lost
 * most of its text raises an alert in the dashboard and an e-mail to the
 * site's admin address.
 */
final class Watch {

	public const STATE_OPTION = 'pressley_pro_watch';
	public const EVENT        = 'pressley_pro_watch_check';

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_action( 'upgrader_process_complete', array( __CLASS__, 'schedule_soon' ), 20, 0 );
		add_action( self::EVENT, array( __CLASS__, 'check' ) );
		add_action( 'pressley_daily', array( __CLASS__, 'check' ), 30 );
		add_action( 'admin_notices', array( __CLASS__, 'notice' ) );
	}

	/**
	 * Checks a minute after an update, once things have settled.
	 */
	public static function schedule_soon(): void {
		if ( Features::enabled( 'site_watch' ) && ! wp_next_scheduled( self::EVENT ) ) {
			wp_schedule_single_event( time() + MINUTE_IN_SECONDS, self::EVENT );
		}
	}

	/**
	 * Addresses checked: the front page, pages that need two approvals,
	 * locked pages, and any address the owner added.
	 *
	 * @return string[]
	 */
	public static function urls(): array {
		$urls = array( home_url( '/' ) );
		$ids  = array_merge( Policy::two_person_ids(), class_exists( \Pressley\Settings::class ) ? \Pressley\Settings::locked_posts() : array() );
		foreach ( array_unique( $ids ) as $id ) {
			if ( 'publish' === get_post_status( $id ) ) {
				$urls[] = (string) get_permalink( $id );
			}
		}
		foreach ( preg_split( '/\s+/', (string) Settings::get( 'watch_urls' ) ) as $url ) {
			$url = esc_url_raw( trim( $url ) );
			if ( '' !== $url && str_starts_with( $url, home_url() ) ) {
				$urls[] = $url;
			}
		}
		return array_slice( array_values( array_unique( array_filter( $urls ) ) ), 0, 20 );
	}

	/**
	 * Stored state: per address, the last result and the baseline.
	 *
	 * @return array<string,array<string,mixed>>
	 */
	public static function state(): array {
		$state = get_option( self::STATE_OPTION, array() );
		return is_array( $state ) ? $state : array();
	}

	/**
	 * Checks every address now.
	 *
	 * @return array<string,array<string,mixed>> New state.
	 */
	public static function check(): array {
		if ( ! Features::enabled( 'site_watch' ) ) {
			return self::state();
		}
		$old    = self::state();
		$state  = array();
		$alerts = array();
		foreach ( self::urls() as $url ) {
			$result   = self::fetch( $url );
			$baseline = $old[ $url ]['baseline'] ?? null;
			$problem  = self::problem( $result, is_array( $baseline ) ? $baseline : null );
			if ( '' === $problem && $result['status'] > 0 ) {
				$baseline = $result;
			}
			$state[ $url ] = array(
				'last'     => $result,
				'baseline' => $baseline,
				'problem'  => $problem,
				'notified' => '' !== $problem && ( $old[ $url ]['problem'] ?? '' ) === $problem ? ( $old[ $url ]['notified'] ?? false ) : false,
			);
			if ( '' !== $problem && ! $state[ $url ]['notified'] ) {
				$alerts[]                  = $url . ' — ' . $problem;
				$state[ $url ]['notified'] = true;
			}
		}
		update_option( self::STATE_OPTION, $state, false );
		if ( $alerts ) {
			wp_mail(
				(string) get_option( 'admin_email' ),
				/* translators: %s: site name. */
				sprintf( __( '[%s] A page looks broken after an update', 'pressley-pro' ), get_bloginfo( 'name' ) ),
				__( 'BeNexe Pressley Pro checked the key pages of the site and found a problem:', 'pressley-pro' ) . "\n\n" . implode( "\n", $alerts ) . "\n\n" . __( 'Open BeNexe Pressley → Pro → Site check to see the details. Changes made by the assistant can be undone from the change log.', 'pressley-pro' ) . "\n" . admin_url( 'admin.php?page=pressley-pro&tab=watch' )
			);
		}
		return $state;
	}

	/**
	 * Accepts how the pages look now as the new normal.
	 */
	public static function accept(): void {
		$state = self::state();
		foreach ( $state as $url => $entry ) {
			$state[ $url ]['baseline'] = $entry['last'];
			$state[ $url ]['problem']  = '';
			$state[ $url ]['notified'] = false;
		}
		update_option( self::STATE_OPTION, $state, false );
	}

	/**
	 * Loads one address as a visitor.
	 *
	 * @param string $url Address.
	 * @return array{status:int,length:int,title:string,fatal:bool,time:int}
	 */
	private static function fetch( string $url ): array {
		$response = wp_remote_get(
			add_query_arg( 'pressley-check', (string) time(), $url ),
			array(
				'timeout'     => 20,
				'redirection' => 3,
				'sslverify'   => (bool) apply_filters( 'https_local_ssl_verify', false ),
				'headers'     => array( 'Cache-Control' => 'no-cache' ),
			)
		);
		if ( is_wp_error( $response ) ) {
			return array(
				'status' => 0,
				'length' => 0,
				'title'  => '',
				'fatal'  => false,
				'time'   => time(),
			);
		}
		$body = (string) wp_remote_retrieve_body( $response );
		preg_match( '/<title[^>]*>(.*?)<\/title>/is', $body, $title );
		$text = trim( preg_replace( '/\s+/', ' ', wp_strip_all_tags( preg_replace( '/<(script|style)\b[^>]*>.*?<\/\1>/is', '', $body ) ) ) );
		return array(
			'status' => (int) wp_remote_retrieve_response_code( $response ),
			'length' => mb_strlen( $text ),
			'title'  => isset( $title[1] ) ? mb_substr( html_entity_decode( wp_strip_all_tags( $title[1] ) ), 0, 120 ) : '',
			'fatal'  => (bool) preg_match( '/There has been a critical error|Fatal error:|Parse error:/i', $body ),
			'time'   => time(),
		);
	}

	/**
	 * What is wrong with a result, in words; "" when it looks fine.
	 *
	 * @param array<string,mixed>      $result   Result now.
	 * @param array<string,mixed>|null $baseline Last good result.
	 */
	private static function problem( array $result, ?array $baseline ): string {
		if ( 0 === (int) $result['status'] ) {
			// Some servers cannot load their own pages at all. That is only a
			// problem when it used to work: then the site stopped answering.
			return ( $baseline && (int) $baseline['status'] > 0 ) ? __( 'The page did not answer.', 'pressley-pro' ) : '';
		}
		if ( $result['status'] >= 400 ) {
			/* translators: %d: HTTP status code. */
			return sprintf( __( 'The page answers with error %d.', 'pressley-pro' ), (int) $result['status'] );
		}
		if ( $result['fatal'] ) {
			return __( 'The page shows a PHP error.', 'pressley-pro' );
		}
		if ( $baseline && (int) $baseline['length'] > 200 && (int) $result['length'] < 0.5 * (int) $baseline['length'] ) {
			return __( 'The page lost more than half of its text.', 'pressley-pro' );
		}
		return '';
	}

	/**
	 * Notice in the dashboard while a problem is open.
	 */
	public static function notice(): void {
		if ( ! current_user_can( 'manage_options' ) || ! Features::readable( 'site_watch' ) ) {
			return;
		}
		$broken = array_filter(
			self::state(),
			static function ( array $entry ): bool {
				return '' !== (string) ( $entry['problem'] ?? '' );
			}
		);
		if ( ! $broken ) {
			return;
		}
		printf(
			'<div class="notice notice-error"><p>%s <a href="%s">%s</a></p></div>',
			esc_html(
				/* translators: %d: number of pages. */
				sprintf( __( 'BeNexe Pressley Pro: %d key pages look broken since the last update.', 'pressley-pro' ), count( $broken ) )
			),
			esc_url( admin_url( 'admin.php?page=pressley-pro&tab=watch' ) ),
			esc_html__( 'See the site check', 'pressley-pro' )
		);
	}
}
