/**
 * The MCP server: tool list and tool calls for one connection (one stdio
 * process, or one HTTP session). Uses the SDK's low-level Server so ability
 * JSON Schemas can be passed through as tool input schemas unchanged.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult, type Tool } from '@modelcontextprotocol/sdk/types.js';
import type { z } from 'zod';

import { AuditLog, inputKeys } from './audit.js';
import { ToolError, toToolError } from './errors.js';
import { sendEvent, type ChangeEvent, type Logger } from './portal.js';
import { inScope, type Principal } from './tokens.js';
import { ABILITY_TOOLS, LIGHT_TOOLS, META, PLUGIN_EQUIVALENT, SUMMARY_DESCRIPTION, jsonSchema, toolSchema, type StaticToolName } from './tools.js';
import type { SiteHandle, SiteProvider, SingleSiteProvider } from './sites.js';
import { isWriteAbility, pluginToolName, type Ability } from './wp/abilities.js';
import type { Channel, RequestContext } from './wp/client.js';
import { clip } from './wp/light.js';
import { OpenSshExecutor, validateWpCliArgs, type WpCliExecutor } from './wpcli.js';

export const SERVER_NAME = 'pressley-mcp';
export const SERVER_VERSION = '0.1.0';

export interface ServerOptions {
	provider: SiteProvider;
	principal: Principal;
	audit: AuditLog;
	log: Logger;
	/** Defaults for the context headers (PRESSLEY_CHANNEL, PRESSLEY_REQUESTED_BY). */
	defaults?: { channel?: Channel; requestedBy?: string; client?: string };
	executor?: WpCliExecutor;
	fetchImpl?: typeof fetch;
}

interface ToolEntry {
	tool: Tool;
	schema?: z.ZodObject;
	run( args: Record<string, unknown>, call: CallState ): Promise<unknown>;
	/** Site id this call targets, for scope checks and the audit log. */
	siteOf( args: Record<string, unknown> ): string | null;
}

interface CallState {
	request: RequestContext;
}

const INSTRUCTIONS = `Pressley connects you to WordPress sites safely. Start with site_detect (or wp_site_detect). Read before you write: find the text (content_find), read the page (content_get), then change it with exact replacements. Every change is copied first and can be undone; always pass "summary", a short change-log title in the site owner's language. When a tool refuses, its message says why and what to do: follow it, do not try to work around it.`;

function textResult( value: unknown ): CallToolResult {
	return { content: [ { type: 'text', text: typeof value === 'string' ? value : JSON.stringify( value, null, 2 ) } ] };
}

function errorResult( error: ToolError ): CallToolResult {
	return { content: [ { type: 'text', text: error.message } ], isError: true };
}

function zodMessage( error: z.ZodError ): string {
	const issues = error.issues.slice( 0, 5 ).map( ( issue ) => `${ issue.path.join( '.' ) || 'input' }: ${ issue.message }` );
	return `Invalid arguments — ${ issues.join( '; ' ) }.`;
}

/** Ability input schema → MCP tool input schema (always an object schema). */
export function abilityInputSchema( ability: Ability ): Tool[ 'inputSchema' ] {
	const schema = ability.input_schema;
	if ( schema && typeof schema === 'object' && ! Array.isArray( schema ) && ( schema as { type?: unknown } ).type === 'object' ) {
		const copy = JSON.parse( JSON.stringify( schema ) ) as Record<string, unknown>;
		delete copy.default; // WordPress uses `"default": []` for "no input", which is not an object.
		if ( Array.isArray( copy.properties ) ) {
			copy.properties = {}; // PHP serializes an empty map as [].
		}
		return copy as Tool[ 'inputSchema' ];
	}
	return { type: 'object', properties: {}, additionalProperties: false } as Tool[ 'inputSchema' ];
}

function abilityTool( ability: Ability ): Tool {
	const write = isWriteAbility( ability );
	const area = ability.meta?.pressley?.area;
	const notes = [ write ? `Changes the site (a copy is kept first; it can be undone). Always pass "summary": ${ SUMMARY_DESCRIPTION.replace( /^Short/, 'a short' ) }` : 'Read-only.' ];
	if ( area ) {
		notes.push( `Permission area: ${ area }.` );
	}
	return {
		name: pluginToolName( ability.name ),
		title: ability.label ?? ability.name,
		description: `${ ability.description ?? ability.label ?? ability.name } ${ notes.join( ' ' ) }`.trim(),
		inputSchema: abilityInputSchema( ability ),
		annotations: {
			title: ability.label ?? ability.name,
			readOnlyHint: ! write,
			destructiveHint: write ? !! ability.meta?.annotations?.destructive : false,
			idempotentHint: !! ability.meta?.annotations?.idempotent,
			openWorldHint: false,
		},
		_meta: { 'pressley/ability': ability.name },
	};
}

function summarizeAbility( ability: Ability ): Record<string, unknown> {
	return {
		name: ability.name,
		label: ability.label ?? '',
		description: clip( ability.description ?? '', 400 ),
		category: ability.category ?? '',
		area: ability.meta?.pressley?.area ?? null,
		readonly: ! isWriteAbility( ability ),
		destructive: !! ability.meta?.annotations?.destructive,
	};
}

/** Keeps only the keys an ability's schema declares (other tools' extras are dropped). */
function fitToSchema( ability: Ability, args: Record<string, unknown> ): Record<string, unknown> {
	const properties = ( ability.input_schema as { properties?: Record<string, unknown> } | undefined )?.properties;
	if ( ! properties || Array.isArray( properties ) ) {
		return {};
	}
	const out: Record<string, unknown> = {};
	for ( const [ key, value ] of Object.entries( args ) ) {
		if ( key in properties && value !== undefined ) {
			out[ key ] = value;
		}
	}
	return out;
}

export class PressleyServer {
	private clientName = '';
	private dynamicNames = '';
	readonly executor: WpCliExecutor;
	private readonly mcp: Server;

	constructor( private readonly options: ServerOptions ) {
		this.executor = options.executor ?? new OpenSshExecutor();
		this.mcp = new Server( { name: SERVER_NAME, version: SERVER_VERSION, title: 'Pressley' }, {
			capabilities: { tools: { listChanged: true } },
			instructions: INSTRUCTIONS,
		} );
		this.mcp.oninitialized = () => {
			this.clientName = this.mcp.getClientVersion()?.name ?? '';
		};
		this.mcp.setRequestHandler( ListToolsRequestSchema, async () => ( { tools: ( await this.entries() ).map( ( entry ) => entry.tool ) } ) );
		this.mcp.setRequestHandler( CallToolRequestSchema, async ( request ) => this.call( request.params.name, ( request.params.arguments ?? {} ) as Record<string, unknown> ) );
	}

	get server(): Server {
		return this.mcp;
	}

	private get multi(): boolean {
		return this.options.provider.multi;
	}

	private client(): string {
		return this.clientName || this.mcp.getClientVersion()?.name || this.options.defaults?.client || '';
	}

	private requestContext( args: Record<string, unknown> ): RequestContext {
		const given = ( args.request && typeof args.request === 'object' ? args.request : {} ) as { channel?: Channel; requested_by?: string; request_ref?: string };
		const defaults = this.options.defaults ?? {};
		return {
			client: this.client() || undefined,
			channel: given.channel ?? defaults.channel ?? 'assistant',
			requestedBy: given.requested_by ?? defaults.requestedBy,
			requestRef: given.request_ref,
		};
	}

	private async site( args: Record<string, unknown> ): Promise<SiteHandle> {
		if ( ! this.multi ) {
			return ( this.options.provider as SingleSiteProvider ).site;
		}
		const id = String( args.site ?? '' );
		if ( ! inScope( this.options.principal, id ) ) {
			throw new ToolError( 'site_not_allowed', `This connection is not allowed to use site "${ id.slice( 0, 60 ) }". Use sites_list to see the sites you may use.`, 403 );
		}
		return this.options.provider.open( id );
	}

	private staticEntry( name: StaticToolName, run: ToolEntry[ 'run' ] ): ToolEntry {
		const meta = META[ name ];
		const schema = toolSchema( name, this.multi );
		return {
			tool: {
				name,
				title: meta.title,
				description: meta.description,
				inputSchema: jsonSchema( schema ) as Tool[ 'inputSchema' ],
				annotations: {
					title: meta.title,
					readOnlyHint: meta.readOnly,
					destructiveHint: meta.readOnly ? false : meta.destructive ?? true,
					idempotentHint: meta.idempotent ?? meta.readOnly,
					openWorldHint: false,
				},
			},
			schema,
			run,
			siteOf: ( args ) => ( this.multi ? ( meta.perSite ? String( args.site ?? '' ) : null ) : ( this.options.provider as SingleSiteProvider ).site.summary.id ),
		};
	}

	/** Builds the tool list for this connection. */
	async entries(): Promise<ToolEntry[]> {
		const entries: ToolEntry[] = [];
		if ( this.multi ) {
			entries.push( this.staticEntry( 'sites_list', async () => this.sitesList() ) );
			for ( const name of ABILITY_TOOLS ) {
				entries.push( this.staticEntry( name, ( args, call ) => this.abilityTool( name, args, call ) ) );
			}
			for ( const name of LIGHT_TOOLS ) {
				entries.push( this.staticEntry( name, ( args, call ) => this.commonTool( name, args, call ) ) );
			}
			const sites = ( await this.options.provider.list().catch( () => [] ) ).filter( ( site ) => inScope( this.options.principal, site.id ) );
			if ( sites.some( ( site ) => site.wpcli ) ) {
				entries.push( this.staticEntry( 'wpcli_run', ( args, call ) => this.wpcli( args, call ) ) );
			}
			return entries;
		}

		const handle = ( this.options.provider as SingleSiteProvider ).site;
		let pluginAbilities: Ability[] | null = null;
		if ( handle.summary.mode !== 'light' ) {
			try {
				const abilities = await handle.abilities.list();
				const own = abilities.filter( ( ability ) => ability.name.startsWith( 'pressley/' ) );
				if ( own.length || handle.summary.mode === 'plugin' ) {
					pluginAbilities = own;
				}
			} catch ( error ) {
				this.options.log( `could not list the site's abilities (${ toToolError( error ).code })` );
				if ( handle.summary.mode === 'plugin' ) {
					pluginAbilities = [];
				}
			}
		}
		if ( pluginAbilities ) {
			for ( const ability of pluginAbilities ) {
				const tool = abilityTool( ability );
				entries.push( {
					tool,
					run: ( args, call ) => this.runAbility( handle, ability.name, args, call ),
					siteOf: () => handle.summary.id,
				} );
			}
			const names = pluginAbilities.map( ( ability ) => ability.name ).join( ',' );
			if ( this.dynamicNames && names !== this.dynamicNames ) {
				void this.mcp.sendToolListChanged().catch( () => undefined );
			}
			this.dynamicNames = names;
		} else {
			for ( const name of LIGHT_TOOLS ) {
				entries.push( this.staticEntry( name, ( args, call ) => this.commonTool( name, args, call ) ) );
			}
		}
		for ( const name of ABILITY_TOOLS ) {
			entries.push( this.staticEntry( name, ( args, call ) => this.abilityTool( name, args, call ) ) );
		}
		return entries;
	}

	/** Handles a tools/call request: validation, scope, audit, errors. */
	async call( name: string, args: Record<string, unknown> ): Promise<CallToolResult> {
		const started = performance.now();
		let site: string | null = null;
		try {
			const entry = ( await this.entries() ).find( ( item ) => item.tool.name === name );
			if ( ! entry ) {
				throw new ToolError( 'tool_unknown', `There is no tool named "${ name.slice( 0, 80 ) }". List the tools again; on a site with the plugin, abilities_list shows everything the site offers.` );
			}
			let parsed = args;
			if ( entry.schema ) {
				const result = entry.schema.safeParse( args );
				if ( ! result.success ) {
					throw new ToolError( 'invalid_arguments', zodMessage( result.error ) );
				}
				parsed = result.data as Record<string, unknown>;
			}
			site = entry.siteOf( parsed );
			const value = await entry.run( parsed, { request: this.requestContext( parsed ) } );
			await this.audit( name, site, args, started, null );
			return textResult( value );
		} catch ( thrown ) {
			const error = toToolError( thrown );
			if ( ! ( thrown instanceof ToolError ) ) {
				this.options.log( `tool ${ name } failed unexpectedly: ${ ( thrown as Error )?.name ?? 'error' }` );
			}
			await this.audit( name, site, args, started, error.code );
			return errorResult( error );
		}
	}

	private async audit( tool: string, site: string | null, args: Record<string, unknown>, started: number, error: string | null ): Promise<void> {
		await this.options.audit.write( {
			principal: this.options.principal.label,
			client: this.client() || 'unknown',
			site,
			tool,
			ok: error === null,
			...( error ? { error } : {} ),
			durationMs: performance.now() - started,
			inputKeys: inputKeys( args ),
		} );
	}

	private async sitesList(): Promise<unknown> {
		const sites = ( await this.options.provider.list() ).filter( ( site ) => inScope( this.options.principal, site.id ) );
		return {
			sites: sites.map( ( site ) => ( {
				id: site.id,
				label: site.label,
				url: site.url,
				environment: site.environment,
				mode: site.mode,
				plan: site.plan ?? null,
				wpcli: site.wpcli,
			} ) ),
		};
	}

	private requirePluginSite( handle: SiteHandle ): void {
		if ( handle.summary.mode === 'light' ) {
			throw new ToolError( 'plugin_required', `Site "${ handle.summary.id }" is connected in light mode (no BeNexe Pressley plugin), so ability tools are not available there. Use site_detect, content_find, content_get and content_update instead.` );
		}
	}

	private async abilityTool( name: StaticToolName, args: Record<string, unknown>, call: CallState ): Promise<unknown> {
		const handle = await this.site( args );
		this.requirePluginSite( handle );
		if ( name === 'abilities_list' ) {
			const all = await handle.abilities.list( !! args.refresh );
			if ( args.refresh && ! this.multi ) {
				const names = all.filter( ( ability ) => ability.name.startsWith( 'pressley/' ) ).map( ( ability ) => ability.name ).join( ',' );
				if ( names !== this.dynamicNames ) {
					await this.mcp.sendToolListChanged().catch( () => undefined );
				}
			}
			const namespace = typeof args.namespace === 'string' ? args.namespace.replace( /\/$/, '' ) : '';
			const abilities = namespace ? all.filter( ( ability ) => ability.name.startsWith( `${ namespace }/` ) ) : all;
			return { site: handle.summary.id, count: abilities.length, abilities: abilities.map( summarizeAbility ) };
		}
		if ( name === 'ability_info' ) {
			const ability = await handle.abilities.get( String( args.name ) );
			return {
				...summarizeAbility( ability ),
				description: ability.description ?? '',
				input_schema: abilityInputSchema( ability ),
				output_schema: ability.output_schema ?? null,
				...( this.multi ? {} : ability.name.startsWith( 'pressley/' ) ? { tool: pluginToolName( ability.name ) } : {} ),
			};
		}
		return this.runAbility( handle, String( args.name ), ( args.input ?? {} ) as Record<string, unknown>, call );
	}

	/** Runs an ability, then reports the change to the portal when configured. */
	private async runAbility( handle: SiteHandle, name: string, input: Record<string, unknown>, call: CallState ): Promise<unknown> {
		const { ability, result } = await handle.abilities.run( name, input, call.request );
		this.notifyAbility( handle, ability, input, result, call );
		return result;
	}

	private notifyAbility( handle: SiteHandle, ability: Ability, input: Record<string, unknown>, result: unknown, call: CallState ): void {
		if ( ! handle.portal || ! isWriteAbility( ability ) ) {
			return;
		}
		const body = ( result && typeof result === 'object' ? result : {} ) as Record<string, unknown>;
		const change = body.change as { id?: unknown; summary?: unknown } | undefined;
		let event: ChangeEvent | null = null;
		if ( ability.name === 'pressley/change-undo' || ability.name === 'pressley/change-redo' ) {
			const id = body.id ?? input.id;
			if ( id !== undefined ) {
				event = { type: ability.name.endsWith( 'undo' ) ? 'change.undone' : 'change.applied', change: { id: String( id ) } };
			}
		} else if ( change?.id !== undefined ) {
			event = {
				type: 'change.applied',
				change: {
					id: String( change.id ),
					tool: ability.name,
					area: ability.meta?.pressley?.area ?? '',
					summary: typeof change.summary === 'string' ? change.summary : '',
					object_title: typeof body.title === 'string' ? body.title : '',
					...this.eventContext( call ),
				},
			};
		}
		if ( event ) {
			void sendEvent( handle.portal, event, this.options.log, this.options.fetchImpl );
		}
	}

	private eventContext( call: CallState ): Partial<ChangeEvent[ 'change' ]> {
		const ref = call.request.requestRef;
		return {
			client: call.request.client ?? '',
			channel: call.request.channel ?? 'assistant',
			requested_by: call.request.requestedBy ?? '',
			...( ref && /^\d{1,15}$/.test( ref ) ? { request_id: Number( ref ) } : {} ),
			at: new Date().toISOString(),
		};
	}

	/** plugin or light; "auto" (connection code) means plugin when the site lists pressley/* abilities. */
	private async effectiveMode( handle: SiteHandle ): Promise<'plugin' | 'light'> {
		if ( handle.summary.mode !== 'auto' ) {
			return handle.summary.mode;
		}
		try {
			return ( await handle.abilities.list() ).some( ( ability ) => ability.name.startsWith( 'pressley/' ) ) ? 'plugin' : 'light';
		} catch ( error ) {
			if ( error instanceof ToolError && error.code === 'abilities_unavailable' ) {
				return 'light';
			}
			throw error;
		}
	}

	/** Tools that exist in light mode, and route to the plugin's abilities on plugin sites. */
	private async commonTool( name: StaticToolName, args: Record<string, unknown>, call: CallState ): Promise<unknown> {
		const handle = await this.site( args );
		const { site: _site, request: _request, ...rest } = args;
		void _site;
		void _request;
		if ( ( await this.effectiveMode( handle ) ) === 'plugin' ) {
			const abilityName = PLUGIN_EQUIVALENT[ name ] as string;
			const ability = await handle.abilities.get( abilityName );
			const input = fitToSchema( ability, name === 'change_undo' && typeof rest.id === 'string' && /^\d+$/.test( rest.id ) ? { ...rest, id: Number( rest.id ) } : rest );
			return this.runAbility( handle, abilityName, input, call );
		}
		const light = handle.light;
		switch ( name ) {
			case 'site_detect':
				return light.detect( call.request );
			case 'content_list':
				return light.list( rest as Parameters<typeof light.list>[ 0 ], call.request );
			case 'content_get':
				return light.get( rest as Parameters<typeof light.get>[ 0 ], call.request );
			case 'content_find':
				return light.find( rest as Parameters<typeof light.find>[ 0 ], call.request );
			case 'media_list':
				return light.media( rest as Parameters<typeof light.media>[ 0 ], call.request );
			case 'changes_list': {
				const listed = await light.changes( rest as Parameters<typeof light.changes>[ 0 ] );
				const search = typeof rest.search === 'string' ? rest.search.toLowerCase() : '';
				if ( search ) {
					const items = ( listed.items as Array<Record<string, unknown>> ).filter( ( item ) => JSON.stringify( item ).toLowerCase().includes( search ) );
					return { items, total: items.length };
				}
				return listed;
			}
			case 'content_update': {
				const { result, change } = await light.update( rest as unknown as Parameters<typeof light.update>[ 0 ], call.request );
				if ( handle.portal ) {
					void sendEvent( handle.portal, { type: 'change.applied', change: { id: change.id, tool: 'light/content-update', area: 'content', summary: change.summary, object_title: change.objectTitle, ...this.eventContext( call ) } }, this.options.log, this.options.fetchImpl );
				}
				return result;
			}
			case 'change_undo': {
				const { result, change } = await light.undo( { id: String( rest.id ), force: rest.force as boolean | undefined }, call.request );
				if ( handle.portal ) {
					void sendEvent( handle.portal, { type: 'change.undone', change: { id: change.id } }, this.options.log, this.options.fetchImpl );
				}
				return result;
			}
			default:
				throw new ToolError( 'tool_unknown', `Unknown tool ${ name }.` );
		}
	}

	private async wpcli( args: Record<string, unknown>, call: CallState ): Promise<unknown> {
		const handle = await this.site( args );
		if ( ! handle.ssh ) {
			throw new ToolError( 'wpcli_unavailable', `WP-CLI is not set up for site "${ handle.summary.id }" (no SSH access registered by the operator).` );
		}
		const { argv, rule } = validateWpCliArgs( args.args );
		const executed = await this.executor.run( handle.ssh, argv );
		const command = `wp ${ argv.join( ' ' ) }`;
		if ( executed.timedOut ) {
			throw new ToolError( 'wpcli_timeout', `${ command } did not finish in time; it may still be running on the server. Check with a read command before retrying.` );
		}
		if ( executed.exitCode !== 0 ) {
			throw new ToolError( 'wpcli_failed', `${ command } failed (exit ${ executed.exitCode ?? 'n/a' }): ${ clip( executed.stderr.trim() || executed.stdout.trim() || 'no output', 2000 ) }` );
		}
		let logged: unknown = null;
		if ( rule.write && ! argv.includes( '--dry-run' ) && handle.summary.mode !== 'light' ) {
			try {
				const note = await handle.abilities.run( 'pressley/changelog-write', {
					where: 'WP-CLI',
					after: clip( `${ command }\n${ executed.stdout.trim() }`, 2000 ),
					summary: clip( `WP-CLI: ${ argv.join( ' ' ) }`, 200 ),
				}, call.request );
				logged = ( note.result as { change?: unknown } )?.change ?? true;
				this.notifyAbility( handle, note.ability, {}, note.result, call );
			} catch ( error ) {
				logged = `not recorded in the change log: ${ toToolError( error ).message }`;
			}
		}
		return {
			command,
			exit_code: executed.exitCode,
			stdout: clip( executed.stdout, 20000 ),
			stderr: clip( executed.stderr, 5000 ),
			...( rule.write ? { change_log: logged } : {} ),
		};
	}
}
