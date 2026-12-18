<?php
/**
 * The dedicated assistant user, its role and its single credential.
 *
 * @package Pressley
 */

namespace Pressley;

use WP_Application_Passwords;
use WP_Error;
use WP_User;

defined( 'ABSPATH' ) || exit;

/**
 * The assistant never uses a person's account. It gets its own user with a
 * reduced role and one Application Password, and that user can do nothing
 * the Permissions screen does not allow — whichever door it comes through.
 */
final class Assistant_User {

	public const ROLE              = 'pressley_assistant';
	public const LOGIN             = 'pressley-assistant';
	public const CAP               = 'pressley_use_tools';
	public const CONNECTION_OPTION = 'pressley_connection';
	public const APP_ID            = '3f0c4e2a-7b1d-4c6e-9a55-0d2b8e6f1a90';

	/**
	 * Capabilities the assistant must never hold, whatever another plugin adds
	 * to its role. Removed again on every capability check.
	 */
	private const NEVER = array(
		'unfiltered_html',
		'unfiltered_upload',
		'manage_options',
		'install_plugins',
		'activate_plugins',
		'update_plugins',
		'delete_plugins',
		'edit_plugins',
		'install_themes',
		'switch_themes',
		'edit_themes',
		'delete_themes',
		'update_themes',
		'update_core',
		'edit_files',
		'create_users',
		'edit_users',
		'delete_users',
		'list_users',
		'promote_users',
		'remove_users',
		'export',
		'import',
		'manage_network',
		'manage_sites',
		'manage_woocommerce',
	);

	/**
	 * WooCommerce's own capabilities for the product post type, granted while
	 * the Store area is on. They are the product-type equivalent of the post
	 * and page capabilities an Editor already has; nothing that manages the
	 * shop itself (settings, orders, customers, reports) is among them.
	 */
	private const STORE_CAPS = array(
		'edit_products',
		'edit_others_products',
		'edit_published_products',
		'edit_private_products',
		'publish_products',
		'read_private_products',
		'read_product',
		'edit_product',
		'manage_product_terms',
		'edit_product_terms',
		'assign_product_terms',
	);

	/**
	 * Post types that count as design rather than content.
	 */
	public const DESIGN_POST_TYPES = array( 'elementor_library', 'wp_template', 'wp_template_part', 'wp_global_styles', 'custom_css', 'wp_font_family', 'wp_font_face' );

	/**
	 * Cached assistant user ID (0 when it does not exist yet).
	 *
	 * @var int|null
	 */
	private static ?int $user_id = null;

	/**
	 * Cached connection state.
	 *
	 * @var array<string,string>|null
	 */
	private static ?array $connection = null;

	/**
	 * Hooks that keep the assistant inside its box.
	 */
	public static function register(): void {
		add_filter( 'user_has_cap', array( __CLASS__, 'filter_caps' ), 99, 4 );
		add_filter( 'map_meta_cap', array( __CLASS__, 'filter_meta_caps' ), 99, 4 );
		add_filter( 'authenticate', array( __CLASS__, 'block_interactive_login' ), 100 );
		add_filter( 'wp_is_application_passwords_available_for_user', array( __CLASS__, 'filter_app_passwords' ), 10, 2 );
		add_action( 'application_password_did_authenticate', array( __CLASS__, 'touch' ), 10, 1 );
		add_filter( 'rest_pre_dispatch', array( __CLASS__, 'guard_rest' ), 10, 3 );
		add_action( 'init', array( __CLASS__, 'maybe_sync_role' ), 20 );
	}

	/**
	 * Capabilities of the assistant's role: Editor's, minus anything that would
	 * let model output run code or manage the site, plus the product
	 * equivalents of Editor's post capabilities. Never more than an Editor can
	 * do with content: no theme options, settings, plugins, themes or users.
	 *
	 * @return array<string,bool>
	 */
	public static function role_capabilities(): array {
		$editor = get_role( 'editor' );
		$caps   = $editor ? $editor->capabilities : array( 'read' => true );
		unset( $caps['edit_theme_options'] );
		$caps[ self::CAP ] = true;
		foreach ( self::STORE_CAPS as $cap ) {
			$caps[ $cap ] = true;
		}
		/**
		 * Filters the capabilities of the assistant's role. An add-on that
		 * registers tools needing more (such as edit_theme_options for theme
		 * options) adds them here. Capabilities that would let the assistant
		 * run code, manage plugins, themes, users or settings are removed
		 * afterwards whatever the filter returns.
		 *
		 * @param array<string,bool> $caps Capabilities.
		 */
		$caps = (array) apply_filters( 'pressley_assistant_capabilities', $caps );
		foreach ( self::NEVER as $cap ) {
			unset( $caps[ $cap ] );
		}
		$caps = array_filter( array_map( 'boolval', $caps ) );
		ksort( $caps );
		return $caps;
	}

	/**
	 * Creates or refreshes the role.
	 */
	public static function sync_role(): void {
		remove_role( self::ROLE );
		add_role( self::ROLE, 'Pressley Assistant', self::role_capabilities() );
	}

	/**
	 * Refreshes the role when what it should hold changed (an update of this
	 * plugin, an add-on switched on or off). Runs on `init`, after add-ons
	 * have hooked in, and only touches the database when something differs.
	 */
	public static function maybe_sync_role(): void {
		$role = get_role( self::ROLE );
		if ( ! $role ) {
			return;
		}
		$current = array_filter( array_map( 'boolval', (array) $role->capabilities ) );
		ksort( $current );
		if ( self::role_capabilities() !== $current ) {
			self::sync_role();
		}
	}

	/**
	 * The assistant user ID, or 0 when it has not been created.
	 */
	public static function id(): int {
		if ( null === self::$user_id ) {
			$user          = get_user_by( 'login', self::LOGIN );
			self::$user_id = ( $user && in_array( self::ROLE, (array) $user->roles, true ) ) ? (int) $user->ID : 0;
		}
		return self::$user_id;
	}

	/**
	 * Whether a user ID is the assistant.
	 *
	 * @param int $user_id User ID.
	 */
	public static function is_assistant( int $user_id ): bool {
		return $user_id > 0 && self::id() === $user_id;
	}

	/**
	 * Whether the current request is made by the assistant.
	 */
	public static function is_current(): bool {
		return self::is_assistant( get_current_user_id() );
	}

	/**
	 * Connection state shown on the Home screen.
	 *
	 * @return array{status:string,assistant:string,mode:string,created_gmt:string,last_seen_gmt:string,last_client:string}
	 */
	public static function connection(): array {
		if ( null === self::$connection ) {
			$stored           = get_option( self::CONNECTION_OPTION, array() );
			self::$connection = wp_parse_args(
				is_array( $stored ) ? $stored : array(),
				array(
					'status'        => 'none',
					'assistant'     => '',
					'mode'          => 'full',
					'created_gmt'   => '',
					'last_seen_gmt' => '',
					'last_client'   => '',
				)
			);
		}
		return self::$connection;
	}

	/**
	 * Whether the assistant currently has access.
	 */
	public static function is_active(): bool {
		return 'active' === self::connection()['status'];
	}

	/**
	 * Creates the user if needed and issues a fresh Application Password,
	 * replacing any previous one. The password is returned once and never stored
	 * in clear text.
	 *
	 * @param string $assistant Assistant chosen in the wizard (claude, chatgpt…).
	 * @param string $mode      "full" or "light".
	 * @return array{username:string,password:string}|WP_Error
	 */
	public static function generate_access( string $assistant, string $mode ) {
		$user_id = self::ensure_user();
		if ( is_wp_error( $user_id ) ) {
			return $user_id;
		}
		$user = get_userdata( $user_id );

		// Lift a previous revocation before asking WordPress whether this user may have Application Passwords.
		self::save_connection( array( 'status' => 'pending' ) );
		if ( ! $user || ! wp_is_application_passwords_available_for_user( $user ) ) {
			self::save_connection( array( 'status' => 'none' ) );
			return new WP_Error(
				'pressley_app_passwords_unavailable',
				__( 'This site cannot create secure access keys yet. They need HTTPS. Ask your hosting provider to enable it, then try again.', 'benexe-pressley' ),
				array( 'status' => 409 )
			);
		}

		WP_Application_Passwords::delete_all_application_passwords( $user_id );
		$created = WP_Application_Passwords::create_new_application_password(
			$user_id,
			array(
				'name'   => 'Pressley',
				'app_id' => self::APP_ID,
			)
		);
		if ( is_wp_error( $created ) ) {
			self::save_connection( array( 'status' => 'none' ) );
			return $created;
		}

		self::save_connection(
			array(
				'status'        => 'active',
				'assistant'     => sanitize_key( $assistant ),
				'mode'          => 'light' === $mode ? 'light' : 'full',
				'created_gmt'   => gmdate( 'Y-m-d H:i:s' ),
				'last_seen_gmt' => '',
				'last_client'   => '',
			)
		);

		return array(
			'username' => $user->user_login,
			'password' => $created[0],
		);
	}

	/**
	 * Turns the assistant on for an app connected through the remote
	 * connector (OAuth). No Application Password is created: the app gets
	 * its own tokens. Connections that already work are left as they are.
	 *
	 * @param string $assistant Which assistant connected (claude, chatgpt…).
	 * @return true|WP_Error
	 */
	public static function activate_for_connector( string $assistant ) {
		$user_id = self::ensure_user();
		if ( is_wp_error( $user_id ) ) {
			return $user_id;
		}
		if ( self::is_active() ) {
			return true;
		}
		self::save_connection(
			array(
				'status'        => 'active',
				'assistant'     => sanitize_key( $assistant ),
				'mode'          => 'full',
				'created_gmt'   => gmdate( 'Y-m-d H:i:s' ),
				'last_seen_gmt' => '',
				'last_client'   => '',
			)
		);
		return true;
	}

	/**
	 * Cuts the assistant off at once: its access key and every app connected
	 * through the connector. The change log is kept.
	 */
	public static function revoke(): void {
		$user_id = self::id();
		if ( $user_id ) {
			WP_Application_Passwords::delete_all_application_passwords( $user_id );
		}
		OAuth::revoke_all();
		self::save_connection( array( 'status' => 'revoked' ) );
	}

	/**
	 * Removes the user and role on uninstall, handing its content to an
	 * administrator so nothing is lost.
	 */
	public static function delete(): void {
		$user_id = self::id();
		if ( $user_id ) {
			require_once ABSPATH . 'wp-admin/includes/user.php';
			$admins   = get_users(
				array(
					'role'   => 'administrator',
					'number' => 1,
					'fields' => 'ID',
				)
			);
			$reassign = $admins ? (int) $admins[0] : null;
			WP_Application_Passwords::delete_all_application_passwords( $user_id );
			wp_delete_user( $user_id, $reassign );
		}
		remove_role( self::ROLE );
		delete_option( self::CONNECTION_OPTION );
		OAuth::uninstall();
		self::$user_id    = null;
		self::$connection = null;
	}

	/**
	 * Records that the assistant just authenticated (at most once a minute).
	 *
	 * @param WP_User $user Authenticated user.
	 */
	public static function touch( $user ): void {
		if ( ! $user instanceof WP_User || ! self::is_assistant( (int) $user->ID ) ) {
			return;
		}
		$connection = self::connection();
		if ( 'active' !== $connection['status'] ) {
			return;
		}
		$last       = $connection['last_seen_gmt'] ? strtotime( $connection['last_seen_gmt'] . ' UTC' ) : 0;
		$client     = Request_Context::client();
		if ( time() - $last < MINUTE_IN_SECONDS && $client === $connection['last_client'] ) {
			return;
		}
		self::save_connection(
			array(
				'last_seen_gmt' => gmdate( 'Y-m-d H:i:s' ),
				'last_client'   => $client,
			),
			true
		);
	}

	/**
	 * Narrows the assistant's capabilities to what the owner switched on.
	 *
	 * This is the backstop behind every tool: even a call that skips Pressley's
	 * own checks (another plugin's ability, the plain REST API) hits it.
	 *
	 * @param array<string,bool> $allcaps All capabilities of the user.
	 * @param string[]           $caps    Required primitive capabilities.
	 * @param array<int,mixed>   $args    Requested capability and arguments.
	 * @param WP_User            $user    The user.
	 * @return array<string,bool>
	 */
	public static function filter_caps( $allcaps, $caps, $args, $user ) {
		if ( ! $user instanceof WP_User || ! self::is_assistant( (int) $user->ID ) ) {
			return $allcaps;
		}
		if ( ! self::is_active() ) {
			return array();
		}
		foreach ( self::NEVER as $cap ) {
			unset( $allcaps[ $cap ] );
		}

		$content = Settings::area_enabled( 'content' );
		$design  = Settings::area_enabled( 'design' );
		$store   = Settings::area_enabled( 'store' );

		foreach ( array_keys( $allcaps ) as $cap ) {
			$is_store = str_contains( $cap, 'product' ) || str_contains( $cap, 'shop_' ) || str_contains( $cap, 'woocommerce' );
			if ( $is_store ) {
				if ( ! $store ) {
					unset( $allcaps[ $cap ] );
				}
				continue;
			}
			if ( 'read' === $cap || self::CAP === $cap ) {
				continue;
			}
			if ( 'edit_theme_options' === $cap ) {
				if ( ! $content && ! $design ) {
					unset( $allcaps[ $cap ] );
				}
				continue;
			}
			if ( ! $content && ! $design ) {
				unset( $allcaps[ $cap ] );
			}
		}
		return $allcaps;
	}

	/**
	 * Locked pages and design-only post types.
	 *
	 * @param string[]         $caps    Primitive capabilities required.
	 * @param string           $cap     Capability being checked.
	 * @param int              $user_id User ID.
	 * @param array<int,mixed> $args    Extra arguments (usually the object ID).
	 * @return string[]
	 */
	public static function filter_meta_caps( $caps, $cap, $user_id, $args ) {
		if ( ! self::is_assistant( (int) $user_id ) ) {
			return $caps;
		}
		$post_caps = array( 'edit_post', 'delete_post', 'publish_post', 'edit_post_meta', 'add_post_meta', 'delete_post_meta', 'edit_page', 'delete_page' );
		if ( ! in_array( $cap, $post_caps, true ) || empty( $args[0] ) ) {
			return $caps;
		}
		$post = get_post( (int) $args[0] );
		if ( ! $post ) {
			return $caps;
		}
		if ( Settings::is_locked( (int) $post->ID ) ) {
			return array( 'do_not_allow' );
		}
		$is_design = in_array( $post->post_type, self::DESIGN_POST_TYPES, true );
		if ( $is_design && ! Settings::area_enabled( 'design' ) ) {
			return array( 'do_not_allow' );
		}
		if ( ! $is_design && ! Settings::area_enabled( 'content' ) && 'product' !== $post->post_type && 'product_variation' !== $post->post_type ) {
			return array( 'do_not_allow' );
		}
		if ( 'wp_navigation' === $post->post_type ) {
			// Block-theme menus are content here, as classic menus are (Menu_Tools).
			// WordPress maps them to edit_theme_options, which the assistant's
			// role does not hold; ask for the Editor capability that covers
			// other people's pages instead.
			$caps = array_map(
				static fn( $primitive ) => 'edit_theme_options' === $primitive ? 'edit_others_pages' : $primitive,
				(array) $caps
			);
		}
		return $caps;
	}

	/**
	 * The assistant may only authenticate with its Application Password over
	 * the REST API. Interactive logins and XML-RPC are refused.
	 *
	 * @param mixed $user Result of earlier authentication filters.
	 * @return mixed
	 */
	public static function block_interactive_login( $user ) {
		if ( $user instanceof WP_User && self::is_assistant( (int) $user->ID ) ) {
			return new WP_Error( 'pressley_assistant_login', __( 'This account is reserved for the AI assistant and cannot sign in here.', 'benexe-pressley' ) );
		}
		return $user;
	}

	/**
	 * No Application Passwords for the assistant once access is revoked.
	 *
	 * @param bool    $available Whether Application Passwords are available.
	 * @param WP_User $user      The user.
	 */
	public static function filter_app_passwords( $available, $user ) {
		if ( $user instanceof WP_User && self::is_assistant( (int) $user->ID ) && 'revoked' === self::connection()['status'] ) {
			return false;
		}
		return $available;
	}

	/**
	 * Forces every write by the assistant through an ability, so nothing
	 * changes without a copy and a log entry.
	 *
	 * @param mixed            $result  Response to replace the requested one, or null.
	 * @param \WP_REST_Server  $server  Server instance.
	 * @param \WP_REST_Request $request Request.
	 * @return mixed
	 */
	public static function guard_rest( $result, $server, $request ) {
		if ( null !== $result || ! self::is_current() ) {
			return $result;
		}
		if ( ! self::is_active() ) {
			return new WP_Error( 'pressley_revoked', __( 'Access for the assistant has been revoked on this site.', 'benexe-pressley' ), array( 'status' => 403 ) );
		}
		if ( in_array( $request->get_method(), array( 'GET', 'HEAD', 'OPTIONS' ), true ) ) {
			return $result;
		}
		$route   = $request->get_route();
		$allowed = str_starts_with( $route, '/wp-abilities/' ) || str_starts_with( $route, '/mcp/' );
		/**
		 * Filters whether the assistant may write through a REST route directly.
		 *
		 * @param bool   $allowed Whether the write is allowed.
		 * @param string $route   REST route.
		 */
		if ( apply_filters( 'pressley_assistant_rest_write_allowed', $allowed, $route ) ) {
			return $result;
		}
		return new WP_Error(
			'pressley_use_tools',
			__( 'The assistant can only change this site through Pressley tools, so that every change is copied first and can be undone.', 'benexe-pressley' ),
			array( 'status' => 403 )
		);
	}

	/**
	 * Creates the assistant user when it does not exist.
	 *
	 * @return int|WP_Error User ID.
	 */
	private static function ensure_user() {
		self::$user_id = null;
		if ( self::id() ) {
			return self::id();
		}
		if ( username_exists( self::LOGIN ) ) {
			return new WP_Error(
				'pressley_login_taken',
				/* translators: %s: user name. */
				sprintf( __( 'A user called “%s” already exists and was not created by Pressley. Rename or remove it, then try again.', 'benexe-pressley' ), self::LOGIN ),
				array( 'status' => 409 )
			);
		}
		if ( ! get_role( self::ROLE ) ) {
			self::sync_role();
		}
		$host    = wp_parse_url( home_url(), PHP_URL_HOST );
		$host    = ( is_string( $host ) && str_contains( $host, '.' ) ) ? $host : 'example.invalid';
		$user_id = wp_insert_user(
			array(
				'user_login'           => self::LOGIN,
				'user_pass'            => wp_generate_password( 64, true, true ),
				'user_email'           => self::LOGIN . '@' . $host,
				'display_name'         => 'Pressley Assistant',
				'role'                 => self::ROLE,
				'show_admin_bar_front' => 'false',
				'description'          => __( 'Account used by the AI assistant connected with Pressley. It cannot sign in to the dashboard.', 'benexe-pressley' ),
			)
		);
		if ( is_wp_error( $user_id ) ) {
			return $user_id;
		}
		self::$user_id = (int) $user_id;
		return self::$user_id;
	}

	/**
	 * Merges values into the stored connection state.
	 *
	 * Reads the stored state again first, so a request that started before
	 * "Revoke" cannot write the old state back.
	 *
	 * @param array<string,string> $changes     Values to change.
	 * @param bool                 $only_active Do nothing unless the stored status is "active".
	 */
	private static function save_connection( array $changes, bool $only_active = false ): void {
		wp_cache_delete( self::CONNECTION_OPTION, 'options' );
		self::$connection = null;
		if ( $only_active && 'active' !== self::connection()['status'] ) {
			return;
		}
		$next = array_merge( self::connection(), $changes );
		update_option( self::CONNECTION_OPTION, $next, false );
		self::$connection = $next;
	}
}
