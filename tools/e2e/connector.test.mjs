/**
 * End-to-end test of the remote connector: OAuth discovery, client
 * registration, the "Authorize" screen, tokens, and the MCP endpoint, the
 * way Claude (or any MCP client) uses them.
 *
 *   npm run playground          (in another terminal)
 *   node --test tools/e2e/connector.test.mjs
 */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';

import { BASE, adminSession } from './lib.mjs';

const MCP = `${ BASE }/wp-json/pressley/v1/mcp`;
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';

const b64url = ( buffer ) => buffer.toString( 'base64' ).replace( /\+/g, '-' ).replace( /\//g, '_' ).replace( /=+$/, '' );

async function json( response ) {
	const text = await response.text();
	try {
		return JSON.parse( text );
	} catch {
		throw new Error( `Not JSON (HTTP ${ response.status }): ${ text.slice( 0, 300 ) }` );
	}
}

/** Posts a JSON-RPC message to the MCP endpoint. */
async function rpc( token, method, params, id = 1 ) {
	const response = await fetch( MCP, {
		method: 'POST',
		headers: {
			authorization: `Bearer ${ token }`,
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream',
			'mcp-protocol-version': '2025-06-18',
		},
		body: JSON.stringify( id === null ? { jsonrpc: '2.0', method, params } : { jsonrpc: '2.0', id, method, params } ),
	} );
	return { status: response.status, body: response.status === 202 ? null : await json( response ) };
}

/** Text of a tool result, parsed as JSON when it is JSON. */
function toolOutput( result ) {
	const text = result.content?.[ 0 ]?.text ?? '';
	try {
		return JSON.parse( text );
	} catch {
		return text;
	}
}

const state = {};

test( 'the MCP endpoint asks for OAuth and points to its metadata', async () => {
	const response = await fetch( MCP, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify( { jsonrpc: '2.0', id: 1, method: 'initialize', params: {} } ),
	} );
	assert.equal( response.status, 401 );
	const challenge = response.headers.get( 'www-authenticate' ) || '';
	const match = challenge.match( /resource_metadata="([^"]+)"/ );
	assert.ok( match, `WWW-Authenticate without resource_metadata: ${ challenge }` );
	assert.doesNotMatch( challenge, /error=/, 'no error code when no token was sent' );
	state.resourceMetadataUrl = match[ 1 ];
} );

test( 'discovery documents describe the resource and the authorization server', async () => {
	const resource = await json( await fetch( state.resourceMetadataUrl ) );
	assert.equal( resource.resource, MCP );
	assert.equal( resource.authorization_servers.length, 1 );
	const issuer = resource.authorization_servers[ 0 ];

	// RFC 8414 path insertion, the address MCP clients try first.
	const url = new URL( issuer );
	const inserted = `${ url.origin }/.well-known/oauth-authorization-server${ url.pathname }`;
	const server = await json( await fetch( inserted ) );
	assert.equal( server.issuer, issuer );
	assert.deepEqual( server.code_challenge_methods_supported, [ 'S256' ] );
	assert.ok( server.registration_endpoint );

	// Root documents and RFC 9728 path insertion.
	const root = await json( await fetch( `${ BASE }/.well-known/oauth-authorization-server` ) );
	assert.equal( root.issuer, issuer );
	const prm = await json( await fetch( `${ BASE }/.well-known/oauth-protected-resource/wp-json/pressley/v1/mcp` ) );
	assert.equal( prm.resource, MCP );

	// Path-appended OpenID form.
	const appended = await json( await fetch( `${ issuer }/.well-known/openid-configuration` ) );
	assert.equal( appended.token_endpoint, server.token_endpoint );
	state.server = server;
} );

test( 'an app registers itself', async () => {
	const bad = await fetch( state.server.registration_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify( { client_name: 'Evil', redirect_uris: [ 'http://evil.example/cb' ] } ),
	} );
	assert.equal( bad.status, 400 );

	const response = await fetch( state.server.registration_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify( {
			client_name: 'Claude',
			redirect_uris: [ REDIRECT ],
			grant_types: [ 'authorization_code', 'refresh_token' ],
			response_types: [ 'code' ],
			token_endpoint_auth_method: 'none',
		} ),
	} );
	assert.equal( response.status, 201 );
	const client = await json( response );
	assert.match( client.client_id, /^prs_/ );
	assert.equal( client.client_secret, undefined );
	state.clientId = client.client_id;
} );

test( 'signed out, the authorize page sends the owner to the WordPress login', async () => {
	const url = new URL( state.server.authorization_endpoint );
	url.searchParams.set( 'client_id', state.clientId );
	const response = await fetch( url, { redirect: 'manual' } );
	assert.equal( response.status, 302 );
	assert.match( response.headers.get( 'location' ), /wp-login\.php\?redirect_to=/ );
} );

test( 'the owner authorizes and the app gets tokens', async () => {
	const { jar } = await adminSession();
	const verifier = b64url( randomBytes( 32 ) );
	const challenge = b64url( createHash( 'sha256' ).update( verifier ).digest() );

	const url = new URL( state.server.authorization_endpoint );
	for ( const [ key, value ] of Object.entries( {
		response_type: 'code',
		client_id: state.clientId,
		redirect_uri: REDIRECT,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state: 'xyz123',
		scope: 'pressley',
		resource: MCP,
	} ) ) {
		url.searchParams.set( key, value );
	}
	const page = await fetch( url, { headers: { cookie: jar.header() }, redirect: 'manual' } );
	assert.equal( page.status, 200 );
	const html = await page.text();
	assert.match( html, /Claude/ );
	const fields = Object.fromEntries( [ ...html.matchAll( /<input type="hidden" (?:id="[^"]*" )?name="([^"]+)" value="([^"]*)"/g ) ].map( ( m ) => [ m[ 1 ], m[ 2 ].replace( /&amp;/g, '&' ).replace( /&#039;/g, "'" ) ] ) );
	assert.ok( fields._wpnonce, 'consent form has a nonce' );
	assert.equal( fields.code_challenge, challenge );

	const decision = await fetch( `${ BASE }/wp-admin/admin-post.php`, {
		method: 'POST',
		headers: { cookie: jar.header(), 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams( { ...fields, approve: '1' } ).toString(),
		redirect: 'manual',
	} );
	assert.equal( decision.status, 302 );
	const back = new URL( decision.headers.get( 'location' ) );
	assert.equal( back.origin + back.pathname, REDIRECT );
	assert.equal( back.searchParams.get( 'state' ), 'xyz123' );
	const code = back.searchParams.get( 'code' );
	assert.ok( code );

	const exchange = ( extra = {} ) =>
		fetch( state.server.token_endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams( {
				grant_type: 'authorization_code',
				code,
				redirect_uri: REDIRECT,
				client_id: state.clientId,
				code_verifier: verifier,
				resource: MCP,
				...extra,
			} ).toString(),
		} );

	const wrongVerifier = await exchange( { code_verifier: b64url( randomBytes( 32 ) ) } );
	assert.equal( wrongVerifier.status, 400, 'a wrong verifier is refused' );
	// The code is single-use: the failed attempt above already burned it, so start again.
	const again = await fetch( url, { headers: { cookie: jar.header() } } );
	const html2 = await again.text();
	const fields2 = Object.fromEntries( [ ...html2.matchAll( /<input type="hidden" (?:id="[^"]*" )?name="([^"]+)" value="([^"]*)"/g ) ].map( ( m ) => [ m[ 1 ], m[ 2 ].replace( /&amp;/g, '&' ) ] ) );
	const decision2 = await fetch( `${ BASE }/wp-admin/admin-post.php`, {
		method: 'POST',
		headers: { cookie: jar.header(), 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams( { ...fields2, approve: '1' } ).toString(),
		redirect: 'manual',
	} );
	const code2 = new URL( decision2.headers.get( 'location' ) ).searchParams.get( 'code' );
	const tokens = await json(
		await fetch( state.server.token_endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams( {
				grant_type: 'authorization_code',
				code: code2,
				redirect_uri: REDIRECT,
				client_id: state.clientId,
				code_verifier: verifier,
			} ).toString(),
		} )
	);
	assert.equal( tokens.token_type, 'Bearer' );
	assert.match( tokens.access_token, /^prs_at\./ );
	assert.match( tokens.refresh_token, /^prs_rt\./ );

	const reuse = await fetch( state.server.token_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams( { grant_type: 'authorization_code', code: code2, redirect_uri: REDIRECT, client_id: state.clientId, code_verifier: verifier } ).toString(),
	} );
	assert.equal( reuse.status, 400, 'a code works once' );
	state.tokens = tokens;
	state.jar = jar;
} );

test( 'MCP: initialize, list tools, read and change the site', async () => {
	const token = state.tokens.access_token;
	const init = await rpc( token, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', version: '1' } } );
	assert.equal( init.status, 200 );
	assert.equal( init.body.result.protocolVersion, '2025-06-18' );
	assert.equal( init.body.result.serverInfo.name, 'pressley' );

	const note = await rpc( token, 'notifications/initialized', {}, null );
	assert.equal( note.status, 202 );

	const list = await rpc( token, 'tools/list', {} );
	const names = list.body.result.tools.map( ( tool ) => tool.name );
	for ( const name of [ 'wp_site_detect', 'wp_content_find', 'wp_content_update', 'wp_change_undo', 'abilities_list', 'ability_info', 'ability_run' ] ) {
		assert.ok( names.includes( name ), `missing tool ${ name }` );
	}
	for ( const tool of list.body.result.tools ) {
		assert.equal( tool.inputSchema.type, 'object', `${ tool.name } schema is an object` );
		assert.ok( ! Array.isArray( tool.inputSchema.properties ), `${ tool.name } properties is a map` );
	}

	const detect = await rpc( token, 'tools/call', { name: 'wp_site_detect', arguments: {} } );
	assert.ok( ! detect.body.result.isError, JSON.stringify( detect.body ) );

	const found = toolOutput( ( await rpc( token, 'tools/call', { name: 'wp_content_find', arguments: { query: 'Menú' } } ) ).body.result );
	const pages = await rpc( token, 'tools/call', { name: 'wp_content_list', arguments: {} } );
	assert.ok( ! pages.body.result.isError, JSON.stringify( pages.body ) );
	const items = toolOutput( pages.body.result );
	const first = ( items.items || items )[ 0 ];
	assert.ok( first?.id, `a page to edit: ${ JSON.stringify( items ).slice( 0, 300 ) } / ${ JSON.stringify( found ).slice( 0, 200 ) }` );

	const page = toolOutput( ( await rpc( token, 'tools/call', { name: 'wp_content_get', arguments: { id: first.id } } ) ).body.result );
	const update = await rpc( token, 'tools/call', {
		name: 'wp_content_update',
		arguments: { id: first.id, title: `${ page.title } (connector test)`, summary: 'Títol provat des del connector' },
	} );
	assert.ok( ! update.body.result.isError, JSON.stringify( update.body ) );

	const changes = toolOutput( ( await rpc( token, 'tools/call', { name: 'wp_changes_list', arguments: { per_page: 5 } } ) ).body.result );
	const text = JSON.stringify( changes );
	assert.match( text, /Títol provat des del connector/ );
	assert.match( text, /Claude/, 'the change log names the app' );

	const unknown = await rpc( token, 'tools/call', { name: 'nope', arguments: {} } );
	assert.equal( unknown.body.error.code, -32602 );

	const abilities = toolOutput( ( await rpc( token, 'tools/call', { name: 'abilities_list', arguments: { namespace: 'pressley' } } ) ).body.result );
	assert.ok( abilities.count > 5 );
} );

test( 'MCP: another plugin\'s ability runs only if its own permission check says so', async () => {
	const run = async ( name, input ) => ( await rpc( state.tokens.access_token, 'tools/call', { name: 'ability_run', arguments: { name: `pressley-e2e/${ name }`, ...( input ? { input } : {} ) } } ) ).body.result;

	// Called without input, the check receives the defaults of the schema, as in WordPress.
	const allowed = await run( 'with-default' );
	assert.ok( ! allowed.isError, JSON.stringify( allowed ) );
	assert.deepEqual( toolOutput( allowed ), { ran: true, input: { limit: 5 } } );
	assert.equal( ( await run( 'with-default', { limit: 6 } ) ).isError, true );

	const forbidden = await run( 'forbidden' );
	assert.equal( forbidden.isError, true );
	assert.match( toolOutput( forbidden ), /not allowed to run pressley-e2e\/forbidden/ );

	const broken = await run( 'broken' );
	assert.equal( broken.isError, true );
	assert.doesNotMatch( toolOutput( broken ), /secret detail/ );

	// Wrong input is reported as such, and never reaches the check.
	const missing = await run( 'needs-id' );
	assert.equal( missing.isError, true );
	assert.match( toolOutput( missing ), /id/ );
	assert.ok( ! ( await run( 'needs-id', { id: 7 } ) ).isError );
	assert.equal( ( await run( 'needs-id', { id: 8 } ) ).isError, true );
} );

test( 'every method of the MCP endpoint needs a valid token', async () => {
	for ( const method of [ 'GET', 'POST', 'DELETE' ] ) {
		for ( const authorization of [ '', 'Bearer nonsense' ] ) {
			const response = await fetch( MCP, { method, headers: { 'content-type': 'application/json', ...( authorization ? { authorization } : {} ) }, body: method === 'POST' ? '{}' : undefined } );
			assert.equal( response.status, 401, `${ method } ${ authorization }` );
			assert.match( response.headers.get( 'www-authenticate' ) || '', /resource_metadata=/ );
			assert.equal( response.headers.get( 'cache-control' ), 'no-store' );
			assert.equal( ( await json( response ) ).error, 'invalid_token' );
		}
	}
	const stream = await fetch( MCP, { headers: { authorization: `Bearer ${ state.tokens.access_token }` } } );
	assert.equal( stream.status, 405 );
	assert.match( stream.headers.get( 'allow' ), /POST/ );
} );

test( 'tokens refresh with rotation, and revoking access cuts the app off', async () => {
	const refresh = ( token ) =>
		fetch( state.server.token_endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams( { grant_type: 'refresh_token', refresh_token: token, client_id: state.clientId } ).toString(),
		} );
	const first = await json( await refresh( state.tokens.refresh_token ) );
	assert.match( first.access_token, /^prs_at\./ );
	assert.equal( ( await rpc( state.tokens.access_token, 'ping', {} ) ).status, 401, 'old access token no longer works' );
	// A lost answer: the app may repeat the exchange for a minute and gets new tokens again.
	const fresh = await json( await refresh( state.tokens.refresh_token ) );
	assert.match( fresh.access_token, /^prs_at\./ );
	assert.equal( ( await rpc( first.access_token, 'ping', {} ) ).status, 401, 'tokens of the lost answer are dead' );
	assert.equal( ( await refresh( 'prs_rt.aaaaaaaaaaaa.' + 'b'.repeat( 40 ) ) ).status, 400, 'an unknown refresh token is refused' );
	assert.equal( ( await rpc( fresh.access_token, 'ping', {} ) ).status, 200 );

	const admin = await adminSession();
	const status = await admin.call( 'GET', '/pressley/v1/status' );
	assert.equal( status.body.connection.status, 'active' );
	assert.equal( status.body.connection.apps.length >= 1, true );
	assert.equal( status.body.links.hosted, MCP );

	await admin.call( 'POST', '/pressley/v1/revoke' );
	const after = await rpc( fresh.access_token, 'ping', {} );
	assert.equal( after.status, 401 );
	assert.equal( ( await refresh( fresh.refresh_token ) ).status, 400 );
} );
