<?php
/**
 * Freemius licences.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\License;

defined( 'ABSPATH' ) || exit;

/**
 * Reads the licence from the Freemius WordPress SDK.
 *
 * Active only when both exist:
 *   vendor/freemius/start.php   the SDK (composer require freemius/wordpress-sdk, or a copy)
 *   config/freemius.php         returns array( 'id' => …, 'public_key' => 'pk_…' )
 *
 * Premium code is gated on can_use_premium_code(), never on is__premium_only()
 * (which only says premium code is running) nor on is_plan() (which is false
 * during a trial).
 */
final class Freemius_Adapter implements Adapter {

	/**
	 * Freemius instance.
	 *
	 * @var object|null
	 */
	private ?object $fs = null;

	/**
	 * Whether the SDK and its configuration are both present.
	 */
	public static function available(): bool {
		return is_readable( self::sdk_file() ) && is_array( self::config() );
	}

	/**
	 * Path of the SDK loader.
	 */
	private static function sdk_file(): string {
		return PRESSLEY_PRO_DIR . 'vendor/freemius/start.php';
	}

	/**
	 * Product configuration from config/freemius.php, or null.
	 *
	 * @return array<string,mixed>|null
	 */
	private static function config(): ?array {
		$file = PRESSLEY_PRO_DIR . 'config/freemius.php';
		if ( ! is_readable( $file ) ) {
			return null;
		}
		$config = include $file;
		return ( is_array( $config ) && ! empty( $config['id'] ) && ! empty( $config['public_key'] ) ) ? $config : null;
	}

	/**
	 * {@inheritDoc}
	 */
	public function boot(): void {
		$config = self::config();
		require_once self::sdk_file();
		if ( ! function_exists( 'fs_dynamic_init' ) || null === $config ) {
			return;
		}
		$this->fs = fs_dynamic_init(
			array(
				'id'                  => (string) $config['id'],
				'slug'                => 'pressley-pro',
				'premium_slug'        => 'pressley-pro',
				'type'                => 'plugin',
				'public_key'          => (string) $config['public_key'],
				'is_premium'          => true,
				'is_premium_only'     => true,
				'has_premium_version' => true,
				'has_addons'          => false,
				'has_paid_plans'      => true,
				'is_org_compliant'    => false,
				'trial'               => array(
					'days'               => 14,
					'is_require_payment' => false,
				),
				'menu'                => array(
					'slug'    => 'pressley-pro',
					'support' => false,
					'parent'  => array( 'slug' => 'pressley' ),
				),
			)
		);
		do_action( 'pressley_pro_fs_loaded', $this->fs );
	}

	/**
	 * {@inheritDoc}
	 */
	public function plan(): string {
		if ( ! $this->fs || ! method_exists( $this->fs, 'get_plan_name' ) ) {
			return '';
		}
		$name = strtolower( (string) $this->fs->get_plan_name() );
		$name = preg_replace( '/[^a-z0-9]/', '', $name );
		// Plan names as set in the Freemius dashboard: "solo", "studio", "agency", "agency200".
		return in_array( $name, \Pressley\Pro\License::PLANS, true ) ? $name : '';
	}

	/**
	 * {@inheritDoc}
	 */
	public function status(): string {
		if ( ! $this->fs ) {
			return 'none';
		}
		if ( method_exists( $this->fs, 'is_trial' ) && $this->fs->is_trial() && $this->fs->can_use_premium_code() ) {
			return 'trial';
		}
		if ( method_exists( $this->fs, 'can_use_premium_code' ) && $this->fs->can_use_premium_code() ) {
			return 'active';
		}
		return $this->expired_at() > 0 ? 'expired' : 'none';
	}

	/**
	 * {@inheritDoc}
	 */
	public function expired_at(): int {
		if ( ! $this->fs || ! method_exists( $this->fs, '_get_license' ) ) {
			return 0;
		}
		$license = $this->fs->_get_license();
		if ( ! is_object( $license ) || ! method_exists( $license, 'is_expired' ) || ! $license->is_expired() ) {
			return 0;
		}
		$when = isset( $license->expiration ) ? strtotime( (string) $license->expiration . ' UTC' ) : false;
		return $when ? (int) $when : 0;
	}

	/**
	 * {@inheritDoc}
	 */
	public function account_url(): string {
		return ( $this->fs && method_exists( $this->fs, 'get_account_url' ) ) ? (string) $this->fs->get_account_url() : '';
	}

	/**
	 * {@inheritDoc}
	 */
	public function name(): string {
		return 'Freemius';
	}
}
