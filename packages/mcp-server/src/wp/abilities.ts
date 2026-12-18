/**
 * Plugin driver: the WordPress Abilities REST API (WordPress 6.9+).
 */
import { ToolError } from '../errors.js';
import { abilityQuery } from './query.js';
import type { RequestContext, WpClient } from './client.js';

export interface Ability {
	name: string;
	label?: string;
	description?: string;
	category?: string;
	input_schema?: Record<string, unknown> | unknown[] | null;
	output_schema?: unknown;
	meta?: {
		annotations?: { readonly?: boolean | null; destructive?: boolean | null; idempotent?: boolean | null };
		pressley?: { area?: string; structural?: boolean };
		[ key: string ]: unknown;
	};
}

export const ABILITY_NAME = /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9-]*$/;
export const CACHE_MS = 5 * 60 * 1000;
const MAX_PAGES = 20;

/** HTTP method the Abilities API expects for an ability. */
export function abilityMethod( ability: Pick<Ability, 'meta'> ): 'GET' | 'POST' | 'DELETE' {
	const annotations = ability.meta?.annotations ?? {};
	if ( annotations.readonly ) {
		return 'GET';
	}
	if ( annotations.destructive && annotations.idempotent ) {
		return 'DELETE';
	}
	return 'POST';
}

export function isWriteAbility( ability: Pick<Ability, 'meta'> ): boolean {
	return ! ability.meta?.annotations?.readonly;
}

/** "pressley/content-update" → "wp_content_update". */
export function pluginToolName( abilityName: string ): string {
	return 'wp_' + abilityName.replace( /^pressley\//, '' ).replace( /[^a-z0-9]+/gi, '_' ).toLowerCase();
}

function unavailable(): ToolError {
	return new ToolError( 'abilities_unavailable', 'This site does not expose the WordPress Abilities API (it needs WordPress 6.9 or newer; the full tool set needs the BeNexe Pressley plugin). Only the basic content tools are available here.', 404 );
}

export class AbilitiesDriver {
	private cache: { at: number; abilities: Ability[] } | null = null;
	private pending: Promise<Ability[]> | null = null;
	/** When the site answered that it has no Abilities API (cached like a list). */
	private missingAt: number | null = null;

	constructor( private readonly client: WpClient, private readonly now: () => number = Date.now ) {}

	/** Lists every ability the site exposes to this user (cached for 5 minutes). */
	async list( refresh = false ): Promise<Ability[]> {
		if ( ! refresh && this.cache && this.now() - this.cache.at < CACHE_MS ) {
			return this.cache.abilities;
		}
		if ( ! refresh && this.missingAt !== null && this.now() - this.missingAt < CACHE_MS ) {
			throw unavailable();
		}
		this.pending ??= this.fetchAll().finally( () => {
			this.pending = null;
		} );
		return this.pending;
	}

	/** Whether the cached list is fresh (used to decide on tool-list refreshes). */
	cachedAt(): number | null {
		return this.cache?.at ?? null;
	}

	private async fetchAll(): Promise<Ability[]> {
		const abilities: Ability[] = [];
		let pages = 1;
		for ( let page = 1; page <= pages && page <= MAX_PAGES; page++ ) {
			let response;
			try {
				response = await this.client.request<Ability[]>( 'GET', '/wp-abilities/v1/abilities', { query: `per_page=100&page=${ page }` } );
			} catch ( error ) {
				if ( error instanceof ToolError && error.status === 404 ) {
					this.missingAt = this.now();
					throw unavailable();
				}
				throw error;
			}
			if ( ! Array.isArray( response.data ) ) {
				throw new ToolError( 'site_bad_response', 'The abilities list from the site is not a list.' );
			}
			abilities.push( ...response.data.filter( ( item ) => item && typeof item.name === 'string' && ABILITY_NAME.test( item.name ) ) );
			pages = Math.max( 1, Number( response.headers.get( 'x-wp-totalpages' ) ?? '1' ) || 1 );
		}
		this.cache = { at: this.now(), abilities };
		this.missingAt = null;
		return abilities;
	}

	async get( name: string ): Promise<Ability> {
		if ( ! ABILITY_NAME.test( name ) ) {
			throw new ToolError( 'ability_name_invalid', `"${ name.slice( 0, 80 ) }" is not an ability name; names look like "pressley/content-update". Use abilities_list to see them.` );
		}
		let found = ( await this.list() ).find( ( ability ) => ability.name === name );
		if ( ! found ) {
			found = ( await this.list( true ) ).find( ( ability ) => ability.name === name );
		}
		if ( ! found ) {
			throw new ToolError( 'ability_not_found', `The site has no ability named "${ name }" available to the assistant. Use abilities_list to see what exists.`, 404 );
		}
		return found;
	}

	/** Runs an ability with the method its annotations call for. */
	async run( name: string, input: unknown, context: RequestContext ): Promise<{ ability: Ability; result: unknown }> {
		const ability = await this.get( name );
		const method = abilityMethod( ability );
		const route = `/wp-abilities/v1/abilities/${ ability.name }/run`;
		const hasInput = input !== undefined && input !== null && ! ( typeof input === 'object' && ! Array.isArray( input ) && Object.keys( input as object ).length === 0 );
		let response;
		if ( method === 'POST' ) {
			// No input: send no "input" key, so the ability's schema default applies.
			response = await this.client.request( 'POST', route, { body: hasInput ? { input } : {}, context } );
		} else {
			const query = hasInput ? abilityQuery( input ) : '';
			response = await this.client.request( method, route, { ...( query ? { query } : {} ), context } );
		}
		return { ability, result: response.data };
	}
}
