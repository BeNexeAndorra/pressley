/**
 * Server behaviour against a fake WordPress on loopback: dynamic tools,
 * methods and encoding, verbatim errors, light mode with local copies and
 * undo, multi-site scopes, the HTTP transport's auth and limits, audit.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

import { startFakeWp } from './fake-wp.mjs';
import { PressleyServer } from '../dist/server.js';
import { SingleSiteProvider, RegistrySiteProvider } from '../dist/sites.js';
import { AuditLog } from '../dist/audit.js';
import { Registry } from '../dist/registry.js';
import { Vault } from '../dist/vault.js';
import { TokenStore } from '../dist/tokens.js';
import { startHttpServer } from '../dist/http.js';
import { makeConnectionCode } from '../dist/connection.js';
import { signBody } from '../dist/portal.js';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const cli = path.resolve( here, '..', 'dist', 'cli.js' );
const quiet = () => {};

let wp;
let lightWp;
before( async () => {
	wp = await startFakeWp();
	lightWp = await startFakeWp( { abilities: false } );
} );
after( async () => {
	await wp.close();
	await lightWp.close();
} );

function text( result ) {
	return result.content.map( ( item ) => item.text ).join( '' );
}

async function tempDir() {
	return mkdtemp( path.join( tmpdir(), 'pressley-srv-' ) );
}

async function single( fake, extra = {} ) {
	const dir = await tempDir();
	const provider = new SingleSiteProvider( fake.credentials, { snapshotsDir: path.join( dir, 'snapshots' ), ...extra } );
	const audit = path.join( dir, 'audit.jsonl' );
	const server = new PressleyServer( { provider, principal: { label: 'stdio', sites: null }, audit: new AuditLog( audit ), log: quiet, defaults: { client: 'Test Client' } } );
	return { server, dir, audit, provider };
}

test( 'single-site plugin mode exposes every pressley/* ability as a wp_* tool (paginated list)', async () => {
	const { server } = await single( wp );
	const tools = ( await server.entries() ).map( ( entry ) => entry.tool );
	const names = tools.map( ( tool ) => tool.name );
	for ( const name of [ 'wp_site_detect', 'wp_content_find', 'wp_content_update', 'wp_change_undo', 'wp_changelog_write', 'wp_media_purge', 'abilities_list', 'ability_info', 'ability_run' ] ) {
		assert.ok( names.includes( name ), name );
	}
	assert.ok( ! names.some( ( name ) => name.includes( 'elementor' ) ), 'third-party abilities go through ability_run' );
	assert.ok( ! names.includes( 'sites_list' ) );
	const detect = tools.find( ( tool ) => tool.name === 'wp_site_detect' );
	assert.deepEqual( detect.inputSchema.properties, {} );
	assert.equal( 'default' in detect.inputSchema, false );
	assert.equal( detect.annotations.readOnlyHint, true );
	const update = tools.find( ( tool ) => tool.name === 'wp_content_update' );
	assert.equal( update.annotations.readOnlyHint, false );
	assert.match( update.description, /summary/ );
	assert.equal( 'site' in ( update.inputSchema.properties ?? {} ), false );
	assert.ok( wp.hits.some( ( hit ) => hit.search.includes( 'page=2' ) ), 'second page of abilities fetched' );
} );

test( 'new pressley/* abilities appear as tools without code changes', async () => {
	const { server } = await single( wp );
	await server.entries();
	wp.addAbility( { name: 'pressley/seo-meta-update', label: 'Update SEO title', description: 'SEO.', input_schema: { type: 'object', properties: { id: { type: 'integer' }, summary: { type: 'string' } } }, meta: { annotations: { readonly: false }, pressley: { area: 'content' } } } );
	const listed = await server.call( 'abilities_list', { refresh: true, namespace: 'pressley' } );
	assert.ok( text( listed ).includes( 'pressley/seo-meta-update' ) );
	const names = ( await server.entries() ).map( ( entry ) => entry.tool.name );
	assert.ok( names.includes( 'wp_seo_meta_update' ) );
	const run = await server.call( 'wp_seo_meta_update', { id: 3, summary: 'SEO title' } );
	assert.equal( run.isError, undefined );
	assert.equal( JSON.parse( text( run ) ).ran, 'pressley/seo-meta-update' );
} );

test( 'read-only abilities use GET with PHP bracket encoding, writes POST, destructive+idempotent DELETE', async () => {
	const { server } = await single( wp );
	const found = JSON.parse( text( await server.call( 'wp_content_find', { query: 'Lunch menu' } ) ) );
	assert.equal( found.method, 'GET' );
	assert.equal( found.query, 'Lunch menu' );
	const hit = wp.hits.findLast( ( item ) => item.path.endsWith( 'content-find/run' ) );
	assert.equal( hit.search, '?input%5Bquery%5D=Lunch%20menu' );
	assert.equal( hit.headers[ 'x-pressley-client' ], 'Test%20Client' );
	assert.equal( hit.headers[ 'x-pressley-channel' ], 'assistant' );

	const detect = JSON.parse( text( await server.call( 'wp_site_detect', {} ) ) );
	assert.equal( detect.method, 'GET' );
	assert.equal( wp.hits.findLast( ( item ) => item.path.endsWith( 'site-detect/run' ) ).search, '' );

	const update = JSON.parse( text( await server.call( 'wp_content_update', { id: 10, replacements: [ { search: 'a', replace: 'b' } ], summary: 'Lunch price' } ) ) );
	assert.equal( update.change.summary, 'Lunch price' );
	const post = wp.hits.findLast( ( item ) => item.path.endsWith( 'content-update/run' ) );
	assert.equal( post.method, 'POST' );
	assert.deepEqual( JSON.parse( post.body ), { input: { id: 10, replacements: [ { search: 'a', replace: 'b' } ], summary: 'Lunch price' } } );

	const purge = JSON.parse( text( await server.call( 'wp_media_purge', { id: 4 } ) ) );
	assert.equal( purge.method, 'DELETE' );
	assert.equal( purge.search, '?input%5Bid%5D=4' );
} );

test( 'WordPress errors reach the model verbatim as tool errors, and are audited by code', async () => {
	const { server, audit } = await single( wp );
	const result = await server.call( 'wp_content_update', { id: 99, title: 'Hacked' } );
	assert.equal( result.isError, true );
	assert.equal( text( result ), 'The owner locked "Legal notice": it cannot be changed by the assistant.' );
	const unknown = await server.call( 'no_such_tool', {} );
	assert.equal( unknown.isError, true );
	const lines = ( await readFile( audit, 'utf8' ) ).trim().split( '\n' ).map( ( line ) => JSON.parse( line ) );
	const locked = lines.find( ( line ) => line.tool === 'wp_content_update' );
	assert.equal( locked.ok, false );
	assert.equal( locked.error, 'pressley_page_locked' );
	assert.deepEqual( locked.inputKeys, [ 'id', 'title' ] );
	assert.ok( ! JSON.stringify( lines ).includes( 'Hacked' ), 'input values are never logged' );
} );

test( 'bad credentials give an actionable message, never the credential', async () => {
	const dir = await tempDir();
	const provider = new SingleSiteProvider( { ...wp.credentials, password: 'wrong secret value' }, { snapshotsDir: dir, mode: 'plugin' } );
	const server = new PressleyServer( { provider, principal: { label: 'stdio', sites: null }, audit: new AuditLog( null ), log: quiet } );
	const result = await server.call( 'abilities_list', {} );
	assert.equal( result.isError, true );
	assert.match( text( result ), /invalid application password/ );
	assert.ok( ! text( result ).includes( 'wrong secret' ) );
} );

test( 'writes are reported to the portal, signed; undo too; portal failures do not fail the tool', async () => {
	const events = [];
	const portal = createServer( async ( req, res ) => {
		const chunks = [];
		for await ( const chunk of req ) {
			chunks.push( chunk );
		}
		events.push( { signature: req.headers[ 'x-pressley-signature' ], body: Buffer.concat( chunks ).toString( 'utf8' ) } );
		res.writeHead( 201, { 'content-type': 'application/json' } );
		res.end( '{}' );
	} );
	await new Promise( ( resolve ) => portal.listen( 0, '127.0.0.1', resolve ) );
	const secret = 'events-secret-0123456789abcdef0123';
	const { server } = await single( wp, { portal: { url: `http://127.0.0.1:${ portal.address().port }`, siteKey: 'el-roure', secret } } );
	try {
		await server.call( 'ability_run', { name: 'pressley/content-update', input: { id: 10, summary: 'Lunch price' }, request: { channel: 'email', requested_by: 'Núria', request_ref: '42' } } );
		await server.call( 'wp_change_undo', { id: 101 } );
		for ( let i = 0; i < 50 && events.length < 2; i++ ) {
			await new Promise( ( resolve ) => setTimeout( resolve, 20 ) );
		}
		assert.equal( events.length, 2 );
		const applied = JSON.parse( events[ 0 ].body );
		assert.equal( applied.type, 'change.applied' );
		assert.equal( applied.site, 'el-roure' );
		assert.equal( typeof applied.change.id, 'string' );
		assert.equal( applied.change.channel, 'email' );
		assert.equal( applied.change.requested_by, 'Núria' );
		assert.equal( applied.change.request_id, 42 );
		assert.equal( applied.change.client, 'Test Client' );
		const t = Number( /^t=(\d+)/.exec( events[ 0 ].signature )[ 1 ] );
		assert.equal( events[ 0 ].signature, signBody( secret, events[ 0 ].body, t ) );
		const undone = JSON.parse( events[ 1 ].body );
		assert.deepEqual( undone, { type: 'change.undone', site: 'el-roure', change: { id: '101' } } );
		const hit = wp.hits.findLast( ( item ) => item.path.endsWith( 'content-update/run' ) );
		assert.equal( hit.headers[ 'x-pressley-requested-by' ], 'N%C3%BAria' );
		assert.equal( hit.headers[ 'x-pressley-request-ref' ], '42' );
	} finally {
		await new Promise( ( resolve ) => portal.close( resolve ) );
	}
	const down = await server.call( 'wp_content_update', { id: 10, summary: 'x' } );
	assert.equal( down.isError, undefined, 'a dead portal never fails the call' );
} );

test( 'light mode: copy before the write, readable diff, undo, drift refusal, unsafe HTML refused', async () => {
	const { server, dir } = await single( lightWp );
	const names = ( await server.entries() ).map( ( entry ) => entry.tool.name );
	for ( const name of [ 'site_detect', 'content_list', 'content_get', 'content_find', 'content_update', 'media_list', 'changes_list', 'change_undo' ] ) {
		assert.ok( names.includes( name ), name );
	}
	assert.ok( ! names.some( ( name ) => name.startsWith( 'wp_' ) ) );

	const detect = JSON.parse( text( await server.call( 'site_detect', {} ) ) );
	assert.equal( detect.mode, 'light' );
	assert.equal( detect.user.has_unfiltered_html, true );

	const found = JSON.parse( text( await server.call( 'content_find', { query: 'Lunch menu' } ) ) );
	assert.equal( found.results[ 0 ].id, 10 );
	assert.match( found.results[ 0 ].matches[ 0 ].snippet, /Lunch menu: 15 €/ );

	const refused = await server.call( 'content_update', { id: 10, replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch <img src=x onerror=alert(1)>' } ] } );
	assert.equal( refused.isError, true );
	assert.match( text( refused ), /Refused/ );
	assert.equal( ( await readdir( path.join( dir, 'snapshots' ) ).catch( () => [] ) ).length, 0, 'a refused edit leaves no change behind' );

	const missing = await server.call( 'content_update', { id: 10, replacements: [ { search: 'Dinner', replace: 'x' } ] } );
	assert.match( text( missing ), /was not found/ );

	const update = JSON.parse( text( await server.call( 'content_update', { id: 10, replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 16 €' } ], summary: 'Lunch menu price updated' } ) ) );
	assert.match( update.change.id, /^lc_/ );
	assert.equal( update.change.undoable, true );
	assert.match( update.before, /15 €/ );
	assert.match( update.after, /16 €/ );
	assert.match( lightWp.pages.get( 10 ).content.raw, /16 €/ );

	const files = await readdir( path.join( dir, 'snapshots', lightWp.credentials.url.replace( /^http:\/\//, '' ).replace( /[^a-z0-9]+/gi, '-' ) ) );
	assert.equal( files.length, 1 );
	const snapshot = JSON.parse( await readFile( path.join( dir, 'snapshots', lightWp.credentials.url.replace( /^http:\/\//, '' ).replace( /[^a-z0-9]+/gi, '-' ), files[ 0 ] ), 'utf8' ) );
	assert.deepEqual( Object.keys( snapshot.before ), [ 'content' ], 'only the changed field is copied' );
	assert.match( snapshot.before.content, /15 €/ );

	const list = JSON.parse( text( await server.call( 'changes_list', {} ) ) );
	assert.equal( list.items[ 0 ].summary, 'Lunch menu price updated' );

	// Someone edits the page again: undo must refuse unless forced.
	lightWp.pages.get( 10 ).content.raw += '\n<p>Later edit</p>';
	const drift = await server.call( 'change_undo', { id: update.change.id } );
	assert.equal( drift.isError, true );
	assert.match( text( drift ), /changed again/ );
	lightWp.pages.get( 10 ).content.raw = lightWp.pages.get( 10 ).content.raw.replace( '\n<p>Later edit</p>', '' );

	const undone = JSON.parse( text( await server.call( 'change_undo', { id: update.change.id } ) ) );
	assert.equal( undone.status, 'undone' );
	assert.match( lightWp.pages.get( 10 ).content.raw, /Lunch menu: 15 €/ );
	const again = await server.call( 'change_undo', { id: update.change.id } );
	assert.match( text( again ), /already undone/ );
	const traversal = await server.call( 'change_undo', { id: '../../etc/passwd' } );
	assert.equal( traversal.isError, true );

	// The owner's embed survives an edit next to it.
	const about = await server.call( 'content_update', { id: 11, replacements: [ { search: 'Since 1998.', replace: 'By the same family since 1998.' } ], summary: 'About text' } );
	assert.equal( about.isError, undefined, text( about ) );
} );

async function registryHome() {
	const home = await tempDir();
	const registry = new Registry( path.join( home, 'sites.json' ) );
	const vault = new Vault( { vaultFile: path.join( home, 'vault.enc' ), keyFile: path.join( home, 'keys', 'vault.key' ) } );
	for ( const [ id, fake, mode ] of [ [ 'alpha', wp, 'plugin' ], [ 'beta', lightWp, 'light' ] ] ) {
		await vault.set( `site:${ id }`, { username: fake.credentials.username, password: fake.credentials.password } );
		await registry.upsert( { id, label: id, url: fake.url, environment: 'staging', mode, credential: `site:${ id }`, added: new Date().toISOString() } );
	}
	return { home, registry, vault, provider: new RegistrySiteProvider( registry, vault, path.join( home, 'snapshots' ) ) };
}

test( 'multi-site: every tool takes a site, scopes are enforced, common tools route to the plugin', async () => {
	const { provider } = await registryHome();
	const server = new PressleyServer( { provider, principal: { label: 'laptop', tokenId: 't', sites: [ 'alpha' ] }, audit: new AuditLog( null ), log: quiet } );
	const tools = ( await server.entries() ).map( ( entry ) => entry.tool );
	const names = tools.map( ( tool ) => tool.name );
	assert.ok( names.includes( 'sites_list' ) && names.includes( 'ability_run' ) && names.includes( 'content_update' ) );
	assert.ok( ! names.some( ( name ) => name.startsWith( 'wp_' ) ), 'no per-site dynamic tools in multi-site mode' );
	assert.ok( ! names.includes( 'wpcli_run' ), 'no site has SSH' );
	assert.ok( tools.find( ( tool ) => tool.name === 'content_get' ).inputSchema.required.includes( 'site' ) );

	const sites = JSON.parse( text( await server.call( 'sites_list', {} ) ) );
	assert.deepEqual( sites.sites.map( ( site ) => site.id ), [ 'alpha' ] );
	assert.ok( ! JSON.stringify( sites ).includes( 'pass' ) );

	const blocked = await server.call( 'content_get', { site: 'beta', id: 10 } );
	assert.equal( blocked.isError, true );
	assert.match( text( blocked ), /not allowed to use site "beta"/ );
	const missingSite = await server.call( 'content_get', { id: 10 } );
	assert.equal( missingSite.isError, true );
	assert.match( text( missingSite ), /site/ );

	const routed = JSON.parse( text( await server.call( 'content_update', { site: 'alpha', id: 10, replacements: [ { search: 'a', replace: 'b' } ], summary: 'S', post_type: 'page', request: { requested_by: 'Anna' } } ) ) );
	assert.equal( routed.change.summary, 'S' );
	const post = wp.hits.findLast( ( item ) => item.path.endsWith( 'content-update/run' ) );
	assert.deepEqual( Object.keys( JSON.parse( post.body ).input ).sort(), [ 'id', 'replacements', 'summary' ], 'keys the ability does not declare are dropped' );
	assert.equal( post.headers[ 'x-pressley-requested-by' ], 'Anna' );

	const ran = JSON.parse( text( await server.call( 'ability_run', { site: 'alpha', name: 'elementor/get-page', input: { id: 1 } } ) ) );
	assert.equal( ran.method, 'GET' );

	const all = new PressleyServer( { provider, principal: { label: 'stdio', sites: null }, audit: new AuditLog( null ), log: quiet } );
	const light = await all.call( 'abilities_list', { site: 'beta' } );
	assert.match( text( light ), /light mode/ );
	const unknown = await all.call( 'site_detect', { site: 'nope' } );
	assert.match( text( unknown ), /no registered site "nope"/ );
} );

test( 'HTTP transport: bearer auth, token scope, session binding, origin, body and rate limits', async () => {
	const { home, provider } = await registryHome();
	const tokens = new TokenStore( path.join( home, 'tokens.json' ) );
	const alpha = await tokens.create( [ 'alpha' ], 'alpha-only' );
	const other = await tokens.create( [ 'beta' ], 'beta-only' );
	const http = await startHttpServer( { host: '127.0.0.1', port: 0, provider, loadTokens: () => tokens.list(), audit: new AuditLog( path.join( home, 'audit.jsonl' ) ), log: quiet, rateLimit: 30, maxBodyBytes: 64 * 1024 } );
	const init = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '1' } } };
	const post = ( headers, body = JSON.stringify( init ) ) => fetch( http.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body } );
	try {
		assert.equal( ( await post( {} ) ).status, 401 );
		assert.equal( ( await post( { authorization: 'Bearer pmcp_' + 'x'.repeat( 43 ) } ) ).status, 401 );
		assert.equal( ( await post( { authorization: `Bearer ${ alpha.token }`, origin: 'https://evil.example' } ) ).status, 403 );
		assert.equal( ( await post( { authorization: `Bearer ${ alpha.token }` }, JSON.stringify( { pad: 'x'.repeat( 70 * 1024 ) } ) ) ).status, 413 );
		assert.equal( ( await fetch( http.url, { method: 'OPTIONS' } ) ).status, 405 );

		const client = new Client( { name: 'Claude Code', version: '1.0.0' } );
		const transport = new StreamableHTTPClientTransport( new URL( http.url ), { requestInit: { headers: { authorization: `Bearer ${ alpha.token }` } } } );
		await client.connect( transport );
		const { tools } = await client.listTools();
		assert.ok( tools.some( ( tool ) => tool.name === 'sites_list' ) );
		const sites = JSON.parse( text( await client.callTool( { name: 'sites_list', arguments: {} } ) ) );
		assert.deepEqual( sites.sites.map( ( site ) => site.id ), [ 'alpha' ] );
		const denied = await client.callTool( { name: 'site_detect', arguments: { site: 'beta' } } );
		assert.equal( denied.isError, true );
		const detect = JSON.parse( text( await client.callTool( { name: 'site_detect', arguments: { site: 'alpha' } } ) ) );
		assert.equal( detect.builder, 'blocks' );
		assert.equal( wp.hits.findLast( ( item ) => item.path.endsWith( 'site-detect/run' ) ).headers[ 'x-pressley-client' ], 'Claude%20Code' );

		// Another token cannot ride on this session.
		const hijack = await fetch( http.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${ other.token }`, 'mcp-session-id': transport.sessionId, 'mcp-protocol-version': '2025-06-18' }, body: JSON.stringify( { jsonrpc: '2.0', id: 9, method: 'tools/list' } ) } );
		assert.equal( hijack.status, 404 );

		// Revocation applies on the next request.
		await tokens.revoke( alpha.record.id );
		await assert.rejects( client.listTools() );
		await client.close().catch( () => {} );

		const audit = await readFile( path.join( home, 'audit.jsonl' ), 'utf8' );
		assert.match( audit, /"principal":"alpha-only"/ );
		assert.ok( ! audit.includes( alpha.token ) );

		// Rate limit: 30 requests per minute for this token.
		const statuses = [];
		for ( let i = 0; i < 35; i++ ) {
			statuses.push( ( await post( { authorization: `Bearer ${ other.token }` }, '{}' ) ).status );
		}
		assert.ok( statuses.includes( 429 ), 'the limit kicks in' );
	} finally {
		await http.close();
	}
} );

test( 'stdio binary: PRESSLEY_CONNECTION alone is enough; the client name reaches WordPress', async () => {
	const home = await tempDir();
	const transport = new StdioClientTransport( {
		command: process.execPath,
		args: [ cli ],
		env: { PRESSLEY_CONNECTION: makeConnectionCode( wp.credentials ), PRESSLEY_HOME: home, PATH: process.env.PATH ?? '', SystemRoot: process.env.SystemRoot ?? '' },
		stderr: 'pipe',
	} );
	const client = new Client( { name: 'Claude Desktop', version: '1.0.0' } );
	await client.connect( transport );
	try {
		const { tools } = await client.listTools();
		assert.ok( tools.some( ( tool ) => tool.name === 'wp_site_detect' ) );
		const result = await client.callTool( { name: 'wp_site_detect', arguments: {} } );
		assert.equal( JSON.parse( text( result ) ).builder, 'blocks' );
		assert.equal( wp.hits.findLast( ( item ) => item.path.endsWith( 'site-detect/run' ) ).headers[ 'x-pressley-client' ], 'Claude%20Desktop' );
	} finally {
		await client.close();
	}
	const audit = await readFile( path.join( home, 'audit.jsonl' ), 'utf8' );
	assert.match( audit, /"client":"Claude Desktop"/ );
	assert.match( audit, /"principal":"stdio"/ );
} );
