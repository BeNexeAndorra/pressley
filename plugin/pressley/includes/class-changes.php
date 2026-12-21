<?php
/**
 * The change log: what changed, when, where — and how to take it back.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Repository for `{prefix}pressley_changes`, plus Undo, Apply again and, when
 * the owner reviews changes first, Approve and Reject.
 *
 * Statuses: "recording" while a tool is running (never listed), "applied",
 * "undone", "pending" (proposed by the assistant, not live, waiting for the
 * owner), "rejected" and "expired" (proposals that never went live).
 */
final class Changes {

	/**
	 * Statuses shown in the change log.
	 */
	public const LISTED = array( 'applied', 'undone', 'pending', 'rejected', 'expired' );

	/**
	 * Expiry date given to the snapshots of a proposal while it waits, so
	 * the daily pruning never removes them before the proposal is decided.
	 */
	private const KEPT_WHILE_PENDING = '9999-12-31 23:59:59';

	/**
	 * Longest value shown whole in the review of a proposal; longer ones are
	 * shown as the places that differ.
	 */
	private const REVIEW_SHORT = 160;

	/**
	 * Whether expired proposals were already cleared in this request.
	 *
	 * @var bool
	 */
	private static bool $expired_checked = false;

	/**
	 * Inserts a change row.
	 *
	 * @param array<string,mixed> $data Column values.
	 * @return int Change ID (0 on failure).
	 */
	public static function insert( array $data ): int {
		global $wpdb;
		$row = array_merge(
			array(
				'created_gmt'  => gmdate( 'Y-m-d H:i:s' ),
				'status'       => 'recording',
				'user_id'      => get_current_user_id(),
				'tool'         => '',
				'area'         => '',
				'summary'      => '',
				'object_type'  => '',
				'object_id'    => '',
				'object_title' => '',
				'before_text'  => '',
				'after_text'   => '',
				'origin'       => Request_Context::client(),
				'channel'      => Request_Context::channel(),
				'requested_by' => Request_Context::requested_by(),
				'request_ref'  => Request_Context::request_ref(),
				'meta'         => '{}',
			),
			self::encode( $data )
		);
		$ok  = $wpdb->insert( Installer::tables()['changes'], $row ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery -- custom table.
		return $ok ? (int) $wpdb->insert_id : 0;
	}

	/**
	 * Updates a change row.
	 *
	 * @param int                 $id   Change ID.
	 * @param array<string,mixed> $data Column values.
	 */
	public static function update( int $id, array $data ): void {
		global $wpdb;
		$wpdb->update( Installer::tables()['changes'], self::encode( $data ), array( 'id' => $id ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- custom table.
	}

	/**
	 * Deletes a change and its snapshots (used when a tool call fails before
	 * changing anything).
	 *
	 * @param int $id Change ID.
	 */
	public static function delete( int $id ): void {
		global $wpdb;
		Snapshots::delete_for_change( $id );
		$wpdb->delete( Installer::tables()['changes'], array( 'id' => $id ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- custom table.
	}

	/**
	 * One change, with its meta decoded.
	 *
	 * @param int $id Change ID.
	 * @return array<string,mixed>|null
	 */
	public static function get( int $id ): ?array {
		global $wpdb;
		$table = Installer::tables()['changes'];
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		$row = $wpdb->get_row( $wpdb->prepare( 'SELECT * FROM %i WHERE id = %d', $table, $id ), ARRAY_A );
		return $row ? self::decode( $row ) : null;
	}

	/**
	 * Lists changes, newest first.
	 *
	 * @param array<string,mixed> $args period (all|today|week), status, search, page, per_page.
	 * @return array{items:array<int,array<string,mixed>>,total:int}
	 */
	public static function query( array $args = array() ): array {
		global $wpdb;
		self::expire_pending();
		$table  = Installer::tables()['changes'];
		$where  = array( "status IN ('applied','undone','pending','rejected','expired')" );
		$params = array();

		$status = (string) ( $args['status'] ?? '' );
		if ( in_array( $status, self::LISTED, true ) ) {
			$where[]  = 'status = %s';
			$params[] = $status;
		}

		$period = (string) ( $args['period'] ?? 'all' );
		if ( 'today' === $period || 'week' === $period ) {
			$now      = current_datetime();
			$start    = 'today' === $period ? $now->setTime( 0, 0 ) : $now->modify( '-6 days' )->setTime( 0, 0 );
			$where[]  = 'created_gmt >= %s';
			$params[] = gmdate( 'Y-m-d H:i:s', $start->getTimestamp() );
		}

		$search = trim( (string) ( $args['search'] ?? '' ) );
		if ( '' !== $search ) {
			$like     = '%' . $wpdb->esc_like( $search ) . '%';
			$where[]  = '(summary LIKE %s OR object_title LIKE %s OR before_text LIKE %s OR after_text LIKE %s)';
			$params[] = $like;
			$params[] = $like;
			$params[] = $like;
			$params[] = $like;
		}

		$per_page = max( 1, min( 100, (int) ( $args['per_page'] ?? 20 ) ) );
		$page     = max( 1, (int) ( $args['page'] ?? 1 ) );
		$sql      = implode( ' AND ', $where );

		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared, WordPress.DB.PreparedSQLPlaceholders.ReplacementsWrongNumber -- custom table; $sql is built from fixed fragments with placeholders only.
		$total     = (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE {$sql}", array_merge( array( $table ), $params ) ) );
		$rows      = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM %i WHERE {$sql} ORDER BY created_gmt DESC, id DESC LIMIT %d OFFSET %d",
				array_merge( array( $table ), $params, array( $per_page, ( $page - 1 ) * $per_page ) )
			),
			ARRAY_A
		);
		// phpcs:enable

		return array(
			'items' => array_map( array( __CLASS__, 'decode' ), (array) $rows ),
			'total' => $total,
		);
	}

	/**
	 * Figures for the Home screen: this calendar month, in the site's time
	 * zone, plus every change still waiting for approval (whenever proposed).
	 *
	 * @return array{applied:int,undone:int,rejected:int,pending:int,last_gmt:string}
	 */
	public static function month_stats(): array {
		global $wpdb;
		self::expire_pending();
		$table = Installer::tables()['changes'];
		$start = gmdate( 'Y-m-d H:i:s', current_datetime()->modify( 'first day of this month' )->setTime( 0, 0 )->getTimestamp() );
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT status, COUNT(*) AS total FROM %i WHERE created_gmt >= %s AND status IN ('applied','undone','rejected') GROUP BY status", $table, $start ), ARRAY_A );
		$last = $wpdb->get_var( $wpdb->prepare( "SELECT MAX(created_gmt) FROM %i WHERE status IN ('applied','undone')", $table ) );
		// phpcs:enable
		$stats = array(
			'applied'  => 0,
			'undone'   => 0,
			'rejected' => 0,
			'pending'  => self::pending_count(),
			'last_gmt' => (string) $last,
		);
		foreach ( (array) $rows as $row ) {
			$stats[ $row['status'] ] = (int) $row['total'];
		}
		return $stats;
	}

	/**
	 * How many changes are waiting for the owner's approval.
	 */
	public static function pending_count(): int {
		global $wpdb;
		self::expire_pending();
		$table = Installer::tables()['changes'];
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE status = 'pending'", $table ) );
	}

	/**
	 * The change waiting for approval that already touches an object, if any.
	 *
	 * A page and its fields (post meta, the product behind it) count as one
	 * object: approving a proposal puts back its whole proposed state, so any
	 * newer write to the same page would be overwritten.
	 *
	 * @param string $type      Snapshot type: post, product, meta, option…
	 * @param string $object_id Object ID or name.
	 * @param int    $except    Change to leave out (the one being recorded).
	 * @return array{id:int,title:string}|null
	 */
	public static function pending_conflict( string $type, string $object_id, int $except = 0 ): ?array {
		global $wpdb;
		$tables = Installer::tables();
		$params = array( $except );
		$post   = 0;
		if ( in_array( $type, array( 'post', 'product' ), true ) ) {
			$post = (int) $object_id;
		} elseif ( 'meta' === $type && preg_match( '/^(\d+):/', $object_id, $parts ) ) {
			$post = (int) $parts[1];
		}
		if ( $post > 0 ) {
			$match    = "( s.object_type IN ('post','product') AND s.object_id = %s ) OR ( s.object_type = 'meta' AND s.object_id LIKE %s )";
			$params[] = (string) $post;
			$params[] = $wpdb->esc_like( $post . ':' ) . '%';
		} else {
			$match    = 's.object_type = %s AND s.object_id = %s';
			$params[] = $type;
			$params[] = $object_id;
		}
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared, WordPress.DB.PreparedSQL.NotPrepared -- custom tables; $match is one of two fixed fragments with placeholders only.
		$row = $wpdb->get_row(
			$wpdb->prepare(
				"SELECT c.id, c.object_title FROM %i c INNER JOIN %i s ON s.change_id = c.id WHERE c.status = 'pending' AND c.id <> %d AND s.kind = 'before' AND ( {$match} ) ORDER BY c.id ASC LIMIT 1",
				array_merge( array( $tables['changes'], $tables['snapshots'] ), $params )
			),
			ARRAY_A
		);
		// phpcs:enable
		if ( ! $row ) {
			return null;
		}
		$title = (string) $row['object_title'];
		if ( '' === $title && $post > 0 && get_post( $post ) ) {
			$title = Guard::title( get_post( $post ) );
		}
		return array(
			'id'    => (int) $row['id'],
			'title' => '' !== $title ? $title : __( 'This item', 'benexe-pressley' ),
		);
	}

	/**
	 * Why a proposal can no longer be approved or rejected, by status.
	 *
	 * @param string $status Change status.
	 */
	private static function closed_reason( string $status ): string {
		switch ( $status ) {
			case 'applied':
				return __( 'This change is already live.', 'benexe-pressley' );
			case 'undone':
				return __( 'This change was applied and later undone.', 'benexe-pressley' );
			case 'rejected':
				return __( 'This change was rejected, so it never went live.', 'benexe-pressley' );
			case 'expired':
				return __( 'This proposal expired before anyone approved it, so it never went live.', 'benexe-pressley' );
		}
		return __( 'This change is not waiting for approval.', 'benexe-pressley' );
	}

	/**
	 * Whether two captured states are the same, after a JSON round trip (the
	 * way snapshots are stored).
	 *
	 * @param array<string,mixed> $current Freshly captured state.
	 * @param array<string,mixed> $stored  State read back from a snapshot.
	 */
	public static function same_state( array $current, array $stored ): bool {
		$current = json_decode( (string) wp_json_encode( $current ), true );
		// phpcs:ignore Universal.Operators.StrictComparisons.LooseEqual -- value equality is what matters after decoding.
		return is_array( $current ) && $current == $stored;
	}

	/**
	 * Checks that nothing a proposal would replace was changed by someone
	 * else since it was proposed, so approving cannot overwrite newer work.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return true|WP_Error
	 */
	private static function check_drift( array $row ) {
		$id    = (int) $row['id'];
		$after = array();
		foreach ( Snapshots::for_change( $id, 'after' ) as $snapshot ) {
			$after[ $snapshot['object_type'] . ':' . $snapshot['object_id'] ] = true;
		}
		$copies = (int) ( $row['meta']['approval']['copies'] ?? 0 );
		if ( count( $after ) < $copies ) {
			return new WP_Error( 'pressley_approval_expired', __( 'The proposed version is no longer stored, so this change cannot be approved. Reject it and ask the assistant again.', 'benexe-pressley' ), array( 'status' => 409 ) );
		}
		foreach ( Snapshots::for_change( $id, 'before' ) as $snapshot ) {
			$key = $snapshot['object_type'] . ':' . $snapshot['object_id'];
			if ( ! empty( $snapshot['payload']['created'] ) ) {
				if ( 'post' !== $snapshot['object_type'] ) {
					continue;
				}
				$post = get_post( (int) $snapshot['object_id'] );
				if ( ! $post ) {
					return new WP_Error( 'pressley_approval_gone', __( 'What this change created has been deleted in the meantime, so it cannot be approved. Reject it and ask the assistant again.', 'benexe-pressley' ), array( 'status' => 409 ) );
				}
				if ( self::adopted( $row, $post ) ) {
					return new WP_Error(
						'pressley_approval_conflict',
						sprintf(
							/* translators: %s: page or item title. */
							__( '“%s” was edited after this change was proposed, so approving it would overwrite the newer version. Your version is kept as it is; reject the proposal to close it.', 'benexe-pressley' ),
							Guard::title( $post )
						),
						array( 'status' => 409 )
					);
				}
				continue;
			}
			if ( empty( $after[ $key ] ) ) {
				continue;
			}
			$current = Snapshots::capture( $snapshot['object_type'], $snapshot['object_id'] );
			if ( is_wp_error( $current ) ) {
				return new WP_Error( 'pressley_approval_gone', __( 'The item this change was made to no longer exists, so it cannot be approved.', 'benexe-pressley' ), array( 'status' => 409 ) );
			}
			if ( ! self::same_state( $current, $snapshot['payload'] ) ) {
				return new WP_Error(
					'pressley_approval_conflict',
					sprintf(
						/* translators: %s: page or item title. */
						__( '“%s” was edited after this change was proposed, so approving it would overwrite the newer version. Reject it and ask the assistant again.', 'benexe-pressley' ),
						'' !== (string) $row['object_title'] ? (string) $row['object_title'] : __( 'This item', 'benexe-pressley' )
					),
					array( 'status' => 409 )
				);
			}
		}
		return true;
	}

	/**
	 * Whether a proposal can be approved right now, and why not.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return array{possible:bool,reason:string,expires:string}
	 */
	public static function approval_preview( array $row ): array {
		$preview = array(
			'possible' => false,
			'reason'   => '',
			'expires'  => '',
		);
		if ( 'pending' !== $row['status'] ) {
			$preview['reason'] = self::closed_reason( (string) $row['status'] );
			return $preview;
		}
		$expires            = strtotime( $row['created_gmt'] . ' UTC' ) + Settings::retention_days() * DAY_IN_SECONDS;
		$preview['expires'] = gmdate( 'c', $expires );
		$check              = Guard::authorize_approval( $row );
		if ( ! is_wp_error( $check ) ) {
			$check = self::check_drift( $row );
		}
		if ( is_wp_error( $check ) ) {
			$preview['reason'] = $check->get_error_message();
			return $preview;
		}
		$preview['possible'] = true;
		return $preview;
	}

	/**
	 * What approving a proposal would really put live, item by item: every
	 * field, setting, term and link that differs from the version the site
	 * shows, markup included. The short text excerpt of the log hides changes
	 * to links, attributes, builder settings or status, and the summary is
	 * written by the assistant, so the owner reviews this instead.
	 *
	 * @param array<string,mixed> $row Change row (status "pending").
	 * @return array{items:array<int,array<string,mixed>>,links_added:string[],links_removed:string[],text_unchanged:bool}
	 */
	public static function review( array $row ): array {
		$id     = (int) $row['id'];
		$before = array();
		foreach ( Snapshots::for_change( $id, 'before' ) as $snapshot ) {
			$before[ $snapshot['object_type'] . ':' . $snapshot['object_id'] ] = $snapshot;
		}
		$items   = array();
		$old_all = array();
		$new_all = array();
		$seen    = array();
		foreach ( Snapshots::for_change( $id, 'after' ) as $snapshot ) {
			$key          = $snapshot['object_type'] . ':' . $snapshot['object_id'];
			$seen[ $key ] = true;
			$created      = ! empty( $before[ $key ]['payload']['created'] );
			$old          = $created ? array() : (array) ( $before[ $key ]['payload'] ?? array() );
			$compared     = self::review_fields( (string) $snapshot['object_type'], (string) $snapshot['object_id'], $old, (array) $snapshot['payload'], $created );
			$old_all[]    = $compared['old'];
			$new_all[]    = $compared['new'];
			if ( $compared['fields'] || $created ) {
				$items[] = array(
					'title'   => self::review_title( (string) $snapshot['object_type'], (string) $snapshot['object_id'], (array) $snapshot['payload'] ),
					'created' => $created,
					'fields'  => $compared['fields'],
				);
			}
		}
		// Created things with no proposed copy of their own (e.g. a term).
		foreach ( $before as $key => $snapshot ) {
			if ( empty( $snapshot['payload']['created'] ) || isset( $seen[ $key ] ) || 'term' !== $snapshot['object_type'] ) {
				continue;
			}
			$term    = get_term( (int) $snapshot['object_id'], (string) ( $snapshot['payload']['taxonomy'] ?? '' ) );
			$items[] = array(
				'title'   => $term instanceof \WP_Term ? $term->name : (string) $snapshot['object_id'],
				'created' => true,
				'fields'  => array(),
			);
		}

		$old_urls = self::urls( implode( "\n", $old_all ) );
		$new_urls = self::urls( implode( "\n", $new_all ) );
		return array(
			'items'          => array_slice( $items, 0, 25 ),
			'links_added'    => array_slice( array_values( array_diff( $new_urls, $old_urls ) ), 0, 30 ),
			'links_removed'  => array_slice( array_values( array_diff( $old_urls, $new_urls ) ), 0, 30 ),
			'text_unchanged' => '' === (string) $row['before_text'] && '' === (string) $row['after_text'] && (bool) $items,
		);
	}

	/**
	 * Fields of one item that differ between two captured states.
	 *
	 * @param string              $type      Snapshot type.
	 * @param string              $object_id Object ID.
	 * @param array<string,mixed> $old       State the site shows (empty for something new).
	 * @param array<string,mixed> $new       Proposed state.
	 * @param bool                $created   Whether the proposal created the item.
	 * @return array{fields:array<int,array<string,mixed>>,old:string,new:string}
	 */
	private static function review_fields( string $type, string $object_id, array $old, array $new, bool $created ): array {
		$pairs = array();
		switch ( $type ) {
			case 'post':
				$old_fields = (array) ( $old['fields'] ?? array() );
				$new_fields = (array) ( $new['fields'] ?? array() );
				foreach ( array_unique( array_merge( array_keys( $old_fields ), array_keys( $new_fields ) ) ) as $field ) {
					$pairs[] = array( self::field_label( (string) $field ), self::field_text( (string) $field, $old_fields[ $field ] ?? '' ), self::field_text( (string) $field, $new_fields[ $field ] ?? '' ) );
				}
				$old_meta = (array) ( $old['meta'] ?? array() );
				$new_meta = (array) ( $new['meta'] ?? array() );
				foreach ( array_unique( array_merge( array_keys( $old_meta ), array_keys( $new_meta ) ) ) as $key ) {
					$pairs[] = array( self::meta_label( (string) $key ), self::meta_text( (string) $key, $old_meta[ $key ] ?? array() ), self::meta_text( (string) $key, $new_meta[ $key ] ?? array() ) );
				}
				$old_terms = (array) ( $old['terms'] ?? array() );
				$new_terms = (array) ( $new['terms'] ?? array() );
				foreach ( array_unique( array_merge( array_keys( $old_terms ), array_keys( $new_terms ) ) ) as $taxonomy ) {
					$object  = get_taxonomy( (string) $taxonomy );
					$pairs[] = array(
						$object ? (string) $object->labels->name : (string) $taxonomy,
						self::terms_text( (string) $taxonomy, (array) ( $old_terms[ $taxonomy ] ?? array() ) ),
						self::terms_text( (string) $taxonomy, (array) ( $new_terms[ $taxonomy ] ?? array() ) ),
					);
				}
				break;
			case 'product':
				$old_props = (array) ( $old['props'] ?? array() );
				$new_props = (array) ( $new['props'] ?? array() );
				foreach ( array_unique( array_merge( array_keys( $old_props ), array_keys( $new_props ) ) ) as $prop ) {
					$pairs[] = array( self::product_label( (string) $prop ), self::value_text( $old_props[ $prop ] ?? '' ), self::value_text( $new_props[ $prop ] ?? '' ) );
				}
				break;
			case 'meta':
				$key     = (string) preg_replace( '/^\d+:/', '', $object_id );
				$pairs[] = array( self::meta_label( $key ), self::meta_text( $key, ! empty( $old['exists'] ) ? (array) ( $old['values'] ?? array() ) : array() ), self::meta_text( $key, ! empty( $new['exists'] ) ? (array) ( $new['values'] ?? array() ) : array() ) );
				break;
			default:
				$pairs[] = array( __( 'Value', 'benexe-pressley' ), ! empty( $old['exists'] ) ? self::value_text( $old['value'] ?? '' ) : '', ! empty( $new['exists'] ) ? self::value_text( $new['value'] ?? '' ) : '' );
		}

		$fields = array();
		$olds   = array();
		$news   = array();
		foreach ( $pairs as list( $label, $before, $after ) ) {
			$olds[] = $before;
			$news[] = $after;
			if ( $before === $after || ( $created && in_array( $after, array( '', '0' ), true ) ) ) {
				continue;
			}
			$entry = array( 'label' => $label );
			if ( self::short( $before ) && self::short( $after ) ) {
				$entry['before'] = $before;
				$entry['after']  = $after;
			} else {
				$entry = array_merge( $entry, self::hunks( $before, $after ) );
			}
			$fields[] = $entry;
		}
		return array(
			'fields' => array_slice( $fields, 0, 40 ),
			'old'    => implode( "\n", $olds ),
			'new'    => implode( "\n", $news ),
		);
	}

	/**
	 * Name of the item a snapshot is about, for the review.
	 *
	 * @param string              $type      Snapshot type.
	 * @param string              $object_id Object ID.
	 * @param array<string,mixed> $payload   Proposed state.
	 */
	private static function review_title( string $type, string $object_id, array $payload ): string {
		if ( 'post' === $type || 'product' === $type ) {
			$title = trim( wp_strip_all_tags( (string) ( $payload['fields']['post_title'] ?? $payload['props']['name'] ?? '' ) ) );
			$post  = get_post( (int) $object_id );
			if ( '' === $title && $post ) {
				$title = Guard::title( $post );
			}
			return '' !== $title ? $title : sprintf( '#%d', (int) $object_id );
		}
		if ( 'meta' === $type && preg_match( '/^(\d+):(.+)$/s', $object_id, $parts ) ) {
			$post = get_post( (int) $parts[1] );
			return $post ? Guard::title( $post ) : sprintf( '#%d', (int) $parts[1] );
		}
		/* translators: %s: setting name, e.g. "theme_mods_twentytwentyfive". */
		return sprintf( __( 'Setting “%s”', 'benexe-pressley' ), $object_id );
	}

	/**
	 * Owner-facing name of a post field.
	 *
	 * @param string $field Field name.
	 */
	private static function field_label( string $field ): string {
		$labels = array(
			'post_title'     => __( 'Title', 'benexe-pressley' ),
			'post_content'   => __( 'Content (markup)', 'benexe-pressley' ),
			'post_excerpt'   => __( 'Excerpt', 'benexe-pressley' ),
			'post_status'    => __( 'Status', 'benexe-pressley' ),
			'post_name'      => __( 'Address (slug)', 'benexe-pressley' ),
			'post_parent'    => __( 'Parent page', 'benexe-pressley' ),
			'menu_order'     => __( 'Order', 'benexe-pressley' ),
			'comment_status' => __( 'Comments', 'benexe-pressley' ),
		);
		return $labels[ $field ] ?? $field;
	}

	/**
	 * Owner-facing name of a product property.
	 *
	 * @param string $prop Property name.
	 */
	private static function product_label( string $prop ): string {
		$labels = array(
			'name'               => __( 'Name', 'benexe-pressley' ),
			'status'             => __( 'Status', 'benexe-pressley' ),
			'description'        => __( 'Description', 'benexe-pressley' ),
			'short_description'  => __( 'Short description', 'benexe-pressley' ),
			'regular_price'      => __( 'Price', 'benexe-pressley' ),
			'sale_price'         => __( 'Sale price', 'benexe-pressley' ),
			'stock_quantity'     => __( 'Stock', 'benexe-pressley' ),
			'stock_status'       => __( 'Stock status', 'benexe-pressley' ),
			'manage_stock'       => __( 'Manage stock', 'benexe-pressley' ),
			'sku'                => __( 'SKU', 'benexe-pressley' ),
			'catalog_visibility' => __( 'Catalog visibility', 'benexe-pressley' ),
			'featured'           => __( 'Featured', 'benexe-pressley' ),
		);
		return $labels[ $prop ] ?? $prop;
	}

	/**
	 * Owner-facing name of a post meta key.
	 *
	 * @param string $key Meta key.
	 */
	private static function meta_label( string $key ): string {
		$labels = array(
			'_elementor_data'          => __( 'Elementor content and settings', 'benexe-pressley' ),
			'_elementor_page_settings' => __( 'Elementor page settings', 'benexe-pressley' ),
			'_wp_page_template'        => __( 'Template', 'benexe-pressley' ),
			'_thumbnail_id'            => __( 'Featured image', 'benexe-pressley' ),
			'_wp_attachment_image_alt' => __( 'Alternative text', 'benexe-pressley' ),
			'_menu_item_url'           => __( 'Menu link address', 'benexe-pressley' ),
			'_menu_item_object_id'     => __( 'Menu link target', 'benexe-pressley' ),
			'_menu_item_target'        => __( 'Menu link opens in', 'benexe-pressley' ),
		);
		if ( isset( $labels[ $key ] ) ) {
			return $labels[ $key ];
		}
		/* translators: %s: field name, e.g. "_yoast_wpseo_title". */
		return sprintf( __( 'Field “%s”', 'benexe-pressley' ), $key );
	}

	/**
	 * Readable value of a post field.
	 *
	 * @param string $field Field name.
	 * @param mixed  $value Value.
	 */
	private static function field_text( string $field, $value ): string {
		$value = self::value_text( $value );
		if ( 'post_status' === $field && '' !== $value ) {
			return Guard::status_label( $value );
		}
		if ( 'post_parent' === $field ) {
			return self::post_text( (int) $value );
		}
		return $value;
	}

	/**
	 * Readable value of a post meta key (all its values).
	 *
	 * @param string           $key    Meta key.
	 * @param array<int,mixed> $values Values.
	 */
	private static function meta_text( string $key, array $values ): string {
		if ( in_array( $key, array( '_thumbnail_id', '_menu_item_object_id' ), true ) && 1 === count( $values ) ) {
			return self::post_text( (int) reset( $values ) );
		}
		if ( 1 === count( $values ) ) {
			return self::value_text( reset( $values ) );
		}
		return $values ? self::value_text( $values ) : '';
	}

	/**
	 * A linked post or file, by title and address.
	 *
	 * @param int $post_id Post ID.
	 */
	private static function post_text( int $post_id ): string {
		if ( $post_id <= 0 ) {
			return '';
		}
		$post = get_post( $post_id );
		if ( ! $post ) {
			return '#' . $post_id;
		}
		$url = 'attachment' === $post->post_type ? (string) wp_get_attachment_url( $post->ID ) : '';
		return trim( sprintf( '#%d %s %s', $post->ID, Guard::title( $post ), $url ) );
	}

	/**
	 * Names of terms.
	 *
	 * @param string           $taxonomy Taxonomy.
	 * @param array<int,mixed> $ids      Term IDs.
	 */
	private static function terms_text( string $taxonomy, array $ids ): string {
		$names = array();
		foreach ( array_map( 'intval', $ids ) as $term_id ) {
			$term    = get_term( $term_id, $taxonomy );
			$names[] = $term instanceof \WP_Term ? $term->name : '#' . $term_id;
		}
		sort( $names );
		return implode( ', ', $names );
	}

	/**
	 * Any stored value as text.
	 *
	 * @param mixed $value Value.
	 */
	private static function value_text( $value ): string {
		if ( is_bool( $value ) ) {
			return $value ? __( 'Yes', 'benexe-pressley' ) : __( 'No', 'benexe-pressley' );
		}
		if ( is_scalar( $value ) || null === $value ) {
			return (string) $value;
		}
		return (string) wp_json_encode( $value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE );
	}

	/**
	 * Whether a value is short enough to show whole.
	 *
	 * @param string $text Text.
	 */
	private static function short( string $text ): bool {
		return Differ::length( $text ) <= self::REVIEW_SHORT && false === strpos( $text, "\n" );
	}

	/**
	 * The places where two long texts (markup, builder data) differ, each with
	 * a little context, so a changed link or attribute cannot hide in a long
	 * page.
	 *
	 * @param string $old Current text.
	 * @param string $new Proposed text.
	 * @return array{hunks:array<int,array{before:string,after:string}>,more:int}
	 */
	private static function hunks( string $old, string $new ): array {
		$a      = self::tokens( $old );
		$b      = self::tokens( $new );
		$count  = array( count( $a ), count( $b ) );
		$prefix = 0;
		while ( $prefix < $count[0] && $prefix < $count[1] && $a[ $prefix ] === $b[ $prefix ] ) {
			++$prefix;
		}
		$suffix = 0;
		while ( $suffix < $count[0] - $prefix && $suffix < $count[1] - $prefix && $a[ $count[0] - 1 - $suffix ] === $b[ $count[1] - 1 - $suffix ] ) {
			++$suffix;
		}
		$ops = array();
		foreach ( array_slice( $a, 0, $prefix ) as $token ) {
			$ops[] = array( '=', $token );
		}
		$ops = array_merge( $ops, self::diff_ops( array_slice( $a, $prefix, $count[0] - $prefix - $suffix ), array_slice( $b, $prefix, $count[1] - $prefix - $suffix ) ) );
		foreach ( array_slice( $a, $count[0] - $suffix ) as $token ) {
			$ops[] = array( '=', $token );
		}

		$hunks = array();
		$more  = 0;
		$total = count( $ops );
		$i     = 0;
		while ( $i < $total ) {
			if ( '=' === $ops[ $i ][0] ) {
				++$i;
				continue;
			}
			if ( count( $hunks ) >= 12 ) {
				++$more;
				while ( $i < $total && '=' !== $ops[ $i ][0] ) {
					++$i;
				}
				continue;
			}
			$lead = '';
			$j    = $i - 1;
			while ( $j >= 0 && '=' === $ops[ $j ][0] && Differ::length( $lead ) < 40 ) {
				$lead = $ops[ $j ][1] . $lead;
				--$j;
			}
			$lead   = ( $j >= 0 ? '…' : '' ) . $lead;
			$before = '';
			$after  = '';
			while ( $i < $total ) {
				if ( '-' === $ops[ $i ][0] ) {
					$before .= $ops[ $i ][1];
					++$i;
					continue;
				}
				if ( '+' === $ops[ $i ][0] ) {
					$after .= $ops[ $i ][1];
					++$i;
					continue;
				}
				// Join changes separated by a word or two into one place.
				$run = '';
				$k   = $i;
				while ( $k < $total && '=' === $ops[ $k ][0] ) {
					$run .= $ops[ $k ][1];
					++$k;
				}
				if ( $k < $total && Differ::length( $run ) <= 12 ) {
					$before .= $run;
					$after  .= $run;
					$i       = $k;
					continue;
				}
				break;
			}
			$tail = '';
			$j    = $i;
			while ( $j < $total && '=' === $ops[ $j ][0] && Differ::length( $tail ) < 40 ) {
				$tail .= $ops[ $j ][1];
				++$j;
			}
			$tail   .= $j < $total ? '…' : '';
			$hunks[] = array(
				'before' => Differ::clip( $lead . $before . $tail, 600 ),
				'after'  => Differ::clip( $lead . $after . $tail, 600 ),
			);
		}
		return array(
			'hunks' => $hunks,
			'more'  => $more,
		);
	}

	/**
	 * Splits markup or builder data into tags, words, spaces and JSON
	 * punctuation.
	 *
	 * @param string $text Text.
	 * @return string[]
	 */
	private static function tokens( string $text ): array {
		$pattern = '/(<[^>]*>|\s+|[{}\[\],"])/';
		$tokens  = preg_split( $pattern . 'u', $text, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY );
		if ( false === $tokens ) {
			$tokens = preg_split( $pattern, $text, -1, PREG_SPLIT_DELIM_CAPTURE | PREG_SPLIT_NO_EMPTY );
		}
		return false === $tokens ? array( $text ) : $tokens;
	}

	/**
	 * Edit script between two token lists (longest common subsequence), or a
	 * plain "all removed, all added" when they are too long to compare.
	 *
	 * @param string[] $a Old tokens.
	 * @param string[] $b New tokens.
	 * @return array<int,array{0:string,1:string}>
	 */
	private static function diff_ops( array $a, array $b ): array {
		$n   = count( $a );
		$m   = count( $b );
		$ops = array();
		if ( $n * $m > 90000 ) {
			foreach ( $a as $token ) {
				$ops[] = array( '-', $token );
			}
			foreach ( $b as $token ) {
				$ops[] = array( '+', $token );
			}
			return $ops;
		}
		$lcs = array_fill( 0, $n + 1, array_fill( 0, $m + 1, 0 ) );
		for ( $i = $n - 1; $i >= 0; $i-- ) {
			for ( $j = $m - 1; $j >= 0; $j-- ) {
				$lcs[ $i ][ $j ] = $a[ $i ] === $b[ $j ] ? $lcs[ $i + 1 ][ $j + 1 ] + 1 : max( $lcs[ $i + 1 ][ $j ], $lcs[ $i ][ $j + 1 ] );
			}
		}
		$i = 0;
		$j = 0;
		while ( $i < $n && $j < $m ) {
			if ( $a[ $i ] === $b[ $j ] ) {
				$ops[] = array( '=', $a[ $i ] );
				++$i;
				++$j;
			} elseif ( $lcs[ $i + 1 ][ $j ] >= $lcs[ $i ][ $j + 1 ] ) {
				$ops[] = array( '-', $a[ $i ] );
				++$i;
			} else {
				$ops[] = array( '+', $b[ $j ] );
				++$j;
			}
		}
		for ( ; $i < $n; $i++ ) {
			$ops[] = array( '-', $a[ $i ] );
		}
		for ( ; $j < $m; $j++ ) {
			$ops[] = array( '+', $b[ $j ] );
		}
		return $ops;
	}

	/**
	 * Web, e-mail and phone addresses in a text (markup, builder data).
	 *
	 * @param string $text Text.
	 * @return string[]
	 */
	private static function urls( string $text ): array {
		$text = str_replace( '\\/', '/', $text );
		if ( ! preg_match_all( '~(?:\b(?:https?|ftp|mailto|tel|javascript|data):|(?<![\w:/])//(?=[a-z0-9]))[^\s"\'<>`\\\\]+~i', $text, $matches ) ) {
			return array();
		}
		$urls = array();
		foreach ( $matches[0] as $url ) {
			$url = rtrim( html_entity_decode( $url, ENT_QUOTES | ENT_HTML5, 'UTF-8' ), '.,;:)]}' );
			if ( strlen( $url ) > 4 ) {
				$urls[ $url ] = true;
			}
		}
		return array_map( 'strval', array_keys( $urls ) );
	}

	/**
	 * Approves a proposal: puts its proposed version live, like "Apply again".
	 * Permissions are checked again first, as they are now, not as they were.
	 *
	 * @param int $id Change ID.
	 * @return array<string,mixed>|WP_Error The updated change.
	 */
	public static function approve( int $id ) {
		self::expire_pending();
		$row = self::get( $id );
		if ( ! $row ) {
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		if ( 'pending' !== $row['status'] ) {
			return new WP_Error( 'pressley_not_pending', self::closed_reason( (string) $row['status'] ), array( 'status' => 409 ) );
		}
		$allowed = Guard::authorize_approval( $row );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		/**
		 * Lets add-ons stop an approval (for example, until a second person
		 * approves). Only a WP_Error has an effect.
		 *
		 * @param true|WP_Error       $allowed Whether the approval goes ahead.
		 * @param array<string,mixed> $row     The change.
		 */
		$allowed = apply_filters( 'pressley_before_approve', true, $row );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		$drift = self::check_drift( $row );
		if ( is_wp_error( $drift ) ) {
			return $drift;
		}

		$before  = array();
		$applied = array();
		foreach ( Snapshots::for_change( $id, 'before' ) as $snapshot ) {
			$before[ $snapshot['object_type'] . ':' . $snapshot['object_id'] ] = $snapshot;
		}
		foreach ( Snapshots::for_change( $id, 'after' ) as $snapshot ) {
			$result = Snapshots::restore( $snapshot['object_type'], $snapshot['object_id'], $snapshot['payload'] );
			if ( is_wp_error( $result ) ) {
				// Leave the site as it was before the approval.
				foreach ( array_reverse( $applied ) as $done ) {
					$key = $done['object_type'] . ':' . $done['object_id'];
					if ( isset( $before[ $key ] ) && empty( $before[ $key ]['payload']['created'] ) ) {
						Snapshots::restore( $done['object_type'], $done['object_id'], $before[ $key ]['payload'] );
					}
				}
				return $result;
			}
			$applied[] = $snapshot;
		}
		// From now on its copies are kept like those of any applied change.
		self::set_snapshot_expiry( $id, gmdate( 'Y-m-d H:i:s', time() + Settings::retention_days() * DAY_IN_SECONDS ) );

		$meta             = $row['meta'];
		$meta['approval'] = array_merge(
			(array) ( $meta['approval'] ?? array() ),
			array(
				'state'       => 'approved',
				'decided_gmt' => gmdate( 'Y-m-d H:i:s' ),
				'decided_by'  => get_current_user_id(),
			)
		);
		self::update(
			$id,
			array(
				'status' => 'applied',
				'meta'   => $meta,
			)
		);
		/**
		 * Fires after the owner approved a proposed change.
		 *
		 * @param int $id Change ID.
		 */
		do_action( 'pressley_change_approved', $id );
		/** This action is documented in includes/class-recorder.php */
		do_action( 'pressley_change_applied', $id );
		return (array) self::get( $id );
	}

	/**
	 * Rejects a proposal. The live site already shows the earlier version;
	 * anything the proposal created (a draft page, an uploaded image) is
	 * removed, and the row stays in the log.
	 *
	 * @param int $id Change ID.
	 * @return array<string,mixed>|WP_Error The updated change.
	 */
	public static function reject( int $id ) {
		$row = self::get( $id );
		if ( ! $row ) {
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		if ( 'pending' !== $row['status'] ) {
			return new WP_Error( 'pressley_not_pending', self::closed_reason( (string) $row['status'] ), array( 'status' => 409 ) );
		}
		self::discard( $row, 'rejected' );
		return (array) self::get( $id );
	}

	/**
	 * Daily housekeeping (runs before expired snapshots are pruned).
	 *
	 * @return int Number of proposals expired.
	 */
	public static function daily(): int {
		self::$expired_checked = false;
		return self::expire_pending();
	}

	/**
	 * Expires proposals older than the retention period. Runs daily and, at
	 * most once per request, before the log is read. Then makes sure the
	 * copies of every proposal still waiting outlive the snapshot retention.
	 *
	 * @return int Number of proposals expired.
	 */
	public static function expire_pending(): int {
		global $wpdb;
		if ( self::$expired_checked ) {
			return 0;
		}
		self::$expired_checked = true;
		$tables                = Installer::tables();
		$cutoff                = gmdate( 'Y-m-d H:i:s', time() - Settings::retention_days() * DAY_IN_SECONDS );
		$total                 = 0;
		// In batches, so a backlog is cleared at once without one huge query.
		for ( $batch = 0; $batch < 20; $batch++ ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
			$ids = (array) $wpdb->get_col( $wpdb->prepare( "SELECT id FROM %i WHERE status = 'pending' AND created_gmt < %s ORDER BY id ASC LIMIT 100", $tables['changes'], $cutoff ) );
			foreach ( $ids as $id ) {
				$row = self::get( (int) $id );
				if ( $row ) {
					self::discard( $row, 'expired' );
				}
			}
			$total += count( $ids );
			if ( count( $ids ) < 100 ) {
				break;
			}
		}
		// Proposals made before their copies were kept while pending, or while the retention was shorter.
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom tables, names from $wpdb->prefix.
		$wpdb->query( $wpdb->prepare( "UPDATE %i SET expires_gmt = %s WHERE expires_gmt < %s AND change_id IN ( SELECT id FROM %i WHERE status = 'pending' )", $tables['snapshots'], self::KEPT_WHILE_PENDING, self::KEPT_WHILE_PENDING, $tables['changes'] ) );
		return $total;
	}

	/**
	 * Keeps the copies of a proposal for as long as it waits: snapshots are
	 * otherwise pruned on a date fixed when they were stored, which would
	 * leave a proposal that can neither be approved nor cleaned up.
	 *
	 * @param int $id Change ID.
	 */
	public static function keep_while_pending( int $id ): void {
		self::set_snapshot_expiry( $id, self::KEPT_WHILE_PENDING );
	}

	/**
	 * Sets when the snapshots of a change expire.
	 *
	 * @param int    $id      Change ID.
	 * @param string $expires GMT datetime.
	 */
	private static function set_snapshot_expiry( int $id, string $expires ): void {
		global $wpdb;
		$wpdb->update( Installer::tables()['snapshots'], array( 'expires_gmt' => $expires ), array( 'change_id' => $id ), array( '%s' ), array( '%d' ) ); // phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- custom table.
	}

	/**
	 * Fingerprint of a post as it is now (fields, builder data, image, terms).
	 *
	 * @param int $post_id Post ID.
	 */
	public static function fingerprint( int $post_id ): string {
		$state = Snapshots::capture( 'post', (string) $post_id );
		return is_wp_error( $state ) ? '' : md5( (string) wp_json_encode( $state ) );
	}

	/**
	 * Whether the owner (or anyone) has worked on something a proposal
	 * created since it was held back for review: it then belongs to them.
	 *
	 * @param array<string,mixed> $row  Change row.
	 * @param \WP_Post            $post Post the proposal created.
	 */
	private static function adopted( array $row, \WP_Post $post ): bool {
		$held = $row['meta']['approval']['held'] ?? null;
		$key  = 'post:' . $post->ID;
		if ( is_array( $held ) && isset( $held[ $key ] ) ) {
			return self::fingerprint( (int) $post->ID ) !== (string) $held[ $key ];
		}
		// Proposed before fingerprints were kept: a held item is never live, so a live one was published by someone else.
		return 'attachment' !== $post->post_type && in_array( $post->post_status, array( 'publish', 'future', 'private' ), true );
	}

	/**
	 * Whether a file in the media library is in use: someone attached it, made
	 * it a featured image or put it in a page.
	 *
	 * @param \WP_Post $attachment Attachment.
	 */
	private static function in_use( \WP_Post $attachment ): bool {
		global $wpdb;
		if ( $attachment->post_parent > 0 ) {
			return true;
		}
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off lookup.
		if ( $wpdb->get_var( $wpdb->prepare( "SELECT meta_id FROM {$wpdb->postmeta} WHERE meta_key = '_thumbnail_id' AND meta_value = %s LIMIT 1", (string) $attachment->ID ) ) ) {
			return true;
		}
		$file    = (string) get_post_meta( $attachment->ID, '_wp_attached_file', true );
		$needles = array( 'wp-image-' . $attachment->ID . '"', 'wp-image-' . $attachment->ID . ' ', '"id":' . $attachment->ID . ',' );
		if ( '' !== $file ) {
			$needles[] = pathinfo( $file, PATHINFO_FILENAME );
		}
		foreach ( $needles as $needle ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- one-off lookup.
			$found = $wpdb->get_var( $wpdb->prepare( "SELECT ID FROM {$wpdb->posts} WHERE ID <> %d AND post_type NOT IN ('revision','attachment') AND post_status <> 'trash' AND post_content LIKE %s LIMIT 1", $attachment->ID, '%' . $wpdb->esc_like( $needle ) . '%' ) );
			if ( $found ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Closes a proposal without applying it. What it created is removed,
	 * unless someone has worked on it since (the owner edited or published
	 * the held draft, or uses the file): that is theirs now and stays.
	 *
	 * @param array<string,mixed> $row   Change row (status "pending").
	 * @param string              $state "rejected" or "expired".
	 */
	private static function discard( array $row, string $state ): void {
		$id   = (int) $row['id'];
		$kept = 0;
		foreach ( Snapshots::for_change( $id, 'before' ) as $snapshot ) {
			if ( empty( $snapshot['payload']['created'] ) ) {
				continue;
			}
			$post = 'post' === $snapshot['object_type'] ? get_post( (int) $snapshot['object_id'] ) : null;
			if ( $post && ( 'attachment' === $post->post_type ? self::in_use( $post ) : self::adopted( $row, $post ) ) ) {
				++$kept;
				continue;
			}
			self::remove_created( (string) $snapshot['object_type'], (string) $snapshot['object_id'], (array) $snapshot['payload'] );
		}
		Snapshots::delete_for_change( $id );
		$meta             = $row['meta'];
		$meta['undoable'] = false;
		$meta['approval'] = array_merge(
			(array) ( $meta['approval'] ?? array() ),
			array(
				'state'       => $state,
				'decided_gmt' => gmdate( 'Y-m-d H:i:s' ),
				'decided_by'  => 'expired' === $state ? 0 : get_current_user_id(),
				'kept'        => $kept,
			)
		);
		unset( $meta['approval']['held'] );
		self::update(
			$id,
			array(
				'status' => $state,
				'meta'   => $meta,
			)
		);
		/**
		 * Fires after a proposed change was rejected by the owner or expired.
		 *
		 * @param int    $id    Change ID.
		 * @param string $state "rejected" or "expired".
		 */
		do_action( 'pressley_change_rejected', $id, $state );
	}

	/**
	 * How many later changes touched the same item and are still applied.
	 *
	 * @param array<string,mixed> $row Change row.
	 */
	public static function later_changes( array $row ): int {
		global $wpdb;
		if ( '' === $row['object_type'] || '' === $row['object_id'] ) {
			return 0;
		}
		$table = Installer::tables()['changes'];
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM %i WHERE object_type = %s AND object_id = %s AND status = 'applied' AND id > %d", $table, $row['object_type'], $row['object_id'], $row['id'] ) );
	}

	/**
	 * Whether a change can be undone, and what undoing it will affect.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return array{possible:bool,reason:string,exact:bool,later:int}
	 */
	public static function undo_preview( array $row ): array {
		$preview = array(
			'possible' => false,
			'reason'   => '',
			'exact'    => false,
			'later'    => 0,
		);
		if ( 'pending' === $row['status'] ) {
			$preview['reason'] = __( 'This change is waiting for approval and is not live, so there is nothing to undo. Approve or reject it instead.', 'benexe-pressley' );
			return $preview;
		}
		if ( 'applied' !== $row['status'] ) {
			$preview['reason'] = 'undone' === $row['status'] ? __( 'This change is already undone.', 'benexe-pressley' ) : self::closed_reason( (string) $row['status'] );
			return $preview;
		}
		$snapshots = Snapshots::for_change( (int) $row['id'], 'before' );
		if ( ! $snapshots ) {
			$preview['reason'] = empty( $row['meta']['undoable'] )
				? __( 'This kind of change has nothing to restore.', 'benexe-pressley' )
				: __( 'The copy of the previous version has expired.', 'benexe-pressley' );
			return $preview;
		}
		$preview['possible'] = true;
		$preview['later']    = self::later_changes( $row );
		$preview['exact']    = 0 === $preview['later'] || self::can_revert_exactly( $row, $snapshots );
		return $preview;
	}

	/**
	 * Undoes a change: keeps a copy of the current state (so it can be applied
	 * again), then puts the earlier version back.
	 *
	 * @param int $id Change ID.
	 * @return array<string,mixed>|WP_Error The updated change.
	 */
	public static function undo( int $id ) {
		$row = self::get( $id );
		if ( ! $row ) {
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		$preview = self::undo_preview( $row );
		if ( ! $preview['possible'] ) {
			return new WP_Error( 'pressley_cannot_undo', $preview['reason'], array( 'status' => 409 ) );
		}
		$allowed = self::authorize_objects( $row );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}

		$before = Snapshots::for_change( $id, 'before' );
		Snapshots::delete_for_change( $id, 'after' );
		foreach ( $before as $snapshot ) {
			if ( ! empty( $snapshot['payload']['created'] ) ) {
				continue;
			}
			$current = Snapshots::capture( $snapshot['object_type'], $snapshot['object_id'] );
			if ( ! is_wp_error( $current ) ) {
				Snapshots::store( $id, 'after', $snapshot['object_type'], $snapshot['object_id'], $current );
			}
		}

		foreach ( array_reverse( $before ) as $snapshot ) {
			$result = self::revert( $row, $snapshot );
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}

		self::update(
			$id,
			array(
				'status'     => 'undone',
				'undone_gmt' => gmdate( 'Y-m-d H:i:s' ),
				'undone_by'  => get_current_user_id(),
			)
		);
		/**
		 * Fires after a change was undone.
		 *
		 * @param int $id Change ID.
		 */
		do_action( 'pressley_change_undone', $id );
		return (array) self::get( $id );
	}

	/**
	 * Applies an undone change again from the copy taken when it was undone.
	 *
	 * @param int $id Change ID.
	 * @return array<string,mixed>|WP_Error The updated change.
	 */
	public static function redo( int $id ) {
		$row = self::get( $id );
		if ( ! $row ) {
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		if ( 'undone' !== $row['status'] ) {
			$reason = 'applied' === $row['status'] ? __( 'This change is already applied.', 'benexe-pressley' ) : self::closed_reason( (string) $row['status'] );
			if ( 'pending' === $row['status'] ) {
				$reason = __( 'This change is waiting for approval. Only the site owner can put it live, by approving it in BeNexe Pressley → Change log.', 'benexe-pressley' );
			}
			return new WP_Error( 'pressley_cannot_redo', $reason, array( 'status' => 409 ) );
		}
		$allowed = self::authorize_objects( $row );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}

		$fields = isset( $row['meta']['fields'] ) && is_array( $row['meta']['fields'] ) ? $row['meta']['fields'] : null;
		foreach ( Snapshots::for_change( $id, 'before' ) as $snapshot ) {
			if ( empty( $snapshot['payload']['created'] ) ) {
				continue;
			}
			if ( 'post' !== $snapshot['object_type'] || ! get_post( (int) $snapshot['object_id'] ) ) {
				return new WP_Error( 'pressley_cannot_redo', __( 'This change created something that was removed when it was undone, so it cannot be applied again. Ask for it again instead.', 'benexe-pressley' ), array( 'status' => 409 ) );
			}
			$status = (string) get_post_meta( (int) $snapshot['object_id'], '_wp_trash_meta_status', true );
			wp_untrash_post( (int) $snapshot['object_id'] );
			if ( '' !== $status ) {
				wp_update_post(
					array(
						'ID'          => (int) $snapshot['object_id'],
						'post_status' => $status,
					)
				);
			}
		}
		foreach ( Snapshots::for_change( $id, 'after' ) as $snapshot ) {
			$result = Snapshots::restore( $snapshot['object_type'], $snapshot['object_id'], $snapshot['payload'], $fields );
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}

		self::update(
			$id,
			array(
				'status'     => 'applied',
				'undone_gmt' => null,
				'undone_by'  => 0,
			)
		);
		/**
		 * Fires after an undone change was applied again.
		 *
		 * @param int $id Change ID.
		 */
		do_action( 'pressley_change_reapplied', $id );
		return (array) self::get( $id );
	}

	/**
	 * Shapes a change for the dashboard, the tools and the portal.
	 *
	 * @param array<string,mixed> $row      Change row.
	 * @param bool                $detailed Whether to include the undo preview.
	 * @return array<string,mixed>
	 */
	public static function present( array $row, bool $detailed = false ): array {
		$user = $row['user_id'] ? get_userdata( (int) $row['user_id'] ) : null;
		$out  = array(
			'id'           => (int) $row['id'],
			'status'       => (string) $row['status'],
			'summary'      => (string) $row['summary'],
			'area'         => (string) $row['area'],
			'tool'         => (string) $row['tool'],
			'object_type'  => (string) $row['object_type'],
			'object_id'    => (string) $row['object_id'],
			'object_title' => (string) $row['object_title'],
			'before'       => (string) $row['before_text'],
			'after'        => (string) $row['after_text'],
			'origin'       => (string) $row['origin'],
			'channel'      => (string) $row['channel'],
			'requested_by' => (string) $row['requested_by'],
			'request_ref'  => (string) $row['request_ref'],
			'made_by'      => $user ? $user->display_name : '',
			'created'      => self::iso( (string) $row['created_gmt'] ),
			'undone'       => $row['undone_gmt'] ? self::iso( (string) $row['undone_gmt'] ) : null,
			'undoable'     => ! empty( $row['meta']['undoable'] ) && in_array( $row['status'], array( 'applied', 'undone' ), true ),
			'live'         => 'applied' === $row['status'],
			'view_url'     => self::view_url( $row ),
		);
		$approval = isset( $row['meta']['approval'] ) && is_array( $row['meta']['approval'] ) ? $row['meta']['approval'] : null;
		if ( $approval ) {
			$by              = ! empty( $approval['decided_by'] ) ? get_userdata( (int) $approval['decided_by'] ) : null;
			$out['approval'] = array(
				'state'      => (string) ( $approval['state'] ?? '' ),
				'decided'    => ! empty( $approval['decided_gmt'] ) ? self::iso( (string) $approval['decided_gmt'] ) : null,
				'decided_by' => $by ? $by->display_name : '',
				'kept'       => (int) ( $approval['kept'] ?? 0 ),
			);
		}
		if ( 'pending' === $row['status'] ) {
			$out['note'] = 'Waiting for the site owner’s approval. Not live yet: the site still shows the earlier version.';
		}
		if ( $detailed ) {
			$out['undo']           = self::undo_preview( $row );
			$out['retention_days'] = Settings::retention_days();
			if ( 'pending' === $row['status'] ) {
				$out['approve'] = self::approval_preview( $row );
				$out['review']  = self::review( $row );
			}
		}
		return $out;
	}

	/**
	 * Checks that the current user may still touch what the change touched.
	 * Administrators always can; the assistant is subject to locks and areas.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return true|WP_Error
	 */
	private static function authorize_objects( array $row ) {
		if ( current_user_can( 'manage_options' ) && ! Assistant_User::is_current() ) {
			return true;
		}
		if ( Guard::requires_approval() ) {
			return new WP_Error(
				'pressley_approval_required',
				__( 'The site owner reviews changes before they go live on this site, so undoing or re-applying a change is done by the owner from BeNexe Pressley → Change log. Nothing was changed.', 'benexe-pressley' ),
				array( 'status' => 403 )
			);
		}
		$allowed = Guard::authorize( (string) $row['area'], true, false );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		$snapshots = array_merge(
			Snapshots::for_change( (int) $row['id'], 'before' ),
			Snapshots::for_change( (int) $row['id'], 'after' )
		);
		foreach ( $snapshots as $snapshot ) {
			$pending = self::pending_conflict( (string) $snapshot['object_type'], (string) $snapshot['object_id'], (int) $row['id'] );
			if ( $pending ) {
				return Change::pending_error( $pending );
			}
			// Every copy that belongs to a post (the post itself, a product, or
			// one of its fields such as SEO or ACF) is checked against that post:
			// locked pages, design areas and the user's own capabilities.
			$post_id = self::snapshot_post_id( (string) $snapshot['object_type'], (string) $snapshot['object_id'] );
			if ( $post_id > 0 ) {
				$post = Guard::authorize_post( $post_id );
				if ( is_wp_error( $post ) && 'pressley_not_found' !== $post->get_error_code() ) {
					return $post;
				}
			}
		}
		return true;
	}

	/**
	 * The post a copy belongs to: the post or product itself, or the post a
	 * field copy ("<post ID>:<meta key>") was taken from. 0 for anything else.
	 *
	 * @param string $type      Snapshot object type.
	 * @param string $object_id Snapshot object ID.
	 */
	private static function snapshot_post_id( string $type, string $object_id ): int {
		if ( in_array( $type, array( 'post', 'product' ), true ) ) {
			return (int) $object_id;
		}
		if ( 'meta' === $type && preg_match( '/^(\d+):/', $object_id, $parts ) ) {
			return (int) $parts[1];
		}
		return 0;
	}

	/**
	 * Whether the change can be reverted without touching later edits.
	 *
	 * @param array<string,mixed>            $row       Change row.
	 * @param array<int,array<string,mixed>> $snapshots Its "before" snapshots.
	 */
	private static function can_revert_exactly( array $row, array $snapshots ): bool {
		$ops = $row['meta']['ops'] ?? null;
		if ( ! is_array( $ops ) || ! $ops || 1 !== count( $snapshots ) ) {
			return false;
		}
		/**
		 * Lets a module answer for its own kind of operations (e.g. Elementor).
		 *
		 * @param bool|null           $answer   Null to use the default check.
		 * @param array<string,mixed> $row      Change row.
		 * @param array<string,mixed> $snapshot The single "before" snapshot.
		 */
		$custom = apply_filters( 'pressley_can_revert_exactly', null, $row, $snapshots[0] );
		if ( null !== $custom ) {
			return (bool) $custom;
		}
		if ( 'post' !== $snapshots[0]['object_type'] ) {
			return false;
		}
		$post = get_post( (int) $snapshots[0]['object_id'] );
		return $post && null !== self::invert_ops( (string) $post->post_content, $ops );
	}

	/**
	 * Applies text replacements backwards. Returns null when the text has
	 * changed too much to do so unambiguously.
	 *
	 * @param string                         $text Current text.
	 * @param array<int,array<string,mixed>> $ops  Replacements that were made.
	 */
	public static function invert_ops( string $text, array $ops ): ?string {
		foreach ( array_reverse( $ops ) as $op ) {
			$search  = (string) ( $op['search'] ?? '' );
			$replace = (string) ( $op['replace'] ?? '' );
			$count   = (int) ( $op['count'] ?? 1 );
			if ( '' === $replace || '' === $search || substr_count( $text, $replace ) !== $count ) {
				return null;
			}
			$text = str_replace( $replace, $search, $text );
		}
		return $text;
	}

	/**
	 * Reverts one snapshot of a change.
	 *
	 * @param array<string,mixed> $row      Change row.
	 * @param array<string,mixed> $snapshot Snapshot.
	 * @return true|WP_Error
	 */
	private static function revert( array $row, array $snapshot ) {
		$type      = (string) $snapshot['object_type'];
		$object_id = (string) $snapshot['object_id'];
		$payload   = (array) $snapshot['payload'];

		if ( ! empty( $payload['created'] ) ) {
			return self::remove_created( $type, $object_id, $payload );
		}

		$ops = $row['meta']['ops'] ?? null;
		if ( is_array( $ops ) && $ops ) {
			/**
			 * Lets a module revert its own operations without touching later edits.
			 *
			 * @param bool                $handled  Whether the revert was done.
			 * @param array<string,mixed> $row      Change row.
			 * @param array<string,mixed> $snapshot Snapshot.
			 */
			if ( apply_filters( 'pressley_revert_exactly', false, $row, $snapshot ) ) {
				return true;
			}
			if ( 'post' === $type && empty( $row['meta']['module'] ) ) {
				$post = get_post( (int) $object_id );
				$text = $post ? self::invert_ops( (string) $post->post_content, $ops ) : null;
				if ( null !== $text ) {
					$was                  = Snapshots::$restoring;
					Snapshots::$restoring = true;
					$result               = Html_Guard::without_kses(
						static function () use ( $object_id, $text ) {
							return wp_update_post(
								wp_slash(
									array(
										'ID'           => (int) $object_id,
										'post_content' => $text,
									)
								),
								true
							);
						}
					);
					Snapshots::$restoring = $was;
					return is_wp_error( $result ) ? $result : true;
				}
			}
		}

		$fields = isset( $row['meta']['fields'] ) && is_array( $row['meta']['fields'] ) ? $row['meta']['fields'] : null;
		return Snapshots::restore( $type, $object_id, $payload, $fields );
	}

	/**
	 * Removes something a change created.
	 *
	 * @param string              $type      Object type.
	 * @param string              $object_id Object ID.
	 * @param array<string,mixed> $payload   Snapshot payload.
	 * @return true|WP_Error
	 */
	private static function remove_created( string $type, string $object_id, array $payload ) {
		$was                  = Snapshots::$restoring;
		Snapshots::$restoring = true;
		try {
			if ( 'term' === $type ) {
				wp_delete_term( (int) $object_id, (string) ( $payload['taxonomy'] ?? '' ) );
				return true;
			}
			$post = get_post( (int) $object_id );
			if ( ! $post ) {
				return true;
			}
			if ( 'attachment' === $post->post_type ) {
				wp_delete_attachment( $post->ID, true );
			} elseif ( 'nav_menu_item' === $post->post_type ) {
				wp_delete_post( $post->ID, true );
			} else {
				wp_trash_post( $post->ID );
			}
			return true;
		} finally {
			Snapshots::$restoring = $was;
		}
	}

	/**
	 * Public URL of the item a change touched, when it has one.
	 *
	 * @param array<string,mixed> $row Change row.
	 */
	private static function view_url( array $row ): string {
		if ( ! in_array( $row['object_type'], array( 'post', 'product' ), true ) ) {
			return '';
		}
		$post = get_post( (int) $row['object_id'] );
		if ( ! $post || 'trash' === $post->post_status || ! is_post_type_viewable( $post->post_type ) ) {
			return '';
		}
		$url = get_permalink( $post );
		return $url ? $url : '';
	}

	/**
	 * MySQL GMT datetime to ISO 8601.
	 *
	 * @param string $gmt Datetime in GMT.
	 */
	private static function iso( string $gmt ): string {
		$time = strtotime( $gmt . ' UTC' );
		return $time ? gmdate( 'c', $time ) : '';
	}

	/**
	 * Prepares values for the database: clips long texts and encodes meta.
	 *
	 * @param array<string,mixed> $data Values.
	 * @return array<string,mixed>
	 */
	private static function encode( array $data ): array {
		if ( isset( $data['meta'] ) && is_array( $data['meta'] ) ) {
			$data['meta'] = (string) wp_json_encode( $data['meta'] );
		}
		$limits = array(
			'summary'      => 300,
			'object_title' => 300,
			'before_text'  => 2000,
			'after_text'   => 2000,
			'origin'       => 100,
			'requested_by' => 100,
			'request_ref'  => 100,
			'tool'         => 100,
		);
		foreach ( $limits as $key => $max ) {
			if ( isset( $data[ $key ] ) ) {
				$data[ $key ] = Differ::clip( (string) $data[ $key ], $max );
			}
		}
		return $data;
	}

	/**
	 * Decodes a database row.
	 *
	 * @param array<string,mixed> $row Raw row.
	 * @return array<string,mixed>
	 */
	private static function decode( array $row ): array {
		$meta        = json_decode( (string) ( $row['meta'] ?? '' ), true );
		$row['meta'] = is_array( $meta ) ? $meta : array();
		$row['id']   = (int) $row['id'];
		return $row;
	}
}
