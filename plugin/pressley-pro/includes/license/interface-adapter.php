<?php
/**
 * Licence provider contract.
 *
 * @package Pressley\Pro
 */

namespace Pressley\Pro\License;

defined( 'ABSPATH' ) || exit;

/**
 * What the add-on needs to know about a licence, whoever sells it. Every call
 * to a licensing SDK lives behind this interface, so changing provider means
 * writing one class.
 */
interface Adapter {

	/**
	 * Starts the provider's client. Called once, while the plugin file loads.
	 */
	public function boot(): void;

	/**
	 * Plan bought: "solo", "studio", "agency" or "agency200"; "" when there is none.
	 */
	public function plan(): string;

	/**
	 * "active", "trial", "expired" or "none".
	 */
	public function status(): string;

	/**
	 * When an expired licence ran out, as a Unix timestamp; 0 when unknown or not expired.
	 */
	public function expired_at(): int;

	/**
	 * Address where the owner manages the licence (activate, renew, change plan).
	 */
	public function account_url(): string;

	/**
	 * Short name of the provider, for the licence screen.
	 */
	public function name(): string;
}
