<?php
/**
 * Tabs of the Pro screen other than the dossier.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Admin;

use Pressley\Pro\Features;
use Pressley\Pro\Hub\Child;
use Pressley\Pro\Hub\Panel;
use Pressley\Pro\Jobs\Hours;
use Pressley\Pro\Operations\Restore_Points;
use Pressley\Pro\Policy\Bridge;
use Pressley\Pro\Policy\Connections;
use Pressley\Pro\Policy\Policy;
use Pressley\Pro\Reliability\Watch;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * Policy, other plugins, menu and hours, site check, restore points, hub.
 */
final class Tabs {

	/**
	 * Tab a saved section returns to.
	 *
	 * @param string $section Section.
	 */
	public static function tab_of( string $section ): string {
		return in_array( $section, array( 'policy', 'connections' ), true ) ? 'policy' : $section;
	}

	/**
	 * Renders a tab.
	 *
	 * @param string $tab Tab key.
	 */
	public static function render( string $tab ): void {
		switch ( $tab ) {
			case 'policy':
				self::policy();
				break;
			case 'bridge':
				self::bridge();
				break;
			case 'jobs':
				self::jobs();
				break;
			case 'watch':
				self::watch();
				break;
			case 'points':
				self::points();
				break;
			case 'hub':
				self::hub();
				break;
		}
	}

	/**
	 * Saves a section posted to Admin::save().
	 *
	 * @param string $section Section.
	 */
	public static function save( string $section ): void {
		// phpcs:disable WordPress.Security.NonceVerification.Missing -- nonce checked in Admin::save().
		$text = static function ( string $key ): string {
			return isset( $_POST[ $key ] ) ? sanitize_text_field( wp_unslash( $_POST[ $key ] ) ) : '';
		};
		if ( 'policy' === $section ) {
			$changes = array();
			if ( Features::enabled( 'quiet_hours' ) ) {
				$changes['quiet_from'] = $text( 'quiet_from' );
				$changes['quiet_to']   = $text( 'quiet_to' );
			}
			if ( Features::enabled( 'injection_shield' ) ) {
				$changes['injection_shield'] = '1' === $text( 'injection_shield' );
			}
			if ( Features::enabled( 'two_person' ) ) {
				$changes['two_person_front'] = '1' === $text( 'two_person_front' );
				$changes['two_person_ids']   = $text( 'two_person_ids' );
			}
			if ( Features::enabled( 'data_masking' ) ) {
				$changes['mask_personal'] = '1' === $text( 'mask_personal' );
			}
			if ( Features::enabled( 'approval_links' ) ) {
				$changes['approval_email'] = $text( 'approval_email' );
				$changes['approval_user']  = '' !== $changes['approval_email'] ? get_current_user_id() : 0;
			}
			Settings::update( $changes );
		} elseif ( 'connections' === $section && Features::enabled( 'connection_profiles' ) ) {
			$posted = isset( $_POST['conn'] ) && is_array( $_POST['conn'] ) ? wp_unslash( $_POST['conn'] ) : array(); // phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- sanitized per field below.
			foreach ( Connections::existing() as $connection ) {
				$id   = $connection['id'];
				$rule = Connections::get( $id );
				$row  = (array) ( $posted[ $id ] ?? array() );
				if ( isset( $row['profile'] ) ) {
					$rule['profile'] = sanitize_key( (string) $row['profile'] );
				}
				if ( Features::enabled( 'connection_scopes' ) ) {
					$rule['areas'] = array_map( 'sanitize_key', (array) ( $row['areas'] ?? array() ) );
					$rule['ips']   = sanitize_text_field( (string) ( $row['ips'] ?? '' ) );
				}
				if ( Features::enabled( 'change_budget' ) && isset( $row['budget'] ) ) {
					$rule['budget'] = absint( $row['budget'] );
				}
				$expiry = isset( $row['expiry'] ) ? sanitize_key( (string) $row['expiry'] ) : 'keep';
				if ( Features::enabled( 'expiring_access' ) && 'keep' !== $expiry ) {
					$hours           = array(
						'none' => 0,
						'24h'  => 24,
						'7d'   => 168,
						'30d'  => 720,
					);
					$rule['expires'] = empty( $hours[ $expiry ] ) ? 0 : time() + $hours[ $expiry ] * HOUR_IN_SECONDS;
				}
				Connections::set( $id, $rule );
			}
		} elseif ( 'bridge' === $section && Features::enabled( 'bridge' ) ) {
			$blocked = isset( $_POST['blocked'] ) ? array_map( 'sanitize_text_field', (array) wp_unslash( $_POST['blocked'] ) ) : array();
			Bridge::save( $blocked );
		} elseif ( 'watch' === $section && Features::enabled( 'site_watch' ) ) {
			$do = $text( 'do' );
			if ( 'accept' === $do ) {
				Watch::accept();
			} elseif ( 'check' === $do ) {
				Watch::check();
			} else {
				Settings::update( array( 'watch_urls' => isset( $_POST['watch_urls'] ) ? sanitize_textarea_field( wp_unslash( $_POST['watch_urls'] ) ) : '' ) );
			}
		}
		// phpcs:enable
	}

	/**
	 * Opens a settings form.
	 *
	 * @param string $section Section.
	 */
	private static function form_open( string $section ): void {
		printf( '<form method="post" action="%s"><input type="hidden" name="action" value="%s"><input type="hidden" name="section" value="%s">', esc_url( admin_url( 'admin-post.php' ) ), esc_attr( Admin::SAVE_ACTION ), esc_attr( $section ) );
		wp_nonce_field( Admin::SAVE_ACTION );
	}

	/**
	 * Says which plan includes a feature, when it is not available.
	 *
	 * @param string $feature Feature.
	 */
	private static function locked( string $feature ): bool {
		if ( Features::enabled( $feature ) ) {
			return false;
		}
		$plan = Features::minimum( $feature );
		echo '<p><em>' . esc_html(
			'solo' === $plan
				? __( 'Available with an active BeNexe Pressley Pro licence.', 'pressley-pro' )
				: ( 'agency' === $plan ? __( 'Part of the Agency plans.', 'pressley-pro' ) : __( 'Part of the Studio and Agency plans.', 'pressley-pro' ) )
		) . '</em></p>';
		return true;
	}

	/**
	 * Policy tab.
	 */
	private static function policy(): void {
		$settings = Settings::all();
		?>
		<h2><?php esc_html_e( 'Each connection', 'pressley-pro' ); ?></h2>
		<p><?php esc_html_e( 'Give each app only the access its task needs: read-only, every change for review, or the usual permissions; for a limited time; with a daily limit.', 'pressley-pro' ); ?></p>
		<?php if ( ! self::locked( 'connection_profiles' ) ) : ?>
			<?php $connections = Connections::existing(); ?>
			<?php if ( ! $connections ) : ?>
				<p><?php esc_html_e( 'No assistant is connected yet.', 'pressley-pro' ); ?></p>
			<?php else : ?>
				<?php self::form_open( 'connections' ); ?>
				<table class="widefat striped" style="max-width:980px">
					<thead><tr>
						<th><?php esc_html_e( 'Connection', 'pressley-pro' ); ?></th>
						<th><?php esc_html_e( 'Access', 'pressley-pro' ); ?></th>
						<th><?php esc_html_e( 'Ends', 'pressley-pro' ); ?></th>
						<th><?php esc_html_e( 'Parts of the site', 'pressley-pro' ); ?></th>
						<th><?php esc_html_e( 'Changes a day', 'pressley-pro' ); ?></th>
						<th><?php esc_html_e( 'Today', 'pressley-pro' ); ?></th>
					</tr></thead>
					<tbody>
					<?php foreach ( $connections as $connection ) : ?>
						<?php
						$rule = Connections::get( $connection['id'] );
						$name = 'conn[' . $connection['id'] . ']';
						?>
						<tr>
							<td><strong><?php echo esc_html( $connection['label'] ); ?></strong></td>
							<td>
								<select name="<?php echo esc_attr( $name . '[profile]' ); ?>">
									<option value="full" <?php selected( $rule['profile'], 'full' ); ?>><?php esc_html_e( 'Usual permissions', 'pressley-pro' ); ?></option>
									<option value="review" <?php selected( $rule['profile'], 'review' ); ?>><?php esc_html_e( 'Every change waits for approval', 'pressley-pro' ); ?></option>
									<option value="drafts" <?php selected( $rule['profile'], 'drafts' ); ?>><?php esc_html_e( 'Drafts only', 'pressley-pro' ); ?></option>
									<option value="read" <?php selected( $rule['profile'], 'read' ); ?>><?php esc_html_e( 'Read only', 'pressley-pro' ); ?></option>
								</select>
							</td>
							<td>
								<?php
								if ( $rule['expires'] > 0 ) {
									echo esc_html( $rule['expires'] > time() ? wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), $rule['expires'] ) : __( 'Ended', 'pressley-pro' ) );
								} else {
									esc_html_e( 'Never', 'pressley-pro' );
								}
								?>
								<br>
								<select name="<?php echo esc_attr( $name . '[expiry]' ); ?>" <?php disabled( ! Features::enabled( 'expiring_access' ) ); ?>>
									<option value="keep"><?php esc_html_e( 'Keep', 'pressley-pro' ); ?></option>
									<option value="24h"><?php esc_html_e( 'Ends in 24 hours', 'pressley-pro' ); ?></option>
									<option value="7d"><?php esc_html_e( 'Ends in 7 days', 'pressley-pro' ); ?></option>
									<option value="30d"><?php esc_html_e( 'Ends in 30 days', 'pressley-pro' ); ?></option>
									<option value="none"><?php esc_html_e( 'Never ends', 'pressley-pro' ); ?></option>
								</select>
							</td>
							<td>
								<?php
								$area_labels = array(
									'content' => __( 'Content', 'pressley-pro' ),
									'design'  => __( 'Design', 'pressley-pro' ),
									'store'   => __( 'Shop', 'pressley-pro' ),
									'system'  => __( 'System', 'pressley-pro' ),
								);
								foreach ( $area_labels as $area => $area_label ) {
									printf(
										'<label style="display:block"><input type="checkbox" name="%s" value="%s" %s %s> %s</label>',
										esc_attr( $name . '[areas][]' ),
										esc_attr( $area ),
										checked( in_array( $area, $rule['areas'], true ), true, false ),
										disabled( ! Features::enabled( 'connection_scopes' ), true, false ),
										esc_html( $area_label )
									);
								}
								?>
								<span class="description"><?php esc_html_e( 'None ticked = all you allow in Permissions', 'pressley-pro' ); ?></span>
								<br><input type="text" class="regular-text" style="max-width:220px;margin-top:6px" name="<?php echo esc_attr( $name . '[ips]' ); ?>" value="<?php echo esc_attr( implode( ', ', $rule['ips'] ) ); ?>" placeholder="<?php esc_attr_e( 'Any address', 'pressley-pro' ); ?>" <?php disabled( ! Features::enabled( 'connection_scopes' ) ); ?>>
								<br><span class="description"><?php esc_html_e( 'Only from these addresses (e.g. 203.0.113.7, 198.51.100.0/24)', 'pressley-pro' ); ?></span>
							</td>
							<td><input type="number" min="0" max="10000" class="small-text" name="<?php echo esc_attr( $name . '[budget]' ); ?>" value="<?php echo esc_attr( (string) $rule['budget'] ); ?>" <?php disabled( ! Features::enabled( 'change_budget' ) ); ?>> <span class="description"><?php esc_html_e( '0 = no limit', 'pressley-pro' ); ?></span></td>
							<td><?php echo esc_html( (string) Policy::count_today( $connection['id'] ) ); ?></td>
						</tr>
					<?php endforeach; ?>
					</tbody>
				</table>
				<?php submit_button( __( 'Save connections', 'pressley-pro' ) ); ?>
				</form>
			<?php endif; ?>
		<?php endif; ?>

		<h2><?php esc_html_e( 'Rules for every connection', 'pressley-pro' ); ?></h2>
		<?php self::form_open( 'policy' ); ?>
		<table class="form-table" role="presentation">
			<tr>
				<th scope="row"><?php esc_html_e( 'Quiet hours', 'pressley-pro' ); ?></th>
				<td>
					<?php if ( ! self::locked( 'quiet_hours' ) ) : ?>
						<label><?php esc_html_e( 'From', 'pressley-pro' ); ?> <input type="time" name="quiet_from" value="<?php echo esc_attr( $settings['quiet_from'] ); ?>"></label>
						<label><?php esc_html_e( 'To', 'pressley-pro' ); ?> <input type="time" name="quiet_to" value="<?php echo esc_attr( $settings['quiet_to'] ); ?>"></label>
						<p class="description"><?php esc_html_e( 'Changes the assistant makes in these hours wait for approval instead of going live. Leave empty for none.', 'pressley-pro' ); ?></p>
					<?php endif; ?>
				</td>
			</tr>
			<tr>
				<th scope="row"><?php esc_html_e( 'Hidden instructions', 'pressley-pro' ); ?></th>
				<td>
					<?php if ( ! self::locked( 'injection_shield' ) ) : ?>
						<label><input type="checkbox" name="injection_shield" value="1" <?php checked( $settings['injection_shield'] ); ?>> <?php esc_html_e( 'After the assistant reads text written by visitors (comments, reviews, form entries, messages), its changes wait for approval for 30 minutes', 'pressley-pro' ); ?></label>
						<p class="description"><?php esc_html_e( 'Text from visitors can hide instructions aimed at the assistant. This way nothing it changes after reading such text goes live without you.', 'pressley-pro' ); ?></p>
					<?php endif; ?>
				</td>
			</tr>
			<tr>
				<th scope="row"><?php esc_html_e( 'Personal data', 'pressley-pro' ); ?></th>
				<td>
					<?php if ( ! self::locked( 'data_masking' ) ) : ?>
						<label><input type="checkbox" name="mask_personal" value="1" <?php checked( $settings['mask_personal'] ); ?>> <?php esc_html_e( 'Mask e-mail addresses, phone numbers, IBANs and card numbers in what other plugins (orders, forms, comments) hand to the assistant', 'pressley-pro' ); ?></label>
						<p class="description"><?php esc_html_e( 'An assistant hosted by Anthropic or OpenAI keeps what it reads. With this on, your customers’ contact details never leave the site through it. The site’s own pages are not masked.', 'pressley-pro' ); ?></p>
					<?php endif; ?>
				</td>
			</tr>
			<tr>
				<th scope="row"><?php esc_html_e( 'Two people', 'pressley-pro' ); ?></th>
				<td>
					<?php if ( ! self::locked( 'two_person' ) ) : ?>
						<label><input type="checkbox" name="two_person_front" value="1" <?php checked( $settings['two_person_front'] ); ?>> <?php esc_html_e( 'The front page', 'pressley-pro' ); ?></label>
						<p><label><?php esc_html_e( 'and these pages or products (IDs, separated by commas):', 'pressley-pro' ); ?> <input type="text" class="regular-text" name="two_person_ids" value="<?php echo esc_attr( implode( ', ', $settings['two_person_ids'] ) ); ?>"></label></p>
						<p class="description"><?php esc_html_e( 'A change to these pages goes live only after two different people approve it. Use it for prices, legal pages and the front page.', 'pressley-pro' ); ?></p>
					<?php endif; ?>
				</td>
			</tr>
			<tr>
				<th scope="row"><?php esc_html_e( 'Approve by e-mail', 'pressley-pro' ); ?></th>
				<td>
					<?php if ( ! self::locked( 'approval_links' ) ) : ?>
						<input type="email" class="regular-text" name="approval_email" value="<?php echo esc_attr( $settings['approval_email'] ); ?>" placeholder="client@example.com">
						<p class="description">
							<?php esc_html_e( 'When a change waits for approval, this person receives a link to see exactly what would change and approve or reject it, without a WordPress account. The link works for 72 hours. Decisions are made on your behalf and recorded with this address.', 'pressley-pro' ); ?>
						</p>
					<?php endif; ?>
				</td>
			</tr>
		</table>
		<?php submit_button( __( 'Save rules', 'pressley-pro' ) ); ?>
		</form>
		<?php
	}

	/**
	 * Other plugins' abilities.
	 */
	private static function bridge(): void {
		?>
		<p><?php esc_html_e( 'Other plugins (WooCommerce, Elementor, SEO and form plugins…) can offer their own abilities to the assistant. Pressley already refuses those that return personal data or delete things. Here you decide about the rest. Abilities that appear after a plugin update stay blocked until you save this list again.', 'pressley-pro' ); ?></p>
		<?php
		if ( self::locked( 'bridge' ) ) {
			return;
		}
		$inventory = Bridge::inventory();
		if ( ! $inventory ) {
			echo '<p>' . esc_html__( 'No other plugin offers abilities on this site.', 'pressley-pro' ) . '</p>';
			return;
		}
		$labels = array(
			'personal_data' => __( 'Refused by Pressley: personal data', 'pressley-pro' ),
			'duplicate'     => __( 'Refused by Pressley: use Pressley’s own tool', 'pressley-pro' ),
			'blocked'       => __( 'Refused by Pressley', 'pressley-pro' ),
			'readonly'      => __( 'Reads only', 'pressley-pro' ),
			'unknown'       => __( 'Changes things: follows your Permissions', 'pressley-pro' ),
		);
		self::form_open( 'bridge' );
		?>
		<table class="widefat striped" style="max-width:980px">
			<thead><tr><th><?php esc_html_e( 'Block', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Ability', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Pressley’s rule', 'pressley-pro' ); ?></th></tr></thead>
			<tbody>
			<?php foreach ( $inventory as $ability ) : ?>
				<?php $refused = 'refuse' === $ability['verdict']; ?>
				<tr>
					<td><input type="checkbox" name="blocked[]" value="<?php echo esc_attr( $ability['name'] ); ?>" <?php checked( $ability['blocked'] || $refused ); ?> <?php disabled( $refused ); ?>></td>
					<td><code><?php echo esc_html( $ability['name'] ); ?></code> <?php echo esc_html( $ability['label'] ); ?>
						<?php if ( $ability['new'] && null !== get_option( Bridge::KNOWN_OPTION, null ) ) : ?>
							<strong><?php esc_html_e( 'New: blocked until you save', 'pressley-pro' ); ?></strong>
						<?php endif; ?>
					</td>
					<td><?php echo esc_html( $labels[ $ability['reason'] ] ?? $ability['reason'] ); ?></td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
		<?php
		submit_button( __( 'Save the list', 'pressley-pro' ) );
		echo '</form>';
	}

	/**
	 * Menu and opening hours.
	 */
	private static function jobs(): void {
		?>
		<h2><?php esc_html_e( 'Menu or price list', 'pressley-pro' ); ?></h2>
		<?php if ( ! self::locked( 'menu' ) ) : ?>
			<p><?php esc_html_e( 'Send the assistant a photo or PDF of the menu and ask it to update the page. It keeps the menu as data and tells you exactly what changed (“Paella 16 € → 18 €, 2 dishes removed”). Show it on a page with the shortcode:', 'pressley-pro' ); ?> <code>[pressley_menu]</code></p>
		<?php endif; ?>
		<h2><?php esc_html_e( 'Opening hours', 'pressley-pro' ); ?></h2>
		<?php if ( ! self::locked( 'hours' ) ) : ?>
			<p><?php esc_html_e( 'Ask the assistant to change the hours or add a holiday closing: it updates every place they appear at once, and the notice disappears by itself after the last day. Shortcodes:', 'pressley-pro' ); ?> <code>[pressley_hours]</code> <code>[pressley_open_now]</code> <code>[pressley_hours_notice]</code></p>
			<pre style="background:#fff;padding:12px;max-width:640px;white-space:pre-wrap"><?php echo esc_html( Hours::text( Hours::get() ) ); ?></pre>
		<?php endif; ?>
		<h2><?php esc_html_e( 'Product prices from a spreadsheet', 'pressley-pro' ); ?></h2>
		<?php if ( ! self::locked( 'price_import' ) ) : ?>
			<p><?php esc_html_e( 'Give the assistant the spreadsheet: it first shows what would change (“42 prices, 3 products not found”) and applies it only when you agree. The whole import is one line in the change log and one Undo.', 'pressley-pro' ); ?></p>
		<?php endif; ?>
		<?php
	}

	/**
	 * Site check.
	 */
	private static function watch(): void {
		?>
		<p><?php esc_html_e( 'After every plugin, theme or WordPress update, and once a day, the key pages are loaded as a visitor would see them. If one answers with an error, shows a PHP error or loses most of its text, you get an e-mail and a notice here.', 'pressley-pro' ); ?></p>
		<?php
		if ( self::locked( 'site_watch' ) ) {
			return;
		}
		$state = Watch::state();
		?>
		<table class="widefat striped" style="max-width:980px">
			<thead><tr><th><?php esc_html_e( 'Page', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Last check', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Result', 'pressley-pro' ); ?></th></tr></thead>
			<tbody>
			<?php foreach ( Watch::urls() as $url ) : ?>
				<?php $entry = $state[ $url ] ?? array(); ?>
				<tr>
					<td><a href="<?php echo esc_url( $url ); ?>"><?php echo esc_html( $url ); ?></a></td>
					<td><?php echo esc_html( isset( $entry['last']['time'] ) ? wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) $entry['last']['time'] ) : '—' ); ?></td>
					<td>
						<?php
						if ( ! isset( $entry['last'] ) ) {
							esc_html_e( 'Not checked yet', 'pressley-pro' );
						} elseif ( '' !== (string) $entry['problem'] ) {
							echo esc_html( $entry['problem'] );
						} elseif ( 0 === (int) $entry['last']['status'] ) {
							esc_html_e( 'Cannot be checked: this server cannot load its own pages. Ask the hosting provider to allow it (a “loopback request”).', 'pressley-pro' );
						} else {
							esc_html_e( 'Looks fine', 'pressley-pro' );
						}
						?>
					</td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
		<p>
			<?php self::form_open( 'watch' ); ?>
			<input type="hidden" name="do" value="check">
			<?php submit_button( __( 'Check now', 'pressley-pro' ), 'secondary', 'submit', false ); ?>
			</form>
		</p>
		<?php self::form_open( 'watch' ); ?>
		<input type="hidden" name="do" value="accept">
		<?php submit_button( __( 'The pages are right as they are now', 'pressley-pro' ), 'secondary', 'submit', false ); ?>
		</form>
		<h3><?php esc_html_e( 'More pages to check', 'pressley-pro' ); ?></h3>
		<?php self::form_open( 'watch' ); ?>
		<textarea name="watch_urls" rows="4" class="large-text" style="max-width:640px" placeholder="<?php echo esc_attr( home_url( '/contact/' ) ); ?>"><?php echo esc_textarea( (string) Settings::get( 'watch_urls' ) ); ?></textarea>
		<p class="description"><?php esc_html_e( 'One address of this site per line. The front page, locked pages and pages that need two approvals are always checked.', 'pressley-pro' ); ?></p>
		<?php submit_button( __( 'Save pages', 'pressley-pro' ) ); ?>
		</form>
		<?php
	}

	/**
	 * Restore points.
	 */
	private static function points(): void {
		?>
		<p><?php esc_html_e( 'Mark a moment before a big round of changes (“before the summer menu”). If it goes wrong, go back: every change made after it is undone, newest first, with Pressley’s own Undo.', 'pressley-pro' ); ?></p>
		<?php
		if ( self::locked( 'restore_points' ) ) {
			return;
		}
		$result = get_transient( 'pressley_pro_rollback_' . get_current_user_id() );
		if ( is_array( $result ) && isset( $_GET['rolled'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- display only.
			/* translators: %d: number of changes. */
			echo '<div class="notice notice-info"><p>' . esc_html( sprintf( __( 'Changes undone: %d.', 'pressley-pro' ), (int) $result['undone'] ) ) . '</p>';
			foreach ( (array) $result['failed'] as $line ) {
				echo '<p>' . esc_html( $line ) . '</p>';
			}
			echo '</div>';
			delete_transient( 'pressley_pro_rollback_' . get_current_user_id() );
		}
		?>
		<?php self::scheduled(); ?>
		<h2><?php esc_html_e( 'Restore points', 'pressley-pro' ); ?></h2>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="<?php echo esc_attr( Restore_Points::CREATE_ACTION ); ?>">
			<?php wp_nonce_field( Restore_Points::CREATE_ACTION ); ?>
			<input type="text" name="name" class="regular-text" placeholder="<?php esc_attr_e( 'Before the summer menu', 'pressley-pro' ); ?>">
			<?php submit_button( __( 'Create a restore point', 'pressley-pro' ), 'primary', 'submit', false ); ?>
		</form>
		<table class="widefat striped" style="max-width:980px;margin-top:16px">
			<thead><tr><th><?php esc_html_e( 'Point', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Created', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Changes since', 'pressley-pro' ); ?></th><th></th></tr></thead>
			<tbody>
			<?php foreach ( Restore_Points::all() as $point ) : ?>
				<?php $after = Restore_Points::changes_after( $point ); ?>
				<tr>
					<td><strong><?php echo esc_html( $point['name'] ); ?></strong></td>
					<td><?php echo esc_html( wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), (int) strtotime( $point['gmt'] . ' UTC' ) ) . ' · ' . $point['user'] ); ?></td>
					<td><?php echo esc_html( (string) count( $after ) ); ?></td>
					<td>
						<?php if ( $after ) : ?>
							<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
								<input type="hidden" name="action" value="<?php echo esc_attr( Restore_Points::ROLLBACK ); ?>">
								<input type="hidden" name="point" value="<?php echo esc_attr( $point['id'] ); ?>">
								<?php wp_nonce_field( Restore_Points::ROLLBACK ); ?>
								<?php submit_button( __( 'Go back to this point', 'pressley-pro' ), 'secondary small', 'submit', false ); ?>
							</form>
						<?php endif; ?>
					</td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
		<?php
	}

	/**
	 * Waiting changes that can be approved for a date and time.
	 */
	private static function scheduled(): void {
		?>
		<h2><?php esc_html_e( 'Approve for a date', 'pressley-pro' ); ?></h2>
		<p><?php esc_html_e( 'Approve a waiting change now so that it goes live at a set time (“the new prices from 1 January”). Until then the site keeps the current version.', 'pressley-pro' ); ?></p>
		<?php
		if ( self::locked( 'scheduled_approval' ) ) {
			return;
		}
		$pending   = \Pressley\Changes::query(
			array(
				'status'   => 'pending',
				'per_page' => 50,
			)
		);
		$scheduled = \Pressley\Pro\Operations\Schedule::all();
		if ( ! $pending['items'] ) {
			echo '<p>' . esc_html__( 'Nothing is waiting for approval.', 'pressley-pro' ) . '</p>';
			return;
		}
		?>
		<table class="widefat striped" style="max-width:980px">
			<tbody>
			<?php foreach ( $pending['items'] as $row ) : ?>
				<?php $at = (int) ( $scheduled[ (int) $row['id'] ]['at'] ?? 0 ); ?>
				<tr>
					<td><strong><?php echo esc_html( (string) $row['summary'] ); ?></strong><br><?php echo esc_html( (string) $row['object_title'] ); ?></td>
					<td>
						<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
							<input type="hidden" name="action" value="<?php echo esc_attr( \Pressley\Pro\Operations\Schedule::ACTION ); ?>">
							<input type="hidden" name="change" value="<?php echo esc_attr( (string) $row['id'] ); ?>">
							<?php wp_nonce_field( \Pressley\Pro\Operations\Schedule::ACTION ); ?>
							<input type="datetime-local" name="at" value="<?php echo esc_attr( $at ? wp_date( 'Y-m-d\TH:i', $at ) : '' ); ?>">
							<?php submit_button( $at ? __( 'Change the time', 'pressley-pro' ) : __( 'Approve for this time', 'pressley-pro' ), 'secondary small', 'submit', false ); ?>
						</form>
						<?php if ( $at ) : ?>
							<?php /* translators: %s: date and time. */ ?>
							<span class="description"><?php echo esc_html( sprintf( __( 'Goes live on %s. Clear the time and save to cancel.', 'pressley-pro' ), wp_date( get_option( 'date_format' ) . ' ' . get_option( 'time_format' ), $at ) ) ); ?></span>
						<?php endif; ?>
					</td>
				</tr>
			<?php endforeach; ?>
			</tbody>
		</table>
		<?php
	}

	/**
	 * Hub: this site's key, and the client sites.
	 */
	private static function hub(): void {
		?>
		<p><?php esc_html_e( 'For agencies: see every client site’s waiting changes, this month’s figures and the site check in one screen, and approve or reject from here. Install BeNexe Pressley Pro on the agency’s own site and on each client site, create a hub key on each client site, and add the sites below.', 'pressley-pro' ); ?></p>
		<?php
		if ( self::locked( 'hub' ) ) {
			return;
		}
		$message = get_transient( 'pressley_pro_hub_msg_' . get_current_user_id() );
		if ( $message ) {
			echo '<div class="notice notice-info"><p><code style="white-space:normal">' . esc_html( (string) $message ) . '</code></p></div>';
			delete_transient( 'pressley_pro_hub_msg_' . get_current_user_id() );
		}
		$sites = Panel::sites();
		if ( $sites ) :
			?>
			<h2><?php esc_html_e( 'Client sites', 'pressley-pro' ); ?></h2>
			<table class="widefat striped">
				<thead><tr><th><?php esc_html_e( 'Site', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Waiting', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'This month', 'pressley-pro' ); ?></th><th><?php esc_html_e( 'Site check', 'pressley-pro' ); ?></th><th></th></tr></thead>
				<tbody>
				<?php
				$pending_all = array();
				foreach ( $sites as $id => $site ) :
					$summary = Panel::summary( $id );
					$error   = (string) ( $summary['error'] ?? '' );
					foreach ( (array) ( $summary['pending'] ?? array() ) as $change ) {
						$pending_all[] = array( $id, $site['label'], $change );
					}
					?>
					<tr>
						<td><strong><?php echo esc_html( $site['label'] ); ?></strong><br><a href="<?php echo esc_url( $site['url'] ); ?>"><?php echo esc_html( $site['url'] ); ?></a></td>
						<?php if ( '' !== $error ) : ?>
							<td colspan="3"><?php echo esc_html( $error ); ?></td>
						<?php else : ?>
							<td><?php echo esc_html( (string) count( (array) $summary['pending'] ) ); ?></td>
							<td><?php echo esc_html( (string) (int) ( $summary['month']['applied'] ?? 0 ) ); ?></td>
							<td><?php echo esc_html( $summary['problems'] ? implode( ' · ', wp_list_pluck( $summary['problems'], 'problem' ) ) : __( 'Looks fine', 'pressley-pro' ) ); ?></td>
						<?php endif; ?>
						<td>
							<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
								<input type="hidden" name="action" value="<?php echo esc_attr( Panel::REMOVE ); ?>">
								<input type="hidden" name="site" value="<?php echo esc_attr( $id ); ?>">
								<?php wp_nonce_field( Panel::REMOVE ); ?>
								<?php submit_button( __( 'Remove', 'pressley-pro' ), 'link-delete small', 'submit', false ); ?>
							</form>
						</td>
					</tr>
				<?php endforeach; ?>
				</tbody>
			</table>

			<h2><?php esc_html_e( 'Waiting for approval on client sites', 'pressley-pro' ); ?></h2>
			<?php if ( ! $pending_all ) : ?>
				<p><?php esc_html_e( 'Nothing is waiting.', 'pressley-pro' ); ?></p>
			<?php else : ?>
				<table class="widefat striped">
					<tbody>
					<?php foreach ( $pending_all as list( $id, $label, $change ) ) : ?>
						<tr>
							<td><?php echo esc_html( $label ); ?></td>
							<td><strong><?php echo esc_html( (string) $change['summary'] ); ?></strong><br><?php echo esc_html( trim( $change['item'] . ' · ' . $change['by'] . ' · ' . $change['via'], ' ·' ) ); ?></td>
							<td>
								<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
									<input type="hidden" name="action" value="<?php echo esc_attr( Panel::DECIDE ); ?>">
									<input type="hidden" name="site" value="<?php echo esc_attr( $id ); ?>">
									<input type="hidden" name="change" value="<?php echo esc_attr( (string) $change['id'] ); ?>">
									<?php wp_nonce_field( Panel::DECIDE ); ?>
									<button class="button button-primary" name="decision" value="approve"><?php esc_html_e( 'Approve', 'pressley-pro' ); ?></button>
									<button class="button" name="decision" value="reject"><?php esc_html_e( 'Reject', 'pressley-pro' ); ?></button>
								</form>
							</td>
						</tr>
					<?php endforeach; ?>
					</tbody>
				</table>
			<?php endif; ?>

			<h2><?php esc_html_e( 'Policy template', 'pressley-pro' ); ?></h2>
			<?php if ( ! self::locked( 'policy_templates' ) ) : ?>
				<p><?php esc_html_e( 'Copy this site’s rules (approval lock, quiet hours, hidden-instruction protection, two people for the front page) to every client site.', 'pressley-pro' ); ?></p>
				<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
					<input type="hidden" name="action" value="<?php echo esc_attr( Panel::PUSH ); ?>">
					<?php wp_nonce_field( Panel::PUSH ); ?>
					<?php submit_button( __( 'Apply to every site', 'pressley-pro' ), 'secondary', 'submit', false ); ?>
				</form>
			<?php endif; ?>
		<?php endif; ?>

		<h2><?php esc_html_e( 'Add client sites', 'pressley-pro' ); ?></h2>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="<?php echo esc_attr( Panel::ADD ); ?>">
			<?php wp_nonce_field( Panel::ADD ); ?>
			<textarea name="sites" rows="5" class="large-text" placeholder="Restaurant El Roure | https://elroure.example | phub_…"></textarea>
			<p class="description"><?php esc_html_e( 'One site per line: name | address | hub key. You can paste a whole list at once, for example exported from another site manager and completed with the keys.', 'pressley-pro' ); ?></p>
			<?php submit_button( __( 'Add sites', 'pressley-pro' ), 'secondary' ); ?>
		</form>

		<h2><?php esc_html_e( 'This site’s hub key', 'pressley-pro' ); ?></h2>
		<p><?php echo esc_html( Child::has_key() ? __( 'A hub can reach this site. Creating a new key replaces the old one.', 'pressley-pro' ) : __( 'No hub can reach this site.', 'pressley-pro' ) ); ?></p>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>" style="display:inline">
			<input type="hidden" name="action" value="<?php echo esc_attr( Panel::KEY ); ?>">
			<?php wp_nonce_field( Panel::KEY ); ?>
			<button class="button" name="do" value="create"><?php esc_html_e( 'Create a hub key', 'pressley-pro' ); ?></button>
			<?php if ( Child::has_key() ) : ?>
				<button class="button button-link-delete" name="do" value="revoke"><?php esc_html_e( 'Remove the key', 'pressley-pro' ); ?></button>
			<?php endif; ?>
		</form>
		<?php
	}
}
