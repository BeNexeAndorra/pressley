/**
 * HTTP client for one WordPress site: Basic auth with an application
 * password, Pressley context headers, and the egress policy from net.ts.
 */
import { ToolError } from '../errors.js';
import { safeFetch, type SafeFetchOptions } from '../net.js';

export type Channel = 'assistant' | 'email' | 'whatsapp' | 'form' | 'portal';
export const CHANNELS: Channel[] = [ 'assistant', 'email', 'whatsapp', 'form', 'portal' ];

/** Who asked for the call. Descriptive only: WordPress records it, never trusts it. */
export interface RequestContext {
	client?: string | undefined;
	channel?: Channel | undefined;
	requestedBy?: string | undefined;
	requestRef?: string | undefined;
}

export interface WpCredentials {
	url: string;
	username: string;
	password: string;
}

export interface WpResponse<T = unknown> {
	status: number;
	headers: Headers;
	data: T;
}

export interface WpClientOptions {
	timeoutMs?: number;
	maxBytes?: number;
	fetchImpl?: typeof fetch;
}

/** Percent-encodes a header value (the plugin rawurldecode()s it) and bounds its length. */
export function encodeHeaderValue( value: string, max = 200 ): string {
	return encodeURIComponent( value.replace( /[\r\n]+/g, ' ' ).trim().slice( 0, max ) );
}

export function contextHeaders( context: RequestContext ): Record<string, string> {
	const headers: Record<string, string> = {};
	if ( context.client ) {
		headers[ 'x-pressley-client' ] = encodeHeaderValue( context.client, 60 );
	}
	if ( context.channel ) {
		headers[ 'x-pressley-channel' ] = encodeHeaderValue( context.channel, 20 );
	}
	if ( context.requestedBy ) {
		headers[ 'x-pressley-requested-by' ] = encodeHeaderValue( context.requestedBy, 80 );
	}
	if ( context.requestRef ) {
		headers[ 'x-pressley-request-ref' ] = encodeHeaderValue( context.requestRef, 80 );
	}
	return headers;
}

export class WpClient {
	readonly base: string;
	readonly origin: string;
	private readonly auth: string;

	constructor( credentials: WpCredentials, private readonly options: WpClientOptions = {} ) {
		this.base = credentials.url.replace( /\/+$/, '' );
		this.origin = new URL( this.base ).origin;
		this.auth = 'Basic ' + Buffer.from( `${ credentials.username }:${ credentials.password }`, 'utf8' ).toString( 'base64' );
	}

	/**
	 * Calls a REST route ("/wp/v2/pages", "/wp-abilities/v1/abilities").
	 * WordPress errors become a ToolError carrying WordPress's own message,
	 * which is written for the model.
	 */
	async request<T = unknown>( method: string, route: string, options: { query?: string; body?: unknown; context?: RequestContext } = {} ): Promise<WpResponse<T>> {
		const url = `${ this.base }/wp-json${ route }${ options.query ? ( route.includes( '?' ) ? '&' : '?' ) + options.query : '' }`;
		const headers: Record<string, string> = {
			authorization: this.auth,
			accept: 'application/json',
			...contextHeaders( options.context ?? {} ),
		};
		if ( options.body !== undefined ) {
			headers[ 'content-type' ] = 'application/json';
		}
		const fetchOptions: SafeFetchOptions = { allowedOrigin: this.origin };
		if ( this.options.timeoutMs !== undefined ) {
			fetchOptions.timeoutMs = this.options.timeoutMs;
		}
		if ( this.options.maxBytes !== undefined ) {
			fetchOptions.maxBytes = this.options.maxBytes;
		}
		if ( this.options.fetchImpl ) {
			fetchOptions.fetchImpl = this.options.fetchImpl;
		}
		const response = await safeFetch( url, {
			method,
			headers,
			...( options.body !== undefined ? { body: JSON.stringify( options.body ) } : {} ),
		}, fetchOptions );

		let data: unknown = null;
		if ( response.text ) {
			try {
				data = JSON.parse( response.text );
			} catch {
				data = undefined;
			}
		}
		if ( response.status >= 400 ) {
			throw wpError( response.status, data );
		}
		if ( data === undefined ) {
			throw new ToolError( 'site_bad_response', `The site answered HTTP ${ response.status } but not with JSON. A security plugin, a maintenance page or a cache may be in the way of the REST API (${ route.split( '?' )[ 0 ] }).`, response.status );
		}
		return { status: response.status, headers: response.headers, data: data as T };
	}
}

/** Maps a WordPress error body to a ToolError, keeping WordPress's message verbatim. */
export function wpError( status: number, data: unknown ): ToolError {
	if ( data && typeof data === 'object' && typeof ( data as { message?: unknown } ).message === 'string' ) {
		const body = data as { code?: unknown; message: string };
		const code = typeof body.code === 'string' && body.code ? body.code : `http_${ status }`;
		return new ToolError( code, body.message, status );
	}
	if ( status === 401 ) {
		return new ToolError( 'unauthorized', 'The site refused the credentials (HTTP 401). The access key may have been revoked: generate a new connection in BeNexe Pressley → Connection.', status );
	}
	if ( status === 404 ) {
		return new ToolError( 'not_found', 'The site answered 404 Not Found for this REST route.', status );
	}
	return new ToolError( `http_${ status }`, `The site answered HTTP ${ status } without a WordPress error message.`, status );
}
