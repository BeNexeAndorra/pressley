<?php
/**
 * Image services beyond WordPress's own AI client.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\Images;

use Pressley\Differ;
use Pressley\Pro\Features;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Hugging Face, OpenAI and any OpenAI-compatible images API, as choices in
 * BeNexe Pressley → Images.
 *
 * The free plugin only creates images through WordPress's own AI client and
 * calls no AI provider directly. These services are added here through its
 * `pressley_image_providers` filter. The free plugin keeps doing the rest:
 * the owner's choice, the encrypted API key, the monthly cap, the media
 * library. This class only sends the request and returns the image bytes.
 */
final class Providers {

	/**
	 * Feature key in Features.
	 */
	public const FEATURE = 'image_providers';

	private const TIMEOUT   = 120;
	private const MAX_BYTES = 12 * MB_IN_BYTES;

	/**
	 * Hooks into the free plugin.
	 */
	public static function register(): void {
		add_filter( 'pressley_image_providers', array( __CLASS__, 'add' ) );
	}

	/**
	 * `pressley_image_providers`: adds the direct services while the feature is enabled.
	 *
	 * @param mixed $providers Providers by ID.
	 * @return array<string,array<string,mixed>>
	 */
	public static function add( $providers ): array {
		$providers = (array) $providers;
		if ( ! Features::enabled( self::FEATURE ) ) {
			return $providers;
		}
		return $providers + array(
			'huggingface' => array(
				'label'         => 'Hugging Face',
				'default_model' => 'black-forest-labs/FLUX.1-schnell',
				'endpoint'      => 'https://router.huggingface.co/hf-inference/models/',
				'key_url'       => 'https://huggingface.co/settings/tokens',
				'custom_url'    => false,
				'callback'      => array( __CLASS__, 'call_huggingface' ),
			),
			'openai'      => array(
				'label'         => 'OpenAI',
				'default_model' => 'gpt-image-1',
				'endpoint'      => 'https://api.openai.com/v1/images/generations',
				'key_url'       => 'https://platform.openai.com/api-keys',
				'custom_url'    => false,
				'callback'      => array( __CLASS__, 'call_openai_compatible' ),
			),
			'custom'      => array(
				'label'         => __( 'OpenAI-compatible API', 'pressley-pro' ),
				'default_model' => '',
				'endpoint'      => '',
				'key_url'       => '',
				'custom_url'    => true,
				'callback'      => array( __CLASS__, 'call_openai_compatible' ),
			),
		);
	}

	/**
	 * Hugging Face Inference Providers: the response body is the image.
	 *
	 * @param string              $prompt   Prompt.
	 * @param int                 $width    Width.
	 * @param int                 $height   Height.
	 * @param array<string,mixed> $settings Provider definition merged with settings.
	 * @param string              $key      API key.
	 * @return array{bytes:string}|WP_Error
	 */
	public static function call_huggingface( string $prompt, int $width, int $height, array $settings, string $key ) {
		$model = '' !== (string) $settings['model'] ? (string) $settings['model'] : (string) $settings['default_model'];
		if ( ! preg_match( '#^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$#', $model ) ) {
			return new WP_Error( 'pressley_bad_model', __( 'The Hugging Face model must look like “owner/model”.', 'pressley-pro' ), array( 'status' => 400 ) );
		}
		$response = wp_safe_remote_post(
			$settings['endpoint'] . $model,
			array(
				'timeout' => self::TIMEOUT,
				'headers' => array(
					'Authorization' => 'Bearer ' . $key,
					'Content-Type'  => 'application/json',
					'Accept'        => 'image/png',
				),
				'body'    => (string) wp_json_encode(
					array(
						'inputs'     => $prompt,
						'parameters' => array(
							'width'  => $width,
							'height' => $height,
						),
					)
				),
			)
		);
		$failure  = self::failure( $response );
		if ( $failure ) {
			return $failure;
		}
		return array( 'bytes' => (string) wp_remote_retrieve_body( $response ) );
	}

	/**
	 * OpenAI Images API and compatible services: JSON with base64 or a URL.
	 *
	 * @param string              $prompt   Prompt.
	 * @param int                 $width    Width.
	 * @param int                 $height   Height.
	 * @param array<string,mixed> $settings Provider definition merged with settings.
	 * @param string              $key      API key.
	 * @return array{bytes:string}|WP_Error
	 */
	public static function call_openai_compatible( string $prompt, int $width, int $height, array $settings, string $key ) {
		$endpoint = (string) $settings['endpoint'];
		if ( ! empty( $settings['custom_url'] ) ) {
			$base     = untrailingslashit( (string) $settings['base_url'] );
			$endpoint = str_ends_with( $base, '/images/generations' ) ? $base : $base . '/images/generations';
			if ( ! self::endpoint_allowed( $endpoint ) ) {
				return new WP_Error( 'pressley_bad_url', __( 'The API address must be a public https:// address.', 'pressley-pro' ), array( 'status' => 400 ) );
			}
		}
		$body  = array(
			'prompt' => $prompt,
			'size'   => $width . 'x' . $height,
			'n'      => 1,
		);
		$model = '' !== (string) $settings['model'] ? (string) $settings['model'] : (string) $settings['default_model'];
		if ( '' !== $model ) {
			$body['model'] = $model;
		}
		$response = wp_safe_remote_post(
			$endpoint,
			array(
				'timeout' => self::TIMEOUT,
				'headers' => array(
					'Authorization' => 'Bearer ' . $key,
					'Content-Type'  => 'application/json',
				),
				'body'    => (string) wp_json_encode( $body ),
			)
		);
		$failure  = self::failure( $response );
		if ( $failure ) {
			return $failure;
		}
		$data  = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		$first = is_array( $data ) && isset( $data['data'][0] ) && is_array( $data['data'][0] ) ? $data['data'][0] : array();
		if ( ! empty( $first['b64_json'] ) ) {
			$bytes = base64_decode( (string) $first['b64_json'], true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- image transport, type-checked before it is stored.
			return false === $bytes ? self::bad_response() : array( 'bytes' => $bytes );
		}
		if ( ! empty( $first['url'] ) && self::endpoint_allowed( (string) $first['url'] ) ) {
			$image = wp_safe_remote_get(
				(string) $first['url'],
				array(
					'timeout'             => 60,
					'limit_response_size' => self::MAX_BYTES,
				)
			);
			if ( ! is_wp_error( $image ) && 200 === wp_remote_retrieve_response_code( $image ) ) {
				return array( 'bytes' => (string) wp_remote_retrieve_body( $image ) );
			}
		}
		return self::bad_response();
	}

	/**
	 * Whether an endpoint may be called: public https only, unless the site
	 * opts in to a private one through the free plugin's filter.
	 *
	 * @param string $url URL.
	 */
	private static function endpoint_allowed( string $url ): bool {
		/** This filter is documented in benexe-pressley/includes/class-images.php */
		if ( apply_filters( 'pressley_image_allow_private_endpoint', false, $url ) ) {
			return true;
		}
		return str_starts_with( strtolower( $url ), 'https://' ) && false !== wp_http_validate_url( $url );
	}

	/**
	 * Turns a failed HTTP response into an error a person can act on, without
	 * echoing headers or the key.
	 *
	 * @param array<string,mixed>|WP_Error $response HTTP response.
	 */
	private static function failure( $response ): ?WP_Error {
		if ( is_wp_error( $response ) ) {
			return new WP_Error( 'pressley_images_unreachable', __( 'The image service could not be reached. Try again in a moment.', 'pressley-pro' ), array( 'status' => 502 ) );
		}
		$code = (int) wp_remote_retrieve_response_code( $response );
		if ( $code >= 200 && $code < 300 ) {
			return null;
		}
		$body   = json_decode( (string) wp_remote_retrieve_body( $response ), true );
		$detail = '';
		if ( is_array( $body ) ) {
			$error  = $body['error'] ?? '';
			$detail = is_array( $error ) ? (string) ( $error['message'] ?? '' ) : (string) $error;
		}
		$detail = Differ::clip( sanitize_text_field( $detail ), 200 );
		if ( 401 === $code || 403 === $code ) {
			$message = __( 'The image service rejected the API key. The site owner can check it in BeNexe Pressley → Images.', 'pressley-pro' );
		} elseif ( 429 === $code ) {
			$message = __( 'The image service is busy or the account has run out of credit. Try again later.', 'pressley-pro' );
		} else {
			/* translators: %d: HTTP status code. */
			$message = sprintf( __( 'The image service returned an error (%d).', 'pressley-pro' ), $code );
		}
		return new WP_Error( 'pressley_images_failed', '' !== $detail ? $message . ' ' . $detail : $message, array( 'status' => 502 ) );
	}

	/**
	 * Error for a response that carried no image.
	 */
	private static function bad_response(): WP_Error {
		return new WP_Error( 'pressley_images_bad_response', __( 'The image service did not return a usable image.', 'pressley-pro' ), array( 'status' => 502 ) );
	}
}
