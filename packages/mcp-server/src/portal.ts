/**
 * Optional event sink: tells the request portal about every change made and
 * undone, signed as apps/portal/README.md specifies:
 *
 *   X-Pressley-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + body)>
 *
 * A failure to notify never fails the tool call.
 */
import { createHmac } from 'node:crypto';

import { safeFetch } from './net.js';
import type { Channel } from './wp/client.js';

export function signBody( secret: string, body: string, t: number = Math.floor( Date.now() / 1000 ) ): string {
	const mac = createHmac( 'sha256', secret ).update( `${ t }.` ).update( body ).digest( 'hex' );
	return `t=${ t },v1=${ mac }`;
}

export interface PortalTarget {
	url: string;
	siteKey: string;
	secret: string;
}

export interface ChangeEvent {
	type: 'change.applied' | 'change.undone';
	change: {
		id: string;
		tool?: string;
		area?: string;
		summary?: string;
		object_title?: string;
		client?: string;
		channel?: Channel;
		requested_by?: string;
		request_id?: number;
		at?: string;
	};
}

/** Drops empty fields and cuts text to the portal's limits. */
export function eventBody( siteKey: string, event: ChangeEvent ): string {
	const limits: Record<string, number> = { tool: 100, area: 100, client: 100, requested_by: 200, object_title: 300, summary: 500 };
	const change: Record<string, unknown> = {};
	for ( const [ key, value ] of Object.entries( event.change ) ) {
		if ( value === undefined || value === null || value === '' ) {
			continue;
		}
		change[ key ] = typeof value === 'string' && limits[ key ] ? value.slice( 0, limits[ key ] ) : value;
	}
	return JSON.stringify( { type: event.type, site: siteKey, change } );
}

export type Logger = ( message: string ) => void;

export async function sendEvent( target: PortalTarget, event: ChangeEvent, log: Logger, fetchImpl?: typeof fetch ): Promise<boolean> {
	try {
		const base = new URL( target.url );
		const endpoint = new URL( '/api/v1/events', base );
		const body = eventBody( target.siteKey, event );
		const response = await safeFetch( endpoint.toString(), {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'x-pressley-signature': signBody( target.secret, body ) },
			body,
		}, { allowedOrigin: base.origin, timeoutMs: 10_000, maxBytes: 64 * 1024, ...( fetchImpl ? { fetchImpl } : {} ) } );
		if ( response.status >= 300 ) {
			let code = '';
			try {
				code = ( JSON.parse( response.text ) as { error?: { code?: string } } ).error?.code ?? '';
			} catch {
				code = '';
			}
			log( `portal event ${ event.type } for change ${ event.change.id } was not accepted (HTTP ${ response.status }${ code ? ' ' + code : '' })` );
			return false;
		}
		return true;
	} catch ( error ) {
		log( `portal event ${ event.type } for change ${ event.change.id } could not be sent (${ ( error as { code?: string } ).code ?? 'error' })` );
		return false;
	}
}
