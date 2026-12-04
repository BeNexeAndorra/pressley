<?php
/**
 * Approving a change from an e-mail link, outside the dashboard.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Operations;

use Pressley\Changes;
use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * When the assistant proposes a change, the person named in the settings
 * (often the client, who has no WordPress account) receives an e-mail with a
 * link. The link opens a page on the site with exactly what would change,
 * and Approve / Reject buttons.
 *
 * The link is the credential: it names one change, expires after LINK_HOURS,
 * and is signed with the site's secret keys. It only works while the change
 * is waiting, so it cannot be used twice. The decision is carried out on
 * behalf of the administrator chosen in the settings, and the dossier records
 * who decided through the link.
 */
final class Approval_Links {

	public const LINK_HOURS = 72;
	public const QUERY      = 'pressley-review';

	/**
	 * Address of the person deciding through the current link, if any.
	 *
	 * @var string
	 */
	public static string $deciding = '';

	/**
	 * Registers the hooks.
	 */
	public static function register(): void {
		add_action( 'pressley_change_proposed', array( __CLASS__, 'send' ), 30 );
		add_action( 'template_redirect', array( __CLASS__, 'page' ), 1 );
	}

	/**
	 * Signed link for a change.
	 *
	 * @param int $id Change ID.
	 */
	public static function url( int $id ): string {
		$expires = time() + self::LINK_HOURS * HOUR_IN_SECONDS;
		return add_query_arg(
			array(
				self::QUERY => $id . '.' . $expires . '.' . self::signature( $id, $expires ),
			),
			home_url( '/' )
		);
	}

	/**
	 * E-mails the link when a change is proposed.
	 *
	 * @param int $id Change ID.
	 */
	public static function send( $id ): void {
		$to = (string) Settings::get( 'approval_email' );
		if ( '' === $to || ! Features::enabled( 'approval_links' ) || ! (int) Settings::get( 'approval_user' ) ) {
			return;
		}
		$row = Changes::get( (int) $id );
		if ( ! $row ) {
			return;
		}
		$body = sprintf(
			/* translators: 1: site name, 2: summary of the change. */
			__( 'The assistant proposed a change on %1$s: %2$s', 'pressley-pro' ),
			get_bloginfo( 'name' ),
			$row['summary']
		) . "\n\n" . __( 'Nothing is published until you approve it. See exactly what would change and decide here:', 'pressley-pro' ) . "\n" . self::url( (int) $id ) . "\n\n" .
		/* translators: %d: hours. */
		sprintf( __( 'The link works for %d hours.', 'pressley-pro' ), self::LINK_HOURS );
		wp_mail(
			$to,
			/* translators: %s: site name. */
			sprintf( __( '[%s] A change is waiting for your approval', 'pressley-pro' ), get_bloginfo( 'name' ) ),
			$body
		);
	}

	/**
	 * Serves the review page and carries out the decision.
	 */
	public static function page(): void {
		if ( ! isset( $_GET[ self::QUERY ] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- the signed token is the credential.
			return;
		}
		$token = sanitize_text_field( wp_unslash( $_GET[ self::QUERY ] ) ); // phpcs:ignore WordPress.Security.NonceVerification.Recommended -- verified below.
		nocache_headers();
		header( 'X-Robots-Tag: noindex' );
		header( 'Referrer-Policy: no-referrer' );
		$id = self::verify( $token );
		if ( ! $id || ! Features::readable( 'approval_links' ) ) {
			self::output( __( 'This link is not valid or has expired.', 'pressley-pro' ), '' );
		}
		$row = Changes::get( $id );
		if ( ! $row || 'pending' !== $row['status'] ) {
			self::output( __( 'This change has already been decided, or it no longer exists.', 'pressley-pro' ), '' );
		}

		if ( 'POST' === strtoupper( sanitize_key( wp_unslash( $_SERVER['REQUEST_METHOD'] ?? '' ) ) ) && isset( $_POST['decision'] ) ) { // phpcs:ignore WordPress.Security.NonceVerification.Missing -- the signed token is the credential.
			$decision = sanitize_key( wp_unslash( $_POST['decision'] ) ); // phpcs:ignore WordPress.Security.NonceVerification.Missing -- the signed token is the credential.
			wp_set_current_user( (int) Settings::get( 'approval_user' ) );
			self::$deciding = (string) Settings::get( 'approval_email' );
			$result         = 'approve' === $decision ? Changes::approve( $id ) : Changes::reject( $id );
			wp_set_current_user( 0 );
			if ( is_wp_error( $result ) ) {
				self::output( $result->get_error_message(), '' );
			}
			self::output( 'approve' === $decision ? __( 'Approved. The change is live.', 'pressley-pro' ) : __( 'Rejected. Nothing was published.', 'pressley-pro' ), '' );
		}

		self::output( (string) $row['summary'], self::review_html( $row ) . self::buttons() );
	}

	/**
	 * What would change, as HTML.
	 *
	 * @param array<string,mixed> $row Change.
	 */
	private static function review_html( array $row ): string {
		$review = Changes::review( $row );
		$html   = '';
		foreach ( $review['items'] as $item ) {
			$html .= '<h2>' . esc_html( (string) $item['title'] ) . '</h2>';
			foreach ( $item['fields'] as $field ) {
				$html .= '<h3>' . esc_html( (string) $field['label'] ) . '</h3>';
				$pairs = isset( $field['hunks'] ) ? (array) $field['hunks'] : array( $field );
				foreach ( $pairs as $pair ) {
					$html .= '<div class="pair"><p class="before">' . esc_html( (string) ( $pair['before'] ?? '' ) ) . '</p><p class="after">' . esc_html( (string) ( $pair['after'] ?? '' ) ) . '</p></div>';
				}
			}
		}
		if ( '' === $html && ( '' !== (string) $row['before_text'] || '' !== (string) $row['after_text'] ) ) {
			$html = '<div class="pair"><p class="before">' . esc_html( (string) $row['before_text'] ) . '</p><p class="after">' . esc_html( (string) $row['after_text'] ) . '</p></div>';
		}
		foreach ( $review['links_added'] as $link ) {
			/* translators: %s: web address. */
			$html .= '<p class="link">' . esc_html( sprintf( __( 'New link: %s', 'pressley-pro' ), $link ) ) . '</p>';
		}
		return $html;
	}

	/**
	 * Decision buttons.
	 */
	private static function buttons(): string {
		return '<form method="post" class="decide"><button name="decision" value="approve" class="approve">' . esc_html__( 'Approve and publish', 'pressley-pro' ) . '</button> <button name="decision" value="reject">' . esc_html__( 'Reject', 'pressley-pro' ) . '</button></form>';
	}

	/**
	 * Prints a minimal page and stops.
	 *
	 * @param string $title Heading.
	 * @param string $body  Body HTML (already escaped).
	 */
	private static function output( string $title, string $body ): void {
		header( 'Content-Type: text/html; charset=utf-8' );
		echo '<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>' . esc_html( get_bloginfo( 'name' ) ) . '</title><style>body{margin:0;background:#fff;color:#1d2327;font:15px/1.5 -apple-system,"Segoe UI",Roboto,Arial,sans-serif}main{max-width:760px;margin:0 auto;padding:32px 20px}h1{font-size:22px}h2{font-size:17px;margin-top:28px}h3{font-size:13px;text-transform:uppercase;color:#50575e}.pair p{margin:4px 0;padding:8px 10px;border-radius:4px;white-space:pre-wrap}.before{background:#fcf0f1;text-decoration:line-through}.after{background:#edfaef}.decide{margin-top:32px}button{font:inherit;padding:10px 18px;border-radius:4px;border:1px solid #8c8f94;background:#fff;cursor:pointer}button.approve{background:#0e1a2b;color:#fff;border-color:#0e1a2b}</style></head><body><main>';
		echo '<p>' . esc_html( get_bloginfo( 'name' ) ) . '</p><h1>' . esc_html( $title ) . '</h1>';
		echo $body; // phpcs:ignore WordPress.Security.EscapeOutput.OutputNotEscaped -- built from escaped parts.
		echo '</main></body></html>';
		exit;
	}

	/**
	 * Change ID of a valid token, or 0.
	 *
	 * @param string $token Token.
	 */
	private static function verify( string $token ): int {
		if ( ! preg_match( '/^(\d+)\.(\d+)\.([a-f0-9]{64})$/', $token, $parts ) ) {
			return 0;
		}
		$id      = (int) $parts[1];
		$expires = (int) $parts[2];
		if ( $expires < time() || ! hash_equals( self::signature( $id, $expires ), $parts[3] ) ) {
			return 0;
		}
		return $id;
	}

	/**
	 * HMAC of a change ID and expiry with the site's secret keys.
	 *
	 * @param int $id      Change ID.
	 * @param int $expires Expiry.
	 */
	private static function signature( int $id, int $expires ): string {
		return hash_hmac( 'sha256', 'pressley-review|' . $id . '|' . $expires, wp_salt( 'auth' ) );
	}
}
