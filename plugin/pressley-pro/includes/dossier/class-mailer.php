<?php
/**
 * The monthly report, e-mailed to the client.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Dossier;

use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * On the first days of each month, the previous month's client report is
 * e-mailed to the address in the settings, in the report's language. Once a
 * month, and only once.
 */
final class Mailer {

	public const SENT_OPTION = 'pressley_pro_report_sent';

	/**
	 * Registers the daily check.
	 */
	public static function register(): void {
		add_action( 'pressley_daily', array( __CLASS__, 'maybe_send' ), 40 );
	}

	/**
	 * Sends last month's report if it has not been sent yet.
	 *
	 * @param bool $force Send even if already sent (for "send now").
	 */
	public static function maybe_send( bool $force = false ): bool {
		$to = (string) Settings::get( 'report_email' );
		if ( '' === $to || ! Features::enabled( 'report_email' ) ) {
			return false;
		}
		$month = wp_date( 'Y-m', strtotime( 'first day of last month', time() ) );
		if ( ! $force && get_option( self::SENT_OPTION ) === $month ) {
			return false;
		}
		$locale   = Settings::report_locale();
		$switched = switch_to_locale( $locale );
		if ( ! $switched && 'en_US' !== $locale ) {
			unload_textdomain( 'pressley-pro' );
			load_textdomain( 'pressley-pro', PRESSLEY_PRO_DIR . 'languages/pressley-pro-' . $locale . '.mo', $locale );
		}
		[ $start, $end ] = Export::month_bounds( $month );
		ob_start();
		Report::render( Export::rows( $start, $end ), $start, $locale, false );
		$html = (string) ob_get_clean();
		preg_match( '/<title>(.*?)<\/title>/s', $html, $title );
		$sent = wp_mail( $to, html_entity_decode( $title[1] ?? get_bloginfo( 'name' ) ), $html, array( 'Content-Type: text/html; charset=UTF-8' ) );
		if ( $switched ) {
			restore_previous_locale();
		}
		if ( $sent ) {
			update_option( self::SENT_OPTION, $month, false );
		}
		return (bool) $sent;
	}
}
