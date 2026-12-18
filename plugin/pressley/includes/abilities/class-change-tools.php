<?php
/**
 * The change log, from the assistant's side.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Changes;
use Pressley\Guard;
use Pressley\Settings;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * changes-list, change-undo, change-redo, snapshot-create and changelog-write.
 *
 * There is deliberately no approve tool: when the owner reviews changes
 * before they go live, only the owner can approve the assistant's proposals,
 * from the dashboard.
 */
final class Change_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'changes-list',
				'label'       => 'List recent changes',
				'description' => 'The change log of this site, newest first: what changed, where, before and after, who asked, and its status. "pending" changes are waiting for the site owner\'s approval and are not live yet; only the owner can approve or reject them, from the dashboard. "rejected" and "expired" ones never went live.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'period'   => self::string( 'all (default), today or week.', array( 'all', 'today', 'week' ) ),
					'status'   => self::string( 'Only changes with this status: applied, undone, pending (waiting for the owner\'s approval), rejected or expired.', Changes::LISTED ),
					'search'   => self::string( 'Only changes that mention this.' ),
					'page'     => self::integer( 'Page of results.' ),
					'per_page' => self::integer( 'Items per page (max 50).' ),
				),
				'callback'    => array( $this, 'list_changes' ),
			),
			array(
				'name'        => 'change-undo',
				'label'       => 'Undo a change',
				'description' => 'Puts back the version from before a change. A copy of the current version is kept so it can be applied again. Not available for changes waiting for approval, nor while the owner reviews changes before they go live.',
				'area'        => 'content',
				'write'       => false,
				'undo'        => true,
				'input'       => array(
					'id' => self::integer( 'Change ID from changes-list or from the result of the tool that made it.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => static fn( array $input ) => self::present( Changes::undo( (int) $input['id'] ) ),
			),
			array(
				'name'        => 'change-redo',
				'label'       => 'Apply an undone change again',
				'description' => 'Re-applies a change that was undone.',
				'area'        => 'content',
				'write'       => false,
				'undo'        => true,
				'input'       => array(
					'id' => self::integer( 'Change ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => static fn( array $input ) => self::present( Changes::redo( (int) $input['id'] ) ),
			),
			array(
				'name'        => 'snapshot-create',
				'label'       => 'Keep a copy of a page now',
				'description' => 'Stores a copy of a page or post as it is right now, as an entry in the change log that can be restored later. Every writing tool already does this automatically; use it before work done by other means.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id' => self::integer( 'Page or post ID.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'snapshot' ),
			),
			array(
				'name'        => 'changelog-write',
				'label'       => 'Add a note to the change log',
				'description' => 'Records work done outside these tools (for example a plugin update over WP-CLI) so it appears in the change log and the monthly report. It stores no copy and cannot be undone.',
				'area'        => 'content',
				'write'       => true,
				// Only adds a line to the log: nothing visitors see, so nothing to review.
				'approval'    => 'exempt',
				'input'       => array(
					'where'  => self::string( 'Where the change was made, in a few words, e.g. "Plugins".' ),
					'before' => self::string( 'How it was before, if relevant.' ),
					'after'  => self::string( 'How it is now.' ),
				),
				'callback'    => array( $this, 'note' ),
			),
		);
	}

	/**
	 * Lists changes.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>
	 */
	public function list_changes( array $input ): array {
		$input['per_page'] = self::per_page( $input );
		$result            = Changes::query( $input );
		$out               = array(
			'items'   => array_map( array( Changes::class, 'present' ), $result['items'] ),
			'total'   => $result['total'],
			'pending' => Changes::pending_count(),
		);
		if ( Settings::get( 'require_approval' ) ) {
			$out['note'] = 'The site owner reviews every change before it goes live: what you change is saved as "pending" until they approve it. You cannot approve, undo or re-apply changes yourself here.';
		}
		return $out;
	}

	/**
	 * Stores a manual copy.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function snapshot( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'summary'      => __( 'Copy saved', 'benexe-pressley' ),
			)
		);
		return array( 'id' => $post->ID );
	}

	/**
	 * Adds a note.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>
	 */
	public function note( array $input, Change $change ): array {
		$change->describe(
			array(
				'object_type'  => 'note',
				'object_title' => sanitize_text_field( (string) ( $input['where'] ?? '' ) ),
				'before'       => sanitize_textarea_field( (string) ( $input['before'] ?? '' ) ),
				'after'        => sanitize_textarea_field( (string) ( $input['after'] ?? '' ) ),
				'summary'      => __( 'Note', 'benexe-pressley' ),
			)
		);
		return array( 'logged' => true );
	}

	/**
	 * Shapes the result of undo/redo.
	 *
	 * @param array<string,mixed>|WP_Error $row Updated change or error.
	 * @return array<string,mixed>|WP_Error
	 */
	private static function present( $row ) {
		return is_wp_error( $row ) ? $row : Changes::present( $row );
	}
}
