/**
 * Streamable HTTP transport for multi-site operator mode.
 *
 * - Binds 127.0.0.1 by default. Public exposure must sit behind a TLS
 *   reverse proxy; this server speaks plain HTTP.
 * - Every request needs `Authorization: Bearer <token>`; tokens are checked
 *   against stored SHA-256 hashes in constant time and are scoped to site ids.
 * - A session is bound to the token that opened it.
 * - Per-token rate limit, request body size limit, no CORS.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from 'node:http';

import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';

import { AuditLog } from './audit.js';
import type { Logger } from './portal.js';
import { PressleyServer } from './server.js';
import type { SiteProvider } from './sites.js';
import { findToken, type TokenRecord } from './tokens.js';
import type { WpCliExecutor } from './wpcli.js';

export interface HttpOptions {
	host: string;
	port: number;
	provider: SiteProvider;
	loadTokens: () => Promise<TokenRecord[]>;
	audit: AuditLog;
	log: Logger;
	/** Requests per minute per token. */
	rateLimit?: number;
	maxBodyBytes?: number;
	/** Origins allowed to call (browser clients). Empty: requests with an Origin header are refused. */
	allowedOrigins?: string[];
	sessionIdleMs?: number;
	executor?: WpCliExecutor;
}

interface Session {
	transport: StreamableHTTPServerTransport;
	pressley: PressleyServer;
	tokenId: string;
	lastSeen: number;
}

/** Sliding one-minute window per key. */
export class RateLimiter {
	private readonly hits = new Map<string, number[]>();

	constructor( private readonly perMinute: number, private readonly now: () => number = Date.now ) {}

	/** Returns 0 when allowed, else the seconds to wait. */
	take( key: string ): number {
		const now = this.now();
		const recent = ( this.hits.get( key ) ?? [] ).filter( ( at ) => now - at < 60_000 );
		if ( recent.length >= this.perMinute ) {
			this.hits.set( key, recent );
			return Math.max( 1, Math.ceil( ( 60_000 - ( now - ( recent[ 0 ] as number ) ) ) / 1000 ) );
		}
		recent.push( now );
		this.hits.set( key, recent );
		return 0;
	}
}

function json( res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {} ): void {
	res.writeHead( status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } );
	res.end( JSON.stringify( body ) );
}

function rpcError( res: ServerResponse, status: number, code: number, message: string, headers: Record<string, string> = {} ): void {
	json( res, status, { jsonrpc: '2.0', error: { code, message }, id: null }, headers );
}

async function readBody( req: IncomingMessage, limit: number ): Promise<Buffer | null> {
	const declared = Number( req.headers[ 'content-length' ] ?? '' );
	if ( Number.isFinite( declared ) && declared > limit ) {
		return null;
	}
	const chunks: Buffer[] = [];
	let total = 0;
	for await ( const chunk of req ) {
		total += ( chunk as Buffer ).length;
		if ( total > limit ) {
			return null;
		}
		chunks.push( chunk as Buffer );
	}
	return Buffer.concat( chunks );
}

export function bearer( header: string | undefined ): string | null {
	const match = /^Bearer\s+([A-Za-z0-9._~+\/=-]{20,200})\s*$/i.exec( header ?? '' );
	return match ? ( match[ 1 ] as string ) : null;
}

export async function startHttpServer( options: HttpOptions ): Promise<{ server: HttpServer; url: string; close(): Promise<void> }> {
	const limiter = new RateLimiter( options.rateLimit ?? 120 );
	const maxBody = options.maxBodyBytes ?? 1024 * 1024;
	const idle = options.sessionIdleMs ?? 30 * 60 * 1000;
	const allowedOrigins = new Set( options.allowedOrigins ?? [] );
	const sessions = new Map<string, Session>();

	const sweep = setInterval( () => {
		const now = Date.now();
		for ( const [ id, session ] of sessions ) {
			if ( now - session.lastSeen > idle ) {
				sessions.delete( id );
				void session.transport.close().catch( () => undefined );
			}
		}
	}, 60_000 );
	sweep.unref();

	const server = createServer( async ( req, res ) => {
		try {
			const url = new URL( req.url ?? '/', 'http://localhost' );
			if ( url.pathname === '/healthz' && req.method === 'GET' ) {
				return json( res, 200, { ok: true } );
			}
			if ( url.pathname !== '/mcp' ) {
				return json( res, 404, { error: 'not_found' } );
			}
			// No CORS: browsers get no preflight approval, and cross-origin calls are refused.
			const origin = req.headers.origin;
			if ( req.method === 'OPTIONS' ) {
				res.writeHead( 405, { allow: 'GET, POST, DELETE' } );
				return res.end();
			}
			if ( origin && ! allowedOrigins.has( origin ) ) {
				return rpcError( res, 403, -32000, 'Origin not allowed.' );
			}

			const presented = bearer( req.headers.authorization );
			const record = presented ? findToken( await options.loadTokens(), presented ) : undefined;
			if ( ! record ) {
				return rpcError( res, 401, -32001, 'Missing or invalid bearer token.', { 'www-authenticate': 'Bearer realm="pressley-mcp"' } );
			}
			const wait = limiter.take( record.id );
			if ( wait ) {
				return rpcError( res, 429, -32002, 'Rate limit exceeded; slow down.', { 'retry-after': String( wait ) } );
			}

			let body: unknown;
			if ( req.method === 'POST' ) {
				const raw = await readBody( req, maxBody );
				if ( raw === null ) {
					return rpcError( res, 413, -32600, `Request body larger than ${ maxBody } bytes.` );
				}
				try {
					body = JSON.parse( raw.toString( 'utf8' ) );
				} catch {
					return rpcError( res, 400, -32700, 'Parse error.' );
				}
			} else if ( req.method !== 'GET' && req.method !== 'DELETE' ) {
				res.writeHead( 405, { allow: 'GET, POST, DELETE' } );
				return res.end();
			}

			const sessionId = req.headers[ 'mcp-session-id' ];
			if ( typeof sessionId === 'string' && sessionId ) {
				const session = sessions.get( sessionId );
				if ( ! session || session.tokenId !== record.id ) {
					return rpcError( res, 404, -32001, 'Session not found.' );
				}
				session.lastSeen = Date.now();
				await session.transport.handleRequest( req, res, body );
				return;
			}
			if ( req.method !== 'POST' || ! isInitializeRequest( body ) ) {
				return rpcError( res, 400, -32000, 'No session: start with an initialize request.' );
			}

			const pressley = new PressleyServer( {
				provider: options.provider,
				principal: { label: record.label, tokenId: record.id, sites: record.sites },
				audit: options.audit,
				log: options.log,
				...( options.executor ? { executor: options.executor } : {} ),
			} );
			const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport( {
				sessionIdGenerator: () => randomUUID(),
				enableJsonResponse: true,
				onsessioninitialized: ( id ) => {
					sessions.set( id, { transport, pressley, tokenId: record.id, lastSeen: Date.now() } );
				},
			} );
			transport.onclose = () => {
				if ( transport.sessionId ) {
					sessions.delete( transport.sessionId );
				}
			};
			await pressley.server.connect( transport );
			await transport.handleRequest( req, res, body );
		} catch ( error ) {
			options.log( `http request failed: ${ ( error as Error )?.name ?? 'error' }` );
			if ( ! res.headersSent ) {
				rpcError( res, 500, -32603, 'Internal error.' );
			} else {
				res.end();
			}
		}
	} );
	server.requestTimeout = 120_000;
	server.headersTimeout = 30_000;

	await new Promise<void>( ( resolve, reject ) => {
		server.once( 'error', reject );
		server.listen( options.port, options.host, () => resolve() );
	} );
	const address = server.address();
	const port = typeof address === 'object' && address ? address.port : options.port;
	const host = options.host.includes( ':' ) ? `[${ options.host }]` : options.host;
	return {
		server,
		url: `http://${ host }:${ port }/mcp`,
		close: async () => {
			clearInterval( sweep );
			for ( const session of sessions.values() ) {
				await session.transport.close().catch( () => undefined );
			}
			sessions.clear();
			await new Promise<void>( ( resolve ) => server.close( () => resolve() ) );
		},
	};
}
