<?php
/**
 * AI image generation into the media library.
 *
 * @package Pressley
 */

namespace Pressley;

use Pressley\Abilities\Media_Tools;
use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * Generates an image with the provider the site owner configured and stores
 * it in the media library.
 *
 * Where WordPress has its own AI client (7.0+) and the owner has connected an
 * image-capable service to it, that is the first choice: the request then
 * goes through WordPress, with the credentials the owner set up there. The
 * direct Hugging Face, OpenAI and OpenAI-compatible providers remain for older
 * WordPress versions and for owners who prefer them.
 *
 * The API key belongs to the site owner. It is encrypted at rest, only an
 * administrator can set it, and it is never returned by any endpoint or tool:
 * the assistant asks for an image and gets a media item back, nothing else.
 */
final class Images {

	public const OPTION = 'pressley_images';

	private const USAGE_OPTION = 'pressley_images_usage';
	private const TIMEOUT      = 120;
	private const MAX_BYTES    = 12 * MB_IN_BYTES;

	/**
	 * Output sizes by aspect.
	 */
	private const SIZES = array(
		'square'    => array( 1024, 1024 ),
		'landscape' => array( 1536, 1024 ),
		'portrait'  => array( 1024, 1536 ),
		'wide'      => array( 1792, 1024 ),
	);

	/**
	 * Available providers.
	 *
	 * @return array<string,array<string,mixed>>
	 */
	public static function providers(): array {
		$providers = array();
		if ( self::core_client_available() ) {
			$providers['wordpress'] = array(
				'label'         => __( 'WordPress AI (the service connected in Settings)', 'nexe-pressley' ),
				'default_model' => '',
				'endpoint'      => '',
				'key_url'       => '',
				'custom_url'    => false,
				'needs_key'     => false,
				'callback'      => array( __CLASS__, 'call_wordpress' ),
			);
		}
		$providers += array(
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
				'label'         => 'OpenAI-compatible API',
				'default_model' => '',
				'endpoint'      => '',
				'key_url'       => '',
				'custom_url'    => true,
				'callback'      => array( __CLASS__, 'call_openai_compatible' ),
			),
		);
		/**
		 * Filters the image providers. Add one with a `callback` that receives
		 * ( string $prompt, int $width, int $height, array $settings, string $key )
		 * and returns array{bytes:string} or a WP_Error.
		 *
		 * @param array<string,array<string,mixed>> $providers Providers by ID.
		 */
		return (array) apply_filters( 'pressley_image_providers', $providers );
	}

	/**
	 * Stored settings, without the key.
	 *
	 * @return array{provider:string,model:string,base_url:string,monthly_limit:int}
	 */
	public static function settings(): array {
		$stored = get_option( self::OPTION, array() );
		$stored = is_array( $stored ) ? $stored : array();
		return array(
			'provider'      => (string) ( $stored['provider'] ?? '' ),
			'model'         => (string) ( $stored['model'] ?? '' ),
			'base_url'      => (string) ( $stored['base_url'] ?? '' ),
			'monthly_limit' => (int) ( $stored['monthly_limit'] ?? 50 ),
		);
	}

	/**
	 * What the dashboard may see: settings, providers and usage. Never the key.
	 *
	 * @return array<string,mixed>
	 */
	public static function public_state(): array {
		$providers = array();
		foreach ( self::providers() as $id => $provider ) {
			$providers[] = array(
				'id'            => $id,
				'label'         => (string) $provider['label'],
				'default_model' => (string) ( $provider['default_model'] ?? '' ),
				'key_url'       => (string) ( $provider['key_url'] ?? '' ),
				'custom_url'    => ! empty( $provider['custom_url'] ),
				'needs_key'     => self::needs_key( $provider ),
			);
		}
		return array_merge(
			self::settings(),
			array(
				'has_key'      => '' !== self::api_key(),
				'key_in_file'  => defined( 'PRESSLEY_IMAGE_API_KEY' ),
				'ready'        => self::ready(),
				'used'         => self::used_this_month(),
				'providers'    => $providers,
				'aspects'      => array_keys( self::SIZES ),
				'can_encrypt'  => function_exists( 'sodium_crypto_secretbox' ),
				'core_client'  => self::core_client_available(),
				'disclosure'   => true,
			)
		);
	}

	/**
	 * Saves settings from the dashboard.
	 *
	 * @param array<string,mixed> $input provider, model, base_url, monthly_limit, api_key (omit to keep, '' to remove).
	 * @return true|WP_Error
	 */
	public static function save( array $input ) {
		$stored    = get_option( self::OPTION, array() );
		$stored    = is_array( $stored ) ? $stored : array();
		$providers = self::providers();

		if ( isset( $input['provider'] ) ) {
			$provider = sanitize_key( (string) $input['provider'] );
			if ( '' !== $provider && ! isset( $providers[ $provider ] ) ) {
				return new WP_Error( 'pressley_bad_provider', __( 'That image provider is not available.', 'nexe-pressley' ), array( 'status' => 400 ) );
			}
			$stored['provider'] = $provider;
		}
		if ( isset( $input['model'] ) ) {
			$model = trim( (string) $input['model'] );
			if ( '' !== $model && ! preg_match( '#^[A-Za-z0-9._:/-]{1,120}$#', $model ) ) {
				return new WP_Error( 'pressley_bad_model', __( 'That model name is not valid.', 'nexe-pressley' ), array( 'status' => 400 ) );
			}
			$stored['model'] = $model;
		}
		if ( isset( $input['base_url'] ) ) {
			$url = trim( (string) $input['base_url'] );
			if ( '' !== $url ) {
				$url = esc_url_raw( $url, array( 'https' ) );
				if ( '' === $url || ! self::endpoint_allowed( $url ) ) {
					return new WP_Error( 'pressley_bad_url', __( 'The API address must be a public https:// address.', 'nexe-pressley' ), array( 'status' => 400 ) );
				}
			}
			$stored['base_url'] = $url;
		}
		if ( isset( $input['monthly_limit'] ) ) {
			$stored['monthly_limit'] = max( 0, min( 10000, (int) $input['monthly_limit'] ) );
		}
		if ( array_key_exists( 'api_key', $input ) ) {
			$key = trim( (string) $input['api_key'] );
			if ( '' === $key ) {
				unset( $stored['api_key'] );
			} else {
				$sealed = self::seal( $key );
				if ( is_wp_error( $sealed ) ) {
					return $sealed;
				}
				$stored['api_key'] = $sealed;
			}
		}
		update_option( self::OPTION, $stored, false );
		return true;
	}

	/**
	 * Whether image generation is configured.
	 */
	public static function ready(): bool {
		$settings = self::settings();
		$provider = self::providers()[ $settings['provider'] ] ?? null;
		if ( ! $provider || ( self::needs_key( $provider ) && '' === self::api_key() ) ) {
			return false;
		}
		return empty( $provider['custom_url'] ) || '' !== $settings['base_url'];
	}

	/**
	 * Whether a provider needs an API key stored in Pressley.
	 *
	 * @param array<string,mixed> $provider Provider definition.
	 */
	private static function needs_key( array $provider ): bool {
		return ! array_key_exists( 'needs_key', $provider ) || ! empty( $provider['needs_key'] );
	}

	/**
	 * Whether WordPress's own AI client (WordPress 7.0+) can be used here.
	 */
	public static function core_client_available(): bool {
		return function_exists( 'wp_ai_client_prompt' ) && ( ! function_exists( 'wp_supports_ai' ) || wp_supports_ai() );
	}

	/**
	 * Images generated this calendar month.
	 */
	public static function used_this_month(): int {
		$usage = get_option( self::USAGE_OPTION, array() );
		return is_array( $usage ) && ( $usage['month'] ?? '' ) === gmdate( 'Y-m' ) ? (int) $usage['count'] : 0;
	}

	/**
	 * Generates an image and stores it in the media library.
	 *
	 * @param array<string,mixed> $args prompt (required), aspect, alt, title.
	 * @return array<string,mixed>|WP_Error The new media item.
	 */
	public static function generate( array $args ) {
		if ( ! self::ready() ) {
			return new WP_Error( 'pressley_images_not_set_up', __( 'Image generation is not set up on this site. The site owner can add an API key in Nexe Pressley → Images.', 'nexe-pressley' ), array( 'status' => 409 ) );
		}
		$settings = self::settings();
		if ( $settings['monthly_limit'] > 0 && self::used_this_month() >= $settings['monthly_limit'] ) {
			return new WP_Error(
				'pressley_images_limit',
				/* translators: %d: number of images. */
				sprintf( __( 'This site has reached its limit of %d generated images this month. The site owner can raise it in Nexe Pressley → Images.', 'nexe-pressley' ), $settings['monthly_limit'] ),
				array( 'status' => 429 )
			);
		}
		$prompt = trim( sanitize_textarea_field( (string) ( $args['prompt'] ?? '' ) ) );
		if ( strlen( $prompt ) < 3 ) {
			return new WP_Error( 'pressley_bad_prompt', __( 'Describe the image you want in a few words.', 'nexe-pressley' ), array( 'status' => 400 ) );
		}
		$prompt = Differ::clip( $prompt, 2000 );
		$aspect = (string) ( $args['aspect'] ?? 'landscape' );
		$size   = self::SIZES[ $aspect ] ?? self::SIZES['landscape'];

		$provider = self::providers()[ $settings['provider'] ];
		$result   = call_user_func( $provider['callback'], $prompt, $size[0], $size[1], array_merge( $provider, $settings ), self::api_key() );
		if ( is_wp_error( $result ) ) {
			return $result;
		}
		$bytes = (string) ( $result['bytes'] ?? '' );
		if ( '' === $bytes || strlen( $bytes ) > self::MAX_BYTES ) {
			return new WP_Error( 'pressley_images_bad_response', __( 'The image service did not return a usable image.', 'nexe-pressley' ), array( 'status' => 502 ) );
		}

		$title = sanitize_text_field( (string) ( $args['title'] ?? '' ) );
		$title = '' !== $title ? $title : Differ::clip( $prompt, 60 );
		$id    = Media_Tools::store_bytes(
			$bytes,
			sanitize_title( Differ::clip( $title, 50 ) ) . '.png',
			array(
				'title' => $title,
				'alt'   => sanitize_text_field( (string) ( $args['alt'] ?? '' ) ),
				'types' => array( 'image/png', 'image/jpeg', 'image/webp' ),
			)
		);
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		update_post_meta( $id, '_pressley_generated', wp_slash( $settings['provider'] . ':' . ( '' !== $settings['model'] ? $settings['model'] : (string) $provider['default_model'] ) ) );
		update_post_meta( $id, '_pressley_prompt', wp_slash( $prompt ) );

		update_option(
			self::USAGE_OPTION,
			array(
				'month' => gmdate( 'Y-m' ),
				'count' => self::used_this_month() + 1,
			),
			false
		);
		return Media_Tools::summarize( get_post( $id ) );
	}

	/**
	 * WordPress's own AI client: the image service the owner connected to
	 * WordPress, with the credentials stored there. Pressley sends only the
	 * description and the shape of the image.
	 *
	 * @param string              $prompt   Prompt.
	 * @param int                 $width    Width.
	 * @param int                 $height   Height.
	 * @param array<string,mixed> $settings Provider definition merged with settings.
	 * @param string              $key      Unused: WordPress holds the credentials.
	 * @return array{bytes:string}|WP_Error
	 */
	public static function call_wordpress( string $prompt, int $width, int $height, array $settings, string $key ) {
		unset( $settings, $key );
		if ( ! self::core_client_available() ) {
			return new WP_Error( 'pressley_images_not_set_up', __( 'This WordPress has no AI client. Choose another image service in Nexe Pressley → Images.', 'nexe-pressley' ), array( 'status' => 409 ) );
		}
		$builder = wp_ai_client_prompt( $prompt );
		if ( $width === $height ) {
			$builder = $builder->as_output_media_orientation( \WordPress\AiClient\Files\Enums\MediaOrientationEnum::square() );
		} elseif ( $width > $height ) {
			$builder = $builder->as_output_media_orientation( \WordPress\AiClient\Files\Enums\MediaOrientationEnum::landscape() );
		} else {
			$builder = $builder->as_output_media_orientation( \WordPress\AiClient\Files\Enums\MediaOrientationEnum::portrait() );
		}
		if ( ! $builder->is_supported_for_image_generation() ) {
			return new WP_Error( 'pressley_images_not_set_up', __( 'No image service is connected to WordPress. Connect one in the WordPress AI settings, or choose another image service in Nexe Pressley → Images.', 'nexe-pressley' ), array( 'status' => 409 ) );
		}
		$file = $builder->generate_image();
		if ( is_wp_error( $file ) ) {
			return new WP_Error( 'pressley_images_failed', Differ::clip( sanitize_text_field( $file->get_error_message() ), 300 ), array( 'status' => 502 ) );
		}
		$data = is_object( $file ) && method_exists( $file, 'getBase64Data' ) ? $file->getBase64Data() : null;
		if ( is_string( $data ) && '' !== $data ) {
			$bytes = base64_decode( $data, true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- image transport, type-checked before it is stored.
			return false === $bytes ? self::bad_response() : array( 'bytes' => $bytes );
		}
		$url = is_object( $file ) && method_exists( $file, 'getUrl' ) ? (string) $file->getUrl() : '';
		if ( '' !== $url && self::endpoint_allowed( $url ) ) {
			$image = wp_safe_remote_get(
				$url,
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
		$model = '' !== $settings['model'] ? $settings['model'] : (string) $settings['default_model'];
		if ( ! preg_match( '#^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$#', $model ) ) {
			return new WP_Error( 'pressley_bad_model', __( 'The Hugging Face model must look like “owner/model”.', 'nexe-pressley' ), array( 'status' => 400 ) );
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
				return new WP_Error( 'pressley_bad_url', __( 'The API address must be a public https:// address.', 'nexe-pressley' ), array( 'status' => 400 ) );
			}
		}
		$body = array(
			'prompt' => $prompt,
			'size'   => $width . 'x' . $height,
			'n'      => 1,
		);
		$model = '' !== $settings['model'] ? $settings['model'] : (string) $settings['default_model'];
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
	 * The API key: from wp-config.php when defined there, otherwise the
	 * encrypted option. Empty when there is none or it cannot be decrypted.
	 */
	private static function api_key(): string {
		if ( defined( 'PRESSLEY_IMAGE_API_KEY' ) ) {
			return (string) constant( 'PRESSLEY_IMAGE_API_KEY' );
		}
		$stored = get_option( self::OPTION, array() );
		$sealed = is_array( $stored ) ? (string) ( $stored['api_key'] ?? '' ) : '';
		if ( '' === $sealed || ! function_exists( 'sodium_crypto_secretbox_open' ) ) {
			return '';
		}
		$raw = base64_decode( $sealed, true ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_decode -- decoding our own ciphertext.
		if ( false === $raw || strlen( $raw ) <= SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ) {
			return '';
		}
		$plain = sodium_crypto_secretbox_open( substr( $raw, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ), substr( $raw, 0, SODIUM_CRYPTO_SECRETBOX_NONCEBYTES ), self::secret() );
		return false === $plain ? '' : $plain;
	}

	/**
	 * Encrypts a key for storage.
	 *
	 * @param string $key API key.
	 * @return string|WP_Error
	 */
	private static function seal( string $key ) {
		if ( ! function_exists( 'sodium_crypto_secretbox' ) ) {
			return new WP_Error( 'pressley_no_encryption', __( 'This server cannot encrypt the key. Define PRESSLEY_IMAGE_API_KEY in wp-config.php instead.', 'nexe-pressley' ), array( 'status' => 500 ) );
		}
		$nonce = random_bytes( SODIUM_CRYPTO_SECRETBOX_NONCEBYTES );
		return base64_encode( $nonce . sodium_crypto_secretbox( $key, $nonce, self::secret() ) ); // phpcs:ignore WordPress.PHP.DiscouragedPHPFunctions.obfuscation_base64_encode -- encoding ciphertext for storage.
	}

	/**
	 * Encryption key derived from this site's salts, so a database dump alone
	 * does not reveal the API key.
	 */
	private static function secret(): string {
		return sodium_crypto_generichash( 'pressley-images|' . wp_salt( 'auth' ) . '|' . wp_salt( 'secure_auth' ), '', SODIUM_CRYPTO_SECRETBOX_KEYBYTES );
	}

	/**
	 * Whether an endpoint may be called: public https only, unless a site
	 * explicitly opts in to a private one (e.g. a model on the local network).
	 *
	 * @param string $url URL.
	 */
	private static function endpoint_allowed( string $url ): bool {
		/**
		 * Filters whether image generation may call private or non-https endpoints.
		 *
		 * @param bool   $allow Whether to allow it.
		 * @param string $url   Endpoint.
		 */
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
			return new WP_Error( 'pressley_images_unreachable', __( 'The image service could not be reached. Try again in a moment.', 'nexe-pressley' ), array( 'status' => 502 ) );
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
			$message = __( 'The image service rejected the API key. The site owner can check it in Nexe Pressley → Images.', 'nexe-pressley' );
		} elseif ( 429 === $code ) {
			$message = __( 'The image service is busy or the account has run out of credit. Try again later.', 'nexe-pressley' );
		} else {
			/* translators: %d: HTTP status code. */
			$message = sprintf( __( 'The image service returned an error (%d).', 'nexe-pressley' ), $code );
		}
		return new WP_Error( 'pressley_images_failed', '' !== $detail ? $message . ' ' . $detail : $message, array( 'status' => 502 ) );
	}

	/**
	 * Error for a response that carried no image.
	 */
	private static function bad_response(): WP_Error {
		return new WP_Error( 'pressley_images_bad_response', __( 'The image service did not return a usable image.', 'nexe-pressley' ), array( 'status' => 502 ) );
	}
}
