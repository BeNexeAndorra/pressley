<?php
/**
 * Monthly client report.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Dossier;

use Pressley\Pro\Features;
use Pressley\Pro\Settings;

defined( 'ABSPATH' ) || exit;

/**
 * A plain, printable page: what changed on the client's site this month,
 * who asked, and whether a person approved it. "Print" saves it as PDF.
 */
final class Report {

	/**
	 * Numeric date format of the report's language.
	 *
	 * @var string
	 */
	private static string $date_format = 'd/m/Y';

	/**
	 * Name of a month, from the add-on's own translations (the site may not
	 * have WordPress's own language files for the report's language).
	 *
	 * @param int $month 1-12.
	 */
	private static function month_name( int $month ): string {
		$names = array(
			1  => __( 'January', 'pressley-pro' ),
			2  => __( 'February', 'pressley-pro' ),
			3  => __( 'March', 'pressley-pro' ),
			4  => __( 'April', 'pressley-pro' ),
			5  => __( 'May', 'pressley-pro' ),
			6  => __( 'June', 'pressley-pro' ),
			7  => __( 'July', 'pressley-pro' ),
			8  => __( 'August', 'pressley-pro' ),
			9  => __( 'September', 'pressley-pro' ),
			10 => __( 'October', 'pressley-pro' ),
			11 => __( 'November', 'pressley-pro' ),
			12 => __( 'December', 'pressley-pro' ),
		);
		return $names[ $month ] ?? '';
	}

	/**
	 * Outputs the report page.
	 *
	 * @param array<int,array<string,mixed>> $rows  Changes of the month, oldest first.
	 * @param int                            $start  Start of the month (Unix timestamp).
	 * @param string                         $locale  Language of the report.
	 * @param bool                           $browser Whether it is shown in the browser (headers, Print and Back buttons) or e-mailed.
	 */
	public static function render( array $rows, int $start, string $locale = 'en_US', bool $browser = true ): void {
		$settings          = Settings::all();
		$brand             = Features::readable( 'agency_brand' );
		$client            = '' !== $settings['client_name'] ? $settings['client_name'] : get_bloginfo( 'name' );
		$month             = self::month_name( (int) wp_date( 'n', $start + DAY_IN_SECONDS ) ) . ' ' . wp_date( 'Y', $start + DAY_IN_SECONDS );
		self::$date_format = 'en_US' === $locale ? 'm/d/Y' : 'd/m/Y';
		$counts            = self::counts( $rows );

		/* translators: 1: client or site name, 2: month and year, e.g. "November 2026". */
		$title = sprintf( __( 'Changes to %1$s — %2$s', 'pressley-pro' ), $client, $month );

		if ( $browser ) {
			header( 'Content-Type: text/html; charset=utf-8' );
			nocache_headers();
		}
		?>
<!DOCTYPE html>
<html lang="<?php echo esc_attr( strtok( $locale, '_' ) ); ?>">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title><?php echo esc_html( $title ); ?></title>
<style>
	body { margin: 0; background: #fff; color: #1d2327; font: 14px/1.5 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; }
	main { max-width: 960px; margin: 0 auto; padding: 40px 32px 56px; }
	h1 { font-size: 24px; line-height: 1.25; margin: 0 0 6px; }
	.by { color: #50575e; margin: 0 0 28px; display: flex; align-items: center; gap: 10px; }
	.by img { max-height: 32px; max-width: 160px; }
	.figures { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 0 0 28px; }
	.figure { border: 1px solid #dcdcde; border-radius: 6px; padding: 12px 14px; }
	.figure b { display: block; font-size: 22px; }
	.figure span { color: #50575e; font-size: 13px; }
	.alert { border: 1px solid #d63638; border-radius: 6px; padding: 10px 14px; margin: 0 0 24px; }
	table { width: 100%; border-collapse: collapse; }
	th, td { text-align: left; vertical-align: top; padding: 8px 10px 8px 0; border-bottom: 1px solid #e0e0e0; }
	th { font-size: 12px; text-transform: uppercase; letter-spacing: .03em; color: #50575e; font-weight: 600; }
	td.when { white-space: nowrap; color: #50575e; width: 1%; }
	.note { color: #50575e; font-size: 13px; display: block; }
	.warn { color: #b32d2e; }
	.empty { color: #50575e; padding: 24px 0; }
	footer { margin-top: 32px; color: #50575e; font-size: 12px; }
	.tools { margin: 0 0 24px; display: flex; gap: 8px; }
	.tools a, .tools button { font: inherit; padding: 6px 12px; border: 1px solid #8c8f94; border-radius: 4px; background: #fff; color: #1d2327; text-decoration: none; cursor: pointer; }
	@media print { .tools { display: none; } main { padding: 0; } @page { margin: 16mm; } tr { break-inside: avoid; } }
	@media (max-width: 640px) { .figures { grid-template-columns: repeat(2, 1fr); } }
</style>
</head>
<body>
<main>
		<?php if ( $browser ) : ?>
	<div class="tools">
		<button type="button" onclick="window.print()"><?php esc_html_e( 'Print or save as PDF', 'pressley-pro' ); ?></button>
		<a href="<?php echo esc_url( admin_url( 'admin.php?page=pressley-pro' ) ); ?>"><?php esc_html_e( 'Back', 'pressley-pro' ); ?></a>
	</div>
	<?php endif; ?>

	<h1><?php echo esc_html( $title ); ?></h1>
	<p class="by">
		<?php if ( $brand && '' !== $settings['agency_logo'] ) : ?>
			<img src="<?php echo esc_url( $settings['agency_logo'] ); ?>" alt="">
		<?php endif; ?>
		<span>
		<?php
		if ( $brand && '' !== $settings['agency_name'] ) {
			/* translators: %s: name of the agency that maintains the site. */
			echo esc_html( sprintf( __( 'Prepared by %s', 'pressley-pro' ), $settings['agency_name'] ) );
			if ( '' !== $settings['agency_url'] ) {
				echo ' · <a href="' . esc_url( $settings['agency_url'] ) . '">' . esc_html( wp_parse_url( $settings['agency_url'], PHP_URL_HOST ) ) . '</a>';
			}
		} else {
			echo esc_html( wp_parse_url( home_url(), PHP_URL_HOST ) );
		}
		?>
		</span>
	</p>

	<div class="figures">
		<div class="figure"><b><?php echo esc_html( number_format_i18n( $counts['made'] ) ); ?></b><span><?php esc_html_e( 'Changes made', 'pressley-pro' ); ?></span></div>
		<div class="figure"><b><?php echo esc_html( number_format_i18n( $counts['approved'] ) ); ?></b><span><?php esc_html_e( 'Approved by a person', 'pressley-pro' ); ?></span></div>
		<div class="figure"><b><?php echo esc_html( number_format_i18n( $counts['rejected'] ) ); ?></b><span><?php esc_html_e( 'Proposals rejected', 'pressley-pro' ); ?></span></div>
		<div class="figure"><b><?php echo esc_html( number_format_i18n( $counts['undone'] ) ); ?></b><span><?php esc_html_e( 'Changes undone', 'pressley-pro' ); ?></span></div>
	</div>

		<?php if ( $counts['reedited'] > 0 ) : ?>
		<p class="alert">
			<?php
			/* translators: %s: number of items. */
			echo esc_html( sprintf( __( 'Items an assistant changed again after a person approved them: %s. They are marked below; the earlier approval no longer covers their current text.', 'pressley-pro' ), number_format_i18n( $counts['reedited'] ) ) );
			?>
		</p>
	<?php endif; ?>

		<?php if ( ! $rows ) : ?>
		<p class="empty"><?php esc_html_e( 'No changes were made this month.', 'pressley-pro' ); ?></p>
	<?php else : ?>
		<table>
			<thead>
				<tr>
					<th><?php esc_html_e( 'Date', 'pressley-pro' ); ?></th>
					<th><?php esc_html_e( 'Change', 'pressley-pro' ); ?></th>
					<th><?php esc_html_e( 'Asked by', 'pressley-pro' ); ?></th>
					<th><?php esc_html_e( 'Review', 'pressley-pro' ); ?></th>
				</tr>
			</thead>
			<tbody>
				<?php foreach ( $rows as $row ) : ?>
					<?php self::row( $row ); ?>
				<?php endforeach; ?>
			</tbody>
		</table>
	<?php endif; ?>

	<footer>
		<?php esc_html_e( 'Every change was copied before it was made and can be undone from the site’s change log.', 'pressley-pro' ); ?>
		<?php
		/* translators: %s: date the report was produced. */
		echo esc_html( sprintf( __( 'Report produced on %s.', 'pressley-pro' ), wp_date( self::$date_format ) ) );
		?>
	</footer>
</main>
</body>
</html>
		<?php
	}

	/**
	 * Figures for the top of the report.
	 *
	 * @param array<int,array<string,mixed>> $rows Changes.
	 * @return array{made:int,approved:int,rejected:int,undone:int,reedited:int}
	 */
	private static function counts( array $rows ): array {
		$counts = array_fill_keys( array( 'made', 'approved', 'rejected', 'undone', 'reedited' ), 0 );
		foreach ( $rows as $row ) {
			$review = self::review( $row );
			if ( in_array( $row['status'], array( 'applied', 'undone' ), true ) ) {
				++$counts['made'];
			}
			if ( 'approved' === $review ) {
				++$counts['approved'];
			}
			if ( 'rejected' === $row['status'] ) {
				++$counts['rejected'];
			}
			if ( 'undone' === $row['status'] ) {
				++$counts['undone'];
			}
			if ( ! empty( Dossier::of( $row )['after_approval_of'] ) && in_array( $row['status'], array( 'applied', 'undone' ), true ) ) {
				++$counts['reedited'];
			}
		}
		return $counts;
	}

	/**
	 * Review state of a change, from the dossier or Pressley's own data.
	 *
	 * @param array<string,mixed> $row Change row.
	 */
	private static function review( array $row ): string {
		$dossier = Dossier::of( $row );
		if ( ! empty( $dossier['review'] ) ) {
			return (string) $dossier['review'];
		}
		$state = (string) ( $row['meta']['approval']['state'] ?? '' );
		return in_array( $state, array( 'approved', 'rejected' ), true ) ? $state : 'none';
	}

	/**
	 * One table row.
	 *
	 * @param array<string,mixed> $row Change row.
	 */
	private static function row( array $row ): void {
		$dossier  = Dossier::of( $row );
		$review   = self::review( $row );
		$reviewer = (array) ( $dossier['reviewer'] ?? array() );
		$asked    = (string) $row['requested_by'];
		$via      = (string) $row['origin'];
		?>
		<tr>
			<td class="when"><?php echo esc_html( Export::local_time( (string) $row['created_gmt'], self::$date_format ) ); ?></td>
			<td>
				<?php echo esc_html( (string) $row['summary'] ); ?>
				<?php if ( '' !== (string) $row['object_title'] ) : ?>
					<span class="note"><?php echo esc_html( (string) $row['object_title'] ); ?></span>
				<?php endif; ?>
				<?php if ( 'undone' === $row['status'] ) : ?>
					<span class="note"><?php esc_html_e( 'Undone afterwards.', 'pressley-pro' ); ?></span>
				<?php endif; ?>
				<?php if ( 'pending' === $row['status'] ) : ?>
					<span class="note"><?php esc_html_e( 'Still waiting for approval; not live.', 'pressley-pro' ); ?></span>
				<?php endif; ?>
				<?php if ( 'expired' === $row['status'] ) : ?>
					<span class="note"><?php esc_html_e( 'Proposal expired without a decision; never went live.', 'pressley-pro' ); ?></span>
				<?php endif; ?>
				<?php if ( ! empty( $dossier['after_approval_of'] ) && in_array( $row['status'], array( 'applied', 'undone' ), true ) ) : ?>
					<span class="note warn"><?php esc_html_e( 'Changed by an assistant after a person had approved it.', 'pressley-pro' ); ?></span>
				<?php elseif ( ! empty( $dossier['after_approval_of'] ) ) : ?>
					<span class="note"><?php esc_html_e( 'Proposed by an assistant after a person had approved the item, so it was held for approval.', 'pressley-pro' ); ?></span>
				<?php endif; ?>
			</td>
			<td>
				<?php echo esc_html( '' !== $asked ? $asked : '—' ); ?>
				<?php if ( '' !== $via ) : ?>
					<?php /* translators: %s: app that made the change, e.g. "Claude". */ ?>
					<span class="note"><?php echo esc_html( sprintf( __( 'via %s', 'pressley-pro' ), $via ) ); ?></span>
				<?php endif; ?>
			</td>
			<td>
				<?php
				if ( 'approved' === $review ) {
					esc_html_e( 'Approved', 'pressley-pro' );
				} elseif ( 'rejected' === $review ) {
					esc_html_e( 'Rejected', 'pressley-pro' );
				} elseif ( 'pending' === $row['status'] ) {
					esc_html_e( 'Waiting', 'pressley-pro' );
				} else {
					esc_html_e( 'No review', 'pressley-pro' );
				}
				if ( ! empty( $reviewer['name'] ) ) {
					$who = '' !== (string) ( $reviewer['role'] ?? '' ) ? sprintf( '%s (%s)', $reviewer['name'], $reviewer['role'] ) : $reviewer['name'];
					echo '<span class="note">' . esc_html( $who ) . '</span>';
				}
				?>
			</td>
		</tr>
		<?php
	}
}
