<?php
/**
 * The one place that decides whether a tool call may go ahead.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;
use WP_Post;

defined( 'ABSPATH' ) || exit;

/**
 * Checks, in order: who is calling, whether access was revoked, whether the
 * area is switched on, whether a structural change is allowed here, and how
 * many changes were made recently. Every refusal says why in plain words, so
 * the assistant can explain it to the person.
 */
final class Guard {

	private const RATE_WINDOW = 10 * MINUTE_IN_SECONDS;

	/**
	 * Permission callback shared by every Pressley ability: an authenticated
	 * user who is either the (active) assistant or a site administrator.
	 */
	public static function can_use_tools(): bool {
		if ( ! is_user_logged_in() ) {
			return false;
		}
		if ( Assistant_User::is_current() ) {
			return Assistant_User::is_active();
		}
		return current_user_can( 'manage_options' );
	}

	/**
	 * Authorizes a tool call for an area.
	 *
	 * @param string $area       One of Settings::AREAS.
	 * @param bool   $write      Whether the tool changes anything.
	 * @param bool   $structural Whether it changes templates, global styles or similar.
	 * @return true|WP_Error
	 */
	public static function authorize( string $area, bool $write, bool $structural = false ) {
		if ( ! self::can_use_tools() ) {
			return new WP_Error( 'pressley_revoked', __( 'Access for the assistant has been revoked on this site.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		if ( ! Settings::area_available( $area ) ) {
			return new WP_Error(
				'pressley_area_unavailable',
				sprintf(
					/* translators: %s: area name, e.g. "Design". */
					__( 'Pressley works on content. “%s” is not something the assistant can change on this site; the site owner makes these changes in the dashboard.', 'benexe-pressley' ),
					self::area_label( $area )
				),
				array( 'status' => 403 )
			);
		}
		if ( ! $write && ! in_array( $area, array( 'store', 'system' ), true ) ) {
			// Reading content (and design, where it exists) is always allowed while connected.
			return true;
		}
		if ( ! Settings::area_enabled( $area ) ) {
			return new WP_Error(
				'pressley_area_disabled',
				sprintf(
					/* translators: %s: area name, e.g. "Design". */
					__( 'The site owner has switched off “%s” for the assistant. It can be turned on in BeNexe Pressley → Permissions.', 'benexe-pressley' ),
					self::area_label( $area )
				),
				array( 'status' => 403 )
			);
		}
		if ( ! $write ) {
			return true;
		}
		if ( $structural && Settings::is_live() && ! Settings::get( 'allow_structural_on_live' ) ) {
			return new WP_Error(
				'pressley_staging_first',
				__( 'This is a structural change (templates, header, footer or global styles). On the live site these are made on staging first. The site owner can allow them in BeNexe Pressley → Permissions.', 'benexe-pressley' ),
				array( 'status' => 403 )
			);
		}
		return self::rate_limit();
	}

	/**
	 * Authorizes work on one post and returns it.
	 *
	 * @param int    $post_id Post ID.
	 * @param string $cap     Meta capability: edit_post, delete_post or read_post.
	 * @return WP_Post|WP_Error
	 */
	public static function authorize_post( int $post_id, string $cap = 'edit_post' ) {
		$post = $post_id > 0 ? get_post( $post_id ) : null;
		if ( ! $post instanceof WP_Post ) {
			return new WP_Error( 'pressley_not_found', __( 'That item does not exist.', 'benexe-pressley' ), array( 'status' => 404 ) );
		}
		if ( 'read_post' === $cap ) {
			if ( ! current_user_can( 'read_post', $post->ID ) ) {
				return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to read this item.', 'benexe-pressley' ), array( 'status' => 403 ) );
			}
			return $post;
		}
		if ( Settings::is_locked( (int) $post->ID ) ) {
			return new WP_Error(
				'pressley_page_locked',
				sprintf(
					/* translators: %s: page title. */
					__( '“%s” is a locked page: the assistant can never modify it. The site owner can unlock it in BeNexe Pressley → Permissions.', 'benexe-pressley' ),
					self::title( $post )
				),
				array( 'status' => 403 )
			);
		}
		if ( in_array( $post->post_type, Assistant_User::DESIGN_POST_TYPES, true ) ) {
			$allowed = self::authorize( 'design', true, true );
			if ( is_wp_error( $allowed ) ) {
				return $allowed;
			}
		}
		if ( ! current_user_can( $cap, $post->ID ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to change this item.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		return $post;
	}

	/**
	 * Whether what the current caller writes must wait for the owner's
	 * approval: approval mode is on and the caller is the assistant (the
	 * owner's own work in the dashboard is never held back).
	 */
	public static function requires_approval(): bool {
		return ! empty( Settings::get( 'require_approval' ) ) && Assistant_User::is_current();
	}

	/**
	 * Checks, as things stand now, that a change proposed by the assistant may
	 * still go live: its area is still switched on, a structural change is
	 * still allowed here, and nothing it touches has been locked since.
	 *
	 * @param array<string,mixed> $row Change row.
	 * @return true|WP_Error
	 */
	public static function authorize_approval( array $row ) {
		$area = (string) $row['area'];
		if ( ! Settings::area_enabled( $area ) ) {
			return new WP_Error(
				'pressley_area_disabled',
				sprintf(
					/* translators: %s: area name, e.g. "Design". */
					__( '“%s” has been switched off for the assistant since this change was proposed, so it cannot be approved. Switch it on in BeNexe Pressley → Permissions first, or reject the change.', 'benexe-pressley' ),
					self::area_label( $area )
				),
				array( 'status' => 403 )
			);
		}
		if ( ! empty( $row['meta']['structural'] ) && Settings::is_live() && ! Settings::get( 'allow_structural_on_live' ) ) {
			return new WP_Error(
				'pressley_staging_first',
				__( 'This is a structural change (templates, header, footer or global styles) and structural changes are not allowed on the live site, so it cannot be approved here. Allow them in BeNexe Pressley → Permissions first, or reject the change.', 'benexe-pressley' ),
				array( 'status' => 403 )
			);
		}
		foreach ( Snapshots::for_change( (int) $row['id'], 'before' ) as $snapshot ) {
			$post_id = 0;
			if ( in_array( $snapshot['object_type'], array( 'post', 'product' ), true ) ) {
				$post_id = (int) $snapshot['object_id'];
			} elseif ( 'meta' === $snapshot['object_type'] ) {
				$post_id = (int) strtok( (string) $snapshot['object_id'], ':' );
			}
			$post = $post_id > 0 ? get_post( $post_id ) : null;
			if ( ! $post instanceof WP_Post ) {
				continue;
			}
			if ( Settings::is_locked( (int) $post->ID ) ) {
				return new WP_Error(
					'pressley_page_locked',
					sprintf(
						/* translators: %s: page title. */
						__( '“%s” has been locked since this change was proposed, so it cannot be approved. Unlock it in BeNexe Pressley → Permissions first, or reject the change.', 'benexe-pressley' ),
						self::title( $post )
					),
					array( 'status' => 403 )
				);
			}
			if ( in_array( $post->post_type, Assistant_User::DESIGN_POST_TYPES, true ) && ! Settings::area_enabled( 'design' ) ) {
				return new WP_Error(
					'pressley_area_disabled',
					sprintf(
						/* translators: %s: area name, e.g. "Design". */
						__( '“%s” has been switched off for the assistant since this change was proposed, so it cannot be approved. Switch it on in BeNexe Pressley → Permissions first, or reject the change.', 'benexe-pressley' ),
						self::area_label( 'design' )
					),
					array( 'status' => 403 )
				);
			}
		}
		return true;
	}

	/**
	 * Human name of an area.
	 *
	 * @param string $area Area key.
	 */
	public static function area_label( string $area ): string {
		$labels = array(
			'content' => __( 'Content', 'benexe-pressley' ),
			'design'  => __( 'Design', 'benexe-pressley' ),
			'store'   => __( 'Store', 'benexe-pressley' ),
			'system'  => __( 'System', 'benexe-pressley' ),
		);
		return $labels[ $area ] ?? $area;
	}

	/**
	 * Title of a post, or a fallback when it has none.
	 *
	 * @param WP_Post $post Post.
	 */
	public static function title( WP_Post $post ): string {
		$title = trim( wp_strip_all_tags( $post->post_title ) );
		/* translators: %d: post ID. */
		return '' !== $title ? $title : sprintf( __( 'Untitled (#%d)', 'benexe-pressley' ), $post->ID );
	}

	/**
	 * Human name of a post status ("Published", "Draft", "Trash"), in the
	 * site's language.
	 *
	 * @param string $status Status slug.
	 */
	public static function status_label( string $status ): string {
		$object = get_post_status_object( $status );
		return $object && is_string( $object->label ) && '' !== $object->label ? $object->label : $status;
	}

	/**
	 * Limits how many changes one account can make in ten minutes, to contain
	 * a model stuck in a loop.
	 *
	 * @return true|WP_Error
	 */
	private static function rate_limit() {
		$limit = (int) Settings::get( 'write_limit' );
		$key   = 'pressley_rl_' . get_current_user_id();
		$state = get_transient( $key );
		if ( ! is_array( $state ) || time() - (int) $state['start'] >= self::RATE_WINDOW ) {
			$state = array(
				'start' => time(),
				'count' => 0,
			);
		}
		if ( (int) $state['count'] >= $limit ) {
			return new WP_Error( 'pressley_rate_limited', __( 'Too many changes in a short time. Wait a few minutes and try again.', 'benexe-pressley' ), array( 'status' => 429 ) );
		}
		++$state['count'];
		set_transient( $key, $state, self::RATE_WINDOW );
		return true;
	}
}
