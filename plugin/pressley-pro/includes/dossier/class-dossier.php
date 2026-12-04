<?php
/**
 * The dossier: who approved each AI change, and whether an assistant came back.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Dossier;

use Pressley\Assistant_User;
use Pressley\Changes;
use Pressley\Pro\Features;
use Pressley\Pro\Settings;
use Pressley\Snapshots;
use WP_User;

defined( 'ABSPATH' ) || exit;

/**
 * Adds a "dossier" entry to the meta of every change Pressley logs.
 *
 * Fields:
 *   actor              "assistant" or "person"
 *   client             app that made the call (e.g. "Claude"), as Pressley recorded it
 *   model              model name, when the caller sends X-Pressley-Model
 *   requested_by       person who asked for it, when known
 *   kind               "generated" (the change created the item) or "modified"
 *   review             "approved", "rejected" or "none" (went live without a person's review)
 *   reviewer           user ID, display name and role of whoever approved or rejected it
 *   after_approval_of  ID of an approved change to the same item that this AI change came after
 *   reedited_by        on an approved change: IDs of later AI changes to the same item
 *
 * Guidelines on AI transparency treat human review as void when AI modifies
 * the content again after it was approved; the last two fields record exactly
 * that, and the approval lock prevents it.
 */
final class Dossier {

	/**
	 * Option mapping "type:id" of each item a person approved to the change that approved it.
	 */
	public const APPROVED_OPTION = 'pressley_pro_approved_items';

	/**
	 * Keys of tool input that name the item being changed.
	 */
	private const INPUT_KEYS = array( 'id', 'post_id', 'page_id', 'product_id' );

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_action( 'pressley_change_approved', array( __CLASS__, 'on_approved' ), 5 );
		add_action( 'pressley_change_applied', array( __CLASS__, 'on_recorded' ), 20 );
		add_action( 'pressley_change_proposed', array( __CLASS__, 'on_recorded' ), 20 );
		add_action( 'pressley_change_rejected', array( __CLASS__, 'on_rejected' ), 20, 2 );
		add_action( 'pressley_change_undone', array( __CLASS__, 'on_undone' ), 20 );
		add_filter( 'pressley_retention_days', array( __CLASS__, 'retention' ) );
		add_filter( 'pressley_requires_approval', array( __CLASS__, 'require_reapproval' ), 10, 3 );
	}

	/**
	 * Keeps copies longer with the Pro plan.
	 *
	 * @param int $days Days.
	 */
	public static function retention( $days ): int {
		if ( Features::enabled( 'legal_hold' ) && Settings::get( 'legal_hold' ) ) {
			return 3650; // Legal hold: nothing is pruned until it is lifted.
		}
		return Features::enabled( 'long_retention' ) ? max( (int) $days, Features::RETENTION_DAYS ) : (int) $days;
	}

	/**
	 * Holds the assistant's change for approval when it touches an item a
	 * person already approved.
	 *
	 * @param bool                $required Whether approval is already required.
	 * @param array<string,mixed> $tool     Tool definition.
	 * @param array<string,mixed> $input    Tool input.
	 */
	public static function require_reapproval( $required, $tool, $input ): bool {
		if ( $required || ! Features::enabled( 'approval_lock' ) || ! Settings::get( 'approval_lock' ) || ! is_array( $input ) ) {
			return (bool) $required;
		}
		$approved = self::approved_items();
		foreach ( self::INPUT_KEYS as $key ) {
			$id = isset( $input[ $key ] ) ? absint( $input[ $key ] ) : 0;
			if ( $id && ( isset( $approved[ 'post:' . $id ] ) || isset( $approved[ 'product:' . $id ] ) ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Records who approved a change, and remembers the item as approved.
	 *
	 * @param int $id Change ID.
	 */
	public static function on_approved( $id ): void {
		if ( ! Features::enabled( 'dossier' ) ) {
			return;
		}
		$row = Changes::get( (int) $id );
		if ( ! $row ) {
			return;
		}
		$entry             = array_merge( self::entry( $row ), self::of( $row ) );
		$entry['review']   = 'approved';
		$entry['reviewer'] = self::reviewer( get_current_user_id() );
		if ( ! empty( $row['meta']['pro_first_approval'] ) ) {
			$first                   = (array) $row['meta']['pro_first_approval'];
			$entry['first_reviewer'] = self::reviewer( (int) ( $first['user'] ?? 0 ) );
		}
		self::save( $row, $entry );

		$key = self::item_key( $row );
		if ( '' !== $key ) {
			$approved         = self::approved_items();
			$approved[ $key ] = (int) $id;
			update_option( self::APPROVED_OPTION, $approved, false );
		}
	}

	/**
	 * Records a change as it is logged (live or waiting for approval).
	 *
	 * @param int $id Change ID.
	 */
	public static function on_recorded( $id ): void {
		if ( ! Features::enabled( 'dossier' ) ) {
			return;
		}
		$row = Changes::get( (int) $id );
		if ( ! $row ) {
			return;
		}
		$existing = (array) ( $row['meta']['dossier'] ?? array() );
		if ( ! empty( $existing['review'] ) && 'approved' === $existing['review'] ) {
			return; // Already written by on_approved, for this same change.
		}
		$entry = array_merge( self::entry( $row ), $existing );
		if ( 'pending' !== $row['status'] ) {
			$entry['review'] = 'none';
		}

		$key = self::item_key( $row );
		if ( 'assistant' === $entry['actor'] && '' !== $key ) {
			$approved = self::approved_items();
			$previous = (int) ( $approved[ $key ] ?? 0 );
			if ( $previous && $previous !== (int) $id ) {
				$entry['after_approval_of'] = $previous;
				self::mark_reedited( $previous, (int) $id );
				if ( 'pending' !== $row['status'] ) {
					// Live without a new review: the earlier approval no longer covers this item.
					unset( $approved[ $key ] );
					update_option( self::APPROVED_OPTION, $approved, false );
				}
			}
		}
		self::save( $row, $entry );
	}

	/**
	 * Records who rejected a proposal.
	 *
	 * @param int    $id    Change ID.
	 * @param string $state Final state ("rejected" or "expired").
	 */
	public static function on_rejected( $id, $state = 'rejected' ): void {
		if ( ! Features::enabled( 'dossier' ) || 'rejected' !== $state ) {
			return;
		}
		$row = Changes::get( (int) $id );
		if ( ! $row ) {
			return;
		}
		$entry             = array_merge( self::entry( $row ), (array) ( $row['meta']['dossier'] ?? array() ) );
		$entry['review']   = 'rejected';
		$entry['reviewer'] = self::reviewer( get_current_user_id() );
		self::save( $row, $entry );
	}

	/**
	 * An undone approved change no longer protects its item.
	 *
	 * @param int $id Change ID.
	 */
	public static function on_undone( $id ): void {
		$approved = self::approved_items();
		$key      = array_search( (int) $id, $approved, true );
		if ( false !== $key ) {
			unset( $approved[ $key ] );
			update_option( self::APPROVED_OPTION, $approved, false );
		}
	}

	/**
	 * Items a person approved ("type:id" => change ID).
	 *
	 * @return array<string,int>
	 */
	public static function approved_items(): array {
		$stored = get_option( self::APPROVED_OPTION, array() );
		return is_array( $stored ) ? array_map( 'intval', $stored ) : array();
	}

	/**
	 * The dossier entry of a change, as stored (empty when it was logged
	 * without the Pro plan).
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return array<string,mixed>
	 */
	public static function of( array $row ): array {
		return (array) ( $row['meta']['dossier'] ?? array() );
	}

	/**
	 * Base entry for a change.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return array<string,mixed>
	 */
	private static function entry( array $row ): array {
		$assistant = (int) $row['user_id'] > 0 && Assistant_User::id() === (int) $row['user_id'];
		return array(
			'v'            => 1,
			'actor'        => $assistant ? 'assistant' : 'person',
			'client'       => (string) $row['origin'],
			'model'        => self::model(),
			'requested_by' => (string) $row['requested_by'],
			'kind'         => self::kind( (int) $row['id'] ),
		);
	}

	/**
	 * Model name sent by the caller, if any.
	 */
	private static function model(): string {
		if ( empty( $_SERVER['HTTP_X_PRESSLEY_MODEL'] ) ) {
			return '';
		}
		$model = sanitize_text_field( rawurldecode( wp_unslash( (string) $_SERVER['HTTP_X_PRESSLEY_MODEL'] ) ) ); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- sanitized here.
		return mb_substr( $model, 0, 80 );
	}

	/**
	 * "generated" when the change created what it touched, otherwise "modified".
	 *
	 * @param int $id Change ID.
	 */
	private static function kind( int $id ): string {
		foreach ( Snapshots::for_change( $id, 'before' ) as $snapshot ) {
			if ( ! empty( $snapshot['payload']['created'] ) ) {
				return 'generated';
			}
		}
		return 'modified';
	}

	/**
	 * Name and role of a person, as they are now.
	 *
	 * @param int $user_id User ID.
	 * @return array{id:int,name:string,role:string}
	 */
	private static function reviewer( int $user_id ): array {
		if ( '' !== \Pressley\Pro\Operations\Approval_Links::$deciding ) {
			return array(
				'id'   => $user_id,
				'name' => \Pressley\Pro\Operations\Approval_Links::$deciding,
				'role' => __( 'e-mail link', 'pressley-pro' ),
			);
		}
		$user = get_userdata( $user_id );
		if ( ! $user instanceof WP_User ) {
			return array(
				'id'   => $user_id,
				'name' => '',
				'role' => '',
			);
		}
		$roles = wp_roles();
		$role  = (string) ( $user->roles[0] ?? '' );
		return array(
			'id'   => $user_id,
			'name' => (string) $user->display_name,
			'role' => isset( $roles->role_names[ $role ] ) ? translate_user_role( $roles->role_names[ $role ] ) : $role,
		);
	}

	/**
	 * "type:id" of the item a change touched, or "".
	 *
	 * @param array<string,mixed> $row Change row.
	 */
	private static function item_key( array $row ): string {
		$type = (string) $row['object_type'];
		$id   = (string) $row['object_id'];
		return ( '' !== $type && '' !== $id ) ? $type . ':' . $id : '';
	}

	/**
	 * Notes on an approved change that the assistant changed its item again.
	 *
	 * @param int $approved_id Approved change.
	 * @param int $later_id    Later AI change.
	 */
	private static function mark_reedited( int $approved_id, int $later_id ): void {
		$row = Changes::get( $approved_id );
		if ( ! $row ) {
			return;
		}
		$entry                = self::of( $row );
		$later                = array_map( 'intval', (array) ( $entry['reedited_by'] ?? array() ) );
		$later[]              = $later_id;
		$entry['reedited_by'] = array_values( array_unique( $later ) );
		self::save( $row, $entry );
	}

	/**
	 * Writes the entry into the change's meta, keeping everything else.
	 *
	 * @param array<string,mixed> $row   Change row.
	 * @param array<string,mixed> $entry Dossier entry.
	 */
	private static function save( array $row, array $entry ): void {
		$fresh           = Changes::get( (int) $row['id'] );
		$meta            = is_array( $fresh['meta'] ?? null ) ? $fresh['meta'] : array();
		$meta['dossier'] = $entry;
		Changes::update( (int) $row['id'], array( 'meta' => $meta ) );
	}
}
