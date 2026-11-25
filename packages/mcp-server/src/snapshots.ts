/**
 * Light-mode change store: before the server writes to a site without the
 * plugin, it keeps a local copy of exactly the fields it is about to change.
 * Undo restores those fields, and refuses when the post changed since.
 */
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { ToolError } from './errors.js';
import { assertSiteId } from './registry.js';
import { ensureDir, writeFileAtomic } from './paths.js';

export type FieldValues = Record<string, string>;

export interface LightChange {
	id: string;
	site: string;
	postId: number;
	restBase: string;
	objectTitle: string;
	summary: string;
	tool: string;
	/** pending = copy kept, write not confirmed yet; applied; undone. */
	status: 'pending' | 'applied' | 'undone';
	before: FieldValues;
	after: FieldValues;
	/** modified_gmt reported by WordPress after the write. */
	modifiedAfter?: string;
	created: string;
	undone?: string;
	/** Values found on the site right before the undo (kept so nothing is lost). */
	beforeUndo?: FieldValues;
	client?: string;
	requestedBy?: string;
}

const CHANGE_ID = /^lc_[0-9a-z]{8,40}$/;

export class SnapshotStore {
	constructor( private readonly root: string ) {}

	private dir( site: string ): string {
		assertSiteId( site );
		return path.join( this.root, site );
	}

	private file( site: string, id: string ): string {
		if ( ! CHANGE_ID.test( id ) ) {
			throw new ToolError( 'change_not_found', `"${ id.slice( 0, 60 ) }" is not a change id of this server (they look like "lc_…"). Use changes_list.`, 404 );
		}
		return path.join( this.dir( site ), `${ id }.json` );
	}

	newId(): string {
		// Sortable: time first, then randomness.
		return `lc_${ Date.now().toString( 36 ) }${ randomBytes( 5 ).toString( 'hex' ) }`;
	}

	async save( change: LightChange ): Promise<void> {
		await ensureDir( this.dir( change.site ) );
		await writeFileAtomic( this.file( change.site, change.id ), JSON.stringify( change, null, '\t' ) );
	}

	async get( site: string, id: string ): Promise<LightChange> {
		try {
			return JSON.parse( await fs.readFile( this.file( site, id ), 'utf8' ) ) as LightChange;
		} catch ( error ) {
			if ( error instanceof ToolError ) {
				throw error;
			}
			throw new ToolError( 'change_not_found', `There is no change "${ id }" for this site. Use changes_list to see the recorded changes.`, 404 );
		}
	}

	async remove( site: string, id: string ): Promise<void> {
		await fs.rm( this.file( site, id ), { force: true } );
	}

	async list( site: string ): Promise<LightChange[]> {
		let names: string[];
		try {
			names = await fs.readdir( this.dir( site ) );
		} catch {
			return [];
		}
		const changes: LightChange[] = [];
		for ( const name of names.filter( ( item ) => item.endsWith( '.json' ) ).sort().reverse() ) {
			try {
				changes.push( JSON.parse( await fs.readFile( path.join( this.dir( site ), name ), 'utf8' ) ) as LightChange );
			} catch {
				// Skip unreadable files.
			}
		}
		return changes;
	}
}
