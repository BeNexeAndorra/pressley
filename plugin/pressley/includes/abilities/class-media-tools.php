<?php
/**
 * Media library.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Guard;
use Pressley\Html_Guard;
use WP_Error;
use WP_Query;

defined( 'ABSPATH' ) || exit;

/**
 * media-list, media-update and media-upload.
 */
final class Media_Tools extends Tools {

	/**
	 * File types the assistant may upload. No SVG: it can carry scripts.
	 */
	private const UPLOAD_TYPES = array( 'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif', 'application/pdf' );

	private const MAX_BYTES = 8 * MB_IN_BYTES;

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'media-list',
				'label'       => 'List media',
				'description' => 'Lists images and files in the media library, newest first, with their URL, size and alternative text.',
				'area'        => 'content',
				'write'       => false,
				'input'       => array(
					'search'   => self::string( 'Only files whose title or name contains this.' ),
					'type'     => self::string( 'image (default) or any.', array( 'image', 'any' ) ),
					'page'     => self::integer( 'Page of results.' ),
					'per_page' => self::integer( 'Items per page (max 50).' ),
				),
				'callback'    => array( $this, 'list_items' ),
			),
			array(
				'name'        => 'media-update',
				'label'       => 'Edit image details',
				'description' => 'Changes the title, alternative text or caption of a media item. Does not change the file itself.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'id'      => self::integer( 'Media ID.' ),
					'title'   => self::string( 'New title.' ),
					'alt'     => self::string( 'New alternative text (what the image shows, for people who cannot see it).' ),
					'caption' => self::string( 'New caption.' ),
				),
				'required'    => array( 'id' ),
				'callback'    => array( $this, 'update' ),
			),
			array(
				'name'        => 'media-upload',
				'label'       => 'Upload an image or PDF',
				'description' => 'Adds a file to the media library from base64 data. Images (JPEG, PNG, GIF, WebP, AVIF) and PDF only, up to 8 MB. Returns the media ID and URL to use in pages.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'filename' => self::string( 'File name with extension, e.g. christmas-dining-room.jpg.' ),
					'data'     => self::string( 'File contents, base64-encoded.' ),
					'title'    => self::string( 'Title.' ),
					'alt'      => self::string( 'Alternative text for images.' ),
				),
				'required'    => array( 'filename', 'data' ),
				'callback'    => array( $this, 'upload' ),
			),
		);
	}

	/**
	 * Lists media.
	 *
	 * @param array<string,mixed> $input Tool input.
	 * @return array<string,mixed>
	 */
	public function list_items( array $input ): array {
		$args = array(
			'post_type'      => 'attachment',
			'post_status'    => 'inherit',
			'posts_per_page' => self::per_page( $input ),
			'paged'          => max( 1, (int) ( $input['page'] ?? 1 ) ),
			'orderby'        => 'date',
			'order'          => 'DESC',
		);
		if ( 'any' !== ( $input['type'] ?? 'image' ) ) {
			$args['post_mime_type'] = 'image';
		}
		if ( ! empty( $input['search'] ) ) {
			$args['s'] = sanitize_text_field( (string) $input['search'] );
		}
		$query = new WP_Query( $args );
		return array(
			'items' => array_map( array( __CLASS__, 'summarize' ), $query->posts ),
			'total' => (int) $query->found_posts,
		);
	}

	/**
	 * Updates media details.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function update( array $input, Change $change ) {
		$post = Guard::authorize_post( (int) $input['id'] );
		if ( is_wp_error( $post ) ) {
			return $post;
		}
		if ( 'attachment' !== $post->post_type ) {
			return new WP_Error( 'pressley_not_media', 'That ID is not a media item.', array( 'status' => 400 ) );
		}
		$protected = $change->protect( 'post', $post->ID );
		if ( is_wp_error( $protected ) ) {
			return $protected;
		}
		$fields = array();
		$data   = array();
		$before = '';
		$after  = '';
		if ( isset( $input['title'] ) ) {
			$data['post_title'] = sanitize_text_field( (string) $input['title'] );
			$fields[]           = 'post_title';
			$before             = $post->post_title;
			$after              = $data['post_title'];
		}
		if ( isset( $input['caption'] ) ) {
			$valid = Html_Guard::validate_change( (string) $post->post_excerpt, (string) $input['caption'] );
			if ( is_wp_error( $valid ) ) {
				return $valid;
			}
			$data['post_excerpt'] = wp_kses_post( (string) $input['caption'] );
			$fields[]             = 'post_excerpt';
			$before               = $post->post_excerpt;
			$after                = $data['post_excerpt'];
		}
		if ( $data ) {
			$data['ID'] = $post->ID;
			$result     = wp_update_post( wp_slash( $data ), true );
			if ( is_wp_error( $result ) ) {
				return $result;
			}
		}
		if ( isset( $input['alt'] ) ) {
			$before = (string) get_post_meta( $post->ID, '_wp_attachment_image_alt', true );
			$after  = sanitize_text_field( (string) $input['alt'] );
			update_post_meta( $post->ID, '_wp_attachment_image_alt', wp_slash( $after ) );
			$fields[] = 'meta:_wp_attachment_image_alt';
		}
		if ( ! $fields ) {
			return new WP_Error( 'pressley_nothing_to_do', 'Give a title, alt or caption to change.', array( 'status' => 400 ) );
		}
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $post->ID,
				'object_title' => Guard::title( $post ),
				'before'       => $before,
				'after'        => $after,
				'fields'       => $fields,
			)
		);
		return self::summarize( get_post( $post->ID ) );
	}

	/**
	 * Uploads a file.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function upload( array $input, Change $change ) {
		if ( ! current_user_can( 'upload_files' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to upload files.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$bytes = base64_decode( (string) $input['data'], true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- file transport, validated below.
		if ( false === $bytes || '' === $bytes ) {
			return new WP_Error( 'pressley_bad_file', 'The file data is not valid base64.', array( 'status' => 400 ) );
		}
		if ( strlen( $bytes ) > self::MAX_BYTES ) {
			return new WP_Error( 'pressley_file_too_large', 'The file is larger than 8 MB.', array( 'status' => 413 ) );
		}

		$filename = sanitize_file_name( (string) $input['filename'] );
		$title    = sanitize_text_field( (string) ( $input['title'] ?? pathinfo( $filename, PATHINFO_FILENAME ) ) );
		$id       = self::store_bytes(
			$bytes,
			$filename,
			array(
				'title' => $title,
				'alt'   => (string) ( $input['alt'] ?? '' ),
			)
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		$change->created( 'post', $id );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $id,
				'object_title' => $title,
				'before'       => '',
				'after'        => $filename,
			)
		);
		return self::summarize( get_post( $id ) );
	}

	/**
	 * Stores raw bytes as a media item. The content type is taken from the
	 * bytes themselves, never from the file name.
	 *
	 * @param string              $bytes    File contents.
	 * @param string              $filename Suggested file name.
	 * @param array<string,mixed> $args     title, alt, types (allowed MIME types).
	 * @return int|WP_Error Attachment ID.
	 */
	public static function store_bytes( string $bytes, string $filename, array $args = array() ) {
		require_once ABSPATH . 'wp-admin/includes/file.php';
		require_once ABSPATH . 'wp-admin/includes/image.php';

		$types    = (array) ( $args['types'] ?? self::UPLOAD_TYPES );
		$filename = sanitize_file_name( $filename );
		$tmp      = wp_tempnam( $filename );
		if ( ! $tmp || false === file_put_contents( $tmp, $bytes ) ) { // phpcs:ignore WordPress.WP.AlternativeFunctions.file_system_operations_file_put_contents -- writing to a temp file from wp_tempnam().
			return new WP_Error( 'pressley_upload_failed', 'The file could not be stored temporarily.', array( 'status' => 500 ) );
		}

		// Trust the bytes, not the name: WordPress inspects the real content type.
		$real  = wp_get_image_mime( $tmp );
		$check = wp_check_filetype_and_ext( $tmp, $filename );
		if ( $real && in_array( $real, $types, true ) && $real !== ( $check['type'] ?? '' ) ) {
			// The name's extension does not match the content: rename it to match.
			$extensions = array_flip( wp_get_mime_types() );
			$extension  = isset( $extensions[ $real ] ) ? explode( '|', (string) $extensions[ $real ] )[0] : '';
			$filename   = pathinfo( $filename, PATHINFO_FILENAME ) . ( '' !== $extension ? '.' . $extension : '' );
			$check      = wp_check_filetype_and_ext( $tmp, $filename );
		}
		if ( empty( $check['type'] ) || ! in_array( $check['type'], $types, true ) ) {
			wp_delete_file( $tmp );
			return new WP_Error( 'pressley_bad_file_type', 'Only JPEG, PNG, GIF, WebP and AVIF images and PDF files can be stored.', array( 'status' => 415 ) );
		}
		if ( ! empty( $check['proper_filename'] ) ) {
			$filename = $check['proper_filename'];
		}

		// wp_handle_sideload() takes the file array by reference.
		$file  = array(
			'name'     => $filename,
			'type'     => $check['type'],
			'tmp_name' => $tmp,
			'error'    => 0,
			'size'     => strlen( $bytes ),
		);
		$moved = wp_handle_sideload(
			$file,
			array(
				'test_form' => false,
				'mimes'     => array_intersect( get_allowed_mime_types(), $types ),
			)
		);
		if ( isset( $moved['error'] ) ) {
			wp_delete_file( $tmp );
			return new WP_Error( 'pressley_upload_failed', (string) $moved['error'], array( 'status' => 400 ) );
		}

		$id = wp_insert_attachment(
			wp_slash(
				array(
					'post_title'     => sanitize_text_field( (string) ( $args['title'] ?? pathinfo( $filename, PATHINFO_FILENAME ) ) ),
					'post_mime_type' => $moved['type'],
					'post_status'    => 'inherit',
				)
			),
			$moved['file'],
			0,
			true
		);
		if ( is_wp_error( $id ) ) {
			wp_delete_file( $moved['file'] );
			return $id;
		}
		wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $moved['file'] ) );
		$alt = sanitize_text_field( (string) ( $args['alt'] ?? '' ) );
		if ( '' !== $alt ) {
			update_post_meta( $id, '_wp_attachment_image_alt', wp_slash( $alt ) );
		}
		return (int) $id;
	}

	/**
	 * Short description of a media item.
	 *
	 * @param \WP_Post $post Attachment.
	 * @return array<string,mixed>
	 */
	public static function summarize( $post ): array {
		$meta = wp_get_attachment_metadata( $post->ID );
		return array(
			'id'      => (int) $post->ID,
			'title'   => $post->post_title,
			'url'     => (string) wp_get_attachment_url( $post->ID ),
			'mime'    => $post->post_mime_type,
			'alt'     => (string) get_post_meta( $post->ID, '_wp_attachment_image_alt', true ),
			'caption' => $post->post_excerpt,
			'width'   => (int) ( $meta['width'] ?? 0 ),
			'height'  => (int) ( $meta['height'] ?? 0 ),
			'date'    => mysql2date( 'c', $post->post_date_gmt, false ),
		);
	}
}
