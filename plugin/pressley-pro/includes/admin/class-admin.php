<?php
/**
 * The Pro screen in the dashboard.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Admin;

use Pressley\Pro\Dossier\Dossier;
use Pressley\Pro\Dossier\Export;
use Pressley\Pro\Features;
use Pressley\Pro\License;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * BeNexe Pressley → Pro: licence, dossier export, client report and report settings.
 * Plain WordPress admin markup, no build step.
 */
final class Admin {

	public const SLUG        = 'pressley-pro';
	public const SAVE_ACTION = 'pressley_pro_save_settings';

	/**
	 * Registers the menu and the settings handler.
	 */
	public static function register(): void {
		add_action( 'admin_menu', array( __CLASS__, 'menu' ), 20 );
		add_action( 'admin_post_' . self::SAVE_ACTION, array( __CLASS__, 'save' ) );
		add_filter( 'plugin_action_links_' . plugin_basename( PRESSLEY_PRO_FILE ), array( __CLASS__, 'action_links' ) );
	}

	/**
	 * Adds BeNexe Pressley → Pro.
	 */
	public static function menu(): void {
		add_submenu_page( 'pressley', 'BeNexe Pressley Pro', 'Pro', 'manage_options', self::SLUG, array( __CLASS__, 'render' ) );
	}

	/**
	 * Link from the Plugins screen.
	 *
	 * @param string[] $links Links.
	 * @return string[]
	 */
	public static function action_links( $links ): array {
		array_unshift( $links, sprintf( '<a href="%s">%s</a>', esc_url( admin_url( 'admin.php?page=' . self::SLUG ) ), esc_html__( 'Dossier and reports', 'pressley-pro' ) ) );
		return (array) $links;
	}

	/**
	 * Saves the settings form.
	 */
	public static function save(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			wp_die( esc_html__( 'You are not allowed to do this.', 'pressley-pro' ), 403 );
		}
		check_admin_referer( self::SAVE_ACTION );
		$section = isset( $_POST['section'] ) ? sanitize_key( wp_unslash( $_POST['section'] ) ) : 'dossier'; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- nonce checked above.
		if ( 'dossier' !== $section ) {
			Tabs::save( $section );
			wp_safe_redirect(
				add_query_arg(
					array(
						'updated' => '1',
						'tab'     => Tabs::tab_of( $section ),
					),
					admin_url( 'admin.php?page=' . self::SLUG )
				)
			);
			exit;
		}
		$field   = static function ( string $key ): string {
			return isset( $_POST[ $key ] ) ? sanitize_text_field( wp_unslash( $_POST[ $key ] ) ) : ''; // phpcs:ignore WordPress.Security.NonceVerification.Missing -- nonce checked above.
		};
		$changes = array(
			'client_name'   => $field( 'client_name' ),
			'report_locale' => $field( 'report_locale' ),
		);
		// Disabled fields are not submitted: keep their stored values.
		if ( Features::enabled( 'approval_lock' ) ) {
			$changes['approval_lock'] = '1' === $field( 'approval_lock' );
		}
		if ( Features::enabled( 'report_email' ) ) {
			$changes['report_email'] = $field( 'report_email' );
		}
		if ( Features::enabled( 'export_redaction' ) ) {
			$changes['export_redact'] = '1' === $field( 'export_redact' );
		}
		if ( Features::enabled( 'legal_hold' ) ) {
			$changes['legal_hold'] = '1' === $field( 'legal_hold' );
		}
		if ( Features::enabled( 'white_label' ) ) {
			$changes['brand_name']     = $field( 'brand_name' );
			$changes['brand_hide_pro'] = '1' === $field( 'brand_hide_pro' );
			$changes['brand_owner']    = get_current_user_id();
		}
		if ( Features::readable( 'agency_brand' ) ) {
			$changes['agency_name'] = $field( 'agency_name' );
			$changes['agency_url']  = $field( 'agency_url' );
			$changes['agency_logo'] = $field( 'agency_logo' );
		}
		Settings::update( $changes );
		wp_safe_redirect( add_query_arg( 'updated', '1', admin_url( 'admin.php?page=' . self::SLUG ) ) );
		exit;
	}

	/**
	 * Renders the screen.
	 */
	public static function render(): void {
		if ( ! current_user_can( 'manage_options' ) ) {
			return;
		}
		if ( Features::enabled( 'white_label' ) && Settings::get( 'brand_hide_pro' ) && ! \Pressley\Pro\Branding\White_Label::is_owner() ) {
			return;
		}
		$tabs = array(
			'dossier' => __( 'Dossier and reports', 'pressley-pro' ),
			'policy'  => __( 'Policy', 'pressley-pro' ),
			'bridge'  => __( 'Other plugins', 'pressley-pro' ),
			'jobs'    => __( 'Menu and hours', 'pressley-pro' ),
			'watch'   => __( 'Site check', 'pressley-pro' ),
			'points'  => __( 'Restore points', 'pressley-pro' ),
			'hub'     => __( 'Hub', 'pressley-pro' ),
		);
		$tab  = isset( $_GET['tab'] ) ? sanitize_key( wp_unslash( $_GET['tab'] ) ) : 'dossier'; // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- navigation only.
		$tab  = isset( $tabs[ $tab ] ) ? $tab : 'dossier';
		?>
		<div class="wrap">
			<h1>BeNexe Pressley Pro</h1>
			<?php if ( isset( $_GET['updated'] ) ) : // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- display only. ?>
				<div class="notice notice-success is-dismissible"><p><?php esc_html_e( 'Settings saved.', 'pressley-pro' ); ?></p></div>
			<?php endif; ?>

			<?php self::license_box(); ?>

			<nav class="nav-tab-wrapper" style="margin-bottom:16px">
				<?php foreach ( $tabs as $key => $label ) : ?>
					<a class="nav-tab <?php echo $key === $tab ? 'nav-tab-active' : ''; ?>" href="<?php echo esc_url( admin_url( 'admin.php?page=' . self::SLUG . '&tab=' . $key ) ); ?>"><?php echo esc_html( $label ); ?></a>
				<?php endforeach; ?>
			</nav>
			<?php
			if ( 'dossier' === $tab ) {
				self::tab_dossier();
			} else {
				Tabs::render( $tab );
			}
			?>
		</div>
		<?php
	}

	/**
	 * The dossier tab: report, export and report settings.
	 */
	private static function tab_dossier(): void {
		$settings = Settings::all();
		?>

			<h2><?php esc_html_e( 'Monthly client report', 'pressley-pro' ); ?></h2>
			<p><?php esc_html_e( 'What changed on this site in a month, who asked for it and whether a person approved it, in the client’s language. Print it or save it as PDF from the page that opens.', 'pressley-pro' ); ?></p>
			<?php if ( Features::readable( 'client_report' ) ) : ?>
				<form method="get" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" target="_blank">
					<input type="hidden" name="action" value="<?php echo esc_attr( Export::REPORT_ACTION ); ?>">
					<?php wp_nonce_field( Export::REPORT_ACTION, '_wpnonce', false ); ?>
					<label for="pressley-pro-month"><?php esc_html_e( 'Month', 'pressley-pro' ); ?></label>
					<input id="pressley-pro-month" type="month" name="month" value="<?php echo esc_attr( wp_date( 'Y-m', strtotime( 'first day of last month' ) ) ); ?>" max="<?php echo esc_attr( wp_date( 'Y-m' ) ); ?>">
					<label for="pressley-pro-lang"><?php esc_html_e( 'Language', 'pressley-pro' ); ?></label>
					<?php self::locale_select( 'pressley-pro-lang', 'lang', Settings::report_locale() ); ?>
					<?php submit_button( __( 'Open the report', 'pressley-pro' ), 'primary', '', false ); ?>
				</form>
			<?php else : ?>
				<p><em><?php esc_html_e( 'Available with an active BeNexe Pressley Pro licence.', 'pressley-pro' ); ?></em></p>
			<?php endif; ?>

			<h2><?php esc_html_e( 'Export the dossier', 'pressley-pro' ); ?></h2>
			<p><?php esc_html_e( 'A spreadsheet with one line per change: date, item, who asked and through which app, whether the assistant created or modified it, who approved or rejected it and with which role, and whether an assistant changed it again after it was approved.', 'pressley-pro' ); ?></p>
			<?php if ( Features::readable( 'export' ) ) : ?>
				<form method="get" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="<?php echo esc_attr( Export::CSV_ACTION ); ?>">
					<?php wp_nonce_field( Export::CSV_ACTION, '_wpnonce', false ); ?>
					<label for="pressley-pro-from"><?php esc_html_e( 'From', 'pressley-pro' ); ?></label>
					<input id="pressley-pro-from" type="date" name="from" value="<?php echo esc_attr( wp_date( 'Y-m-01' ) ); ?>">
					<label for="pressley-pro-to"><?php esc_html_e( 'To', 'pressley-pro' ); ?></label>
					<input id="pressley-pro-to" type="date" name="to" value="<?php echo esc_attr( wp_date( 'Y-m-d' ) ); ?>">
					<?php submit_button( __( 'Download CSV', 'pressley-pro' ), 'secondary', '', false ); ?>
				</form>
			<?php else : ?>
				<p><em><?php esc_html_e( 'Available with an active BeNexe Pressley Pro licence.', 'pressley-pro' ); ?></em></p>
			<?php endif; ?>

			<h2><?php esc_html_e( 'Signed export', 'pressley-pro' ); ?></h2>
			<p><?php esc_html_e( 'The same record as a file in which every line is chained to the one before and the whole is signed by this site: if anyone edits, removes or reorders a line, the check below says so. For an auditor, a client or a dispute.', 'pressley-pro' ); ?></p>
			<?php if ( Features::readable( 'signed_export' ) ) : ?>
				<?php
				$verified = get_transient( 'pressley_pro_verify_' . get_current_user_id() );
				if ( is_array( $verified ) && isset( $_GET['verified'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- display only.
					printf( '<div class="notice %s"><p>%s</p></div>', ! empty( $verified['valid'] ) ? 'notice-success' : 'notice-error', esc_html( (string) $verified['message'] ) );
					delete_transient( 'pressley_pro_verify_' . get_current_user_id() );
				}
				?>
				<form method="get" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="<?php echo esc_attr( Export::SIGNED_ACTION ); ?>">
					<?php wp_nonce_field( Export::SIGNED_ACTION, '_wpnonce', false ); ?>
					<label><?php esc_html_e( 'From', 'pressley-pro' ); ?> <input type="date" name="from" value="<?php echo esc_attr( wp_date( 'Y-m-01' ) ); ?>"></label>
					<label><?php esc_html_e( 'To', 'pressley-pro' ); ?> <input type="date" name="to" value="<?php echo esc_attr( wp_date( 'Y-m-d' ) ); ?>"></label>
					<?php submit_button( __( 'Download signed file', 'pressley-pro' ), 'secondary', '', false ); ?>
				</form>
				<form method="post" enctype="multipart/form-data" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="margin-top:8px">
					<input type="hidden" name="action" value="<?php echo esc_attr( Export::VERIFY_ACTION ); ?>">
					<?php wp_nonce_field( Export::VERIFY_ACTION ); ?>
					<label><?php esc_html_e( 'Check a signed file:', 'pressley-pro' ); ?> <input type="file" name="export" accept=".json,application/json"></label>
					<?php submit_button( __( 'Check', 'pressley-pro' ), 'secondary', '', false ); ?>
				</form>
			<?php else : ?>
				<p><em><?php esc_html_e( 'Part of the Studio and Agency plans.', 'pressley-pro' ); ?></em></p>
			<?php endif; ?>

			<h2><?php esc_html_e( 'Settings', 'pressley-pro' ); ?></h2>
			<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
				<input type="hidden" name="action" value="<?php echo esc_attr( self::SAVE_ACTION ); ?>">
				<input type="hidden" name="section" value="dossier">
				<?php wp_nonce_field( self::SAVE_ACTION ); ?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><?php esc_html_e( 'Approved items', 'pressley-pro' ); ?></th>
						<td>
							<label>
								<input type="checkbox" name="approval_lock" value="1" <?php checked( $settings['approval_lock'] ); ?> <?php disabled( ! Features::enabled( 'approval_lock' ) ); ?>>
								<?php esc_html_e( 'Once a person approves a change to a page or product, the assistant’s next change to it waits for approval too', 'pressley-pro' ); ?>
							</label>
							<p class="description">
								<?php
								/* translators: %d: number of items. */
								echo esc_html( sprintf( __( 'Items protected now: %d.', 'pressley-pro' ), count( Dossier::approved_items() ) ) );
								?>
							</p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-report-email"><?php esc_html_e( 'Send the report to', 'pressley-pro' ); ?></label></th>
						<td>
							<input id="pressley-pro-report-email" class="regular-text" type="email" name="report_email" value="<?php echo esc_attr( $settings['report_email'] ); ?>" placeholder="client@example.com" <?php disabled( ! Features::enabled( 'report_email' ) ); ?>>
							<p class="description"><?php esc_html_e( 'At the start of each month, last month’s report is e-mailed to this address. Leave empty to send nothing.', 'pressley-pro' ); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Exports', 'pressley-pro' ); ?></th>
						<td>
							<label><input type="checkbox" name="export_redact" value="1" <?php checked( $settings['export_redact'] ); ?> <?php disabled( ! Features::enabled( 'export_redaction' ) ); ?>> <?php esc_html_e( 'Remove e-mail addresses and phone numbers from exports', 'pressley-pro' ); ?></label><br>
							<label><input type="checkbox" name="legal_hold" value="1" <?php checked( $settings['legal_hold'] ); ?> <?php disabled( ! Features::enabled( 'legal_hold' ) ); ?>> <?php esc_html_e( 'Legal hold: keep every copy until this is switched off', 'pressley-pro' ); ?></label>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-brand"><?php esc_html_e( 'Your agency’s name in the menu', 'pressley-pro' ); ?></label></th>
						<td>
							<input id="pressley-pro-brand" class="regular-text" type="text" name="brand_name" value="<?php echo esc_attr( $settings['brand_name'] ); ?>" placeholder="Pressley" <?php disabled( ! Features::enabled( 'white_label' ) ); ?>>
							<p><label><input type="checkbox" name="brand_hide_pro" value="1" <?php checked( $settings['brand_hide_pro'] ); ?> <?php disabled( ! Features::enabled( 'white_label' ) ); ?>> <?php esc_html_e( 'Hide BeNexe Pressley Pro from the other administrators of this site', 'pressley-pro' ); ?></label></p>
							<p class="description"><?php esc_html_e( 'The change log, permissions and connection stay visible to every administrator: the site’s owner always sees what the assistant does.', 'pressley-pro' ); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-client"><?php esc_html_e( 'Client name on reports', 'pressley-pro' ); ?></label></th>
						<td><input id="pressley-pro-client" class="regular-text" type="text" name="client_name" value="<?php echo esc_attr( $settings['client_name'] ); ?>" placeholder="<?php echo esc_attr( get_bloginfo( 'name' ) ); ?>"></td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-locale"><?php esc_html_e( 'Report language', 'pressley-pro' ); ?></label></th>
						<td><?php self::locale_select( 'pressley-pro-locale', 'report_locale', $settings['report_locale'], true ); ?></td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-agency"><?php esc_html_e( 'Agency name', 'pressley-pro' ); ?></label></th>
						<td>
							<input id="pressley-pro-agency" class="regular-text" type="text" name="agency_name" value="<?php echo esc_attr( $settings['agency_name'] ); ?>" <?php disabled( ! Features::readable( 'agency_brand' ) ); ?>>
							<?php if ( ! Features::readable( 'agency_brand' ) ) : ?>
								<p class="description"><?php esc_html_e( 'Your agency’s name and logo on reports are part of the Studio and Agency plans.', 'pressley-pro' ); ?></p>
							<?php endif; ?>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-agency-url"><?php esc_html_e( 'Agency website', 'pressley-pro' ); ?></label></th>
						<td><input id="pressley-pro-agency-url" class="regular-text" type="url" name="agency_url" value="<?php echo esc_attr( $settings['agency_url'] ); ?>" <?php disabled( ! Features::readable( 'agency_brand' ) ); ?>></td>
					</tr>
					<tr>
						<th scope="row"><label for="pressley-pro-logo"><?php esc_html_e( 'Agency logo address', 'pressley-pro' ); ?></label></th>
						<td>
							<input id="pressley-pro-logo" class="regular-text" type="url" name="agency_logo" value="<?php echo esc_attr( $settings['agency_logo'] ); ?>" <?php disabled( ! Features::readable( 'agency_brand' ) ); ?>>
							<p class="description"><?php esc_html_e( 'Copy the address of the logo from Media → Library.', 'pressley-pro' ); ?></p>
						</td>
					</tr>
				</table>
				<?php submit_button( __( 'Save settings', 'pressley-pro' ) ); ?>
			</form>
		<?php
	}

	/**
	 * Licence summary.
	 */
	private static function license_box(): void {
		$status  = License::status();
		$plan    = License::plan();
		$names   = array(
			'solo'      => 'Solo',
			'studio'    => 'Studio',
			'agency'    => 'Agency',
			'agency200' => 'Agency 200',
		);
		$account = License::adapter()->account_url();
		?>
		<div class="card" style="max-width:none">
			<h2 class="title"><?php esc_html_e( 'Licence', 'pressley-pro' ); ?></h2>
			<p>
			<?php
			if ( 'active' === $status ) {
				/* translators: %s: plan name, e.g. "Studio". */
				echo esc_html( sprintf( __( 'Active: %s plan.', 'pressley-pro' ), $names[ $plan ] ?? $plan ) );
			} elseif ( 'trial' === $status ) {
				/* translators: %s: plan name, e.g. "Studio". */
				echo esc_html( sprintf( __( 'Trial of the %s plan.', 'pressley-pro' ), $names[ $plan ] ?? $plan ) );
			} elseif ( 'expired' === $status ) {
				echo esc_html(
					License::in_grace()
						? __( 'Expired. Pro features have stopped, and what they recorded stays readable and can be exported for 30 days. Pressley’s own safety features are not affected.', 'pressley-pro' )
						: __( 'Expired. What the Pro features recorded stays in the change log. Pressley’s own safety features are not affected.', 'pressley-pro' )
				);
			} else {
				esc_html_e( 'No licence on this site. Pressley works as usual; the Pro features below are off.', 'pressley-pro' );
			}
			?>
			</p>
			<?php
			if ( ! License::adapter() instanceof License\Freemius_Adapter ) {
				self::license_key_section( $names );
			}
			?>
			<?php if ( '' !== $account ) : ?>
				<p><a class="button" href="<?php echo esc_url( $account ); ?>"><?php esc_html_e( 'Manage licence', 'pressley-pro' ); ?></a></p>
			<?php endif; ?>
		</div>
		<?php
	}

	/**
	 * Licence key: activate, check now, deactivate on this site.
	 *
	 * @param array<string,string> $names Plan names.
	 */
	private static function license_key_section( array $names ): void {
		$data   = License\Portal::stored();
		$notice = License\Portal::take_notice();
		if ( null !== $notice ) {
			self::license_notice( $notice );
		} elseif ( ! License\Portal::is_activated() && '' !== $data['last_error'] ) {
			// Learned by the daily check, e.g. the activation was removed from the account.
			self::license_notice( array( 'code' => $data['last_error'] ) );
		}
		$date_format = (string) get_option( 'date_format' );
		$time_format = (string) get_option( 'time_format' );
		?>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="<?php echo esc_attr( License\Portal::ACTION ); ?>">
			<?php wp_nonce_field( License\Portal::ACTION ); ?>
			<?php if ( License\Portal::is_activated() ) : ?>
				<?php
				$license = (array) $data['license'];
				if ( License\Portal::is_stale() ) {
					printf(
						'<div class="notice notice-warning inline"><p>%s</p></div>',
						esc_html(
							sprintf(
								/* translators: %s: date of the last answer from the licence server. */
								__( 'The licence server has not answered since %s. BeNexe Pressley Pro keeps the licence as it was then; check that this site can make outgoing connections.', 'pressley-pro' ),
								wp_date( $date_format, (int) $data['last_checked'] )
							)
						)
					);
				}
				$statuses = array(
					'active'  => __( 'Active', 'pressley-pro' ),
					'expired' => __( 'Expired', 'pressley-pro' ),
					'revoked' => __( 'Cancelled', 'pressley-pro' ),
				);
				$status   = 'active' === $license['status'] && 'expired' === License::status() ? 'expired' : (string) $license['status'];
				$plan     = '' !== $license['plan_name'] ? (string) $license['plan_name'] : ( $names[ $license['plan'] ] ?? (string) $license['plan'] );
				if ( '' !== $license['licensee'] ) {
					if ( '' !== $license['licensee_email'] ) {
						/* translators: 1: customer name, 2: customer e-mail address, partly hidden. */
						$licensed_to = sprintf( __( 'Licensed to: %1$s (%2$s)', 'pressley-pro' ), $license['licensee'], $license['licensee_email'] );
					} else {
						/* translators: %s: customer name. */
						$licensed_to = sprintf( __( 'Licensed to: %s', 'pressley-pro' ), $license['licensee'] );
					}
					echo '<p>' . esc_html( $licensed_to ) . '</p>';
				}
				?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><?php esc_html_e( 'Licence key', 'pressley-pro' ); ?></th>
						<td><code><?php echo esc_html( License\Portal::masked_key( $data['key'] ) ); ?></code></td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Plan', 'pressley-pro' ); ?></th>
						<td><?php echo esc_html( $plan ); ?></td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Status', 'pressley-pro' ); ?></th>
						<td><?php echo esc_html( $statuses[ $status ] ?? $status ); ?></td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Expires', 'pressley-pro' ); ?></th>
						<td>
							<?php
							$expires = null === $license['expires_at'] ? false : strtotime( $license['expires_at'] . ' 00:00:00 UTC' );
							echo esc_html( $expires ? wp_date( $date_format, $expires, new \DateTimeZone( 'UTC' ) ) : __( 'Does not expire', 'pressley-pro' ) );
							?>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Sites', 'pressley-pro' ); ?></th>
						<td>
							<?php
							echo esc_html(
								$license['sites_limit'] > 0
									/* translators: 1: sites using the licence, 2: sites the licence allows. */
									? sprintf( __( '%1$d of %2$d', 'pressley-pro' ), $license['sites_used'], $license['sites_limit'] )
									: (string) $license['sites_used']
							);
							?>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Last check', 'pressley-pro' ); ?></th>
						<td><?php echo esc_html( $data['last_checked'] ? wp_date( $date_format . ' ' . $time_format, (int) $data['last_checked'] ) : __( 'Never', 'pressley-pro' ) ); ?></td>
					</tr>
				</table>
				<p>
					<button type="submit" class="button" name="license_action" value="check"><?php esc_html_e( 'Check now', 'pressley-pro' ); ?></button>
					<button type="submit" class="button" name="license_action" value="deactivate"><?php esc_html_e( 'Deactivate on this site', 'pressley-pro' ); ?></button>
				</p>
			<?php else : ?>
				<p>
					<label for="pressley-pro-license-key"><?php esc_html_e( 'Licence key', 'pressley-pro' ); ?></label><br>
					<input id="pressley-pro-license-key" class="regular-text code" type="text" name="license_key" value="<?php echo esc_attr( $data['key'] ); ?>" placeholder="PRSLY-XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false">
					<button type="submit" class="button button-primary" name="license_action" value="activate"><?php esc_html_e( 'Activate', 'pressley-pro' ); ?></button>
					<?php if ( License\Portal::has_key() ) : ?>
						<button type="submit" class="button" name="license_action" value="deactivate"><?php esc_html_e( 'Remove the key from this site', 'pressley-pro' ); ?></button>
					<?php endif; ?>
				</p>
				<p class="description"><?php esc_html_e( 'Paste the key you received by e-mail after buying BeNexe Pressley Pro.', 'pressley-pro' ); ?></p>
				<?php
				$pressley_pro_lang = substr( determine_locale(), 0, 2 );
				$pressley_pro_buy  = add_query_arg( 'lang', in_array( $pressley_pro_lang, array( 'ca', 'es', 'fr', 'en' ), true ) ? $pressley_pro_lang : 'en', License\Portal::server() . '/buy' );
				?>
				<p><?php esc_html_e( 'No key yet?', 'pressley-pro' ); ?> <a href="<?php echo esc_url( $pressley_pro_buy ); ?>" target="_blank" rel="noopener noreferrer"><?php esc_html_e( 'Buy a licence', 'pressley-pro' ); ?></a></p>
			<?php endif; ?>
		</form>
		<?php
	}

	/**
	 * Says what happened to the licence, in words.
	 *
	 * @param array<string,mixed> $notice Code, and the site counts for site_limit_reached.
	 */
	private static function license_notice( array $notice ): void {
		$code = isset( $notice['code'] ) ? (string) $notice['code'] : '';
		$type = 'error';
		switch ( $code ) {
			case 'activated':
				$type = 'success';
				$text = __( 'Licence activated on this site.', 'pressley-pro' );
				break;
			case 'checked':
				$type = 'success';
				$text = __( 'Licence checked: the details below are up to date.', 'pressley-pro' );
				break;
			case 'deactivated':
				$type = 'success';
				$text = __( 'Licence deactivated on this site. This site no longer counts towards the licence.', 'pressley-pro' );
				break;
			case 'deactivated_offline':
				$type = 'warning';
				$text = __( 'The key was removed from this site, but the licence server could not be reached, so it may still count this site. Remove the site from your account if you need the place.', 'pressley-pro' );
				break;
			case 'invalid_key':
				$text = __( 'That is not a BeNexe Pressley Pro licence key. Keys look like PRSLY-XXXX-XXXX-XXXX-XXXX.', 'pressley-pro' );
				break;
			case 'invalid_request':
				$text = __( 'The licence server could not read the request. Check the key and try again.', 'pressley-pro' );
				break;
			case 'license_not_found':
				$text = __( 'No licence matches this key. Check that you copied the whole key from the e-mail you received.', 'pressley-pro' );
				break;
			case 'license_revoked':
				$text = __( 'This licence has been cancelled, so the Pro features are off. Contact BeNexe if you think this is a mistake.', 'pressley-pro' );
				break;
			case 'license_expired':
				$text = __( 'This licence has expired. Renew it in your account, then try again.', 'pressley-pro' );
				break;
			case 'site_limit_reached':
				$text = ! empty( $notice['sites_limit'] )
					/* translators: 1: sites using the licence, 2: sites the licence allows. */
					? sprintf( __( 'This licence is already in use on all the sites it allows (%1$d of %2$d). Deactivate it on a site you no longer look after, or move to a plan with more sites.', 'pressley-pro' ), (int) ( $notice['sites_used'] ?? 0 ), (int) $notice['sites_limit'] )
					: __( 'This licence is already in use on all the sites it allows. Deactivate it on a site you no longer look after, or move to a plan with more sites.', 'pressley-pro' );
				break;
			case 'activation_not_found':
				$text = __( 'This site is no longer activated for the licence; it was probably removed from your account. Activate the key again to use the Pro features here.', 'pressley-pro' );
				break;
			case 'unreachable':
				$text = __( 'The licence server could not be reached. Nothing has changed; try again in a few minutes.', 'pressley-pro' );
				break;
			default:
				$text = __( 'The licence server answered with an unexpected error. Nothing has changed; try again in a few minutes.', 'pressley-pro' );
		}
		printf( '<div class="notice notice-%s inline"><p>%s</p></div>', esc_attr( $type ), esc_html( $text ) );
	}

	/**
	 * Language picker for reports.
	 *
	 * @param string $id        Element ID.
	 * @param string $name      Field name.
	 * @param string $selected  Selected locale.
	 * @param bool   $automatic Whether to offer "site language".
	 */
	private static function locale_select( string $id, string $name, string $selected, bool $automatic = false ): void {
		$labels = array(
			'en_US' => 'English',
			'ca'    => 'Català',
			'es_ES' => 'Español',
			'fr_FR' => 'Français',
		);
		printf( '<select id="%s" name="%s">', esc_attr( $id ), esc_attr( $name ) );
		if ( $automatic ) {
			printf( '<option value="" %s>%s</option>', selected( $selected, '', false ), esc_html__( 'Site language', 'pressley-pro' ) );
		}
		foreach ( $labels as $locale => $label ) {
			printf( '<option value="%s" %s>%s</option>', esc_attr( $locale ), selected( $selected, $locale, false ), esc_html( $label ) );
		}
		echo '</select>';
	}
}
