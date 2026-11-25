/**
 * Checks the importable workflow: it parses, its wiring is consistent, it
 * holds no secrets, and its Code nodes — run under Node exactly as stored in
 * the JSON — map the three channels and sign the way the portal verifies.
 *
 *   node --test integrations/n8n/test/
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const root = path.resolve( here, '..', '..', '..' );
const workflow = JSON.parse( await readFile( path.resolve( here, '..', 'pressley-intake.json' ), 'utf8' ) );
const { verify } = await import( pathToFileURL( path.join( root, 'apps', 'portal', 'src', 'signature.js' ) ).href );
const require = createRequire( import.meta.url );
const AsyncFunction = Object.getPrototypeOf( async function () {} ).constructor;

const SECRET = 'pressley-test-secret-0123456789abcdef';

function node( name ) {
	const found = workflow.nodes.find( ( item ) => item.name === name );
	assert.ok( found, `node ${ name }` );
	return found;
}

/** Runs a Code node's jsCode the way n8n does ("Run once for all items"). */
async function runCode( name, items, { vars = {}, env = {}, now } = {} ) {
	const fn = new AsyncFunction( '$input', '$vars', '$env', 'require', 'Date', node( name ).parameters.jsCode );
	const FakeDate = now ? { now: () => now * 1000 } : Date;
	return fn( { all: () => items.map( ( json ) => ( { json } ) ) }, vars, env, require, FakeDate );
}

test( 'the workflow parses and is wired consistently', () => {
	assert.ok( workflow.name );
	const names = new Set( workflow.nodes.map( ( item ) => item.name ) );
	assert.equal( names.size, workflow.nodes.length, 'node names are unique' );
	for ( const [ from, outputs ] of Object.entries( workflow.connections ) ) {
		assert.ok( names.has( from ), from );
		for ( const output of outputs.main ) {
			for ( const link of output ) {
				assert.ok( names.has( link.node ), `${ from } → ${ link.node }` );
			}
		}
	}
	for ( const type of [ 'n8n-nodes-base.emailReadImap', 'n8n-nodes-base.whatsAppTrigger', 'n8n-nodes-base.webhook', 'n8n-nodes-base.httpRequest', 'n8n-nodes-base.respondToWebhook' ] ) {
		assert.ok( workflow.nodes.some( ( item ) => item.type === type ), type );
	}
	for ( const item of workflow.nodes.filter( ( n ) => n.type === 'n8n-nodes-base.code' ) ) {
		assert.doesNotThrow( () => new AsyncFunction( '$input', '$vars', '$env', 'require', item.parameters.jsCode ), item.name );
	}
	const post = node( 'POST to portal intake' );
	assert.equal( post.parameters.url, '={{ $json.url }}' );
	assert.equal( post.parameters.body, '={{ $json.body }}', 'the exact signed string is sent' );
	assert.equal( post.parameters.contentType, 'raw' );
	assert.equal( node( 'Form webhook' ).parameters.authentication, 'headerAuth' );
} );

test( 'no secrets are stored in the workflow', async () => {
	const raw = await readFile( path.resolve( here, '..', 'pressley-intake.json' ), 'utf8' );
	assert.ok( ! /[0-9a-f]{32,}/i.test( raw ), 'no long hex strings' );
	assert.ok( ! /pmcp_|pressley1\.|sk-|Bearer /.test( raw ) );
	for ( const item of workflow.nodes ) {
		for ( const credential of Object.values( item.credentials ?? {} ) ) {
			assert.equal( credential.id, '', `${ item.name } references a credential by name only` );
		}
	}
	assert.match( node( 'Resolve site and sign' ).parameters.jsCode, /\$vars\[ name \]/ );
} );

test( 'the Code node signing reproduces the portal README test vector', () => {
	const source = node( 'Resolve site and sign' ).parameters.jsCode;
	const start = source.indexOf( 'function signBody(' );
	const end = source.indexOf( '\n}\n', start ) + 2;
	const signBody = new Function( 'crypto', `${ source.slice( start, end ) }; return signBody;` )( require( 'node:crypto' ) );
	assert.equal( signBody( SECRET, '{"ping":true}', 1795000000 ), 't=1795000000,v1=21f41aefeb2ce5659507d04b762630aed28d8376580457bbe7a75481eb35087e' );
} );

test( 'email, WhatsApp and form requests become signed intake calls the portal accepts', async () => {
	const email = await runCode( 'Normalize email', [ {
		from: { value: [ { address: 'Anna@ElRoure.example', name: 'Anna' } ], text: 'Anna <Anna@ElRoure.example>' },
		subject: 'Phone number',
		textPlain: 'Please change the phone number on the contact page.',
		metadata: { 'message-id': '<msg-0001@mail.example>' },
	} ] );
	assert.deepEqual( email[ 0 ].json, { channel: 'email', from: 'anna@elroure.example', text: 'Phone number\n\nPlease change the phone number on the contact page.', external_id: '<msg-0001@mail.example>' } );

	const whatsapp = await runCode( 'Normalize WhatsApp', [
		{ messaging_product: 'whatsapp', metadata: { phone_number_id: '1234' }, contacts: [ { wa_id: '376000000', profile: { name: 'Núria' } } ], messages: [ { from: '376000000', id: 'wamid.ABC', type: 'text', text: { body: 'Tanquem el dilluns 8' } } ] },
		{ messaging_product: 'whatsapp', statuses: [ { id: 'wamid.X', status: 'delivered' } ] },
	] );
	assert.equal( whatsapp.length, 1, 'status updates are skipped' );
	assert.equal( whatsapp[ 0 ].json.from, '376000000' );
	assert.equal( whatsapp[ 0 ].json.external_id, 'wamid.ABC' );

	const raw = await runCode( 'Normalize WhatsApp', [ { body: { entry: [ { changes: [ { value: { metadata: { phone_number_id: '1' }, messages: [ { from: '34600111222', id: 'wamid.Z', text: { body: 'Hola' } } ] } } ] } ] } } ] );
	assert.equal( raw[ 0 ].json.text, 'Hola', 'the raw Cloud API payload works too' );

	const form = await runCode( 'Normalize form', [ { body: { name: 'Pere', email: 'pere@other.example', message: 'Add the Christmas menu', site: 'el-roure', id: 'form-77' } }, { body: { email: 'x@spam.example', message: 'Buy now', site: 'not-a-site' } } ] );
	assert.equal( form[ 0 ].json.from, 'Pere <pere@other.example>' );
	assert.equal( form[ 0 ].json.site_hint, 'el-roure' );

	const vars = {
		PRESSLEY_PORTAL_URL: 'https://portal.example.com/',
		PRESSLEY_PORTAL_INTAKE_SECRET: SECRET,
		PRESSLEY_SITE_MAP: JSON.stringify( { '@elroure.example': 'el-roure', '+376 000 000': 'el-roure' } ),
	};
	const now = 1795000000;
	const signed = await runCode( 'Resolve site and sign', [ ...email, ...whatsapp, ...form ].map( ( item ) => item.json ), { vars, now } );
	assert.equal( signed.length, 4 );
	const [ mail, wa, goodForm, badForm ] = signed.map( ( item ) => item.json );

	for ( const item of [ mail, wa, goodForm ] ) {
		assert.equal( item.ok, true, JSON.stringify( item ) );
		assert.equal( item.url, 'https://portal.example.com/api/v1/intake' );
		assert.deepEqual( verify( SECRET, item.signature, item.body, now + 10 ), { ok: true } );
		assert.deepEqual( verify( 'wrong-secret-0123456789abcdef0123', item.signature, item.body, now ), { ok: false, reason: 'mismatch' } );
		const body = JSON.parse( item.body );
		assert.equal( body.site, 'el-roure' );
		assert.ok( [ 'email', 'whatsapp', 'form' ].includes( body.channel ) );
		assert.ok( body.text.length > 0 );
	}
	assert.deepEqual( JSON.parse( mail.body ), { site: 'el-roure', channel: 'email', from: 'anna@elroure.example', text: 'Phone number\n\nPlease change the phone number on the contact page.', external_id: '<msg-0001@mail.example>' } );
	assert.equal( JSON.parse( wa.body ).from, 'Núria (+376000000)' );
	assert.equal( wa.reply_to, '376000000' );
	assert.equal( wa.phone_number_id, '1234' );
	assert.equal( JSON.parse( goodForm.body ).external_id, 'form-77' );
	assert.equal( badForm.ok, false );
	assert.equal( badForm.reason, 'unknown_sender', 'a form cannot name a site that is not in the map' );
	assert.ok( ! JSON.stringify( signed ).includes( SECRET ), 'the secret never appears in item data' );
} );

test( 'missing configuration fails loudly instead of sending unsigned requests', async () => {
	await assert.rejects( runCode( 'Resolve site and sign', [ { channel: 'email', from: 'a@b.example', text: 'x' } ], { vars: { PRESSLEY_PORTAL_URL: 'https://p.example' } } ), /PRESSLEY_PORTAL_INTAKE_SECRET/ );
	await assert.rejects( runCode( 'Resolve site and sign', [ { channel: 'email', from: 'a@b.example', text: 'x' } ], { vars: { PRESSLEY_PORTAL_URL: 'http://p.example', PRESSLEY_PORTAL_INTAKE_SECRET: SECRET } } ), /https/ );
	const fromEnv = await runCode( 'Resolve site and sign', [ { channel: 'email', from: 'a@b.example', text: 'x' } ], { vars: {}, env: { PRESSLEY_PORTAL_URL: 'https://p.example', PRESSLEY_PORTAL_INTAKE_SECRET: SECRET, PRESSLEY_SITE_MAP: '{"a@b.example":"site-a"}' } } );
	assert.equal( fromEnv[ 0 ].json.site, 'site-a', 'environment variables work when Variables are not available' );
} );
