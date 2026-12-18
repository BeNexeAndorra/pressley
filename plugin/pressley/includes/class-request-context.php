<?php
/**
 * Who asked for a change, and through which door.
 *
 * @package Pressley
 */

namespace Pressley;

defined( 'ABSPATH' ) || exit;

/**
 * The MCP server describes the origin of a change in request headers, so the
 * change log can say "Claude Desktop · Anna" or "WhatsApp · BeNexe". Headers are
 * descriptive only: they are never used for authorization.
 */
final class Request_Context {

	public const CHANNELS = array( 'assistant', 'email', 'whatsapp', 'form', 'portal', 'admin' );

	/**
	 * Values forced by code running inside WordPress (for example an undo from
	 * the dashboard), which take precedence over headers.
	 *
	 * @var array<string,string>
	 */
	private static array $forced = array();

	/**
	 * Forces context values for the rest of the request.
	 *
	 * @param array<string,string> $values Any of client, channel, requested_by, request_ref.
	 */
	public static function force( array $values ): void {
		self::$forced = array_merge( self::$forced, $values );
	}

	/**
	 * Name of the program that made the call, e.g. "Claude Desktop".
	 */
	public static function client(): string {
		return self::value( 'client', 'HTTP_X_PRESSLEY_CLIENT', 60 );
	}

	/**
	 * How the request reached BeNexe: assistant, email, whatsapp, form, portal or admin.
	 */
	public static function channel(): string {
		$channel = strtolower( self::value( 'channel', 'HTTP_X_PRESSLEY_CHANNEL', 20 ) );
		return in_array( $channel, self::CHANNELS, true ) ? $channel : 'assistant';
	}

	/**
	 * Person who asked for the change.
	 */
	public static function requested_by(): string {
		return self::value( 'requested_by', 'HTTP_X_PRESSLEY_REQUESTED_BY', 80 );
	}

	/**
	 * Which connection made the call: "oauth:<grant ID>" for an app connected
	 * with the connector address, "key" for the access key, "" otherwise.
	 */
	public static function connection(): string {
		if ( isset( self::$forced['connection'] ) ) {
			return (string) self::$forced['connection'];
		}
		return Assistant_User::is_current() ? 'key' : '';
	}

	/**
	 * Reference of the request in the portal queue, when there is one.
	 */
	public static function request_ref(): string {
		return self::value( 'request_ref', 'HTTP_X_PRESSLEY_REQUEST_REF', 80 );
	}

	/**
	 * Reads one value, sanitized and length-limited.
	 *
	 * @param string $key        Forced-value key.
	 * @param string $server_key Key in $_SERVER.
	 * @param int    $max        Maximum length.
	 */
	private static function value( string $key, string $server_key, int $max ): string {
		if ( isset( self::$forced[ $key ] ) ) {
			$raw = self::$forced[ $key ];
		} elseif ( isset( $_SERVER[ $server_key ] ) ) {
			// Header values may arrive percent-encoded so that non-ASCII names
			// survive HTTP: decode, then sanitize, in the same expression.
			$raw = sanitize_text_field( rawurldecode( wp_unslash( (string) $_SERVER[ $server_key ] ) ) );
		} else {
			return '';
		}
		return Differ::cut( sanitize_text_field( (string) $raw ), $max );
	}
}
