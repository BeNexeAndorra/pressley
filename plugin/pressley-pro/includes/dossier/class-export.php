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
	public const SIGNED_ACTION = 'pressley_pro_export_signed';
	public const VERIFY_ACTION = 'pressley_pro_verify';
	public const KEY_OPTION    = 'pressley_pro_signing_key';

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
		add_action( 'admin_post_' . self::SIGNED_ACTION, array( __CLASS__, 'download_signed' ) );
		add_action( 'admin_post_' . self::VERIFY_ACTION, array( __CLASS__, 'verify_upload' ) );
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
		$redact = Features::enabled( 'export_redaction' ) && Settings::get( 'export_redact' );
		foreach ( self::rows( $start, $end ) as $row ) {
			$line = self::csv_line( $row );
			if ( $redact ) {
				$line = array_map( array( \Pressley\Pro\Privacy\Masking::class, 'mask' ), $line );
			}
			fputcsv( $out, array_map( array( __CLASS__, 'cell' ), $line ), ',', '"', '\\' );
		}
		fclose( $out ); // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_fclose -- streaming a download.
		exit;
	}

	/**
	 * Streams a signed JSON export: every entry carries the hash of the one
	 * before it, and the last hash is signed with this site's Ed25519 key. Any
	 * edit, deletion or reordering breaks the chain or the signature.
	 */
	public static function download_signed(): void {
		self::check_request( self::SIGNED_ACTION, 'signed_export' );
		$from  = self::date_param( 'from', wp_date( 'Y-m-01' ) );
		$to    = self::date_param( 'to', wp_date( 'Y-m-d' ) );
		$zone  = wp_timezone();
		$start = ( new \DateTimeImmutable( $from . ' 00:00:00', $zone ) )->getTimestamp();
		$end   = ( new \DateTimeImmutable( $to . ' 00:00:00', $zone ) )->modify( '+1 day' )->getTimestamp();
		$head  = self::csv_header();
		$prev  = '';
		$items = array();
		foreach ( self::rows( $start, $end ) as $row ) {
			$entry         = array_combine( $head, self::csv_line( $row ) );
			$entry['prev'] = $prev;
			$prev          = hash( 'sha256', $prev . wp_json_encode( $entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) );
			$entry['hash'] = $prev;
			$items[]       = $entry;
		}
		$keys                   = self::keys();
		$document               = array(
			'format'    => 'pressley-dossier-1',
			'site'      => home_url( '/' ),
			'from'      => $from,
			'to'        => $to,
			'generated' => gmdate( 'c' ),
			'entries'   => $items,
			'last_hash' => $prev,
			'algorithm' => 'Ed25519 over "site|from|to|generated|last_hash"',
		);
		$document['public_key'] = base64_encode( $keys['public'] ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- key encoding.
		$document['signature']  = base64_encode( sodium_crypto_sign_detached( self::signed_message( $document ), $keys['secret'] ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- signature encoding.

		nocache_headers();
		header( 'Content-Type: application/json; charset=utf-8' );
		header( 'Content-Disposition: attachment; filename="pressley-dossier-' . $from . '-' . $to . '.signed.json"' );
		echo wp_json_encode( $document, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ); // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- JSON download.
		exit;
	}

	/**
	 * Checks a signed export: chain, signature, and whether this site signed it.
	 *
	 * @param array<string,mixed> $document Decoded export.
	 * @return array{valid:bool,ours:bool,entries:int,message:string}
	 */
	public static function verify( array $document ): array {
		$fail = static function ( string $message ): array {
			return array(
				'valid'   => false,
				'ours'    => false,
				'entries' => 0,
				'message' => $message,
			);
		};
		if ( 'pressley-dossier-1' !== ( $document['format'] ?? '' ) || ! is_array( $document['entries'] ?? null ) ) {
			return $fail( __( 'This is not a signed Pressley export.', 'pressley-pro' ) );
		}
		$prev = '';
		foreach ( $document['entries'] as $index => $entry ) {
			$hash = (string) ( $entry['hash'] ?? '' );
			unset( $entry['hash'] );
			if ( ( $entry['prev'] ?? null ) !== $prev || hash( 'sha256', $prev . wp_json_encode( $entry, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) ) !== $hash ) {
				/* translators: %d: line number. */
				return $fail( sprintf( __( 'Entry %d was changed, removed or moved after the export was made.', 'pressley-pro' ), (int) $index + 1 ) );
			}
			$prev = $hash;
		}
		$public    = base64_decode( (string) ( $document['public_key'] ?? '' ), true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- key encoding.
		$signature = base64_decode( (string) ( $document['signature'] ?? '' ), true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- signature encoding.
		if ( ( $document['last_hash'] ?? '' ) !== $prev || ! $public || ! $signature || SODIUM_CRYPTO_SIGN_PUBLICKEYBYTES !== strlen( $public ) || SODIUM_CRYPTO_SIGN_BYTES !== strlen( $signature ) || ! sodium_crypto_sign_verify_detached( $signature, self::signed_message( $document ), $public ) ) {
			return $fail( __( 'The signature does not match: the file was changed after it was signed.', 'pressley-pro' ) );
		}
		$ours = hash_equals( self::keys()['public'], $public );
		return array(
			'valid'   => true,
			'ours'    => $ours,
			'entries' => count( $document['entries'] ),
			'message' => $ours ? __( 'Intact, and signed by this site.', 'pressley-pro' ) : __( 'Intact, but signed by another site or an earlier key.', 'pressley-pro' ),
		);
	}

	/**
	 * Admin form: upload an export to check it.
	 */
	public static function verify_upload(): void {
		self::check_request( self::VERIFY_ACTION, 'signed_export' );
		$file   = isset( $_FILES['export']['tmp_name'] ) ? sanitize_text_field( (string) $_FILES['export']['tmp_name'] ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- nonce checked in check_request().
		$data   = ( '' !== $file && is_uploaded_file( $file ) ) ? json_decode( (string) file_get_contents( $file ), true ) : null; // phpcs:ignore WordPress.WP.AlternativeFunctions.file_get_contents_file_get_contents -- reading an uploaded file.
		$result = is_array( $data ) ? self::verify( $data ) : array( 'message' => __( 'This is not a signed Pressley export.', 'pressley-pro' ) );
		set_transient( 'pressley_pro_verify_' . get_current_user_id(), $result, 5 * MINUTE_IN_SECONDS );
		wp_safe_redirect( admin_url( 'admin.php?page=pressley-pro&verified=1' ) );
		exit;
	}

	/**
	 * This site's signing keys, created on first use.
	 *
	 * @return array{public:string,secret:string}
	 */
	public static function keys(): array {
		$stored = get_option( self::KEY_OPTION );
		if ( is_array( $stored ) && ! empty( $stored['public'] ) && ! empty( $stored['secret'] ) ) {
			return array(
				'public' => (string) base64_decode( $stored['public'] ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- key storage.
				'secret' => (string) base64_decode( $stored['secret'] ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- key storage.
			);
		}
		$pair = sodium_crypto_sign_keypair();
		$keys = array(
			'public' => sodium_crypto_sign_publickey( $pair ),
			'secret' => sodium_crypto_sign_secretkey( $pair ),
		);
		update_option(
			self::KEY_OPTION,
			array(
				'public' => base64_encode( $keys['public'] ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- key storage.
				'secret' => base64_encode( $keys['secret'] ), // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- key storage.
			),
			false
		);
		return $keys;
	}

	/**
	 * What the signature covers.
	 *
	 * @param array<string,mixed> $document Export.
	 */
	private static function signed_message( array $document ): string {
		return implode( '|', array( (string) $document['site'], (string) $document['from'], (string) $document['to'], (string) $document['generated'], (string) $document['last_hash'] ) );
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
			wp_die( esc_html__( 'This needs an active BeNexe Pressley Pro licence.', 'pressley-pro' ), 403 );
		}
	}
}
