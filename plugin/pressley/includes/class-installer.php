<?php
/**
 * Activation, upgrade and deactivation.
 *
 * @package Pressley
 */

namespace Pressley;

defined( 'ABSPATH' ) || exit;

/**
 * Creates the tables, the assistant role and the daily clean-up job.
 */
final class Installer {

	public const CRON_HOOK = 'pressley_daily';

	/**
	 * Set after an install that could not create the tables, so the next
	 * attempt waits instead of running on every request.
	 */
	private const RETRY_TRANSIENT = 'pressley_install_retry';
	private const RETRY_DELAY     = 10 * MINUTE_IN_SECONDS;

	/**
	 * Runs on plugin activation.
	 */
	public static function activate(): void {
		if ( '' !== pressley_requirements_problem() ) {
			return;
		}
		// Activation does local work only (two tables, a role, an option): no
		// remote requests, no rewrite flush, no redirect. It must never print
		// or stop WordPress half-way; anything that goes wrong is retried on a
		// later request by maybe_upgrade() and reported on the dashboard.
		ob_start();
		try {
			self::install();
		} catch ( \Throwable ) {
			set_transient( self::RETRY_TRANSIENT, 1, self::RETRY_DELAY );
		} finally {
			ob_end_clean();
		}
	}

	/**
	 * Runs on plugin deactivation. Data is kept; only the schedule goes.
	 */
	public static function deactivate(): void {
		wp_clear_scheduled_hook( self::CRON_HOOK );
	}

	/**
	 * Brings an existing install up to the current schema after an update.
	 */
	public static function maybe_upgrade(): void {
		if ( get_option( 'pressley_db_version' ) !== PRESSLEY_DB_VERSION && false === get_transient( self::RETRY_TRANSIENT ) ) {
			self::install();
		}
		if ( get_option( 'pressley_db_version' ) !== PRESSLEY_DB_VERSION ) {
			add_action( 'admin_notices', array( self::class, 'tables_notice' ) );
		}
		if ( ! wp_next_scheduled( self::CRON_HOOK ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', self::CRON_HOOK );
		}
	}

	/**
	 * Idempotent install: safe to run on every version change. The schema
	 * version is recorded only once both tables exist, so an install that
	 * could not create them is tried again on the next request.
	 */
	private static function install(): void {
		self::create_tables();
		Assistant_User::sync_role();
		if ( false === get_option( Settings::OPTION ) ) {
			add_option( Settings::OPTION, Settings::defaults(), '', false );
		}
		if ( self::tables_exist() ) {
			update_option( 'pressley_db_version', PRESSLEY_DB_VERSION, false );
			delete_transient( self::RETRY_TRANSIENT );
		} else {
			set_transient( self::RETRY_TRANSIENT, 1, self::RETRY_DELAY );
		}
	}

	/**
	 * Tells administrators that the tables could not be created yet.
	 */
	public static function tables_notice(): void {
		if ( ! current_user_can( 'activate_plugins' ) ) {
			return;
		}
		printf(
			'<div class="notice notice-error"><p>%s</p></div>',
			esc_html__( 'BeNexe Pressley could not create its database tables, so changes are not recorded yet. It tries again every few minutes; if this message stays, check that the database user may create tables.', 'benexe-pressley' )
		);
	}

	/**
	 * Whether both tables exist.
	 */
	public static function tables_exist(): bool {
		global $wpdb;
		foreach ( self::tables() as $table ) {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching -- schema check during install.
			$found = $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) );
			if ( $found !== $table ) {
				return false;
			}
		}
		return true;
	}

	/**
	 * Table names.
	 *
	 * @return array{changes:string,snapshots:string}
	 */
	public static function tables(): array {
		global $wpdb;
		return array(
			'changes'   => $wpdb->prefix . 'pressley_changes',
			'snapshots' => $wpdb->prefix . 'pressley_snapshots',
		);
	}

	/**
	 * Creates or updates the two tables with dbDelta.
	 *
	 * Indexes on text columns use prefixes of at most 191 characters in all,
	 * so they fit the 767-byte limit of older InnoDB versions with utf8mb4.
	 * Nothing is printed, whatever the database answers.
	 */
	private static function create_tables(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$tables     = self::tables();
		$collate    = $wpdb->get_charset_collate();
		$suppressed = $wpdb->suppress_errors( true );

		self::drop_unprefixed_index( $tables['changes'], 'object_ref' );

		dbDelta(
			"CREATE TABLE {$tables['changes']} (
id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
created_gmt datetime NOT NULL,
status varchar(20) NOT NULL DEFAULT 'pending',
user_id bigint(20) unsigned NOT NULL DEFAULT 0,
tool varchar(100) NOT NULL DEFAULT '',
area varchar(20) NOT NULL DEFAULT '',
summary text NOT NULL,
object_type varchar(40) NOT NULL DEFAULT '',
object_id varchar(191) NOT NULL DEFAULT '',
object_title text NOT NULL,
before_text text NOT NULL,
after_text text NOT NULL,
origin varchar(100) NOT NULL DEFAULT '',
channel varchar(20) NOT NULL DEFAULT '',
requested_by varchar(100) NOT NULL DEFAULT '',
request_ref varchar(100) NOT NULL DEFAULT '',
meta longtext NOT NULL,
undone_gmt datetime DEFAULT NULL,
undone_by bigint(20) unsigned NOT NULL DEFAULT 0,
PRIMARY KEY  (id),
KEY status_created (status,created_gmt),
KEY object_ref (object_type(20),object_id(150))
) $collate;"
		);

		dbDelta(
			"CREATE TABLE {$tables['snapshots']} (
id bigint(20) unsigned NOT NULL AUTO_INCREMENT,
change_id bigint(20) unsigned NOT NULL DEFAULT 0,
kind varchar(10) NOT NULL DEFAULT 'before',
object_type varchar(40) NOT NULL DEFAULT '',
object_id varchar(191) NOT NULL DEFAULT '',
payload longtext NOT NULL,
created_gmt datetime NOT NULL,
expires_gmt datetime NOT NULL,
PRIMARY KEY  (id),
KEY change_kind (change_id,kind),
KEY expires (expires_gmt)
) $collate;"
		);

		$wpdb->suppress_errors( $suppressed );
	}

	/**
	 * Drops an index created by an earlier version without column prefixes,
	 * so dbDelta can add it again in its current form (it cannot alter an
	 * index in place).
	 *
	 * @param string $table Table name.
	 * @param string $index Index name.
	 */
	private static function drop_unprefixed_index( string $table, string $index ): void {
		global $wpdb;
		// phpcs:disable WordPress.DB.DirectDatabaseQuery.DirectQuery, WordPress.DB.DirectDatabaseQuery.NoCaching, WordPress.DB.DirectDatabaseQuery.SchemaChange -- schema upgrade of the plugin's own table.
		if ( $wpdb->get_var( $wpdb->prepare( 'SHOW TABLES LIKE %s', $wpdb->esc_like( $table ) ) ) !== $table ) {
			return;
		}
		$rows = (array) $wpdb->get_results( $wpdb->prepare( 'SHOW INDEX FROM %i', $table ), ARRAY_A );
		foreach ( $rows as $row ) {
			if ( ( $row['Key_name'] ?? '' ) === $index && ( $row['Column_name'] ?? '' ) === 'object_id' && empty( $row['Sub_part'] ) ) {
				$wpdb->query( $wpdb->prepare( 'ALTER TABLE %i DROP INDEX %i', $table, $index ) );
				break;
			}
		}
		// phpcs:enable
	}
}
