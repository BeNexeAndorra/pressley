<?php
/**
 * Approve now, go live later.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Operations;

use Pressley\Changes;
use Pressley\Pro\Features;

defined( 'ABSPATH' ) || exit;

/**
 * A waiting change can be approved for a date and time ("the new prices from
 * 1 January"). Until then it stays waiting and the site shows the old
 * version; at the time, it is approved on behalf of the person who scheduled
 * it, with Pressley's own approval, so it is checked and logged as usual.
 */
final class Schedule {

	public const OPTION = 'pressley_pro_schedule';
	public const EVENT  = 'pressley_pro_schedule_run';
	public const ACTION = 'pressley_pro_schedule';

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_filter( 'cron_schedules', array( __CLASS__, 'interval' ) ); // phpcs:ignore WordPress.WP.CronInterval.ChangeDetected -- five minutes is the point.
		add_action( self::EVENT, array( __CLASS__, 'run' ) );
		add_action( 'admin_post_' . self::ACTION, array( __CLASS__, 'handle' ) );
		add_action( 'init', array( __CLASS__, 'ensure_event' ) );
	}

	/**
	 * Adds a five-minute interval.
	 *
	 * @param array<string,mixed> $schedules Schedules.
	 * @return array<string,mixed>
	 */
	public static function interval( $schedules ): array {
		$schedules                      = (array) $schedules;
		$schedules['pressley_pro_5min'] = array(
			'interval' => 5 * MINUTE_IN_SECONDS,
			'display'  => 'Every five minutes (BeNexe Pressley Pro)',
		);
		return $schedules;
	}

	/**
	 * Keeps the event scheduled while something is waiting.
	 */
	public static function ensure_event(): void {
		$has  = (bool) self::all();
		$next = wp_next_scheduled( self::EVENT );
		if ( $has && ! $next ) {
			wp_schedule_event( time(), 'pressley_pro_5min', self::EVENT );
		} elseif ( ! $has && $next ) {
			wp_unschedule_event( $next, self::EVENT );
		}
	}

	/**
	 * Scheduled approvals: change ID => { at, user }.
	 *
	 * @return array<int,array{at:int,user:int}>
	 */
	public static function all(): array {
		$stored = get_option( self::OPTION, array() );
		return is_array( $stored ) ? $stored : array();
	}

	/**
	 * Schedules (or, with $at = 0, cancels) the approval of a waiting change.
	 *
	 * @param int $id Change ID.
	 * @param int $at Unix timestamp; 0 cancels.
	 */
	public static function set( int $id, int $at ): void {
		$all = self::all();
		if ( $at > 0 ) {
			$all[ $id ] = array(
				'at'   => $at,
				'user' => get_current_user_id(),
			);
		} else {
			unset( $all[ $id ] );
		}
		update_option( self::OPTION, $all, false );
		self::ensure_event();
	}

	/**
	 * Approves what is due.
	 */
	public static function run(): void {
		$all     = self::all();
		$current = get_current_user_id();
		foreach ( $all as $id => $item ) {
			if ( (int) $item['at'] > time() ) {
				continue;
			}
			unset( $all[ $id ] );
			$row = Changes::get( (int) $id );
			if ( ! $row || 'pending' !== $row['status'] || ! Features::readable( 'scheduled_approval' ) ) {
				continue;
			}
			wp_set_current_user( (int) $item['user'] );
			$result = Changes::approve( (int) $id );
			if ( is_wp_error( $result ) ) {
				wp_mail(
					(string) get_option( 'admin_email' ),
					/* translators: %s: site name. */
					sprintf( __( '[%s] A scheduled change could not go live', 'pressley-pro' ), get_bloginfo( 'name' ) ),
					$row['summary'] . "\n\n" . $result->get_error_message() . "\n\n" . admin_url( 'admin.php?page=pressley-changes' )
				);
			}
		}
		wp_set_current_user( $current );
		update_option( self::OPTION, $all, false );
		self::ensure_event();
	}

	/**
	 * Admin form: schedule or cancel.
	 */
	public static function handle(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'pressley-pro' ), 403 );
		}
		check_admin_referer( self::ACTION );
		if ( ! Features::enabled( 'scheduled_approval' ) ) {
			wp_die( esc_html__( 'This needs an active BeNexe Pressley Pro licence.', 'pressley-pro' ), 403 );
		}
		$id   = isset( $_POST['change'] ) ? absint( $_POST['change'] ) : 0;
		$when = isset( $_POST['at'] ) ? sanitize_text_field( wp_unslash( $_POST['at'] ) ) : '';
		$at   = 0;
		if ( '' !== $when ) {
			$date = date_create_immutable( $when, wp_timezone() );
			$at   = $date ? $date->getTimestamp() : 0;
		}
		self::set( $id, $at );
		wp_safe_redirect( admin_url( 'admin.php?page=pressley-pro&tab=points&updated=1' ) );
		exit;
	}
}
