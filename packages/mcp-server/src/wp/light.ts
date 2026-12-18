/**
 * Light driver: sites without the BeNexe Pressley plugin, reached with the
 * application password of a dedicated user over the core REST API (wp/v2).
 * The server enforces the safety rules itself: a local copy before every
 * write, a change list with undo, and no scripts from model output.
 */
import { ToolError } from '../errors.js';
import type { LightChange, SnapshotStore, FieldValues } from '../snapshots.js';
import { assertSafeEdit } from './html-safety.js';
import { flatQuery } from './query.js';
import type { RequestContext, WpClient } from './client.js';

interface Rendered { raw?: string; rendered?: string }
interface WpPost {
	id: number;
	type: string;
	slug?: string;
	status?: string;
	link?: string;
	modified_gmt?: string;
	title?: Rendered;
	content?: Rendered & { protected?: boolean };
	excerpt?: Rendered;
	template?: string;
}
interface WpType { slug: string; name?: string; rest_base?: string; rest_namespace?: string; viewable?: boolean }

export interface Replacement { search: string; replace: string; all?: boolean | undefined }

export interface LightUpdateInput {
	id: number;
	post_type?: string | undefined;
	title?: string | undefined;
	content?: string | undefined;
	excerpt?: string | undefined;
	status?: 'draft' | 'pending' | 'private' | 'publish' | undefined;
	replacements?: Replacement[] | undefined;
	summary?: string | undefined;
}

export function clip( text: string, max: number ): string {
	const value = String( text ?? '' );
	return value.length > max ? value.slice( 0, max - 1 ) + '…' : value;
}

/** Same rules as the plugin: an exact search must match once unless "all" is set. */
export function applyReplacements( text: string, replacements: Replacement[] ): string {
	let out = text;
	for ( const item of replacements ) {
		const search = String( item.search ?? '' );
		const replace = String( item.replace ?? '' );
		if ( ! search ) {
			throw new ToolError( 'pressley_bad_replacement', 'A replacement needs a non-empty "search" text.', 400 );
		}
		const count = out.split( search ).length - 1;
		if ( count === 0 ) {
			throw new ToolError( 'pressley_text_not_found', `The text "${ clip( search, 80 ) }" was not found. Read the current content first (content_get) and copy the text exactly, including punctuation and spaces.`, 404 );
		}
		if ( count > 1 && ! item.all ) {
			throw new ToolError( 'pressley_text_ambiguous', `The text "${ clip( search, 80 ) }" appears ${ count } times. Include more of the surrounding text so it matches once, or set "all" to true to replace every occurrence.`, 409 );
		}
		out = out.split( search ).join( replace );
	}
	return out;
}

/** A readable excerpt around the first difference of two texts. */
export function excerptPair( before: string, after: string, radius = 80 ): [ string, string ] {
	let start = 0;
	while ( start < before.length && start < after.length && before[ start ] === after[ start ] ) {
		start++;
	}
	let endB = before.length;
	let endA = after.length;
	while ( endB > start && endA > start && before[ endB - 1 ] === after[ endA - 1 ] ) {
		endB--;
		endA--;
	}
	const from = Math.max( 0, start - radius );
	return [ clip( before.slice( from, Math.min( before.length, endB + radius ) ), 600 ), clip( after.slice( from, Math.min( after.length, endA + radius ) ), 600 ) ];
}

function snippet( text: string, query: string, radius = 70 ): string[] {
	const out: string[] = [];
	const lower = text.toLowerCase();
	const needle = query.toLowerCase();
	let at = lower.indexOf( needle );
	while ( at > -1 && out.length < 3 ) {
		out.push( clip( text.slice( Math.max( 0, at - radius ), at + needle.length + radius ).replace( /\s+/g, ' ' ), 300 ) );
		at = lower.indexOf( needle, at + needle.length );
	}
	return out;
}

const FIELD_NAMES: Record<string, string> = { title: 'title', content: 'content', excerpt: 'excerpt', status: 'status' };

function fieldValues( post: WpPost, fields: string[] ): FieldValues {
	const values: FieldValues = {};
	for ( const field of fields ) {
		if ( field === 'status' ) {
			values.status = post.status ?? '';
		} else {
			values[ field ] = ( post[ field as 'title' | 'content' | 'excerpt' ]?.raw ) ?? '';
		}
	}
	return values;
}

function builderOf( post: WpPost ): string {
	const raw = post.content?.raw ?? '';
	if ( /class="[^"]*\belementor\b/.test( raw ) || post.template === 'elementor_canvas' || post.template === 'elementor_header_footer' ) {
		return 'elementor';
	}
	return raw.includes( '<!-- wp:' ) ? 'blocks' : 'classic';
}

export class LightDriver {
	private types: Map<string, WpType> | null = null;

	constructor( private readonly client: WpClient, private readonly store: SnapshotStore, readonly siteId: string ) {}

	private async restBase( postType = 'page' ): Promise<string> {
		if ( postType === 'page' ) {
			return 'pages';
		}
		if ( postType === 'post' ) {
			return 'posts';
		}
		if ( ! this.types ) {
			const response = await this.client.request<Record<string, WpType>>( 'GET', '/wp/v2/types', { query: 'context=edit' } );
			this.types = new Map( Object.values( response.data ?? {} ).map( ( type ) => [ type.slug, type ] ) );
		}
		const type = this.types.get( postType );
		if ( ! type || ! type.rest_base || ( type.rest_namespace && type.rest_namespace !== 'wp/v2' ) ) {
			throw new ToolError( 'post_type_unknown', `The content type "${ clip( postType, 40 ) }" is not available over the REST API on this site. Use "page" or "post".`, 404 );
		}
		if ( [ 'attachment', 'wp_block', 'wp_template', 'wp_template_part', 'wp_global_styles', 'wp_navigation', 'wp_font_family', 'wp_font_face' ].includes( type.slug ) ) {
			throw new ToolError( 'post_type_unsupported', `Light mode only edits regular content (pages, posts and similar types), not "${ type.slug }". Install the BeNexe Pressley plugin for more.`, 400 );
		}
		return type.rest_base;
	}

	private async fetchPost( id: number, postType?: string ): Promise<{ post: WpPost; base: string }> {
		const bases = postType ? [ await this.restBase( postType ) ] : [ 'pages', 'posts' ];
		for ( const base of bases ) {
			try {
				const response = await this.client.request<WpPost>( 'GET', `/wp/v2/${ base }/${ id }`, { query: 'context=edit' } );
				return { post: response.data, base };
			} catch ( error ) {
				if ( error instanceof ToolError && error.status === 404 && bases.length > 1 ) {
					continue;
				}
				throw error;
			}
		}
		throw new ToolError( 'not_found', `There is no page or post with ID ${ id }. Use content_list or content_find to get the right ID (pass post_type for other content types).`, 404 );
	}

	async detect( context: RequestContext ): Promise<Record<string, unknown>> {
		const index = ( await this.client.request<Record<string, unknown>>( 'GET', '/', { context } ) ).data;
		const namespaces = Array.isArray( index.namespaces ) ? ( index.namespaces as string[] ) : [];
		let user: Record<string, unknown> | null = null;
		try {
			const me = ( await this.client.request<{ name?: string; roles?: string[]; capabilities?: Record<string, boolean> }>( 'GET', '/wp/v2/users/me', { query: 'context=edit' } ) ).data;
			user = {
				name: me.name,
				roles: me.roles ?? [],
				can_publish_pages: !! me.capabilities?.publish_pages,
				can_upload_files: !! me.capabilities?.upload_files,
				has_unfiltered_html: !! me.capabilities?.unfiltered_html,
				is_administrator: !! me.capabilities?.manage_options,
			};
		} catch {
			user = null;
		}
		let settings: Record<string, unknown> | null = null;
		try {
			const data = ( await this.client.request<Record<string, unknown>>( 'GET', '/wp/v2/settings' ) ).data;
			settings = { title: data.title, language: data.language, timezone: data.timezone, show_on_front: data.show_on_front, page_on_front: data.page_on_front };
		} catch {
			settings = null; // Needs manage_options; a dedicated editor user normally cannot read it.
		}
		const notes: string[] = [ 'Light mode: no BeNexe Pressley plugin. This server keeps a copy of every field before it changes it (changes_list / change_undo).' ];
		if ( namespaces.includes( 'pressley/v1' ) ) {
			notes.push( 'The BeNexe Pressley plugin is installed on this site: register it in plugin mode for the full, safer tool set.' );
		}
		if ( namespaces.includes( 'elementor/v1' ) ) {
			notes.push( 'Elementor is active. Elementor pages keep their real content in Elementor data, which light mode cannot edit; edit only block or classic pages.' );
		}
		if ( user?.is_administrator ) {
			notes.push( 'Warning: the connected user is an administrator. A dedicated Editor account is recommended.' );
		}
		return {
			mode: 'light',
			site_id: this.siteId,
			name: index.name,
			description: index.description,
			url: index.home ?? index.url,
			woocommerce: namespaces.some( ( item ) => item.startsWith( 'wc/' ) ),
			elementor: namespaces.includes( 'elementor/v1' ),
			pressley_plugin: namespaces.includes( 'pressley/v1' ),
			abilities_api: namespaces.includes( 'wp-abilities/v1' ),
			user,
			settings,
			notes,
		};
	}

	async list( input: { post_type?: string | undefined; search?: string | undefined; status?: string | undefined; page?: number | undefined; per_page?: number | undefined }, context: RequestContext ): Promise<Record<string, unknown>> {
		const base = await this.restBase( input.post_type ?? 'page' );
		const response = await this.client.request<WpPost[]>( 'GET', `/wp/v2/${ base }`, {
			query: flatQuery( {
				context: 'edit',
				search: input.search,
				status: input.status ?? 'publish,draft,pending,private,future',
				page: input.page ?? 1,
				per_page: Math.min( 50, Math.max( 1, input.per_page ?? 20 ) ),
				orderby: 'modified',
				order: 'desc',
				_fields: 'id,type,slug,status,link,modified_gmt,title,content,template',
			} ),
			context,
		} );
		return {
			items: response.data.map( ( post ) => ( {
				id: post.id,
				type: post.type,
				title: post.title?.raw ?? '',
				status: post.status,
				slug: post.slug,
				link: post.link,
				modified: post.modified_gmt,
				builder: builderOf( post ),
			} ) ),
			total: Number( response.headers.get( 'x-wp-total' ) ?? response.data.length ),
			pages: Number( response.headers.get( 'x-wp-totalpages' ) ?? 1 ),
		};
	}

	async get( input: { id: number; post_type?: string | undefined; max_chars?: number | undefined }, context: RequestContext ): Promise<Record<string, unknown>> {
		void context;
		const { post } = await this.fetchPost( input.id, input.post_type );
		const max = Math.max( 200, input.max_chars ?? 30000 );
		const content = post.content?.raw ?? '';
		return {
			id: post.id,
			type: post.type,
			title: post.title?.raw ?? '',
			status: post.status,
			slug: post.slug,
			link: post.link,
			modified: post.modified_gmt,
			builder: builderOf( post ),
			excerpt: post.excerpt?.raw ?? '',
			content: content.length > max ? content.slice( 0, max ) : content,
			truncated: content.length > max,
			length: content.length,
		};
	}

	async find( input: { query: string; post_type?: string | undefined }, context: RequestContext ): Promise<Record<string, unknown>> {
		const query = String( input.query ?? '' ).trim();
		if ( query.length < 2 ) {
			throw new ToolError( 'query_too_short', 'Search for at least 2 characters.', 400 );
		}
		const bases = input.post_type ? [ await this.restBase( input.post_type ) ] : [ 'pages', 'posts' ];
		const results: Array<Record<string, unknown>> = [];
		for ( const base of bases ) {
			const response = await this.client.request<WpPost[]>( 'GET', `/wp/v2/${ base }`, {
				query: flatQuery( { context: 'edit', search: query, per_page: 20, status: 'publish,draft,pending,private,future', _fields: 'id,type,status,link,title,content' } ),
				context,
			} );
			for ( const post of response.data ) {
				const matches = [
					...snippet( post.title?.raw ?? '', query ).map( ( text ) => ( { field: 'title', snippet: text } ) ),
					...snippet( post.content?.raw ?? '', query ).map( ( text ) => ( { field: 'content', snippet: text } ) ),
				];
				if ( matches.length ) {
					results.push( { id: post.id, type: post.type, title: post.title?.raw ?? '', status: post.status, link: post.link, matches } );
				}
			}
		}
		return { query, results };
	}

	async media( input: { search?: string | undefined; page?: number | undefined; per_page?: number | undefined }, context: RequestContext ): Promise<Record<string, unknown>> {
		const response = await this.client.request<Array<Record<string, unknown>>>( 'GET', '/wp/v2/media', {
			query: flatQuery( { search: input.search, page: input.page ?? 1, per_page: Math.min( 50, Math.max( 1, input.per_page ?? 20 ) ), _fields: 'id,date,title,source_url,mime_type,alt_text' } ),
			context,
		} );
		return {
			items: response.data.map( ( item ) => ( {
				id: item.id,
				date: item.date,
				title: ( item.title as Rendered | undefined )?.rendered ?? '',
				url: item.source_url,
				mime: item.mime_type,
				alt: item.alt_text,
			} ) ),
			total: Number( response.headers.get( 'x-wp-total' ) ?? response.data.length ),
		};
	}

	/** Updates a post after keeping a local copy of the fields being changed. */
	async update( input: LightUpdateInput, context: RequestContext ): Promise<{ result: Record<string, unknown>; change: LightChange }> {
		const { post, base } = await this.fetchPost( input.id, input.post_type );
		const current = fieldValues( post, [ 'title', 'content', 'excerpt', 'status' ] );
		const next: FieldValues = {};

		if ( input.replacements?.length && input.content !== undefined ) {
			throw new ToolError( 'pressley_bad_input', 'Pass either "replacements" or "content", not both.', 400 );
		}
		if ( input.replacements?.length ) {
			next.content = applyReplacements( current.content ?? '', input.replacements );
		}
		if ( input.content !== undefined ) {
			next.content = input.content;
		}
		if ( input.title !== undefined ) {
			next.title = input.title;
		}
		if ( input.excerpt !== undefined ) {
			next.excerpt = input.excerpt;
		}
		if ( input.status !== undefined ) {
			next.status = input.status;
		}
		const fields = Object.keys( next ).filter( ( field ) => next[ field ] !== current[ field ] );
		if ( ! fields.length ) {
			throw new ToolError( 'pressley_no_change', 'Nothing to change: the values given are the same as the current ones (or none were given).', 400 );
		}
		for ( const field of fields ) {
			if ( field !== 'status' ) {
				assertSafeEdit( field, current[ field ] ?? '', next[ field ] ?? '' );
			}
		}
		if ( post.content?.protected ) {
			throw new ToolError( 'post_protected', 'This page is password-protected; light mode does not edit it.', 403 );
		}

		const before: FieldValues = {};
		for ( const field of fields ) {
			before[ field ] = current[ field ] ?? '';
		}
		const change: LightChange = {
			id: this.store.newId(),
			site: this.siteId,
			postId: post.id,
			restBase: base,
			objectTitle: current.title ?? '',
			summary: clip( String( input.summary ?? '' ).trim(), 200 ) || `Updated ${ fields.map( ( field ) => FIELD_NAMES[ field ] ).join( ', ' ) } — ${ current.title ?? post.id }`,
			tool: 'content_update',
			status: 'pending',
			before,
			after: {},
			created: new Date().toISOString(),
			...( context.client ? { client: context.client } : {} ),
			...( context.requestedBy ? { requestedBy: context.requestedBy } : {} ),
		};
		// The copy exists on disk before anything is sent to the site.
		await this.store.save( change );

		const body: Record<string, string> = {};
		for ( const field of fields ) {
			body[ field ] = next[ field ] as string;
		}
		let saved: WpPost;
		try {
			saved = ( await this.client.request<WpPost>( 'POST', `/wp/v2/${ base }/${ post.id }`, { query: 'context=edit', body, context } ) ).data;
		} catch ( error ) {
			if ( error instanceof ToolError && error.status !== undefined && error.status >= 400 ) {
				await this.store.remove( this.siteId, change.id ); // WordPress refused: nothing changed.
				throw error;
			}
			throw new ToolError( error instanceof ToolError ? error.code : 'site_unreachable', `${ error instanceof ToolError ? error.message : 'The write could not be confirmed.' } A copy of the previous values was kept as change ${ change.id }; read the page to see whether it changed, and use change_undo with force if needed.` );
		}
		change.after = fieldValues( saved, fields );
		change.status = 'applied';
		if ( saved.modified_gmt ) {
			change.modifiedAfter = saved.modified_gmt;
		}
		await this.store.save( change );

		const diff = fields.includes( 'content' ) ? excerptPair( before.content ?? '', change.after.content ?? '' ) : null;
		return {
			change,
			result: {
				id: saved.id,
				title: saved.title?.raw ?? '',
				status: saved.status,
				link: saved.link,
				changed: fields,
				...( diff ? { before: diff[ 0 ], after: diff[ 1 ] } : {} ),
				change: {
					id: change.id,
					summary: change.summary,
					undoable: true,
					note: 'A copy of the previous values is kept by the Pressley MCP server. Undo it with change_undo and this id.',
				},
			},
		};
	}

	async changes( input: { status?: 'applied' | 'undone' | undefined; per_page?: number | undefined } ): Promise<Record<string, unknown>> {
		const all = await this.store.list( this.siteId );
		const filtered = input.status ? all.filter( ( change ) => change.status === input.status ) : all;
		const items = filtered.slice( 0, Math.min( 50, input.per_page ?? 20 ) ).map( ( change ) => {
			const [ before, after ] = change.before.content !== undefined && change.after.content !== undefined
				? excerptPair( change.before.content, change.after.content )
				: [ clip( Object.values( change.before ).join( ' · ' ), 300 ), clip( Object.values( change.after ).join( ' · ' ), 300 ) ];
			return {
				id: change.id,
				status: change.status === 'pending' ? 'unconfirmed' : change.status,
				summary: change.summary,
				object_id: change.postId,
				object_title: change.objectTitle,
				fields: Object.keys( change.before ),
				before,
				after,
				created: change.created,
				undone: change.undone ?? null,
				undoable: change.status !== 'undone',
			};
		} );
		return { items, total: filtered.length };
	}

	/** Restores exactly the fields a change modified. */
	async undo( input: { id: string; force?: boolean | undefined }, context: RequestContext ): Promise<{ result: Record<string, unknown>; change: LightChange }> {
		const change = await this.store.get( this.siteId, input.id );
		if ( change.status === 'undone' ) {
			throw new ToolError( 'pressley_already_undone', `Change ${ change.id } was already undone on ${ change.undone }.`, 409 );
		}
		const { post } = await this.fetchPost( change.postId, undefined ).catch( async ( error ) => {
			// Custom types: the stored REST base is authoritative.
			if ( error instanceof ToolError && error.status === 404 && ! [ 'pages', 'posts' ].includes( change.restBase ) ) {
				const response = await this.client.request<WpPost>( 'GET', `/wp/v2/${ change.restBase }/${ change.postId }`, { query: 'context=edit' } );
				return { post: response.data, base: change.restBase };
			}
			throw error;
		} );
		const fields = Object.keys( change.before );
		const now = fieldValues( post, fields );
		if ( change.status === 'applied' && ! input.force ) {
			const drifted = fields.filter( ( field ) => now[ field ] !== change.after[ field ] );
			if ( drifted.length ) {
				throw new ToolError( 'pressley_changed_since', `"${ change.objectTitle }" was changed again after ${ change.id } (${ drifted.join( ', ' ) } differ). Undoing would also discard those later edits. Read the page first; pass force: true only if the owner agrees to overwrite them.`, 409 );
			}
		}
		const body: Record<string, string> = {};
		for ( const field of fields ) {
			body[ field ] = change.before[ field ] ?? '';
		}
		const saved = ( await this.client.request<WpPost>( 'POST', `/wp/v2/${ change.restBase }/${ change.postId }`, { query: 'context=edit', body, context } ) ).data;
		change.beforeUndo = now;
		change.status = 'undone';
		change.undone = new Date().toISOString();
		await this.store.save( change );
		return {
			change,
			result: {
				id: change.id,
				status: 'undone',
				summary: change.summary,
				object_id: saved.id,
				object_title: saved.title?.raw ?? change.objectTitle,
				restored: fields,
			},
		};
	}
}
