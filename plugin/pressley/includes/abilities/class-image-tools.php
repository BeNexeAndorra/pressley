<?php
/**
 * AI image generation, as a tool.
 *
 * @package Pressley
 */

namespace Pressley\Abilities;

use Pressley\Change;
use Pressley\Images;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * image-generate.
 */
final class Image_Tools extends Tools {

	/**
	 * {@inheritDoc}
	 */
	public function definitions(): array {
		return array(
			array(
				'name'        => 'image-generate',
				'label'       => 'Generate an image',
				'description' => 'Creates an image from a description with the image service the site owner configured, and saves it to the media library. Returns the media ID and URL, ready to use as a featured image or in a page. Only available when site-detect reports image_generation: true. Write the prompt in English for best results and always give alt text in the site\'s language.',
				'area'        => 'content',
				'write'       => true,
				'input'       => array(
					'prompt' => self::string( 'What the image should show: subject, setting, style, lighting. No text in the image unless asked.' ),
					'aspect' => self::string( 'Shape: landscape (default), square, portrait or wide.', array( 'landscape', 'square', 'portrait', 'wide' ) ),
					'alt'    => self::string( 'Alternative text describing the image, in the site\'s language.' ),
					'title'  => self::string( 'Title for the media library.' ),
				),
				'required'    => array( 'prompt' ),
				'callback'    => array( $this, 'generate' ),
			),
		);
	}

	/**
	 * Generates and stores an image.
	 *
	 * @param array<string,mixed> $input  Tool input.
	 * @param Change              $change Change being recorded.
	 * @return array<string,mixed>|WP_Error
	 */
	public function generate( array $input, Change $change ) {
		if ( ! current_user_can( 'upload_files' ) ) {
			return new WP_Error( 'pressley_forbidden', __( 'The assistant is not allowed to add images.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		$media = Images::generate( $input );
		if ( is_wp_error( $media ) ) {
			return $media;
		}
		$change->created( 'post', $media['id'] );
		$change->describe(
			array(
				'object_type'  => 'post',
				'object_id'    => $media['id'],
				'object_title' => __( 'Media library', 'benexe-pressley' ),
				'before'       => '',
				'after'        => (string) $media['title'],
			)
		);
		return $media;
	}
}
