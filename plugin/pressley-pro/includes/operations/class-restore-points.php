<?php
/**
 * Named restore points.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Operations;

use Pressley\Changes;
use Pressley\Installer;
use Pressley\Pro\Features;

defined( 'ABSPATH' ) || exit;

/**
 * A restore point ("before the summer menu") marks a moment in the change
 * log. Going back to it undoes every live change made after it, newest
 * first, with Pressley's own Undo — so each undo is checked and logged like
 * any other, and changes that cannot be undone are listed, not skipped
 * silently.
 */
final class Restore_Points {

	public const OPTION        = 'pressley_pro_restore_points';
	public const CREATE_ACTION = 'pressley_pro_point_create';
	public const ROLLBACK      = 'pressley_pro_point_rollback';

	/**
	 * Registers the admin handlers.
	 */
	public static function register(): void {
		add_action( 'admin_post_' . self::CREATE_ACTION, array( __CLASS__, 'handle_create' ) );
		add_action( 'admin_post_' . self::ROLLBACK, array( __CLASS__, 'handle_rollback' ) );
	}

	/**
	 * Stored points, newest first.
	 *
	 * @return array<int,array{id:string,name:string,last_change:int,gmt:string,user:string}>
	 */
	public static function all(): array {
		$stored = get_option( self::OPTION, array() );
		return is_array( $stored ) ? array_values( $stored ) : array();
	}

	/**
	 * Creates a point at the current end of the change log.
	 *
	 * @param string $name Name.
	 */
	public static function create( string $name ): void {
		global $wpdb;
		$table  = Installer::tables()['changes'];
		$last   = (int) $wpdb->get_var( "SELECT MAX(id) FROM {$table}" ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Pressley's own table.
		$points = self::all();
		array_unshift(
			$points,
			array(
				'id'          => strtolower( wp_generate_password( 10, false ) ),
				'name'        => '' !== $name ? $name : wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ) ),
				'last_change' => $last,
				'gmt'         => gmdate( 'Y-m-d H:i:s' ),
				'user'        => wp_get_current_user()->display_name,
			)
		);
		update_option( self::OPTION, array_slice( $points, 0, 50 ), false );
	}

	/**
	 * Live changes made after a point, newest first.
	 *
	 * @param array<string,mixed> $point Point.
	 * @return array<int,array<string,mixed>>
	 */
	public static function changes_after( array $point ): array {
		global $wpdb;
		$table = Installer::tables()['changes'];
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- Pressley's own table.
		$ids = $wpdb->get_col( $wpdb->prepare( "SELECT id FROM {$table} WHERE id > %d AND status = 'applied' ORDER BY id DESC LIMIT 500", (int) $point['last_change'] ) );
		return array_values( array_filter( array_map( array( Changes::class, 'get' ), array_map( 'intval', (array) $ids ) ) ) );
	}

	/**
	 * Undoes every live change made after a point.
	 *
	 * @param string $id Point ID.
	 * @return array{undone:int,failed:array<int,string>}
	 */
	public static function rollback( string $id ): array {
		$out = array(
			'undone' => 0,
			'failed' => array(),
		);
		foreach ( self::all() as $point ) {
			if ( strtolower( $point['id'] ) !== strtolower( $id ) ) {
				continue;
			}
			foreach ( self::changes_after( $point ) as $row ) {
				$result = Changes::undo( (int) $row['id'] );
				if ( is_wp_error( $result ) ) {
					$out['failed'][] = sprintf( '#%d %s: %s', $row['id'], $row['summary'], $result->get_error_message() );
				} else {
					++$out['undone'];
				}
			}
		}
		return $out;
	}

	/**
	 * Admin form: create a point.
	 */
	public static function handle_create(): void {
		self::check( self::CREATE_ACTION );
		self::create( isset( $_POST['name'] ) ? mb_substr( sanitize_text_field( wp_unslash( $_POST['name'] ) ), 0, 80 ) : '' ); // phpcs:ignore WordPress.Security.NonceVerification.Missing -- checked in check().
		wp_safe_redirect( admin_url( 'admin.php?page=pressley-pro&tab=points&created=1' ) );
		exit;
	}

	/**
	 * Admin form: go back to a point.
	 */
	public static function handle_rollback(): void {
		self::check( self::ROLLBACK );
		$id     = isset( $_POST['point'] ) ? sanitize_key( wp_unslash( $_POST['point'] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- checked in check().
		$result = self::rollback( $id );
		set_transient( 'pressley_pro_rollback_' . get_current_user_id(), $result, 10 * MINUTE_IN_SECONDS );
		wp_safe_redirect( admin_url( 'admin.php?page=pressley-pro&tab=points&rolled=1' ) );
		exit;
	}

	/**
	 * Capability, nonce and plan.
	 *
	 * @param string $action Nonce action.
	 */
	private static function check( string $action ): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'pressley-pro' ), 403 );
		}
		check_admin_referer( $action );
		if ( ! Features::enabled( 'restore_points' ) ) {
			wp_die( esc_html__( 'This needs an active BeNexe Pressley Pro licence.', 'pressley-pro' ), 403 );
		}
	}
}
