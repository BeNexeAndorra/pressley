<?php
/**
 * Opening hours as the single source of truth.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Jobs;

use Pressley\Pro\Features;

defined( 'ABSPATH' ) || exit;

/**
 * The business's hours are stored once and shown everywhere with shortcodes
 * ([pressley_hours], [pressley_open_now], [pressley_hours_notice]) and in the
 * page's structured data, so a holiday closing updates the footer, the
 * contact page, the banner and Google's view at the same time — and the
 * notice disappears by itself when the exception ends.
 */
final class Hours {

	public const OPTION = 'pressley_pro_hours';
	public const DAYS   = array( 'mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun' );

	/**
	 * Registers shortcodes and structured data.
	 */
	public static function register(): void {
		add_shortcode( 'pressley_hours', array( __CLASS__, 'table' ) );
		add_shortcode( 'pressley_open_now', array( __CLASS__, 'open_now' ) );
		add_shortcode( 'pressley_hours_notice', array( __CLASS__, 'notice' ) );
		add_action( 'wp_head', array( __CLASS__, 'structured_data' ), 30 );
	}

	/**
	 * Stored hours.
	 *
	 * @return array{weekly:array<string,array<int,array{0:string,1:string}>>,exceptions:array<int,array{from:string,to:string,closed:bool,hours:array<int,array{0:string,1:string}>,note:string}>,schema:bool}
	 */
	public static function get(): array {
		$stored = get_option( self::OPTION, array() );
		return self::sanitize( is_array( $stored ) ? $stored : array() );
	}

	/**
	 * Sanitizes hours.
	 *
	 * @param array<string,mixed> $raw Raw value.
	 * @return array<string,mixed>
	 */
	public static function sanitize( array $raw ): array {
		$weekly = array();
		foreach ( self::DAYS as $day ) {
			$weekly[ $day ] = self::ranges( (array) ( $raw['weekly'][ $day ] ?? array() ) );
		}
		$exceptions = array();
		foreach ( array_slice( (array) ( $raw['exceptions'] ?? array() ), 0, 50 ) as $exception ) {
			$from = (string) ( $exception['from'] ?? '' );
			$to   = (string) ( $exception['to'] ?? $from );
			if ( ! self::is_date( $from ) || ! self::is_date( $to ) || $to < $from ) {
				continue;
			}
			$exceptions[] = array(
				'from'   => $from,
				'to'     => $to,
				'closed' => ! empty( $exception['closed'] ),
				'hours'  => self::ranges( (array) ( $exception['hours'] ?? array() ) ),
				'note'   => mb_substr( sanitize_text_field( (string) ( $exception['note'] ?? '' ) ), 0, 200 ),
			);
		}
		return array(
			'weekly'     => $weekly,
			'exceptions' => $exceptions,
			'schema'     => ! array_key_exists( 'schema', $raw ) || ! empty( $raw['schema'] ),
		);
	}

	/**
	 * Sanitizes a list of [ "09:00", "13:30" ] ranges.
	 *
	 * @param array<int,mixed> $raw Ranges.
	 * @return array<int,array{0:string,1:string}>
	 */
	private static function ranges( array $raw ): array {
		$out = array();
		foreach ( array_slice( $raw, 0, 4 ) as $range ) {
			$range = array_values( (array) $range );
			$open  = (string) ( $range[0] ?? '' );
			$close = (string) ( $range[1] ?? '' );
			if ( preg_match( '/^([01]\d|2[0-3]):[0-5]\d$/', $open ) && preg_match( '/^([01]\d|2[0-4]):[0-5]\d$/', $close ) ) {
				$out[] = array( $open, $close );
			}
		}
		return $out;
	}

	/**
	 * Whether a string is a Y-m-d date.
	 *
	 * @param string $value Value.
	 */
	private static function is_date( string $value ): bool {
		return (bool) preg_match( '/^\d{4}-\d{2}-\d{2}$/', $value );
	}

	/**
	 * Hours that apply on a date, taking exceptions into account.
	 *
	 * @param string $date Y-m-d.
	 * @return array{ranges:array<int,array{0:string,1:string}>,note:string}
	 */
	public static function for_date( string $date ): array {
		$hours = self::get();
		foreach ( $hours['exceptions'] as $exception ) {
			if ( $date >= $exception['from'] && $date <= $exception['to'] ) {
				return array(
					'ranges' => $exception['closed'] ? array() : $exception['hours'],
					'note'   => $exception['note'],
				);
			}
		}
		$day = self::DAYS[ (int) wp_date( 'N', strtotime( $date . ' 12:00:00' ) ) - 1 ];
		return array(
			'ranges' => $hours['weekly'][ $day ],
			'note'   => '',
		);
	}

	/**
	 * Exceptions in force today or later (past ones are kept but no longer shown).
	 *
	 * @return array<int,array<string,mixed>>
	 */
	public static function upcoming_exceptions(): array {
		$today = wp_date( 'Y-m-d' );
		return array_values(
			array_filter(
				self::get()['exceptions'],
				static function ( array $exception ) use ( $today ): bool {
					return $exception['to'] >= $today;
				}
			)
		);
	}

	/**
	 * Translated day name.
	 *
	 * @param string $day Day key.
	 */
	public static function day_name( string $day ): string {
		$names = array(
			'mon' => __( 'Monday', 'pressley-pro' ),
			'tue' => __( 'Tuesday', 'pressley-pro' ),
			'wed' => __( 'Wednesday', 'pressley-pro' ),
			'thu' => __( 'Thursday', 'pressley-pro' ),
			'fri' => __( 'Friday', 'pressley-pro' ),
			'sat' => __( 'Saturday', 'pressley-pro' ),
			'sun' => __( 'Sunday', 'pressley-pro' ),
		);
		return $names[ $day ] ?? $day;
	}

	/**
	 * Ranges as text: "09:00–13:30, 16:00–20:00" or "Closed".
	 *
	 * @param array<int,array{0:string,1:string}> $ranges Ranges.
	 */
	public static function ranges_text( array $ranges ): string {
		if ( ! $ranges ) {
			return __( 'Closed', 'pressley-pro' );
		}
		return implode(
			', ',
			array_map(
				static function ( array $range ): string {
					return $range[0] . '–' . $range[1];
				},
				$ranges
			)
		);
	}

	/**
	 * The whole timetable as text, for the change log.
	 *
	 * @param array<string,mixed> $hours Hours.
	 */
	public static function text( array $hours ): string {
		$lines = array();
		foreach ( self::DAYS as $day ) {
			$lines[] = self::day_name( $day ) . ': ' . self::ranges_text( $hours['weekly'][ $day ] );
		}
		foreach ( $hours['exceptions'] as $exception ) {
			$lines[] = $exception['from'] . ( $exception['to'] !== $exception['from'] ? ' – ' . $exception['to'] : '' ) . ': ' . ( $exception['closed'] ? __( 'Closed', 'pressley-pro' ) : self::ranges_text( $exception['hours'] ) ) . ( '' !== $exception['note'] ? ' (' . $exception['note'] . ')' : '' );
		}
		return implode( "\n", $lines );
	}

	/**
	 * [pressley_hours]: the weekly timetable, with the next exceptions.
	 */
	public static function table(): string {
		$hours = self::get();
		$html  = '<table class="pressley-hours"><tbody>';
		foreach ( self::DAYS as $day ) {
			$html .= '<tr><th scope="row">' . esc_html( self::day_name( $day ) ) . '</th><td>' . esc_html( self::ranges_text( $hours['weekly'][ $day ] ) ) . '</td></tr>';
		}
		$html .= '</tbody></table>';
		foreach ( self::upcoming_exceptions() as $exception ) {
			$when  = wp_date( get_option( 'date_format' ), strtotime( $exception['from'] . ' 12:00:00' ) );
			$when .= $exception['to'] !== $exception['from'] ? ' – ' . wp_date( get_option( 'date_format' ), strtotime( $exception['to'] . ' 12:00:00' ) ) : '';
			$html .= '<p class="pressley-hours__exception">' . esc_html( $when . ': ' . ( $exception['closed'] ? __( 'Closed', 'pressley-pro' ) : self::ranges_text( $exception['hours'] ) ) . ( '' !== $exception['note'] ? ' — ' . $exception['note'] : '' ) ) . '</p>';
		}
		return $html;
	}

	/**
	 * [pressley_open_now]: "Open now · until 20:00" or "Closed now".
	 */
	public static function open_now(): string {
		$now   = wp_date( 'H:i' );
		$today = self::for_date( wp_date( 'Y-m-d' ) );
		foreach ( $today['ranges'] as $range ) {
			if ( $now >= $range[0] && $now < $range[1] ) {
				/* translators: %s: closing time, e.g. 20:00. */
				return '<span class="pressley-open-now is-open">' . esc_html( sprintf( __( 'Open now · until %s', 'pressley-pro' ), $range[1] ) ) . '</span>';
			}
		}
		return '<span class="pressley-open-now is-closed">' . esc_html__( 'Closed now', 'pressley-pro' ) . '</span>';
	}

	/**
	 * [pressley_hours_notice]: the note of the exception in force or coming in
	 * the next 14 days; nothing once it is over.
	 */
	public static function notice(): string {
		$limit = wp_date( 'Y-m-d', time() + 14 * DAY_IN_SECONDS );
		foreach ( self::upcoming_exceptions() as $exception ) {
			if ( $exception['from'] <= $limit && '' !== $exception['note'] ) {
				return '<div class="pressley-hours-notice">' . esc_html( $exception['note'] ) . '</div>';
			}
		}
		return '';
	}

	/**
	 * Opening hours for search engines (openingHoursSpecification), on the front page.
	 */
	public static function structured_data(): void {
		if ( ! is_front_page() ) {
			return;
		}
		$hours = self::get();
		if ( ! $hours['schema'] ) {
			return;
		}
		$map   = array(
			'mon' => 'Monday',
			'tue' => 'Tuesday',
			'wed' => 'Wednesday',
			'thu' => 'Thursday',
			'fri' => 'Friday',
			'sat' => 'Saturday',
			'sun' => 'Sunday',
		);
		$specs = array();
		foreach ( $hours['weekly'] as $day => $ranges ) {
			foreach ( $ranges as $range ) {
				$specs[] = array(
					'@type'     => 'OpeningHoursSpecification',
					'dayOfWeek' => 'https://schema.org/' . $map[ $day ],
					'opens'     => $range[0],
					'closes'    => $range[1],
				);
			}
		}
		foreach ( self::upcoming_exceptions() as $exception ) {
			$ranges = $exception['closed'] ? array( array( '00:00', '00:00' ) ) : $exception['hours'];
			foreach ( $ranges as $range ) {
				$specs[] = array(
					'@type'        => 'OpeningHoursSpecification',
					'validFrom'    => $exception['from'],
					'validThrough' => $exception['to'],
					'opens'        => $range[0],
					'closes'       => $range[1],
				);
			}
		}
		if ( ! $specs ) {
			return;
		}
		$data = array(
			'@context'                  => 'https://schema.org',
			'@type'                     => 'LocalBusiness',
			'name'                      => get_bloginfo( 'name' ),
			'url'                       => home_url( '/' ),
			'openingHoursSpecification' => $specs,
		);
		echo '<script type="application/ld+json">' . wp_json_encode( $data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ) . "</script>\n";
	}
}
