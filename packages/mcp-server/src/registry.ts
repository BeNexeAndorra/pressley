/**
 * The operator's site registry (sites.json). It holds no secrets: credentials
 * are referenced by name and live in the encrypted vault. Only the CLI writes
 * it; no tool call can add or change a site.
 */
import { normalizeSiteUrl } from './net.js';
import { readJsonFile, writeFileAtomic } from './paths.js';

export type Environment = 'production' | 'staging';
export type SiteMode = 'plugin' | 'light';

export interface SshSettings {
	host: string;
	port?: number;
	user: string;
	/** Path to the private key on the operator's machine (not copied anywhere). */
	identityFile?: string;
	/** known_hosts file to pin the server's host key (StrictHostKeyChecking=yes). */
	knownHostsFile?: string;
	/** WordPress directory on the server, passed as --path by the server, never by the model. */
	wpPath: string;
	/** WP-CLI binary on the server (default "wp"). */
	wpBinary?: string;
}

export interface PortalSettings {
	/** Portal origin, e.g. https://portal.example.com */
	url: string;
	/** Site key in the portal (defaults to the site id). */
	siteKey?: string;
	/** Vault reference of the events secret. */
	secretRef: string;
}

export interface SiteRecord {
	id: string;
	label: string;
	url: string;
	environment: Environment;
	mode: SiteMode;
	plan?: string;
	/** Vault reference of the WordPress credential, e.g. "site:el-roure". */
	credential: string;
	portal?: PortalSettings;
	ssh?: SshSettings;
	added: string;
}

interface SitesFile {
	version: 1;
	sites: SiteRecord[];
}

export const SITE_ID = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

export function assertSiteId( id: string ): void {
	if ( ! SITE_ID.test( id ) ) {
		throw new Error( 'Site ids are lowercase slugs: letters, digits and dashes, 1–50 characters, e.g. "el-roure".' );
	}
}

export class Registry {
	constructor( private readonly file: string ) {}

	async list(): Promise<SiteRecord[]> {
		const data = await readJsonFile<SitesFile>( this.file, { version: 1, sites: [] } );
		return Array.isArray( data.sites ) ? data.sites : [];
	}

	async get( id: string ): Promise<SiteRecord | undefined> {
		return ( await this.list() ).find( ( site ) => site.id === id );
	}

	async upsert( site: SiteRecord ): Promise<void> {
		assertSiteId( site.id );
		site.url = normalizeSiteUrl( site.url );
		const sites = ( await this.list() ).filter( ( item ) => item.id !== site.id );
		sites.push( site );
		sites.sort( ( a, b ) => a.id.localeCompare( b.id ) );
		await writeFileAtomic( this.file, JSON.stringify( { version: 1, sites }, null, '\t' ) + '\n' );
	}

	async remove( id: string ): Promise<SiteRecord | undefined> {
		const sites = await this.list();
		const found = sites.find( ( site ) => site.id === id );
		if ( found ) {
			await writeFileAtomic( this.file, JSON.stringify( { version: 1, sites: sites.filter( ( site ) => site.id !== id ) }, null, '\t' ) + '\n' );
		}
		return found;
	}
}
