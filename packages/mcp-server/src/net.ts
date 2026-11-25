/**
 * Egress policy. The server only ever talks to origins the operator
 * registered (or the one in the connection code), over https unless the host
 * is loopback, never follows a redirect to another origin, and bounds every
 * request in time and size.
 */
import { ToolError } from './errors.js';

export const LOOPBACK_HOSTS = new Set( [ 'localhost', '127.0.0.1', '[::1]', '::1' ] );

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export function isLoopbackHost( hostname: string ): boolean {
	return LOOPBACK_HOSTS.has( hostname.toLowerCase() );
}

/**
 * Validates and normalizes a site URL: http(s) only, https unless loopback,
 * no credentials, query or fragment. Keeps a sub-directory path (WordPress
 * installed in /blog) without the trailing slash.
 */
export function normalizeSiteUrl( input: string ): string {
	let url: URL;
	try {
		url = new URL( String( input ).trim() );
	} catch {
		throw new ToolError( 'url_invalid', 'The site address is not a valid URL.' );
	}
	assertSecureUrl( url );
	if ( url.username || url.password ) {
		throw new ToolError( 'url_invalid', 'The site address must not contain a user name or password.' );
	}
	if ( url.search || url.hash ) {
		throw new ToolError( 'url_invalid', 'The site address must not contain a query string or fragment.' );
	}
	const path = url.pathname.replace( /\/+$/, '' );
	return `${ url.origin }${ path }`;
}

/** Throws unless the URL is https, or http to a loopback host. */
export function assertSecureUrl( url: URL ): void {
	if ( url.protocol === 'https:' ) {
		return;
	}
	if ( url.protocol === 'http:' && isLoopbackHost( url.hostname ) ) {
		return;
	}
	if ( url.protocol === 'http:' ) {
		throw new ToolError( 'https_required', `Refusing to send credentials over plain http to ${ url.hostname }: use https (plain http is only allowed for localhost, 127.0.0.1 and [::1]).` );
	}
	throw new ToolError( 'url_invalid', 'Only http(s) addresses are supported.' );
}

export interface SafeFetchOptions {
	/** The only origin this request (and any redirect) may reach. */
	allowedOrigin: string;
	timeoutMs?: number;
	maxBytes?: number;
	/** Injected for tests. */
	fetchImpl?: typeof fetch;
}

export interface SafeResponse {
	status: number;
	headers: Headers;
	text: string;
	url: string;
}

/**
 * fetch() with the egress policy applied. Redirects are handled by hand: a
 * same-origin redirect is followed (GET/HEAD, or 307/308 for any method), a
 * redirect anywhere else is refused before any credential is sent there.
 */
export async function safeFetch( input: string, init: RequestInit, options: SafeFetchOptions ): Promise<SafeResponse> {
	const fetchImpl = options.fetchImpl ?? fetch;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
	let target = new URL( input );
	let request: RequestInit = { ...init };

	for ( let hop = 0; hop <= MAX_REDIRECTS; hop++ ) {
		assertSecureUrl( target );
		if ( target.origin !== options.allowedOrigin ) {
			throw new ToolError( 'origin_refused', `Refusing to contact ${ target.origin }: only the registered site origin may be reached.` );
		}
		let response: Response;
		try {
			response = await fetchImpl( target, { ...request, redirect: 'manual', signal: AbortSignal.timeout( timeoutMs ) } );
		} catch ( error ) {
			const name = ( error as { name?: string } )?.name;
			if ( name === 'TimeoutError' || name === 'AbortError' ) {
				throw new ToolError( 'site_timeout', `The site did not answer within ${ Math.round( timeoutMs / 1000 ) } seconds. It may be slow or down; try again in a moment.` );
			}
			throw new ToolError( 'site_unreachable', `The site at ${ target.origin } could not be reached (network error). Check that it is online.` );
		}

		if ( response.status >= 300 && response.status < 400 && response.headers.get( 'location' ) ) {
			const next = new URL( response.headers.get( 'location' ) as string, target );
			await response.body?.cancel().catch( () => undefined );
			if ( next.origin !== options.allowedOrigin ) {
				throw new ToolError( 'redirect_refused', `The site redirected to another address (${ next.origin }). Pressley does not follow redirects to other origins with credentials; the operator should register the final address of the site instead.` );
			}
			const method = ( request.method ?? 'GET' ).toUpperCase();
			const keepsMethod = response.status === 307 || response.status === 308;
			if ( ! keepsMethod && method !== 'GET' && method !== 'HEAD' ) {
				throw new ToolError( 'redirect_refused', `The site answered a ${ method } request with a redirect (HTTP ${ response.status }); nothing was sent again. The registered address may be wrong (for example http instead of https, or a missing "www").` );
			}
			target = next;
			request = keepsMethod ? request : { ...request, method: 'GET', body: undefined };
			continue;
		}

		const text = await readLimited( response, maxBytes );
		return { status: response.status, headers: response.headers, text, url: target.toString() };
	}
	throw new ToolError( 'redirect_refused', 'The site redirected too many times.' );
}

async function readLimited( response: Response, maxBytes: number ): Promise<string> {
	const declared = Number( response.headers.get( 'content-length' ) ?? '' );
	if ( Number.isFinite( declared ) && declared > maxBytes ) {
		await response.body?.cancel().catch( () => undefined );
		throw new ToolError( 'response_too_large', `The site's answer is larger than ${ Math.round( maxBytes / 1024 / 1024 ) } MB; ask for less (smaller pages of results, max_chars).` );
	}
	if ( ! response.body ) {
		return '';
	}
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let total = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if ( done ) {
			break;
		}
		total += value.byteLength;
		if ( total > maxBytes ) {
			await reader.cancel().catch( () => undefined );
			throw new ToolError( 'response_too_large', `The site's answer is larger than ${ Math.round( maxBytes / 1024 / 1024 ) } MB; ask for less (smaller pages of results, max_chars).` );
		}
		chunks.push( value );
	}
	return Buffer.concat( chunks ).toString( 'utf8' );
}
