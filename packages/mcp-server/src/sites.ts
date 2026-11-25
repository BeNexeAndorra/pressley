/**
 * Turns registry records (or a connection code) into live site handles with
 * their drivers. Credentials are read from the vault only here and stay in
 * memory; tools only ever see site ids.
 */
import path from 'node:path';

import type { Connection } from './connection.js';
import { ToolError } from './errors.js';
import type { PortalTarget } from './portal.js';
import type { Environment, Registry, SiteRecord, SshSettings } from './registry.js';
import { SnapshotStore } from './snapshots.js';
import type { Vault } from './vault.js';
import { AbilitiesDriver } from './wp/abilities.js';
import { WpClient, type WpClientOptions } from './wp/client.js';
import { LightDriver } from './wp/light.js';

export type SiteModeSetting = 'plugin' | 'light' | 'auto';

export interface SiteSummary {
	id: string;
	label: string;
	url: string;
	environment: Environment | 'unknown';
	mode: SiteModeSetting;
	plan?: string | undefined;
	wpcli: boolean;
	portal: boolean;
}

export interface SiteHandle {
	summary: SiteSummary;
	client: WpClient;
	abilities: AbilitiesDriver;
	light: LightDriver;
	portal?: PortalTarget | undefined;
	ssh?: SshSettings | undefined;
}

export interface SiteProvider {
	readonly multi: boolean;
	list(): Promise<SiteSummary[]>;
	open( id: string ): Promise<SiteHandle>;
}

/** Site id derived from a host name, for single-site mode ("restaurant-example-com"). */
export function siteIdFromUrl( url: string ): string {
	const parsed = new URL( url );
	const slug = `${ parsed.hostname }${ parsed.port ? '-' + parsed.port : '' }${ parsed.pathname }`.toLowerCase().replace( /[^a-z0-9]+/g, '-' ).replace( /^-+|-+$/g, '' ).slice( 0, 50 ).replace( /-+$/, '' );
	return slug || 'site';
}

export interface SingleSiteOptions {
	mode?: SiteModeSetting;
	environment?: Environment;
	portal?: PortalTarget;
	snapshotsDir: string;
	clientOptions?: WpClientOptions;
}

export class SingleSiteProvider implements SiteProvider {
	readonly multi = false;
	private readonly handle: SiteHandle;

	constructor( connection: Connection, options: SingleSiteOptions ) {
		const id = siteIdFromUrl( connection.url );
		const client = new WpClient( connection, options.clientOptions );
		this.handle = {
			summary: {
				id,
				label: id,
				url: connection.url,
				environment: options.environment ?? 'unknown',
				mode: options.mode ?? 'auto',
				wpcli: false,
				portal: !! options.portal,
			},
			client,
			abilities: new AbilitiesDriver( client ),
			light: new LightDriver( client, new SnapshotStore( options.snapshotsDir ), id ),
			portal: options.portal,
		};
	}

	get site(): SiteHandle {
		return this.handle;
	}

	async list(): Promise<SiteSummary[]> {
		return [ this.handle.summary ];
	}

	async open(): Promise<SiteHandle> {
		return this.handle;
	}
}

function summarize( record: SiteRecord ): SiteSummary {
	return {
		id: record.id,
		label: record.label,
		url: record.url,
		environment: record.environment,
		mode: record.mode,
		plan: record.plan,
		wpcli: !! record.ssh,
		portal: !! record.portal,
	};
}

export class RegistrySiteProvider implements SiteProvider {
	readonly multi = true;
	private readonly handles = new Map<string, { record: string; handle: SiteHandle }>();

	constructor( private readonly registry: Registry, private readonly vault: Vault, private readonly snapshotsDir: string, private readonly clientOptions: WpClientOptions = {} ) {}

	async list(): Promise<SiteSummary[]> {
		return ( await this.registry.list() ).map( summarize );
	}

	async open( id: string ): Promise<SiteHandle> {
		const record = await this.registry.get( id );
		if ( ! record ) {
			throw new ToolError( 'site_unknown', `There is no registered site "${ String( id ).slice( 0, 60 ) }". Use sites_list to see the site ids you can use.`, 404 );
		}
		// Rebuild the handle when the operator changed the record.
		const fingerprint = JSON.stringify( record );
		const cached = this.handles.get( id );
		if ( cached && cached.record === fingerprint ) {
			return cached.handle;
		}
		const credential = await this.vault.get( record.credential );
		if ( ! credential?.username || ! credential.password ) {
			throw new ToolError( 'site_credentials_missing', `The credentials of site "${ id }" are missing from the vault. The operator must run "pressley-mcp sites add ${ id } …" again.` );
		}
		let portal: PortalTarget | undefined;
		if ( record.portal ) {
			const secret = await this.vault.get( record.portal.secretRef );
			if ( secret?.secret ) {
				portal = { url: record.portal.url, siteKey: record.portal.siteKey ?? record.id, secret: secret.secret };
			}
		}
		const client = new WpClient( { url: record.url, username: credential.username, password: credential.password }, this.clientOptions );
		const handle: SiteHandle = {
			summary: summarize( record ),
			client,
			abilities: new AbilitiesDriver( client ),
			light: new LightDriver( client, new SnapshotStore( path.resolve( this.snapshotsDir ) ), record.id ),
			portal,
			ssh: record.ssh,
		};
		this.handles.set( id, { record: fingerprint, handle } );
		return handle;
	}
}
