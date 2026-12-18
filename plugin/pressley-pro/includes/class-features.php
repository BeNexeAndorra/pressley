<?php
/**
 * Which features each plan unlocks.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro;

defined( 'ABSPATH' ) || exit;

/**
 * Feature registry. Only Pro features are listed: nothing in the free plugin
 * is ever registered here, so no licence state can switch a safety feature off.
 */
final class Features {

	/**
	 * Feature => lowest plan that includes it.
	 */
	private const MINIMUM = array(
		'dossier'             => 'solo',   // Who approved what, with which role, and AI edits after approval.
		'approval_lock'       => 'solo',   // An approved item needs approval again before the assistant changes it.
		'long_retention'      => 'solo',   // Copies kept 90 days.
		'export'              => 'solo',   // CSV export of the dossier.
		'client_report'       => 'solo',   // Monthly report in the client's language.
		'agency_brand'        => 'studio', // The agency's name and logo on the report.
		// Pillar 2: policy.
		'connection_profiles' => 'solo',   // Read-only / review / drafts only / full, per connection.
		'connection_scopes'   => 'solo',   // Areas and caller addresses, per connection.
		'data_masking'        => 'solo',   // Personal data masked in what other plugins hand to the assistant.
		'scheduled_approval'  => 'solo',   // Approve now, go live at a date and time.
		'report_email'        => 'solo',   // The monthly report e-mailed to the client.
		'export_redaction'    => 'solo',   // E-mail addresses and phone numbers removed from exports.
		'bulk'                => 'studio', // Site-wide find and replace, SEO in bulk: dry run and one Undo.
		'white_label'         => 'studio', // The agency's name instead of Pressley; Pro hidden from the client.
		'signed_export'       => 'studio', // Exports signed so tampering shows.
		'legal_hold'          => 'studio', // Keep every copy until the hold is lifted.
		'expiring_access'     => 'solo',   // A connection that stops working after 24 hours or 7 days.
		'change_budget'       => 'solo',   // At most N changes a day per connection.
		'quiet_hours'         => 'solo',   // Changes made in quiet hours wait for approval.
		'injection_shield'    => 'solo',   // After reading visitors' text, changes wait for approval.
		'two_person'          => 'studio', // Two different people approve changes to key pages.
		'bridge'              => 'studio', // The owner's own rules for other plugins' abilities.
		// Pillar 3: operations.
		'restore_points'      => 'studio', // Named points and undoing everything after one.
		'approval_links'      => 'studio', // Approve from an e-mail link, outside the dashboard.
		'hub'                 => 'studio', // One dashboard for many sites.
		'policy_templates'    => 'agency', // Copy this site's policy to every connected site.
		// Pillar 4: reliability.
		'site_watch'          => 'solo',   // Key pages checked after every update.
		// Pillar 5: jobs a business recognises.
		'menu'                => 'solo',   // Menu or price list as data, updated with a diff.
		'hours'               => 'solo',   // Opening hours as the single source of truth.
		'price_import'        => 'studio', // Product prices from a spreadsheet, with a dry run.
		// Site design, kept out of the free plugin because it changes the whole site.
		'design_tools'        => 'solo',   // Theme options, widgets, additional CSS and global styles.
		// Image services other than WordPress's own AI client.
		'image_providers'     => 'solo',   // Hugging Face, OpenAI and OpenAI-compatible APIs in BeNexe Pressley → Images.
	);

	/**
	 * Days copies are kept with long_retention.
	 */
	public const RETENTION_DAYS = 90;

	/**
	 * Whether a feature adds behaviour now (licence active or in trial, plan high enough).
	 *
	 * @param string $feature Feature key.
	 */
	public static function enabled( string $feature ): bool {
		if ( ! isset( self::MINIMUM[ $feature ] ) ) {
			return false;
		}
		$enabled = License::rank( License::tier() ) >= License::rank( self::MINIMUM[ $feature ] ) && '' !== License::tier();
		/**
		 * Filters whether a Pro feature is enabled.
		 *
		 * @param bool   $enabled Whether it is.
		 * @param string $feature Feature key.
		 */
		return (bool) apply_filters( 'pressley_pro_feature_enabled', $enabled, $feature );
	}

	/**
	 * Whether what a feature recorded can still be read and exported: while it
	 * is enabled, and for License::GRACE_DAYS after the licence expired.
	 *
	 * @param string $feature Feature key.
	 */
	public static function readable( string $feature ): bool {
		if ( self::enabled( $feature ) ) {
			return true;
		}
		return isset( self::MINIMUM[ $feature ] ) && License::in_grace() && License::rank( License::plan() ) >= License::rank( self::MINIMUM[ $feature ] );
	}

	/**
	 * Lowest plan that includes a feature.
	 *
	 * @param string $feature Feature key.
	 */
	public static function minimum( string $feature ): string {
		return self::MINIMUM[ $feature ] ?? '';
	}
}
