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
	 * @param string     $type      "post", "product" or "option".
	 * @param int|string $object_id Object ID or option name.
	 * @return true|WP_Error When the copy fails the tool must stop.
	 */
	public function protect( string $type, $object_id ) {
		$key = $type . ':' . $object_id;
		if ( isset( $this->protected[ $key ] ) ) {
			return true;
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
}
