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
	 * Runs on plugin activation.
	 */
	public static function activate(): void {
		if ( '' !== pressley_requirements_problem() ) {
			return;
		}
		self::install();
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
		if ( get_option( 'pressley_db_version' ) !== PRESSLEY_DB_VERSION ) {
			self::install();
		}
		if ( ! wp_next_scheduled( self::CRON_HOOK ) ) {
			wp_schedule_event( time() + HOUR_IN_SECONDS, 'daily', self::CRON_HOOK );
		}
	}

	/**
	 * Idempotent install: safe to run on every version change.
	 */
	private static function install(): void {
		self::create_tables();
		Assistant_User::sync_role();
		if ( false === get_option( Settings::OPTION ) ) {
			add_option( Settings::OPTION, Settings::defaults(), '', false );
		}
		update_option( 'pressley_db_version', PRESSLEY_DB_VERSION, false );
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
	 */
	private static function create_tables(): void {
		global $wpdb;
		require_once ABSPATH . 'wp-admin/includes/upgrade.php';

		$tables  = self::tables();
		$collate = $wpdb->get_charset_collate();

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
				KEY status_created (status, created_gmt),
				KEY object_ref (object_type, object_id)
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
				KEY change_kind (change_id, kind),
				KEY expires (expires_gmt)
			) $collate;"
		);
	}
}
