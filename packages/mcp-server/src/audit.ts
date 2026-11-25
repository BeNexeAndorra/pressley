/**
 * Append-only audit log (JSONL): one line per tool call. It records who,
 * which site, which tool, the outcome and how long it took — and only the
 * names of the input fields, never their content.
 */
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { ensureDir } from './paths.js';
import { redact } from './redact.js';

export interface AuditEntry {
	principal: string;
	client: string;
	site: string | null;
	tool: string;
	ok: boolean;
	error?: string;
	durationMs: number;
	inputKeys: string[];
}

export function auditLine( entry: AuditEntry, now = new Date() ): string {
	const clean = redact( {
		time: now.toISOString(),
		principal: entry.principal.slice( 0, 100 ),
		client: entry.client.slice( 0, 100 ),
		site: entry.site,
		tool: entry.tool.slice( 0, 100 ),
		ok: entry.ok,
		...( entry.error ? { error: entry.error.slice( 0, 100 ) } : {} ),
		durationMs: Math.round( entry.durationMs ),
		inputKeys: entry.inputKeys.slice( 0, 50 ).map( ( key ) => key.slice( 0, 60 ) ),
	} );
	return JSON.stringify( clean ) + '\n';
}

/** Lists the keys of a tool input, one level deep ("input.id", "input.replacements"). */
export function inputKeys( input: unknown, prefix = '' ): string[] {
	if ( ! input || typeof input !== 'object' || Array.isArray( input ) ) {
		return [];
	}
	const keys: string[] = [];
	for ( const [ key, value ] of Object.entries( input as Record<string, unknown> ) ) {
		const name = prefix ? `${ prefix }.${ key }` : key;
		keys.push( name );
		if ( ! prefix && key === 'input' && value && typeof value === 'object' && ! Array.isArray( value ) ) {
			keys.push( ...inputKeys( value, 'input' ) );
		}
	}
	return keys;
}

export class AuditLog {
	private ready: Promise<void> | null = null;

	constructor( private readonly file: string | null ) {}

	async write( entry: AuditEntry ): Promise<void> {
		if ( ! this.file ) {
			return;
		}
		try {
			this.ready ??= ensureDir( path.dirname( this.file ) );
			await this.ready;
			await fs.appendFile( this.file, auditLine( entry ), { mode: 0o600 } );
		} catch ( error ) {
			process.stderr.write( `pressley-mcp: could not write the audit log (${ ( error as NodeJS.ErrnoException ).code ?? 'error' })\n` );
		}
	}
}
