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
 * Repository for `{prefix}pressley_changes`, plus Undo and Apply again.
 */
final class Changes {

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
				'status'       => 'pending',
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
		$row = $wpdb->get_row( $wpdb->prepare( "SELECT * FROM {$table} WHERE id = %d", $id ), ARRAY_A );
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
		$table  = Installer::tables()['changes'];
		$where  = array( "status IN ('applied','undone')" );
		$params = array();

		$status = (string) ( $args['status'] ?? '' );
		if ( in_array( $status, array( 'applied', 'undone' ), true ) ) {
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
		$count_sql = "SELECT COUNT(*) FROM {$table} WHERE {$sql}";
		$total     = (int) ( $params ? $wpdb->get_var( $wpdb->prepare( $count_sql, $params ) ) : $wpdb->get_var( $count_sql ) );
		$rows      = $wpdb->get_results(
			$wpdb->prepare(
				"SELECT * FROM {$table} WHERE {$sql} ORDER BY created_gmt DESC, id DESC LIMIT %d OFFSET %d",
				array_merge( $params, array( $per_page, ( $page - 1 ) * $per_page ) )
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
	 * Figures for the Home screen: this calendar month, in the site's time zone.
	 *
	 * @return array{applied:int,undone:int,last_gmt:string}
	 */
	public static function month_stats(): array {
		global $wpdb;
		$table = Installer::tables()['changes'];
		$start = gmdate( 'Y-m-d H:i:s', current_datetime()->modify( 'first day of this month' )->setTime( 0, 0 )->getTimestamp() );
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.PreparedSQL.InterpolatedNotPrepared -- custom table, name from $wpdb->prefix.
		$rows = $wpdb->get_results( $wpdb->prepare( "SELECT status, COUNT(*) AS total FROM {$table} WHERE created_gmt >= %s AND status IN ('applied','undone') GROUP BY status", $start ), ARRAY_A );
		$last = $wpdb->get_var( "SELECT MAX(created_gmt) FROM {$table} WHERE status IN ('applied','undone')" );
		// phpcs:enable
		$stats = array(
			'applied'  => 0,
			'undone'   => 0,
			'last_gmt' => (string) $last,
		);
		foreach ( (array) $rows as $row ) {
			$stats[ $row['status'] ] = (int) $row['total'];
		}
		return $stats;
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
		return (int) $wpdb->get_var( $wpdb->prepare( "SELECT COUNT(*) FROM {$table} WHERE object_type = %s AND object_id = %s AND status = 'applied' AND id > %d", $row['object_type'], $row['object_id'], $row['id'] ) );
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
		if ( 'applied' !== $row['status'] ) {
			$preview['reason'] = __( 'This change is already undone.', 'pressley' );
			return $preview;
		}
		$snapshots = Snapshots::for_change( (int) $row['id'], 'before' );
		if ( ! $snapshots ) {
			$preview['reason'] = empty( $row['meta']['undoable'] )
				? __( 'This kind of change has nothing to restore.', 'pressley' )
				: __( 'The copy of the previous version has expired.', 'pressley' );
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
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'pressley' ), array( 'status' => 404 ) );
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
			return new WP_Error( 'pressley_not_found', __( 'That change does not exist.', 'pressley' ), array( 'status' => 404 ) );
		}
		if ( 'undone' !== $row['status'] ) {
			return new WP_Error( 'pressley_cannot_redo', __( 'This change is already applied.', 'pressley' ), array( 'status' => 409 ) );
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
				return new WP_Error( 'pressley_cannot_redo', __( 'This change created something that was removed when it was undone, so it cannot be applied again. Ask for it again instead.', 'pressley' ), array( 'status' => 409 ) );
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
			'undoable'     => ! empty( $row['meta']['undoable'] ),
			'view_url'     => self::view_url( $row ),
		);
		if ( $detailed ) {
			$out['undo']           = self::undo_preview( $row );
			$out['retention_days'] = (int) Settings::get( 'retention_days' );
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
		$allowed = Guard::authorize( (string) $row['area'], true, false );
		if ( is_wp_error( $allowed ) ) {
			return $allowed;
		}
		foreach ( Snapshots::for_change( (int) $row['id'], 'before' ) as $snapshot ) {
			if ( 'post' === $snapshot['object_type'] ) {
				$post = Guard::authorize_post( (int) $snapshot['object_id'] );
				if ( is_wp_error( $post ) && 'pressley_not_found' !== $post->get_error_code() ) {
					return $post;
				}
			}
		}
		return true;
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
