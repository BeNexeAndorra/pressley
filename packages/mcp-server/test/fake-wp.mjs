/**
 * A tiny fake WordPress on loopback for server tests: the Abilities API with a
 * few pressley/* abilities, and wp/v2 pages for light mode.
 */
import { createServer } from 'node:http';

const ABILITIES = [
	{ name: 'pressley/site-detect', label: 'Detect how the site is built', description: 'Call this first.', category: 'pressley', input_schema: { type: 'object', properties: [], additionalProperties: false, default: [] }, meta: { annotations: { readonly: true, destructive: false, idempotent: false }, pressley: { area: 'content', structural: false } } },
	{ name: 'pressley/content-find', label: 'Find text', description: 'Searches text.', category: 'pressley', input_schema: { type: 'object', properties: { query: { type: 'string' }, post_type: { type: 'string' } }, required: [ 'query' ], additionalProperties: false }, meta: { annotations: { readonly: true, destructive: false, idempotent: false }, pressley: { area: 'content' } } },
	{ name: 'pressley/content-update', label: 'Update a page', description: 'Changes a page.', category: 'pressley', input_schema: { type: 'object', properties: { id: { type: 'integer' }, replacements: { type: 'array' }, summary: { type: 'string' } }, required: [ 'id' ], additionalProperties: false }, meta: { annotations: { readonly: false, destructive: false, idempotent: false }, pressley: { area: 'content' } } },
	{ name: 'pressley/change-undo', label: 'Undo a change', description: 'Undo.', category: 'pressley', input_schema: { type: 'object', properties: { id: { type: 'integer' } }, required: [ 'id' ], additionalProperties: false }, meta: { annotations: { readonly: false, destructive: false, idempotent: false }, pressley: { area: 'content' } } },
	{ name: 'pressley/changelog-write', label: 'Note', description: 'Note.', category: 'pressley', input_schema: { type: 'object', properties: { where: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' }, summary: { type: 'string' } }, additionalProperties: false, default: [] }, meta: { annotations: { readonly: false }, pressley: { area: 'content' } } },
	{ name: 'pressley/media-purge', label: 'Purge', description: 'Destructive idempotent.', category: 'pressley', input_schema: { type: 'object', properties: { id: { type: 'integer' } }, additionalProperties: false }, meta: { annotations: { readonly: false, destructive: true, idempotent: true }, pressley: { area: 'content' } } },
	{ name: 'elementor/get-page', label: 'Elementor page', description: 'Third party.', category: 'elementor', input_schema: { type: 'object', properties: { id: { type: 'integer' } } }, meta: { annotations: { readonly: true } } },
];

export async function startFakeWp( { abilities = true, perPage = 4 } = {} ) {
	const hits = [];
	const extra = [];
	const pages = new Map( [
		[ 10, { id: 10, type: 'page', slug: 'menu', status: 'publish', link: 'http://x/menu', title: { raw: 'Menu' }, content: { raw: '<!-- wp:paragraph -->\n<p>Lunch menu: 15 €</p>\n<!-- /wp:paragraph -->' }, excerpt: { raw: '' }, modified_gmt: '2026-11-25T10:00:00' } ],
		[ 11, { id: 11, type: 'page', slug: 'about', status: 'publish', link: 'http://x/about', title: { raw: 'About' }, content: { raw: '<p>Since 1998.</p><iframe src="https://www.openstreetmap.org/x"></iframe>' }, excerpt: { raw: '' }, modified_gmt: '2026-11-25T10:00:00' } ],
	] );
	let changeId = 100;

	function send( res, status, body, headers = {} ) {
		res.writeHead( status, { 'content-type': 'application/json', ...headers } );
		res.end( JSON.stringify( body ) );
	}

	const server = createServer( async ( req, res ) => {
		const chunks = [];
		for await ( const chunk of req ) {
			chunks.push( chunk );
		}
		const raw = Buffer.concat( chunks ).toString( 'utf8' );
		const url = new URL( req.url, 'http://localhost' );
		hits.push( { method: req.method, path: url.pathname, search: url.search, headers: req.headers, body: raw } );
		if ( req.headers.authorization !== 'Basic ' + Buffer.from( 'pressley-assistant:test pass word 1234' ).toString( 'base64' ) ) {
			return send( res, 401, { code: 'incorrect_password', message: 'The provided password is an invalid application password.', data: { status: 401 } } );
		}
		const path = url.pathname.replace( /^\/wp-json/, '' );
		const all = [ ...ABILITIES, ...extra ];

		if ( path === '/wp-abilities/v1/abilities' ) {
			if ( ! abilities ) {
				return send( res, 404, { code: 'rest_no_route', message: 'No route was found matching the URL and request method.', data: { status: 404 } } );
			}
			const page = Number( url.searchParams.get( 'page' ) || 1 );
			const size = Math.min( perPage, Number( url.searchParams.get( 'per_page' ) || 10 ) );
			return send( res, 200, all.slice( ( page - 1 ) * size, page * size ), { 'x-wp-total': String( all.length ), 'x-wp-totalpages': String( Math.ceil( all.length / size ) ) } );
		}
		const run = /^\/wp-abilities\/v1\/abilities\/([a-z0-9-]+\/[a-z0-9-]+)\/run$/.exec( path );
		if ( run ) {
			const name = run[ 1 ];
			const input = req.method === 'POST' ? ( JSON.parse( raw || '{}' ).input ?? null ) : Object.fromEntries( url.searchParams );
			if ( name === 'pressley/site-detect' ) {
				return send( res, 200, { builder: 'blocks', method: req.method } );
			}
			if ( name === 'pressley/content-find' ) {
				return send( res, 200, { method: req.method, query: input[ 'input[query]' ] ?? null } );
			}
			if ( name === 'pressley/content-update' ) {
				if ( input.id === 99 ) {
					return send( res, 403, { code: 'pressley_page_locked', message: 'The owner locked "Legal notice": it cannot be changed by the assistant.', data: { status: 403 } } );
				}
				changeId++;
				return send( res, 200, { id: input.id, title: 'Menu', change: { id: changeId, summary: input.summary ?? '', undoable: true } } );
			}
			if ( name === 'pressley/change-undo' ) {
				return send( res, 200, { id: input.id, status: 'undone' } );
			}
			if ( name === 'pressley/changelog-write' ) {
				changeId++;
				return send( res, 200, { logged: true, change: { id: changeId, summary: input?.summary ?? '', undoable: false } } );
			}
			if ( name === 'pressley/media-purge' ) {
				return send( res, 200, { method: req.method, search: url.search } );
			}
			return send( res, 200, { ran: name, method: req.method } );
		}

		if ( path === '/' ) {
			return send( res, 200, { name: 'Fake Site', description: '', home: 'http://fake', namespaces: [ 'wp/v2' ] } );
		}
		if ( path === '/wp/v2/users/me' ) {
			return send( res, 200, { name: 'Assistant', roles: [ 'editor' ], capabilities: { publish_pages: true, unfiltered_html: true } } );
		}
		if ( path === '/wp/v2/settings' ) {
			return send( res, 403, { code: 'rest_forbidden', message: 'Sorry, you are not allowed to do that.', data: { status: 403 } } );
		}
		if ( path === '/wp/v2/pages' ) {
			const search = ( url.searchParams.get( 'search' ) || '' ).toLowerCase();
			const list = [ ...pages.values() ].filter( ( page ) => ! search || ( page.title.raw + page.content.raw ).toLowerCase().includes( search ) );
			return send( res, 200, list, { 'x-wp-total': String( list.length ), 'x-wp-totalpages': '1' } );
		}
		if ( path === '/wp/v2/posts' ) {
			return send( res, 200, [], { 'x-wp-total': '0', 'x-wp-totalpages': '0' } );
		}
		const one = /^\/wp\/v2\/(pages|posts)\/(\d+)$/.exec( path );
		if ( one ) {
			const page = one[ 1 ] === 'pages' ? pages.get( Number( one[ 2 ] ) ) : undefined;
			if ( ! page ) {
				return send( res, 404, { code: 'rest_post_invalid_id', message: 'Invalid post ID.', data: { status: 404 } } );
			}
			if ( req.method === 'POST' ) {
				const body = JSON.parse( raw );
				for ( const field of [ 'title', 'content', 'excerpt' ] ) {
					if ( field in body ) {
						page[ field ] = { raw: body[ field ] };
					}
				}
				if ( 'status' in body ) {
					page.status = body.status;
				}
				page.modified_gmt = new Date().toISOString().slice( 0, 19 );
			}
			return send( res, 200, page );
		}
		send( res, 404, { code: 'rest_no_route', message: 'No route was found matching the URL and request method.', data: { status: 404 } } );
	} );
	await new Promise( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
	const url = `http://127.0.0.1:${ server.address().port }`;
	return {
		url,
		hits,
		pages,
		addAbility: ( ability ) => extra.push( ability ),
		credentials: { url, username: 'pressley-assistant', password: 'test pass word 1234' },
		close: () => new Promise( ( resolve ) => server.close( resolve ) ),
	};
}
