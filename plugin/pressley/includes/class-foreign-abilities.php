<?php
/**
 * What the assistant may do with abilities registered by other plugins.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Error;

defined( 'ABSPATH' ) || exit;

/**
 * WooCommerce, Elementor, ACF, Yoast and others register their own abilities.
 * They are reachable with the assistant's credential (over the Abilities REST
 * API or an MCP server), but none of them takes a copy before writing, and
 * some return customer data. This policy runs before Recorder's area gate:
 *
 *   1. Pressley's own abilities and the MCP Adapter's dispatchers are not
 *      judged here (the adapter's execute-ability runs the inner ability
 *      through WP_Ability::execute(), which comes back through this policy).
 *   2. Abilities that return personal data are refused, even read-only ones.
 *   3. Writes that duplicate a Pressley tool are refused, naming the tool.
 *   4. Writes that change orders, delete things or change site structure or
 *      settings are refused outright.
 *   5. Other read-only abilities are allowed while their Permissions area
 *      allows reading (Store and System must be switched on).
 *   6. Anything else falls through to Recorder's area gate (unknown
 *      namespaces belong to "system", the most restricted area).
 *
 * The policy applies only to the assistant user; administrators are never
 * affected.
 */
final class Foreign_Abilities {

	/**
	 * Default policy. Keys of "personal_data" and "duplicates" map an ability
	 * name to the Pressley tool to use instead ('' when there is none). Names
	 * may end in "*" to match a prefix.
	 *
	 * @return array{own:string[],personal_data:array<string,string>,duplicates:array<string,string>,blocked:string[]}
	 */
	public static function defaults(): array {
		return array(
			'own'           => array( 'pressley/*', 'mcp-adapter/*' ),
			'personal_data' => array(
				'woocommerce/orders-query'          => 'pressley/orders-list',
				'woocommerce/order-notes-query'     => 'pressley/orders-list',
				'elementor/manage-form-submissions' => '',
			),
			'duplicates'    => array(
				'woocommerce/product-update'     => 'pressley/product-update',
				'elementor/clear-cache'          => 'pressley/elementor-css-regenerate',
				'elementor/upload-media'         => 'pressley/media-upload',
				'elementor/request-media-upload' => 'pressley/media-upload',
				'elementor/create-page'          => 'pressley/content-create',
			),
			'blocked'       => array(
				'woocommerce/order-update-status',
				'woocommerce/order-add-note',
				'woocommerce/product-delete',
				'woocommerce/product-create',
				'acf/register-*',
				'yoast-seo/set-*',
				'yoast-seo/update-*',
				'elementor/manage-experiments',
				'elementor/enable-agent-ready',
				'elementor/enable-elementor-abilities',
				'elementor/agent-ready-scan',
				'elementor/manage-classes',
				'elementor/reorder-classes',
				'elementor/manage-global-variable',
				'elementor/manage-default-styles',
				'elementor/manage-component',
			),
		);
	}

	/**
	 * Calls that enforce() already judged and counted, by ability name, each
	 * waiting for the one execution it was judged for.
	 *
	 * @var array<string,int>
	 */
	private static array $cleared = array();

	/**
	 * Hooks the policy into the Abilities API.
	 *
	 * Two hooks, one decision: `wp_ability_permission_result` is where the
	 * Abilities REST API stops a call (it checks permissions before running),
	 * and `wp_pre_execute_ability` (priority 5, before Recorder's area gate at
	 * 10) catches every other route into WP_Ability::execute(), such as the
	 * MCP Adapter. The filters stay hooked for the whole request, so every
	 * ability another ability runs from inside its own execution is judged too.
	 */
	public static function register(): void {
		add_filter( 'wp_pre_execute_ability', array( __CLASS__, 'pre_execute' ), 5, 4 );
		add_filter( 'wp_ability_permission_result', array( __CLASS__, 'permission' ), 5, 4 );
		// WordPress 6.9 has neither filter (they arrive with 7.0), so the
		// Abilities REST API is also checked before it dispatches.
		add_filter( 'rest_pre_dispatch', array( __CLASS__, 'rest_gate' ), 11, 3 );
		add_filter( 'rest_request_after_callbacks', array( __CLASS__, 'after_rest_callbacks' ), 10, 1 );
	}

	/**
	 * Applies the whole policy to another plugin's ability right now: this
	 * class's rules, then the Permissions areas, the rate limit and approval
	 * mode.
	 *
	 * On success the call is marked as judged, so that Recorder's area gate
	 * does not count it a second time when WordPress 7.0+ runs its filters for
	 * the same execution. The mark covers one execution of that ability only:
	 * the policy filters themselves stay in place, so anything the ability
	 * runs in turn is still judged. Call release() once the execution is over,
	 * whatever its outcome (in a finally block).
	 *
	 * @param \WP_Ability $ability Ability about to run.
	 * @param mixed       $input   Its input.
	 * @return WP_Error|null Refusal, or null when it may run.
	 */
	public static function enforce( $ability, $input ): ?WP_Error {
		$name    = (string) $ability->get_name();
		$refusal = self::refusal( $name, $ability );
		if ( ! $refusal ) {
			$gate    = Recorder::gate_foreign_ability( null, $name, $input, $ability );
			$refusal = is_wp_error( $gate ) ? $gate : null;
		}
		if ( $refusal ) {
			return $refusal;
		}
		self::$cleared[ $name ] = ( self::$cleared[ $name ] ?? 0 ) + 1;
		return null;
	}

	/**
	 * Takes back the mark enforce() left for an ability (or for every ability
	 * when no name is given), whether or not its execution used it.
	 *
	 * @param string $name Ability name, or '' for all.
	 */
	public static function release( string $name = '' ): void {
		if ( '' === $name ) {
			self::$cleared = array();
			return;
		}
		if ( isset( self::$cleared[ $name ] ) && --self::$cleared[ $name ] <= 0 ) {
			unset( self::$cleared[ $name ] );
		}
	}

	/**
	 * Kept for add-ons written against earlier versions: the filters are no
	 * longer removed, so there is nothing to put back. Releases every mark.
	 *
	 * @deprecated Call release() after enforce().
	 */
	public static function rehook(): void {
		self::release();
	}

	/**
	 * Uses up the mark of a call enforce() already judged. Called by
	 * Recorder's area gate; true means "already judged and counted".
	 *
	 * @param string $name Ability name.
	 */
	public static function consume_clearance( string $name ): bool {
		if ( empty( self::$cleared[ $name ] ) ) {
			return false;
		}
		self::release( $name );
		return true;
	}

	/**
	 * Judges a run of another plugin's ability over the Abilities REST API
	 * before it is dispatched.
	 *
	 * @param mixed            $result  Response to replace the requested one, or null.
	 * @param \WP_REST_Server  $server  Server instance.
	 * @param \WP_REST_Request $request Request.
	 * @return mixed
	 */
	public static function rest_gate( $result, $server, $request ) {
		unset( $server );
		if ( null !== $result || ! Assistant_User::is_current() || ! function_exists( 'wp_get_ability' ) ) {
			return $result;
		}
		if ( ! preg_match( '#^/wp-abilities/v1/(?:abilities/)?(.+)/run/?$#', (string) $request->get_route(), $match ) ) {
			return $result;
		}
		$name = $match[1];
		if ( str_starts_with( $name, 'pressley/' ) || str_starts_with( $name, 'mcp-adapter/' ) ) {
			return $result;
		}
		$ability = wp_get_ability( $name );
		if ( ! $ability ) {
			return $result;
		}
		$refusal = self::enforce( $ability, $request->get_param( 'input' ) );
		return $refusal ? $refusal : $result;
	}

	/**
	 * Once a REST request has run its callbacks, no mark from rest_gate()
	 * may outlive it.
	 *
	 * @param mixed $response Response.
	 * @return mixed
	 */
	public static function after_rest_callbacks( $response ) {
		self::release();
		return $response;
	}

	/**
	 * The policy in force, after the `pressley_foreign_ability_policy` filter.
	 *
	 * @return array{own:string[],personal_data:array<string,string>,duplicates:array<string,string>,blocked:string[]}
	 */
	public static function policy(): array {
		/**
		 * Filters how the assistant may use abilities registered by other plugins.
		 *
		 * @param array $policy {
		 *     @type string[]             $own           Abilities this policy does not judge.
		 *     @type array<string,string> $personal_data Abilities that return personal data => Pressley tool to use instead, or ''.
		 *     @type array<string,string> $duplicates    Writes that duplicate a Pressley tool => that tool.
		 *     @type string[]             $blocked       Writes that are always refused for the assistant.
		 * }
		 */
		$policy = apply_filters( 'pressley_foreign_ability_policy', self::defaults() );
		$policy = is_array( $policy ) ? $policy : array();
		return array(
			'own'           => array_map( 'strval', (array) ( $policy['own'] ?? array() ) ),
			'personal_data' => array_map( 'strval', (array) ( $policy['personal_data'] ?? array() ) ),
			'duplicates'    => array_map( 'strval', (array) ( $policy['duplicates'] ?? array() ) ),
			'blocked'       => array_map( 'strval', (array) ( $policy['blocked'] ?? array() ) ),
		);
	}

	/**
	 * Decides what happens to one ability call by the assistant. Pure: no
	 * WordPress state is read, so it can be unit tested on its own.
	 *
	 * @param string              $name     Ability name, e.g. "woocommerce/orders-query".
	 * @param bool                $readonly Whether the ability is annotated read-only.
	 * @param array<string,mixed> $policy   Policy, as returned by policy().
	 * @return array{verdict:string,reason:string,instead:string}
	 *         verdict: "allow", "refuse" or "defer" (to Recorder's area gate);
	 *         reason:  "own", "personal_data", "duplicate", "blocked", "readonly" or "unknown";
	 *         instead: Pressley tool to use instead, or ''.
	 */
	public static function decide( string $name, bool $readonly, array $policy ): array {
		$verdict = static function ( string $verdict, string $reason, string $instead = '' ): array {
			return array(
				'verdict' => $verdict,
				'reason'  => $reason,
				'instead' => $instead,
			);
		};

		// 1. Not ours to judge.
		if ( null !== self::match( $name, (array) ( $policy['own'] ?? array() ) ) ) {
			return $verdict( 'defer', 'own' );
		}
		// 2. Personal data: refused even when read-only.
		$personal = (array) ( $policy['personal_data'] ?? array() );
		$key      = self::match( $name, array_keys( $personal ) );
		if ( null !== $key ) {
			return $verdict( 'refuse', 'personal_data', (string) $personal[ $key ] );
		}
		// 3. Writes that a Pressley tool does with a copy first.
		$duplicates = (array) ( $policy['duplicates'] ?? array() );
		$key        = self::match( $name, array_keys( $duplicates ) );
		if ( null !== $key ) {
			return $verdict( 'refuse', 'duplicate', (string) $duplicates[ $key ] );
		}
		// 4. Orders, deletions, site structure and settings.
		if ( null !== self::match( $name, (array) ( $policy['blocked'] ?? array() ) ) ) {
			return $verdict( 'refuse', 'blocked' );
		}
		// 5. Reading is fine.
		if ( $readonly ) {
			return $verdict( 'allow', 'readonly' );
		}
		// 6. Unknown writes: the Permissions screen decides (Recorder::gate_foreign_ability).
		return $verdict( 'defer', 'unknown' );
	}

	/**
	 * The refusal for a call, or null when the policy lets it through.
	 *
	 * @param string $name    Ability name.
	 * @param mixed  $ability The ability (WP_Ability).
	 */
	public static function refusal( string $name, $ability ): ?WP_Error {
		if ( ! Assistant_User::is_current() ) {
			return null;
		}
		$annotations = is_object( $ability ) && method_exists( $ability, 'get_meta_item' ) ? (array) $ability->get_meta_item( 'annotations', array() ) : array();
		$decision    = self::decide( $name, ! empty( $annotations['readonly'] ), self::policy() );
		if ( 'allow' === $decision['verdict'] ) {
			// Reading still needs its area: with Store or System switched off
			// the assistant reads neither through Pressley's tools nor through
			// another plugin's (content and design are always readable).
			$allowed = Guard::authorize( self::area( $name ), false );
			return is_wp_error( $allowed ) ? $allowed : null;
		}
		if ( 'refuse' !== $decision['verdict'] ) {
			return null;
		}
		$instead = $decision['instead'];
		switch ( $decision['reason'] ) {
			case 'personal_data':
				$code    = 'pressley_personal_data';
				$message = sprintf( 'The ability %s returns personal data about customers or visitors, which the assistant is not given.', $name );
				$message .= '' !== $instead
					? sprintf( ' Use %s instead: it gives the same information without names, addresses or contact details.', $instead )
					: ' The site owner can look at it in the dashboard.';
				break;
			case 'duplicate':
				$code    = 'pressley_use_pressley_tool';
				$message = sprintf( 'Use %1$s instead of %2$s. Only Pressley tools take a complete copy before changing anything, so the site owner can undo the change. Nothing was changed.', $instead, $name );
				break;
			default:
				$code    = 'pressley_foreign_ability_blocked';
				$message = sprintf( 'The assistant may not use %s. It changes orders, deletes things, or changes the structure or settings of the site, and Pressley cannot take a copy to undo it. Nothing was changed. Ask the site owner to do this in the dashboard.', $name );
		}
		return new WP_Error(
			$code,
			$message,
			array(
				'status'  => 403,
				'ability' => $name,
				'instead' => $instead,
			)
		);
	}

	/**
	 * The Permissions area an ability of another plugin belongs to. Unknown
	 * namespaces belong to "system", the most restricted area.
	 *
	 * @param string $name Ability name.
	 */
	public static function area( string $name ): string {
		$areas     = array(
			'elementor'   => 'content',
			'core'        => 'content',
			'woocommerce' => 'store',
		);
		$namespace = (string) strtok( $name, '/' );
		/** This filter is documented in includes/class-recorder.php */
		return (string) apply_filters( 'pressley_ability_area', $areas[ $namespace ] ?? 'system', $name );
	}

	/**
	 * `wp_pre_execute_ability`: short-circuits a refused call.
	 *
	 * @param mixed  $pre     Short-circuit value.
	 * @param string $name    Ability name.
	 * @param mixed  $input   Ability input.
	 * @param mixed  $ability Ability.
	 * @return mixed
	 */
	public static function pre_execute( $pre, $name, $input, $ability ) {
		unset( $input );
		if ( is_wp_error( $pre ) ) {
			return $pre;
		}
		$refusal = self::refusal( (string) $name, $ability );
		return $refusal ? $refusal : $pre;
	}

	/**
	 * `wp_ability_permission_result`: refuses with the policy's explanation
	 * instead of a generic "not allowed".
	 *
	 * @param bool|WP_Error $permission Permission result.
	 * @param string        $name       Ability name.
	 * @param mixed         $input      Ability input.
	 * @param mixed         $ability    Ability.
	 * @return bool|WP_Error
	 */
	public static function permission( $permission, $name, $input, $ability ) {
		unset( $input );
		$refusal = self::refusal( (string) $name, $ability );
		return $refusal ? $refusal : $permission;
	}

	/**
	 * The first pattern that matches a name ("ns/name" or a "ns/prefix*").
	 *
	 * @param string   $name     Ability name.
	 * @param string[] $patterns Patterns.
	 */
	private static function match( string $name, array $patterns ): ?string {
		foreach ( $patterns as $pattern ) {
			$pattern = (string) $pattern;
			if ( '' === $pattern ) {
				continue;
			}
			if ( str_ends_with( $pattern, '*' ) ? str_starts_with( $name, substr( $pattern, 0, -1 ) ) : $name === $pattern ) {
				return $pattern;
			}
		}
		return null;
	}
}
