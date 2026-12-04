<?php
/**
 * Dossier export and the monthly client report.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Dossier;

use Pressley\Installer;
use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * CSV export of the dossier for a period, and a printable monthly report for
 * the client. Both read Pressley's change log directly; nothing leaves the
 * site.
 */
final class Export {

	public const CSV_ACTION    = 'pressley_pro_export_csv';
	public const REPORT_ACTION = 'pressley_pro_report';

	/**
	 * Statuses that belong in the record.
	 */
	private const STATUSES = array( 'applied', 'undone', 'pending', 'rejected', 'expired' );

	/**
	 * Registers the admin-post handlers.
	 */
	public static function register(): void {
		add_action( 'admin_post_' . self::CSV_ACTION, array( __CLASS__, 'download_csv' ) );
		add_action( 'admin_post_' . self::REPORT_ACTION, array( __CLASS__, 'render_report' ) );
	}

	/**
	 * Changes logged in a period, oldest first.
	 *
	 * @param int $from Start, Unix timestamp (inclusive).
	 * @param int $to   End, Unix timestamp (exclusive).
	 * @return array<int,array<string,mixed>>
	 */
	public static function rows( int $from, int $to ): array {
		global $wpdb;
		$table        = Installer::tables()['changes'];
		$placeholders = implode( ',', array_fill( 0, count( self::STATUSES ), '%s' ) );
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQLPlaceholders.UnfinishedPrepare, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- Pressley's own table; placeholders built from a fixed list.
		$rows = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM {$table} WHERE status IN ({$placeholders}) AND created_gmt >= %s AND created_gmt < %s ORDER BY created_gmt ASC, id ASC LIMIT 20000",
				array_merge( self::STATUSES, array( gmdate( 'Y-m-d H:i:s', $from ), gmdate( 'Y-m-d H:i:s', $to ) ) )
			),
			ARRAY_A
		);
		// phpcs:enable
		$out = array();
		foreach ( (array) $rows as $row ) {
			$meta        = json_decode( (string) $row['meta'], true );
			$row['meta'] = is_array( $meta ) ? $meta : array();
			$row['id']   = (int) $row['id'];
			$out[]       = $row;
		}
		return $out;
	}

	/**
	 * Start and end of a month ("YYYY-MM") in the site's time zone, as Unix timestamps.
	 *
	 * @param string $month Month.
	 * @return array{0:int,1:int}
	 */
	public static function month_bounds( string $month ): array {
		if ( ! preg_match( '/^\d{4}-(0[1-9]|1[0-2])$/', $month ) ) {
			$month = wp_date( 'Y-m' );
		}
		$start = new \DateTimeImmutable( $month . '-01 00:00:00', wp_timezone() );
		return array( $start->getTimestamp(), $start->modify( '+1 month' )->getTimestamp() );
	}

	/**
	 * Streams the CSV for a period.
	 */
	public static function download_csv(): void {
		self::check_request( self::CSV_ACTION, 'export' );
		$from  = self::date_param( 'from', wp_date( 'Y-m-01' ) );
		$to    = self::date_param( 'to', wp_date( 'Y-m-d' ) );
		$zone  = wp_timezone();
		$start = ( new \DateTimeImmutable( $from . ' 00:00:00', $zone ) )->getTimestamp();
		$end   = ( new \DateTimeImmutable( $to . ' 00:00:00', $zone ) )->modify( '+1 day' )->getTimestamp();

		nocache_headers();
		header( 'Content-Type: text/csv; charset=utf-8' );
		header( 'Content-Disposition: attachment; filename="pressley-dossier-' . $from . '-' . $to . '.csv"' );
		$out = fopen( 'php://output', 'w' );
		if ( false === $out ) {
			exit;
		}
		fwrite( $out, "\xEF\xBB\xBF" ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fwrite -- streaming a download. BOM so spreadsheet apps read UTF-8.
		fputcsv( $out, self::csv_header(), ',', '"', '\\' );
		foreach ( self::rows( $start, $end ) as $row ) {
			fputcsv( $out, array_map( array( __CLASS__, 'cell' ), self::csv_line( $row ) ), ',', '"', '\\' );
		}
		fclose( $out ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- streaming a download.
		exit;
	}

	/**
	 * Column names. Kept in English so the file reads the same in any tool.
	 *
	 * @return string[]
	 */
	private static function csv_header(): array {
		return array( 'change_id', 'date', 'status', 'summary', 'item_type', 'item_id', 'item_title', 'area', 'tool', 'actor', 'client', 'model', 'channel', 'requested_by', 'kind', 'review', 'reviewer', 'reviewer_role', 'reviewed_at', 'first_reviewer', 'after_approval_of', 'edited_by_ai_after_approval', 'undone_at', 'before', 'after' );
	}

	/**
	 * One CSV line.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return array<int,string>
	 */
	private static function csv_line( array $row ): array {
		$dossier  = Dossier::of( $row );
		$approval = (array) ( $row['meta']['approval'] ?? array() );
		$reviewer = (array) ( $dossier['reviewer'] ?? array() );
		return array(
			(string) $row['id'],
			self::local_time( (string) $row['created_gmt'], 'c' ),
			(string) $row['status'],
			(string) $row['summary'],
			(string) $row['object_type'],
			(string) $row['object_id'],
			(string) $row['object_title'],
			(string) $row['area'],
			(string) $row['tool'],
			(string) ( $dossier['actor'] ?? '' ),
			(string) $row['origin'],
			(string) ( $dossier['model'] ?? '' ),
			(string) $row['channel'],
			(string) $row['requested_by'],
			(string) ( $dossier['kind'] ?? '' ),
			(string) ( $dossier['review'] ?? self::review_from_core( $approval ) ),
			(string) ( $reviewer['name'] ?? '' ),
			(string) ( $reviewer['role'] ?? '' ),
			! empty( $approval['decided_gmt'] ) ? self::local_time( (string) $approval['decided_gmt'], 'c' ) : '',
			(string) ( $dossier['first_reviewer']['name'] ?? '' ),
			! empty( $dossier['after_approval_of'] ) ? (string) $dossier['after_approval_of'] : '',
			implode( ' ', array_map( 'strval', (array) ( $dossier['reedited_by'] ?? array() ) ) ),
			! empty( $row['undone_gmt'] ) ? self::local_time( (string) $row['undone_gmt'], 'c' ) : '',
			(string) $row['before_text'],
			(string) $row['after_text'],
		);
	}

	/**
	 * Review state for a change logged before the Pro plan, from Pressley's own data.
	 *
	 * @param array<string,mixed> $approval Approval meta.
	 */
	private static function review_from_core( array $approval ): string {
		$state = (string) ( $approval['state'] ?? '' );
		return in_array( $state, array( 'approved', 'rejected' ), true ) ? $state : '';
	}

	/**
	 * Neutralizes cells a spreadsheet would run as a formula.
	 *
	 * @param string $value Cell.
	 */
	private static function cell( string $value ): string {
		return ( '' !== $value && in_array( $value[0], array( '=', '+', '-', '@', "\t", "\r" ), true ) ) ? "'" . $value : $value;
	}

	/**
	 * Renders the printable monthly report.
	 */
	public static function render_report(): void {
		self::check_request( self::REPORT_ACTION, 'client_report' );
		$month  = isset( $_GET['month'] ) ? sanitize_text_field( wp_unslash( $_GET['month'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- nonce checked in check_request().
		$lang   = isset( $_GET['lang'] ) ? sanitize_text_field( wp_unslash( $_GET['lang'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- nonce checked in check_request().
		$locale = in_array( $lang, Settings::REPORT_LOCALES, true ) ? $lang : Settings::report_locale();

		$switched        = self::use_locale( $locale );
		[ $start, $end ] = self::month_bounds( $month );
		$rows            = self::rows( $start, $end );
		Report::render( $rows, $start, $locale );
		if ( $switched ) {
			restore_previous_locale();
		}
		exit;
	}

	/**
	 * Writes the rest of the request in a language. WordPress can only
	 * switch to languages installed on the site; for any other one the
	 * add-on's own translations are loaded directly, which covers every word
	 * the report prints.
	 *
	 * @param string $locale Locale.
	 * @return bool Whether WordPress switched locale (and must restore it).
	 */
	private static function use_locale( string $locale ): bool {
		if ( determine_locale() === $locale ) {
			return false;
		}
		if ( in_array( $locale, get_available_languages(), true ) && switch_to_locale( $locale ) ) {
			return true;
		}
		unload_textdomain( 'pressley-pro' );
		if ( 'en_US' !== $locale ) {
			load_textdomain( 'pressley-pro', PRESSLEY_PRO_DIR . 'languages/pressley-pro-' . $locale . '.mo', $locale );
		}
		return false;
	}

	/**
	 * Local date and time of a GMT database value.
	 *
	 * @param string $gmt    "Y-m-d H:i:s" in GMT.
	 * @param string $format Date format.
	 */
	public static function local_time( string $gmt, string $format ): string {
		$time = strtotime( $gmt . ' UTC' );
		return $time ? (string) wp_date( $format, $time ) : '';
	}

	/**
	 * A "Y-m-d" request parameter, or a default.
	 *
	 * @param string $key      Parameter.
	 * @param string $fallback Default.
	 */
	private static function date_param( string $key, string $fallback ): string {
		$value = isset( $_GET[ $key ] ) ? sanitize_text_field( wp_unslash( $_GET[ $key ] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- nonce checked in check_request().
		return preg_match( '/^\d{4}-\d{2}-\d{2}$/', $value ) ? $value : $fallback;
	}

	/**
	 * Stops unless an administrator asked, with a valid nonce, for a feature
	 * that is readable.
	 *
	 * @param string $action  Nonce action.
	 * @param string $feature Feature key.
	 */
	private static function check_request( string $action, string $feature ): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'pressley-pro' ), 403 );
		}
		check_admin_referer( $action );
		if ( ! Features::readable( $feature ) ) {
			wp_die( esc_html__( 'This needs an active Pressley Pro licence.', 'pressley-pro' ), 403 );
		}
	}
}
