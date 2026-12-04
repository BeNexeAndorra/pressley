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
 * Pressley → Pro: licence, dossier export, client report and report settings.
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
	 * Adds Pressley → Pro.
	 */
	public static function menu(): void {
		add_submenu_page( 'pressley', 'Pressley Pro', 'Pro', 'manage_options', self::SLUG, array( __CLASS__, 'render' ) );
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
			<h1>Pressley Pro</h1>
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
				<p><em><?php esc_html_e( 'Available with an active Pressley Pro licence.', 'pressley-pro' ); ?></em></p>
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
				<p><em><?php esc_html_e( 'Available with an active Pressley Pro licence.', 'pressley-pro' ); ?></em></p>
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
			<?php if ( '' !== $account ) : ?>
				<p><a class="button" href="<?php echo esc_url( $account ); ?>"><?php esc_html_e( 'Manage licence', 'pressley-pro' ); ?></a></p>
			<?php endif; ?>
		</div>
		<?php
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
