import { ToolError } from './errors.js';
import { normalizeSiteUrl } from './net.js';

export const CONNECTION_PREFIX = 'pressley1.';

export interface Connection {
	/** Site home URL, normalized (no trailing slash). */
	url: string;
	username: string;
	password: string;
}

/**
 * Parses a connection code produced by the plugin's wizard:
 * `pressley1.` + base64url(JSON {"u": home URL, "n": username, "p": application password}).
 *
 * Error messages never repeat the code or any part of it.
 */
export function parseConnectionCode( input: string ): Connection {
	const code = String( input ?? '' ).trim();
	if ( ! code.startsWith( CONNECTION_PREFIX ) ) {
		throw new ToolError( 'connection_code_prefix', 'This is not a Pressley connection code: it must start with "pressley1.". Copy it again from BeNexe Pressley → Connection in the WordPress dashboard.' );
	}
	const payload = code.slice( CONNECTION_PREFIX.length );
	if ( ! /^[A-Za-z0-9_-]+$/.test( payload ) ) {
		throw new ToolError( 'connection_code_malformed', 'The connection code is damaged (unexpected characters). Copy it again in one piece.' );
	}
	let data: unknown;
	try {
		data = JSON.parse( Buffer.from( payload, 'base64url' ).toString( 'utf8' ) );
	} catch {
		throw new ToolError( 'connection_code_malformed', 'The connection code is damaged (it cannot be decoded). Copy it again in one piece.' );
	}
	if ( ! data || typeof data !== 'object' || Array.isArray( data ) ) {
		throw new ToolError( 'connection_code_malformed', 'The connection code is damaged (unexpected content).' );
	}
	const { u, n, p } = data as Record<string, unknown>;
	if ( typeof u !== 'string' || typeof n !== 'string' || typeof p !== 'string' || ! u || ! n || ! p ) {
		throw new ToolError( 'connection_code_malformed', 'The connection code is incomplete (site, user or key missing). Generate a new one in BeNexe Pressley → Connection.' );
	}
	return { url: normalizeSiteUrl( u ), username: n, password: p };
}

/** Builds a connection code (used by tests and by `sites add --code`). */
export function makeConnectionCode( connection: { url: string; username: string; password: string } ): string {
	const json = JSON.stringify( { u: connection.url, n: connection.username, p: connection.password } );
	return CONNECTION_PREFIX + Buffer.from( json, 'utf8' ).toString( 'base64url' );
}
