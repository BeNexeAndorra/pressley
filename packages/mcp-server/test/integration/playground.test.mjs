/**
 * End to end against a real WordPress (WordPress Playground with the Pressley
 * plugin), through a real MCP client spawning the built server.
 *
 *   node tools/playground/start.mjs --port 9410        # from the repo root
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9410 npm run test:integration
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

process.env.PRESSLEY_E2E_URL ||= 'http://127.0.0.1:9410';
const here = path.dirname( fileURLToPath( import.meta.url ) );
const repoRoot = path.resolve( here, '..', '..', '..', '..' );
const cli = path.resolve( here, '..', '..', 'dist', 'cli.js' );
const { BASE, adminSession } = await import( pathToFileURL( path.join( repoRoot, 'tools', 'e2e', 'lib.mjs' ) ).href );

let admin;
let code;
const pages = {};

function text( result ) {
	return result.content.map( ( item ) => item.text ).join( '' );
}

function json( result ) {
	assert.notEqual( result.isError, true, text( result ) );
	return JSON.parse( text( result ) );
}

function baseEnv( home ) {
	const env = { PRESSLEY_HOME: home };
	for ( const key of [ 'PATH', 'Path', 'SystemRoot', 'APPDATA', 'USERPROFILE', 'USERNAME', 'TEMP', 'TMP' ] ) {
		if ( process.env[ key ] ) {
			env[ key ] = process.env[ key ];
		}
	}
	return env;
}

function runCli( home, args, input ) {
	const result = spawnSync( process.execPath, [ cli, ...args ], { env: baseEnv( home ), input, encoding: 'utf8' } );
	assert.equal( result.status, 0, `pressley-mcp ${ args.join( ' ' ) } failed: ${ result.stderr }` );
	return result;
}

async function stdioClient( env, args = [] ) {
	const transport = new StdioClientTransport( { command: process.execPath, args: [ cli, ...args ], env, stderr: 'pipe' } );
	const client = new Client( { name: 'Claude Desktop', version: '1.0.0' } );
	await client.connect( transport );
	return client;
}

before( async () => {
	admin = await adminSession();
	const saved = await admin.call( 'POST', '/pressley/v1/settings', {
		areas: { content: true, design: false, store: false, system: false },
		allow_structural_on_live: false,
		environment: '',
		write_limit: 500,
	} );
	assert.equal( saved.status, 200, JSON.stringify( saved.body ) );
	const connected = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( connected.status, 200, JSON.stringify( connected.body ) );
	code = connected.body.connection_code;
	assert.match( code, /^pressley1\./ );
} );

test( 'single-site: connection code only, dynamic tools, find → update → undo, refusal', async () => {
	const home = await mkdtemp( path.join( tmpdir(), 'pressley-int-' ) );
	const client = await stdioClient( { ...baseEnv( home ), PRESSLEY_CONNECTION: code } );
	try {
		const { tools } = await client.listTools();
		const names = tools.map( ( tool ) => tool.name );
		for ( const name of [ 'wp_site_detect', 'wp_content_find', 'wp_content_get', 'wp_content_update', 'wp_change_undo', 'wp_changes_list', 'abilities_list', 'ability_run' ] ) {
			assert.ok( names.includes( name ), `${ name } in ${ names.join( ',' ) }` );
		}
		console.log( `# single-site tools (${ names.length }): ${ names.join( ', ' ) }` );

		const detect = json( await client.callTool( { name: 'wp_site_detect', arguments: {} } ) );
		assert.equal( detect.builder, 'blocks' );

		const found = json( await client.callTool( { name: 'wp_content_find', arguments: { query: 'Lunch menu' } } ) );
		const hit = found.results.find( ( result ) => /Lunch menu: 15/.test( JSON.stringify( result.matches ) ) );
		assert.ok( hit, JSON.stringify( found ) );
		pages.menu = hit.id;

		const listed = json( await client.callTool( { name: 'wp_content_list', arguments: { search: 'Legal notice' } } ) );
		pages.legal = listed.items.find( ( item ) => item.title === 'Legal notice' ).id;

		const update = json( await client.callTool( { name: 'wp_content_update', arguments: {
			id: pages.menu,
			replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 16 €' } ],
			summary: 'Lunch menu price updated',
		} } ) );
		assert.ok( Number.isInteger( update.change.id ), JSON.stringify( update ) );
		assert.equal( update.change.undoable, true );
		console.log( `# change id ${ update.change.id }: ${ update.change.summary }` );

		const log = await admin.call( 'GET', `/pressley/v1/changes/${ update.change.id }` );
		assert.equal( log.body.summary, 'Lunch menu price updated' );
		assert.equal( log.body.origin, 'Claude Desktop', 'clientInfo.name reached the change log' );
		assert.equal( log.body.before, 'Lunch menu: 15 €' );
		assert.equal( log.body.after, 'Lunch menu: 16 €' );

		let page = json( await client.callTool( { name: 'wp_content_get', arguments: { id: pages.menu } } ) );
		assert.match( page.content, /Lunch menu: 16 €/ );

		const undo = json( await client.callTool( { name: 'wp_change_undo', arguments: { id: update.change.id } } ) );
		assert.equal( undo.status, 'undone' );
		page = json( await client.callTool( { name: 'wp_content_get', arguments: { id: pages.menu } } ) );
		assert.match( page.content, /Lunch menu: 15 €/ );

		const refused = await client.callTool( { name: 'wp_content_update', arguments: { id: pages.legal, title: 'Hacked', summary: 'Should not happen' } } );
		assert.equal( refused.isError, true );
		assert.ok( text( refused ).length > 10 );
		console.log( `# refusal reached the client: ${ text( refused ) }` );
		const legal = json( await client.callTool( { name: 'wp_content_get', arguments: { id: pages.legal } } ) );
		assert.equal( legal.title, 'Legal notice' );

		const abilities = json( await client.callTool( { name: 'abilities_list', arguments: { namespace: 'pressley' } } ) );
		assert.ok( abilities.count >= 20 );
	} finally {
		await client.close();
	}
} );

test( 'multi-site: operator registry over stdio, same flow; plus a light-mode site', async () => {
	const home = await mkdtemp( path.join( tmpdir(), 'pressley-int-multi-' ) );
	runCli( home, [ 'sites', 'add', 'el-roure', '--code-stdin', '--env', 'staging', '--label', 'Restaurant El Roure' ], code + '\n' );

	// A light-mode site on the same WordPress, through an administrator application password.
	const appPassword = await admin.call( 'POST', '/wp/v2/users/me/application-passwords', { name: `pressley-light-${ Date.now() }` } );
	assert.equal( appPassword.status, 201, JSON.stringify( appPassword.body ) );
	runCli( home, [ 'sites', 'add', 'el-roure-light', '--url', BASE, '--user', 'admin', '--password-stdin', '--mode', 'light', '--env', 'staging' ], appPassword.body.password + '\n' );

	const list = runCli( home, [ 'sites', 'list' ] ).stdout;
	assert.match( list, /el-roure\s+plugin/ );
	assert.match( list, /el-roure-light\s+light/ );
	assert.ok( ! list.includes( appPassword.body.password ) );
	const tested = runCli( home, [ 'sites', 'test', 'el-roure' ] ).stdout;
	assert.match( tested, /OK/ );
	console.log( `# sites test:\n${ tested.trim().split( '\n' ).map( ( line ) => '#   ' + line ).join( '\n' ) }` );

	const client = await stdioClient( baseEnv( home ), [ 'serve' ] );
	try {
		const names = ( await client.listTools() ).tools.map( ( tool ) => tool.name );
		console.log( `# multi-site tools: ${ names.join( ', ' ) }` );
		assert.ok( names.includes( 'sites_list' ) && names.includes( 'ability_run' ) );

		const sites = json( await client.callTool( { name: 'sites_list', arguments: {} } ) );
		assert.deepEqual( sites.sites.map( ( site ) => site.id ).sort(), [ 'el-roure', 'el-roure-light' ] );

		const detect = json( await client.callTool( { name: 'site_detect', arguments: { site: 'el-roure' } } ) );
		assert.equal( detect.builder, 'blocks' );
		const found = json( await client.callTool( { name: 'ability_run', arguments: { site: 'el-roure', name: 'pressley/content-find', input: { query: 'Lunch menu' } } } ) );
		assert.ok( found.results.some( ( result ) => result.id === pages.menu ) );

		const update = json( await client.callTool( { name: 'content_update', arguments: {
			site: 'el-roure',
			id: pages.menu,
			replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 17 €' } ],
			summary: 'Preu del menú de migdia actualitzat',
			request: { channel: 'email', requested_by: 'Núria' },
		} } ) );
		assert.ok( Number.isInteger( update.change.id ) );
		const log = await admin.call( 'GET', `/pressley/v1/changes/${ update.change.id }` );
		assert.equal( log.body.requested_by, 'Núria', 'percent-encoded header decoded by the plugin' );
		assert.equal( log.body.channel, 'email' );
		assert.equal( log.body.origin, 'Claude Desktop' );

		const undo = json( await client.callTool( { name: 'change_undo', arguments: { site: 'el-roure', id: update.change.id } } ) );
		assert.equal( undo.status, 'undone' );

		const refused = await client.callTool( { name: 'ability_run', arguments: { site: 'el-roure', name: 'pressley/content-update', input: { id: pages.legal, title: 'Hacked' } } } );
		assert.equal( refused.isError, true );
		console.log( `# multi-site refusal: ${ text( refused ) }` );

		// Light mode: the server keeps the copy and does the undo itself.
		const light = json( await client.callTool( { name: 'site_detect', arguments: { site: 'el-roure-light' } } ) );
		assert.equal( light.mode, 'light' );
		const unsafe = await client.callTool( { name: 'content_update', arguments: { site: 'el-roure-light', id: pages.menu, replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch <script>alert(1)</script>' } ] } } );
		assert.equal( unsafe.isError, true );
		assert.match( text( unsafe ), /Refused/ );
		const lightUpdate = json( await client.callTool( { name: 'content_update', arguments: { site: 'el-roure-light', id: pages.menu, replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 18 €' } ], summary: 'Light-mode price change' } } ) );
		assert.match( lightUpdate.change.id, /^lc_/ );
		const changes = json( await client.callTool( { name: 'changes_list', arguments: { site: 'el-roure-light' } } ) );
		assert.equal( changes.items[ 0 ].id, lightUpdate.change.id );
		const lightUndo = json( await client.callTool( { name: 'change_undo', arguments: { site: 'el-roure-light', id: lightUpdate.change.id } } ) );
		assert.equal( lightUndo.status, 'undone' );
		const page = json( await client.callTool( { name: 'content_get', arguments: { site: 'el-roure', id: pages.menu } } ) );
		assert.match( page.content, /Lunch menu: 15 €/ );
	} finally {
		await client.close();
	}

	// HTTP transport with a scoped token.
	const token = runCli( home, [ 'tokens', 'create', '--sites', 'el-roure', '--label', 'integration' ] ).stdout.trim();
	const server = spawn( process.execPath, [ cli, 'serve', '--http', '--port', '0' ], { env: baseEnv( home ), stdio: [ 'ignore', 'ignore', 'pipe' ] } );
	try {
		const url = await new Promise( ( resolve, reject ) => {
			let err = '';
			server.stderr.on( 'data', ( chunk ) => {
				err += chunk;
				const match = /listening on (http:\/\/\S+\/mcp)/.exec( err );
				if ( match ) {
					resolve( match[ 1 ] );
				}
			} );
			server.on( 'exit', () => reject( new Error( err ) ) );
		} );
		const client2 = new Client( { name: 'Cursor', version: '1.0.0' } );
		await client2.connect( new StreamableHTTPClientTransport( new URL( url ), { requestInit: { headers: { authorization: `Bearer ${ token }` } } } ) );
		const sites = json( await client2.callTool( { name: 'sites_list', arguments: {} } ) );
		assert.deepEqual( sites.sites.map( ( site ) => site.id ), [ 'el-roure' ] );
		const detect = json( await client2.callTool( { name: 'site_detect', arguments: { site: 'el-roure' } } ) );
		assert.equal( detect.builder, 'blocks' );
		const denied = await client2.callTool( { name: 'site_detect', arguments: { site: 'el-roure-light' } } );
		assert.equal( denied.isError, true );
		await client2.close();
		const anonymous = await fetch( url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' } );
		assert.equal( anonymous.status, 401 );
	} finally {
		server.kill();
	}
} );
