<?php
/**
 * What each connection may do, when, and how often.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Policy;

use Pressley\Assistant_User;
use Pressley\Changes;
use Pressley\Pro\Features;
use Pressley\Pro\Settings;
use Pressley\Request_Context;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * The AEPD's guidance on delegating tasks to AI agents (27 October 2026),
 * turned into rules: separate reading from acting, no permanent "allow
 * always", a confirmation for high-impact actions, limits the agent cannot
 * pass, and protection against instructions hidden in visitors' text.
 *
 * Everything here only adds restrictions. It hangs on Pressley's
 * pressley_authorize_tool (refuse), pressley_requires_approval (hold for
 * approval) and pressley_before_approve (stop an approval) filters.
 */
final class Policy {

	/**
	 * Minutes a connection stays "tainted" after reading visitors' text.
	 */
	public const TAINT_MINUTES = 30;

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_filter( 'pressley_authorize_tool', array( __CLASS__, 'authorize' ), 10, 3 );
		add_filter( 'pressley_requires_approval', array( __CLASS__, 'requires_approval' ), 20, 3 );
		add_filter( 'pressley_before_approve', array( __CLASS__, 'before_approve' ), 10, 2 );
		add_action( 'pressley_change_applied', array( __CLASS__, 'count_change' ) );
		add_action( 'pressley_change_proposed', array( __CLASS__, 'count_change' ) );
		add_action( 'pressley_foreign_ability_ran', array( __CLASS__, 'maybe_taint' ), 10, 2 );
	}

	/**
	 * Refuses calls the connection's rules do not allow.
	 *
	 * @param null|WP_Error       $refusal Refusal so far.
	 * @param array<string,mixed> $tool    Tool definition.
	 * @param array<string,mixed> $input   Input.
	 * @return null|WP_Error
	 */
	public static function authorize( $refusal, $tool, $input ) {
		if ( is_wp_error( $refusal ) || ! is_array( $tool ) ) {
			return $refusal;
		}
		$id   = Request_Context::connection();
		$rule = Connections::get( $id );

		if ( Features::enabled( 'expiring_access' ) && $rule['expires'] > 0 && time() >= $rule['expires'] ) {
			return new WP_Error(
				'pressley_pro_expired',
				sprintf(
					/* translators: %s: date and time the access ended. */
					__( 'The site owner gave this connection access until %s, and that time has passed. Nothing was done. Ask the site owner to extend it in BeNexe Pressley → Pro → Policy.', 'pressley-pro' ),
					wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), $rule['expires'] )
				),
				array( 'status' => 403 )
			);
		}
		if ( Features::enabled( 'connection_scopes' ) ) {
			$ip = isset( $_SERVER['REMOTE_ADDR'] ) ? sanitize_text_field( wp_unslash( $_SERVER['REMOTE_ADDR'] ) ) : '';
			if ( ! Connections::ip_allowed( $ip, $rule['ips'] ) ) {
				return new WP_Error(
					'pressley_pro_ip',
					__( 'This connection may only be used from the addresses the site owner listed, and this call came from another one. Nothing was done.', 'pressley-pro' ),
					array( 'status' => 403 )
				);
			}
			if ( $rule['areas'] && ! in_array( (string) ( $tool['area'] ?? '' ), $rule['areas'], true ) ) {
				return new WP_Error(
					'pressley_pro_area',
					__( 'The site owner limited this connection to other parts of the site; this tool is outside them. Nothing was done.', 'pressley-pro' ),
					array( 'status' => 403 )
				);
			}
		}
		if ( empty( $tool['write'] ) ) {
			return $refusal;
		}
		if ( Features::enabled( 'connection_profiles' ) && 'drafts' === $rule['profile'] && self::touches_published( is_array( $input ) ? $input : array(), (string) ( $tool['name'] ?? '' ) ) ) {
			return new WP_Error(
				'pressley_pro_drafts_only',
				__( 'The site owner lets this connection work only on drafts. This would change something already published, so nothing was done. Create a draft copy instead, or ask the site owner.', 'pressley-pro' ),
				array( 'status' => 403 )
			);
		}
		if ( Features::enabled( 'connection_profiles' ) && 'read' === $rule['profile'] ) {
			return new WP_Error(
				'pressley_pro_read_only',
				__( 'The site owner made this connection read-only: it can look at the site but not change it. Nothing was changed. Tell the person what you would change instead.', 'pressley-pro' ),
				array( 'status' => 403 )
			);
		}
		if ( Features::enabled( 'change_budget' ) && $rule['budget'] > 0 && self::count_today( $id ) >= $rule['budget'] ) {
			return new WP_Error(
				'pressley_pro_budget',
				sprintf(
					/* translators: %d: number of changes. */
					__( 'This connection may make %d changes a day and has used them all. Nothing was changed. It can continue tomorrow, or the site owner can raise the limit in BeNexe Pressley → Pro → Policy.', 'pressley-pro' ),
					$rule['budget']
				),
				array( 'status' => 429 )
			);
		}
		return $refusal;
	}

	/**
	 * Holds changes for approval: "review" connections, quiet hours, and
	 * after the assistant read text written by visitors.
	 *
	 * @param bool                $required Whether approval is already required.
	 * @param array<string,mixed> $tool     Tool definition.
	 * @param array<string,mixed> $input    Input.
	 */
	public static function requires_approval( $required, $tool, $input ): bool {
		if ( $required ) {
			return true;
		}
		$id = Request_Context::connection();
		if ( Features::enabled( 'connection_profiles' ) && 'review' === Connections::get( $id )['profile'] ) {
			return true;
		}
		if ( Features::enabled( 'quiet_hours' ) && self::in_quiet_hours() ) {
			return true;
		}
		if ( Features::enabled( 'injection_shield' ) && Settings::get( 'injection_shield' ) && self::is_tainted( $id ) ) {
			return true;
		}
		return false;
	}

	/**
	 * Requires a second, different person to approve changes to key pages.
	 *
	 * @param true|WP_Error       $allowed Whether the approval goes ahead.
	 * @param array<string,mixed> $row     The change.
	 * @return true|WP_Error
	 */
	public static function before_approve( $allowed, $row ) {
		if ( is_wp_error( $allowed ) || ! is_array( $row ) || ! Features::enabled( 'two_person' ) || ! self::needs_two( $row ) ) {
			return $allowed;
		}
		$meta  = is_array( $row['meta'] ?? null ) ? $row['meta'] : array();
		$first = (array) ( $meta['pro_first_approval'] ?? array() );
		$me    = get_current_user_id();
		if ( empty( $first['user'] ) ) {
			$user                       = wp_get_current_user();
			$meta['pro_first_approval'] = array(
				'user' => $me,
				'name' => (string) $user->display_name,
				'gmt'  => gmdate( 'Y-m-d H:i:s' ),
			);
			Changes::update( (int) $row['id'], array( 'meta' => $meta ) );
			return new WP_Error(
				'pressley_pro_second_approval',
				__( 'Your approval is recorded. This page needs a second person to approve the change before it goes live; until then the site keeps showing the earlier version.', 'pressley-pro' ),
				array( 'status' => 409 )
			);
		}
		if ( (int) $first['user'] === $me ) {
			return new WP_Error(
				'pressley_pro_same_person',
				__( 'You already approved this change. A different person must give the second approval.', 'pressley-pro' ),
				array( 'status' => 409 )
			);
		}
		return $allowed;
	}

	/**
	 * Whether a write would touch or produce published content.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @param string              $name  Tool name.
	 */
	private static function touches_published( array $input, string $name ): bool {
		if ( isset( $input['status'] ) && in_array( (string) $input['status'], array( 'publish', 'future' ), true ) ) {
			return true;
		}
		if ( str_contains( $name, 'create' ) || str_contains( $name, 'upload' ) || str_contains( $name, 'translation' ) ) {
			return false; // New items start as drafts unless a status says otherwise.
		}
		foreach ( array( 'id', 'post_id', 'page_id', 'product_id' ) as $key ) {
			if ( ! empty( $input[ $key ] ) && in_array( get_post_status( absint( $input[ $key ] ) ), array( 'publish', 'future', 'private' ), true ) ) {
				return true;
			}
		}
		// Tools that do not name a post (menus, settings, styles) affect the live site.
		return ! array_intersect( array_keys( $input ), array( 'id', 'post_id', 'page_id', 'product_id', 'status' ) );
	}

	/**
	 * Whether a change touches a page that needs two approvals.
	 *
	 * @param array<string,mixed> $row The change.
	 */
	public static function needs_two( array $row ): bool {
		if ( ! in_array( (string) $row['object_type'], array( 'post', 'product' ), true ) ) {
			return false;
		}
		return in_array( (int) $row['object_id'], self::two_person_ids(), true );
	}

	/**
	 * Pages and products that need two approvals.
	 *
	 * @return int[]
	 */
	public static function two_person_ids(): array {
		$ids = array_map( 'intval', (array) Settings::get( 'two_person_ids' ) );
		if ( Settings::get( 'two_person_front' ) ) {
			$ids[] = (int) get_option( 'page_on_front' );
		}
		return array_values( array_filter( array_unique( $ids ) ) );
	}

	/**
	 * Counts a change made by the assistant against its connection's budget.
	 *
	 * @param int $id Change ID.
	 */
	public static function count_change( $id ): void {
		if ( ! Assistant_User::is_current() ) {
			return;
		}
		$key = self::budget_key( Request_Context::connection() );
		set_transient( $key, (int) get_transient( $key ) + 1, DAY_IN_SECONDS + HOUR_IN_SECONDS );
	}

	/**
	 * Changes made today by a connection.
	 *
	 * @param string $id Connection ID.
	 */
	public static function count_today( string $id ): int {
		return (int) get_transient( self::budget_key( $id ) );
	}

	/**
	 * Marks the connection after it read another plugin's data that may
	 * contain visitors' text (comments, reviews, form entries, messages).
	 *
	 * @param string $name   Ability name.
	 * @param mixed  $result Result.
	 */
	public static function maybe_taint( $name, $result ): void {
		if ( is_wp_error( $result ) || ! Assistant_User::is_current() ) {
			return;
		}
		foreach ( array( 'comment', 'review', 'form', 'submission', 'message', 'note', 'entry', 'inbox', 'ticket', 'feedback' ) as $word ) {
			if ( false !== stripos( (string) $name, $word ) ) {
				set_transient( self::taint_key( Request_Context::connection() ), time(), self::TAINT_MINUTES * MINUTE_IN_SECONDS );
				return;
			}
		}
	}

	/**
	 * Whether a connection read visitors' text in the last TAINT_MINUTES.
	 *
	 * @param string $id Connection ID.
	 */
	public static function is_tainted( string $id ): bool {
		return (bool) get_transient( self::taint_key( $id ) );
	}

	/**
	 * Whether quiet hours apply now (site time zone; overnight ranges work).
	 */
	public static function in_quiet_hours(): bool {
		$from = (string) Settings::get( 'quiet_from' );
		$to   = (string) Settings::get( 'quiet_to' );
		if ( '' === $from || '' === $to || $from === $to ) {
			return false;
		}
		$now = wp_date( 'H:i' );
		return $from < $to ? ( $now >= $from && $now < $to ) : ( $now >= $from || $now < $to );
	}

	/**
	 * Transient key of a connection's daily counter.
	 *
	 * @param string $id Connection ID.
	 */
	private static function budget_key( string $id ): string {
		return 'pressley_pro_budget_' . md5( $id . '|' . wp_date( 'Y-m-d' ) );
	}

	/**
	 * Transient key of a connection's taint.
	 *
	 * @param string $id Connection ID.
	 */
	private static function taint_key( string $id ): string {
		return 'pressley_pro_taint_' . md5( $id );
	}
}
