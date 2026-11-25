/**
 * Bearer tokens for the HTTP transport. A token is shown once when created;
 * only its SHA-256 hash is stored. Each token is scoped to a list of site ids.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

import { readJsonFile, writeFileAtomic } from './paths.js';

export const TOKEN_PREFIX = 'pmcp_';

export interface TokenRecord {
	id: string;
	label: string;
	/** Hex SHA-256 of the token. */
	hash: string;
	sites: string[];
	created: string;
	revoked?: string;
}

export interface Principal {
	/** "stdio" for local use, else the token label. */
	label: string;
	tokenId?: string;
	/** Site ids this caller may use; null = every registered site (stdio). */
	sites: string[] | null;
}

export function hashToken( token: string ): string {
	return createHash( 'sha256' ).update( token, 'utf8' ).digest( 'hex' );
}

export function generateToken(): string {
	return TOKEN_PREFIX + randomBytes( 32 ).toString( 'base64url' );
}

/**
 * Finds the token record matching a presented token. Every stored hash is
 * compared in constant time, and the loop never exits early.
 */
export function findToken( records: TokenRecord[], presented: string ): TokenRecord | undefined {
	const given = Buffer.from( hashToken( presented ), 'hex' );
	let match: TokenRecord | undefined;
	for ( const record of records ) {
		const stored = Buffer.from( record.hash, 'hex' );
		if ( stored.length === given.length && timingSafeEqual( stored, given ) && ! record.revoked && ! match ) {
			match = record;
		}
	}
	return match;
}

/** Whether a principal may use a site. */
export function inScope( principal: Principal, siteId: string ): boolean {
	return principal.sites === null || principal.sites.includes( siteId );
}

export class TokenStore {
	constructor( private readonly file: string ) {}

	async list(): Promise<TokenRecord[]> {
		const data = await readJsonFile<{ tokens?: TokenRecord[] }>( this.file, { tokens: [] } );
		return Array.isArray( data.tokens ) ? data.tokens : [];
	}

	private async save( tokens: TokenRecord[] ): Promise<void> {
		await writeFileAtomic( this.file, JSON.stringify( { version: 1, tokens }, null, '\t' ) + '\n' );
	}

	/** Creates a token and returns it in clear text (the only time it exists). */
	async create( sites: string[], label: string ): Promise<{ token: string; record: TokenRecord }> {
		const token = generateToken();
		const record: TokenRecord = {
			id: 'tok_' + randomBytes( 6 ).toString( 'hex' ),
			label: label || 'token',
			hash: hashToken( token ),
			sites: [ ...new Set( sites ) ],
			created: new Date().toISOString(),
		};
		const tokens = await this.list();
		tokens.push( record );
		await this.save( tokens );
		return { token, record };
	}

	async revoke( id: string ): Promise<boolean> {
		const tokens = await this.list();
		const found = tokens.find( ( token ) => token.id === id && ! token.revoked );
		if ( ! found ) {
			return false;
		}
		found.revoked = new Date().toISOString();
		await this.save( tokens );
		return true;
	}
}
