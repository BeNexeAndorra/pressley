<?php
/**
 * One change in progress.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Handed to every writing tool. The tool calls protect() on whatever it is
 * about to modify — that stores the copy — and describe() to say, in words a
 * person would use, what happened.
 */
final class Change {

	/**
	 * Objects already copied in this change ("type:id" => true).
	 *
	 * @var array<string,bool>
	 */
	private array $protected = array();

	/**
	 * Description gathered from the tool.
	 *
	 * @var array<string,mixed>
	 */
	private array $description = array();

	/**
	 * Constructor.
	 *
	 * @param int $id ID of the pending change row.
	 */
	public function __construct( public readonly int $id ) {}

	/**
	 * Copies an object before it is modified. Safe to call more than once.
	 *
	 * The assistant may not touch an object that already has a change waiting
	 * for the owner's approval: approving that change would overwrite the
	 * newer work.
	 *
	 * @param string     $type          "post", "product", "meta" or "option".
	 * @param int|string $object_id     Object ID or option name.
	 * @param bool       $check_pending Whether to refuse objects with a change waiting for approval.
	 * @return true|WP_Error When the copy fails the tool must stop.
	 */
	public function protect( string $type, $object_id, bool $check_pending = true ) {
		$key = $type . ':' . $object_id;
		if ( isset( $this->protected[ $key ] ) ) {
			return true;
		}
		if ( $check_pending && Assistant_User::is_current() ) {
			$pending = Changes::pending_conflict( $type, (string) $object_id, $this->id );
			if ( $pending ) {
				return self::pending_error( $pending );
			}
		}
		$payload = Snapshots::capture( $type, (string) $object_id );
		if ( is_wp_error( $payload ) ) {
			return $payload;
		}
		$stored = Snapshots::store( $this->id, 'before', $type, (string) $object_id, $payload );
		if ( is_wp_error( $stored ) ) {
			return $stored;
		}
		$this->protected[ $key ] = true;
		return true;
	}

	/**
	 * Registers something this change created, so undoing removes it.
	 *
	 * @param string              $type      "post" or "term".
	 * @param int|string          $object_id Object ID.
	 * @param array<string,mixed> $extra     Extra data, e.g. the taxonomy of a term.
	 */
	public function created( string $type, $object_id, array $extra = array() ): void {
		$key = $type . ':' . $object_id;
		if ( isset( $this->protected[ $key ] ) ) {
			return;
		}
		Snapshots::store( $this->id, 'before', $type, (string) $object_id, array_merge( $extra, array( 'created' => true ) ) );
		$this->protected[ $key ] = true;
	}

	/**
	 * Describes the change for the log.
	 *
	 * @param array<string,mixed> $description Any of object_type, object_id,
	 *                                         object_title, before, after,
	 *                                         summary, fields, ops, module.
	 */
	public function describe( array $description ): void {
		$this->description = array_merge( $this->description, $description );
	}

	/**
	 * The description gathered so far.
	 *
	 * @return array<string,mixed>
	 */
	public function description(): array {
		return $this->description;
	}

	/**
	 * Whether anything was copied (i.e. whether there is something to undo).
	 */
	public function has_snapshots(): bool {
		return (bool) $this->protected;
	}

	/**
	 * Refusal for a write to something with a change waiting for approval.
	 *
	 * @param array{id:int,title:string} $pending The waiting change.
	 */
	public static function pending_error( array $pending ): WP_Error {
		return new WP_Error(
			'pressley_pending_approval',
			sprintf(
				/* translators: 1: page or item title. 2: change ID. */
				__( '“%1$s” already has a change waiting for the site owner’s approval (change #%2$d), so nothing was changed. Further changes to it are refused until the owner approves or rejects that one, so that approving it cannot overwrite newer work.', 'benexe-pressley' ),
				$pending['title'],
				$pending['id']
			),
			array(
				'status'    => 409,
				'change_id' => $pending['id'],
			)
		);
	}
}
