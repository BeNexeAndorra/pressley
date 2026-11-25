/**
 * Unit tests: connection codes, vault, tokens, egress guard, query encoding,
 * redaction, portal signature. No network beyond loopback.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { parseConnectionCode, makeConnectionCode } from '../dist/connection.js';
import { Vault, encrypt, decrypt } from '../dist/vault.js';
import { TokenStore, hashToken, findToken, inScope } from '../dist/tokens.js';
import { safeFetch, normalizeSiteUrl, assertSecureUrl } from '../dist/net.js';
import { phpQuery, abilityQuery } from '../dist/wp/query.js';
import { auditLine, inputKeys, AuditLog } from '../dist/audit.js';
import { redactText } from '../dist/redact.js';
import { signBody, eventBody, sendEvent } from '../dist/portal.js';
import { contextHeaders } from '../dist/wp/client.js';
import { abilityMethod, pluginToolName } from '../dist/wp/abilities.js';
import { ToolError } from '../dist/errors.js';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const repoRoot = path.resolve( here, '..', '..', '..' );

async function tempDir() {
	return mkdtemp( path.join( tmpdir(), 'pressley-test-' ) );
}

/** Starts a loopback HTTP server; handler( req, res, body ). */
async function loopback( handler ) {
	const server = createServer( async ( req, res ) => {
		const chunks = [];
		for await ( const chunk of req ) {
			chunks.push( chunk );
		}
		handler( req, res, Buffer.concat( chunks ).toString( 'utf8' ) );
	} );
	await new Promise( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
	const { port } = server.address();
	return { origin: `http://127.0.0.1:${ port }`, close: () => new Promise( ( resolve ) => server.close( resolve ) ) };
}

// --- Connection codes -------------------------------------------------------

test( 'a valid connection code is parsed', () => {
	const code = makeConnectionCode( { url: 'https://example.com/', username: 'pressley-assistant', password: 'abcd efgh ijkl mnop qrst uvwx' } );
	assert.match( code, /^pressley1\.[A-Za-z0-9_-]+$/ );
	const parsed = parseConnectionCode( code );
	assert.deepEqual( parsed, { url: 'https://example.com', username: 'pressley-assistant', password: 'abcd efgh ijkl mnop qrst uvwx' } );
} );

test( 'a code produced like the plugin does it (PHP base64url, no padding) parses', () => {
	const json = JSON.stringify( { u: 'http://127.0.0.1:9410/', n: 'pressley-assistant', p: 'x1y2 z3w4 a5b6 c7d8 e9f0 g1h2' } );
	const code = 'pressley1.' + Buffer.from( json ).toString( 'base64' ).replace( /\+/g, '-' ).replace( /\//g, '_' ).replace( /=+$/, '' );
	assert.equal( parseConnectionCode( code ).url, 'http://127.0.0.1:9410' );
} );

test( 'malformed connection codes are refused without echoing them', () => {
	const secret = 'pressley1.' + Buffer.from( '{"u":"https://x.example","n":"a"' ).toString( 'base64url' );
	for ( const bad of [ 'pressley1.', 'pressley1.@@@', secret, 'pressley1.' + Buffer.from( '[1,2]' ).toString( 'base64url' ), 'pressley1.' + Buffer.from( '{"u":"https://x.example","n":"a","p":""}' ).toString( 'base64url' ) ] ) {
		assert.throws( () => parseConnectionCode( bad ), ( error ) => {
			assert.ok( error instanceof ToolError );
			assert.ok( ! error.message.includes( bad.slice( 10 ) ) || bad.length <= 10 );
			return /connection_code_/.test( error.code );
		} );
	}
} );

test( 'a code with the wrong prefix is refused', () => {
	const other = 'pressley2.' + Buffer.from( '{"u":"https://x.example","n":"a","p":"b"}' ).toString( 'base64url' );
	assert.throws( () => parseConnectionCode( other ), { code: 'connection_code_prefix' } );
	assert.throws( () => parseConnectionCode( '' ), { code: 'connection_code_prefix' } );
} );

test( 'a code pointing at plain http on a public host is refused', () => {
	const code = makeConnectionCode( { url: 'http://example.com', username: 'a', password: 'b' } );
	assert.throws( () => parseConnectionCode( code ), { code: 'https_required' } );
} );

// --- Vault -------------------------------------------------------------------

test( 'vault round-trip with a key file, and no plaintext on disk', async () => {
	const dir = await tempDir();
	const vault = new Vault( { vaultFile: path.join( dir, 'vault.enc' ), keyFile: path.join( dir, 'keys', 'vault.key' ) } );
	await vault.set( 'site:a', { username: 'pressley-assistant', password: 'SuperSecret 1234 abcd' } );
	await vault.set( 'portal:a', { secret: 'portal-secret-value-0123456789' } );

	const again = new Vault( { vaultFile: path.join( dir, 'vault.enc' ), keyFile: path.join( dir, 'keys', 'vault.key' ) } );
	assert.deepEqual( await again.get( 'site:a' ), { username: 'pressley-assistant', password: 'SuperSecret 1234 abcd' } );

	const raw = await readFile( path.join( dir, 'vault.enc' ), 'utf8' );
	for ( const plain of [ 'SuperSecret', 'pressley-assistant', 'portal-secret-value', 'site:a' ] ) {
		assert.ok( ! raw.includes( plain ), `${ plain } must not appear in the vault file` );
	}
	const key = await readFile( path.join( dir, 'keys', 'vault.key' ), 'utf8' );
	assert.equal( Buffer.from( key.trim(), 'base64' ).length, 32 );
	assert.ok( ! raw.includes( key.trim() ), 'the key is not stored in the vault file' );
} );

test( 'every write uses a fresh IV', async () => {
	const key = Buffer.alloc( 32, 7 );
	const a = encrypt( key, { x: { p: '1' } } );
	const b = encrypt( key, { x: { p: '1' } } );
	assert.notEqual( a.iv, b.iv );
	assert.equal( Buffer.from( a.iv, 'base64' ).length, 12 );
	assert.notEqual( a.data, b.data );
} );

test( 'vault tampering and wrong keys are detected', async () => {
	const key = Buffer.alloc( 32, 1 );
	const sealed = encrypt( key, { s: { password: 'p' } } );
	const flipped = Buffer.from( sealed.data, 'base64' );
	flipped[ 0 ] ^= 1;
	assert.throws( () => decrypt( key, { ...sealed, data: flipped.toString( 'base64' ) } ), /modified or damaged/ );
	const tag = Buffer.from( sealed.tag, 'base64' );
	tag[ 3 ] ^= 1;
	assert.throws( () => decrypt( key, { ...sealed, tag: tag.toString( 'base64' ) } ), /modified or damaged/ );
	assert.throws( () => decrypt( Buffer.alloc( 32, 2 ), sealed ), /different key/ );

	// On disk too.
	const dir = await tempDir();
	const envKey = Buffer.alloc( 32, 9 ).toString( 'base64' );
	const vault = new Vault( { vaultFile: path.join( dir, 'vault.enc' ), keyFile: path.join( dir, 'k' ), envKey } );
	await vault.set( 'a', { password: 'p' } );
	const file = JSON.parse( await readFile( path.join( dir, 'vault.enc' ), 'utf8' ) );
	file.data = Buffer.from( 'garbage-garbage-garbage' ).toString( 'base64' );
	await writeFile( path.join( dir, 'vault.enc' ), JSON.stringify( file ) );
	await assert.rejects( new Vault( { vaultFile: path.join( dir, 'vault.enc' ), keyFile: path.join( dir, 'k' ), envKey } ).get( 'a' ), /cannot be opened/ );
	assert.deepEqual( await readdir( dir ), [ 'vault.enc' ], 'with PRESSLEY_VAULT_KEY no key file is written' );
} );

test( 'PRESSLEY_VAULT_KEY must be 32 bytes', async () => {
	const dir = await tempDir();
	const vault = new Vault( { vaultFile: path.join( dir, 'v' ), keyFile: path.join( dir, 'k' ), envKey: Buffer.alloc( 16 ).toString( 'base64' ) } );
	await assert.rejects( vault.set( 'a', { p: '1' } ), /32 bytes/ );
} );

test( 'vault rotation re-encrypts with a new key file', async () => {
	const dir = await tempDir();
	const options = { vaultFile: path.join( dir, 'vault.enc' ), keyFile: path.join( dir, 'keys', 'vault.key' ) };
	const vault = new Vault( options );
	await vault.set( 'site:a', { username: 'u', password: 'p' } );
	const before = await readFile( options.keyFile, 'utf8' );
	const { wroteKeyFile } = await vault.rotate();
	assert.equal( wroteKeyFile, true );
	const after = await readFile( options.keyFile, 'utf8' );
	assert.notEqual( before, after );
	assert.deepEqual( await new Vault( options ).get( 'site:a' ), { username: 'u', password: 'p' } );
	await assert.rejects( new Vault( { ...options, envKey: before.trim() } ).get( 'site:a' ), /different key/ );
} );

// --- Tokens -------------------------------------------------------------------

test( 'tokens: only the hash is stored, lookups and scopes work, revocation sticks', async () => {
	const dir = await tempDir();
	const store = new TokenStore( path.join( dir, 'tokens.json' ) );
	const { token, record } = await store.create( [ 'el-roure', 'el-roure', 'demo' ], 'laptop' );
	assert.match( token, /^pmcp_[A-Za-z0-9_-]{43}$/ );
	assert.deepEqual( record.sites, [ 'el-roure', 'demo' ] );
	const file = await readFile( path.join( dir, 'tokens.json' ), 'utf8' );
	assert.ok( ! file.includes( token ) );
	assert.ok( file.includes( hashToken( token ) ) );

	const records = await store.list();
	assert.equal( findToken( records, token )?.id, record.id );
	assert.equal( findToken( records, token + 'x' ), undefined );
	assert.equal( findToken( records, 'pmcp_' + 'A'.repeat( 43 ) ), undefined );

	const principal = { label: 'laptop', sites: record.sites };
	assert.equal( inScope( principal, 'el-roure' ), true );
	assert.equal( inScope( principal, 'other-site' ), false );
	assert.equal( inScope( { label: 'stdio', sites: null }, 'anything' ), true );

	assert.equal( await store.revoke( record.id ), true );
	assert.equal( findToken( await store.list(), token ), undefined );
	assert.equal( await store.revoke( record.id ), false );
} );

// --- Egress guard ---------------------------------------------------------------

test( 'site URLs: https required, loopback allowed, no credentials or query', () => {
	assert.equal( normalizeSiteUrl( 'https://example.com/' ), 'https://example.com' );
	assert.equal( normalizeSiteUrl( 'https://example.com/blog/' ), 'https://example.com/blog' );
	assert.equal( normalizeSiteUrl( 'http://localhost:8080' ), 'http://localhost:8080' );
	assert.equal( normalizeSiteUrl( 'http://127.0.0.1:9410/' ), 'http://127.0.0.1:9410' );
	assert.equal( normalizeSiteUrl( 'http://[::1]:9410' ), 'http://[::1]:9410' );
	assert.throws( () => normalizeSiteUrl( 'http://example.com' ), { code: 'https_required' } );
	assert.throws( () => normalizeSiteUrl( 'http://10.0.0.5' ), { code: 'https_required' } );
	assert.throws( () => normalizeSiteUrl( 'http://127.0.0.2' ), { code: 'https_required' } );
	assert.throws( () => normalizeSiteUrl( 'ftp://example.com' ), { code: 'url_invalid' } );
	assert.throws( () => normalizeSiteUrl( 'file:///etc/passwd' ), { code: 'url_invalid' } );
	assert.throws( () => normalizeSiteUrl( 'https://user:pass@example.com' ), { code: 'url_invalid' } );
	assert.throws( () => normalizeSiteUrl( 'https://example.com/?x=1' ), { code: 'url_invalid' } );
	assert.throws( () => assertSecureUrl( new URL( 'http://localhost.evil.example' ) ), { code: 'https_required' } );
} );

test( 'safeFetch only reaches the allowed origin', async () => {
	await assert.rejects( safeFetch( 'https://other.example/x', {}, { allowedOrigin: 'https://example.com', fetchImpl: () => assert.fail( 'must not fetch' ) } ), { code: 'origin_refused' } );
} );

test( 'cross-origin redirects are refused before credentials are sent', async () => {
	let evilHits = 0;
	const evil = await loopback( ( req, res ) => {
		evilHits++;
		res.end( 'stolen' );
	} );
	const site = await loopback( ( req, res ) => {
		if ( req.url === '/same' ) {
			res.writeHead( 302, { location: '/final' } );
			return res.end();
		}
		if ( req.url === '/final' ) {
			res.writeHead( 200, { 'content-type': 'application/json' } );
			return res.end( JSON.stringify( { auth: req.headers.authorization ?? null } ) );
		}
		res.writeHead( 302, { location: `${ evil.origin.replace( '127.0.0.1', 'localhost' ) }/grab` } );
		res.end();
	} );
	try {
		await assert.rejects(
			safeFetch( `${ site.origin }/go`, { headers: { authorization: 'Basic c2VjcmV0' } }, { allowedOrigin: site.origin } ),
			( error ) => error.code === 'redirect_refused' && ! error.message.includes( 'c2VjcmV0' ),
		);
		assert.equal( evilHits, 0, 'the other origin must never be contacted' );

		const ok = await safeFetch( `${ site.origin }/same`, { headers: { authorization: 'Basic c2VjcmV0' } }, { allowedOrigin: site.origin } );
		assert.equal( ok.status, 200 );
		assert.equal( JSON.parse( ok.text ).auth, 'Basic c2VjcmV0', 'same-origin redirects are followed' );

		await assert.rejects( safeFetch( `${ site.origin }/same`, { method: 'POST', body: '{}' }, { allowedOrigin: site.origin } ), { code: 'redirect_refused' } );
	} finally {
		await site.close();
		await evil.close();
	}
} );

test( 'responses are size-capped and requests time out', async () => {
	const site = await loopback( ( req, res ) => {
		if ( req.url === '/slow' ) {
			setTimeout( () => res.end( '{}' ), 1500 );
			return;
		}
		res.writeHead( 200, { 'content-type': 'application/json' } );
		res.write( 'x'.repeat( 5000 ) );
		res.end( 'y'.repeat( 5000 ) );
	} );
	try {
		await assert.rejects( safeFetch( `${ site.origin }/big`, {}, { allowedOrigin: site.origin, maxBytes: 4096 } ), { code: 'response_too_large' } );
		await assert.rejects( safeFetch( `${ site.origin }/slow`, {}, { allowedOrigin: site.origin, timeoutMs: 200 } ), { code: 'site_timeout' } );
	} finally {
		await site.close();
	}
} );

// --- Query encoding parity with tools/e2e/lib.mjs ------------------------------

test( 'GET query encoding matches tools/e2e/lib.mjs byte for byte', async () => {
	const source = await readFile( path.join( repoRoot, 'tools', 'e2e', 'lib.mjs' ), 'utf8' );
	const start = source.indexOf( 'function phpQuery(' );
	const end = source.indexOf( '\n}\n', start ) + 2;
	assert.ok( start > 0 && end > start, 'phpQuery found in lib.mjs' );
	// eslint-disable-next-line no-new-func
	const reference = new Function( `${ source.slice( start, end ) }; return phpQuery;` )();

	const inputs = [
		{},
		{ id: 12 },
		{ query: 'Lunch menu', post_type: 'page' },
		{ search: 'Núria & co = 100% "ok"?', per_page: 50, flag: true, off: false, none: null, skip: undefined },
		{ replacements: [ { search: 'a b', replace: 'c/d' }, { search: 'é', replace: '€', all: true } ] },
		{ terms: { category: [ 3, 7 ] }, nested: { deep: { deeper: [ 'x', [ 'y' ] ] } } },
		{ 'weird key[]': 'v', emoji: '🍽️' },
	];
	for ( const input of inputs ) {
		const expected = [];
		reference( 'input', input, expected );
		assert.deepEqual( phpQuery( 'input', input ), expected, JSON.stringify( input ) );
		assert.equal( abilityQuery( input ), expected.join( '&' ) );
	}
} );

test( 'ability method and tool names follow the contract', () => {
	assert.equal( abilityMethod( { meta: { annotations: { readonly: true } } } ), 'GET' );
	assert.equal( abilityMethod( { meta: { annotations: { readonly: false, destructive: true, idempotent: true } } } ), 'DELETE' );
	assert.equal( abilityMethod( { meta: { annotations: { readonly: false, destructive: true, idempotent: false } } } ), 'POST' );
	assert.equal( abilityMethod( {} ), 'POST' );
	assert.equal( pluginToolName( 'pressley/content-update' ), 'wp_content_update' );
	assert.equal( pluginToolName( 'pressley/elementor-replace-text' ), 'wp_elementor_replace_text' );
} );

test( 'context headers are percent-encoded so non-ASCII names survive', () => {
	const headers = contextHeaders( { client: 'Claude Desktop', channel: 'whatsapp', requestedBy: 'Núria Puig\r\nX-Evil: 1', requestRef: '42' } );
	assert.equal( headers[ 'x-pressley-client' ], 'Claude%20Desktop' );
	assert.equal( headers[ 'x-pressley-channel' ], 'whatsapp' );
	assert.equal( headers[ 'x-pressley-requested-by' ], 'N%C3%BAria%20Puig%20X-Evil%3A%201' );
	assert.equal( decodeURIComponent( headers[ 'x-pressley-requested-by' ] ), 'Núria Puig X-Evil: 1' );
	assert.equal( headers[ 'x-pressley-request-ref' ], '42' );
} );

// --- Redaction / audit ------------------------------------------------------------

test( 'redaction removes passwords, tokens, codes and keys', () => {
	const code = makeConnectionCode( { url: 'https://example.com', username: 'u', password: 'abcd efgh ijkl mnop qrst uvwx' } );
	const samples = [
		[ `code ${ code } here`, code.slice( 10 ) ],
		[ 'Authorization: Basic dXNlcjpwYXNzd29yZA==', 'dXNlcjpwYXNzd29yZA==' ],
		[ 'Bearer pmcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', 'abcdefghijklmnopqrstuvwxyz0123' ],
		[ 'app password abcd efgh ijkl mnop qrst uvwx', 'abcd efgh ijkl' ],
		[ 'key sk-ant-api03-ABCDEFGHIJKLMNOPQRSTUV', 'ABCDEFGHIJKLMNOP' ],
		[ 'password=hunter2&x=1', 'hunter2' ],
		[ '{"api_key":"hf_abcdefghijklmnopqrstuvwxyz"}', 'abcdefghijklmnopqrstuvwxyz' ],
		[ 'sig t=1795000000,v1=21f41aefeb2ce5659507d04b762630aed28d8376580457bbe7a75481eb35087e', '21f41aefeb2ce5659507' ],
	];
	for ( const [ text, secret ] of samples ) {
		const clean = redactText( text );
		assert.ok( ! clean.includes( secret ), `${ text } → ${ clean }` );
	}
} );

test( 'audit lines hold keys only, never input content, and are redacted', async () => {
	const input = { id: 5, replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 16 €' } ], summary: 'Price', password: 'hunter2' };
	const keys = inputKeys( input );
	assert.deepEqual( keys, [ 'id', 'replacements', 'summary', 'password' ] );
	assert.deepEqual( inputKeys( { site: 'a', name: 'pressley/x', input: { content: 'secret text' } } ), [ 'site', 'name', 'input', 'input.content' ] );

	const line = auditLine( { principal: 'Bearer pmcp_abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', client: 'Claude Desktop', site: 'el-roure', tool: 'wp_content_update', ok: false, error: 'pressley_page_locked', durationMs: 12.6, inputKeys: keys }, new Date( '2026-11-25T10:00:00Z' ) );
	const parsed = JSON.parse( line );
	assert.equal( parsed.time, '2026-11-25T10:00:00.000Z' );
	assert.equal( parsed.durationMs, 13 );
	assert.equal( parsed.error, 'pressley_page_locked' );
	assert.ok( ! line.includes( 'Lunch menu' ) && ! line.includes( 'hunter2' ) && ! line.includes( 'abcdefghijklmnop' ) );
	assert.ok( line.endsWith( '\n' ) );

	const dir = await tempDir();
	const log = new AuditLog( path.join( dir, 'audit.jsonl' ) );
	await log.write( { principal: 'stdio', client: 'x', site: null, tool: 'sites_list', ok: true, durationMs: 1, inputKeys: [] } );
	await log.write( { principal: 'stdio', client: 'x', site: 'a', tool: 'content_get', ok: true, durationMs: 1, inputKeys: [ 'id' ] } );
	const lines = ( await readFile( path.join( dir, 'audit.jsonl' ), 'utf8' ) ).trim().split( '\n' );
	assert.equal( lines.length, 2, 'append-only, one line per call' );
} );

// --- Portal -------------------------------------------------------------------------

test( 'portal signature matches the README test vector', () => {
	assert.equal( signBody( 'pressley-test-secret-0123456789abcdef', '{"ping":true}', 1795000000 ), 't=1795000000,v1=21f41aefeb2ce5659507d04b762630aed28d8376580457bbe7a75481eb35087e' );
} );

test( 'portal events are signed over the exact body, and failures never throw', async () => {
	const received = [];
	const portal = await loopback( ( req, res, body ) => {
		received.push( { headers: req.headers, body, url: req.url } );
		res.writeHead( req.url === '/api/v1/events' ? 201 : 404, { 'content-type': 'application/json' } );
		res.end( '{}' );
	} );
	const logs = [];
	try {
		const ok = await sendEvent( { url: portal.origin, siteKey: 'el-roure', secret: 'pressley-test-secret-0123456789abcdef' }, { type: 'change.applied', change: { id: '17', tool: 'pressley/content-update', summary: 'x'.repeat( 600 ), channel: 'assistant', client: '', at: '2026-11-25T09:40:00Z' } }, ( m ) => logs.push( m ) );
		assert.equal( ok, true );
		const [ hit ] = received;
		const body = JSON.parse( hit.body );
		assert.equal( body.type, 'change.applied' );
		assert.equal( body.site, 'el-roure' );
		assert.equal( body.change.summary.length, 500 );
		assert.equal( 'client' in body.change, false, 'empty fields are dropped' );
		const [ , t ] = /^t=(\d+),/.exec( hit.headers[ 'x-pressley-signature' ] );
		assert.equal( hit.headers[ 'x-pressley-signature' ], signBody( 'pressley-test-secret-0123456789abcdef', hit.body, Number( t ) ) );
		assert.equal( eventBody( 'a', { type: 'change.undone', change: { id: '1' } } ), '{"type":"change.undone","site":"a","change":{"id":"1"}}' );
	} finally {
		await portal.close();
	}
	const down = await sendEvent( { url: portal.origin, siteKey: 'a', secret: 'topsecretvalue-1234567890' }, { type: 'change.undone', change: { id: '1' } }, ( m ) => logs.push( m ) );
	assert.equal( down, false );
	assert.ok( logs.length >= 1 );
	assert.ok( logs.every( ( m ) => ! m.includes( 'topsecretvalue' ) ) );
	const insecure = await sendEvent( { url: 'http://portal.example.com', siteKey: 'a', secret: 's' }, { type: 'change.undone', change: { id: '1' } }, ( m ) => logs.push( m ) );
	assert.equal( insecure, false, 'plain http to a public host is refused' );
} );
