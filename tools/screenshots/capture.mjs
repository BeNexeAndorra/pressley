#!/usr/bin/env node
/**
 * Captures every screenshot used in the user guide, from the real product.
 *
 *   npm run playground          # fresh WordPress on :9400 (state is rebuilt on each start)
 *   npm run screenshots         # writes docs/guide/screenshots/*.png
 *
 * The script plays a realistic morning at "Restaurant El Roure": the owner
 * connects Claude, a few changes arrive through different channels, one is
 * undone. Then it photographs each screen. It also starts the request portal
 * with its demo data. Secrets that appear on screen are blurred.
 *
 * Run it against a freshly started Playground: it expects no connection yet.
 */
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BASE, openDashboard, openScreen } from './browser.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const out = path.join( root, 'docs', 'guide', 'screenshots' );
mkdirSync( out, { recursive: true } );

const only = process.argv.includes( '--portal-only' ) ? 'portal' : process.argv.includes( '--wp-only' ) ? 'wp' : 'all';

/** Saves the viewport (or a full page) as docs/guide/screenshots/<name>.png. */
async function shot( page, name, options = {} ) {
	await page.waitForTimeout( 250 );
	await page.screenshot( { path: path.join( out, `${ name }.png` ), ...options } );
	console.log( `  ✓ ${ name }.png` );
}

/**
 * Saves just the Pressley column (with a little cream margin), so the guide
 * shows the screen large enough to read. Full-window shots keep the context.
 */
async function shotColumn( page, name ) {
	await page.waitForTimeout( 250 );
	const box = await page.locator( '.pressley__column' ).boundingBox();
	const pad = 28;
	await page.screenshot( {
		path: path.join( out, `${ name }.png` ),
		fullPage: true,
		clip: { x: Math.max( 0, box.x - pad ), y: Math.max( 0, box.y - pad ), width: box.width + pad * 2, height: box.height + pad * 2 },
	} );
	console.log( `  ✓ ${ name }.png` );
}

/** Blurs secrets before a screenshot: they are real, even on a demo site. */
async function blurSecrets( page ) {
	await page.addStyleTag( { content: '#pressley-code,#pressley-claude-code{filter:blur(5px)}' } );
}

/** Decodes the wizard's connection code into credentials (kept for scripts that use an access key). */
function decode( code ) {
	const json = JSON.parse( Buffer.from( code.slice( 'pressley1.'.length ), 'base64url' ).toString( 'utf8' ) );
	return { username: json.n, password: json.p };
}

/** Runs an ability as the assistant and fails loudly if it does not work. */
async function must( client, name, input ) {
	const result = await client.run( name, input );
	if ( result.status !== 200 ) {
		throw new Error( `${ name } failed: ${ JSON.stringify( result.body ) }` );
	}
	return result.body;
}

async function wordpress() {
	console.log( 'WordPress dashboard' );
	const { browser, page } = await openDashboard();

	// 1. Before connecting.
	await openScreen( page, 'pressley' );
	await shot( page, '01-home-not-connected' );

	// 2–4. The connection wizard: choose the assistant, copy the connector address, authorize.
	await openScreen( page, 'pressley-connect' );
	await shotColumn( page, '02-connect-choose' );
	await page.getByRole( 'button', { name: 'Continue' } ).click();
	await page.waitForSelector( '#pressley-connector' );
	await shotColumn( page, '03-connect-address' );

	// Claude registers itself and sends the owner to the "Authorize" screen.
	const mcp = await page.inputValue( '#pressley-connector' );
	// Two return addresses: the real one for the screenshot, so the screen reads
	// "Claude" as a customer sees it, and a local one for the token exchange, so
	// nothing in this script ever has to reach claude.ai.
	const redirect = 'https://claude.ai/api/mcp/auth_callback';
	const localRedirect = 'http://localhost:9499/callback';
	const metadata = await ( await fetch( `${ BASE }/wp-json/pressley/v1/oauth/.well-known/openid-configuration` ) ).json();
	const register = async ( uri ) =>
		(
			await fetch( metadata.registration_endpoint, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify( { client_name: 'Claude', redirect_uris: [ uri ], token_endpoint_auth_method: 'none' } ),
			} )
		).json();
	const verifier = randomBytes( 32 ).toString( 'base64url' );
	const challenge = createHash( 'sha256' ).update( verifier ).digest( 'base64url' );
	const authorizeUrl = ( app, uri ) => {
		const url = new URL( metadata.authorization_endpoint );
		for ( const [ key, value ] of Object.entries( {
			response_type: 'code',
			client_id: app.client_id,
			redirect_uri: uri,
			code_challenge: challenge,
			code_challenge_method: 'S256',
			state: 'screenshots',
		} ) ) {
			url.searchParams.set( key, value );
		}
		return url.toString();
	};

	// The screen the owner sees when Claude asks for access.
	const consent = await page.context().newPage();
	await consent.route( ( url ) => url.href.startsWith( 'https://claude.ai' ), ( route ) => route.abort() );
	await consent.goto( authorizeUrl( await register( redirect ), redirect ), { waitUntil: 'domcontentloaded' } );
	await consent.evaluate( () => document.fonts.ready );
	await shot( consent, '04-authorize', { clip: await consent.locator( 'main' ).boundingBox().then( ( box ) => ( { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 48 } ) ) } );

	// The same flow against a local return address, to get real tokens.
	const app = await register( localRedirect );
	let returned = null;
	await consent.route(
		( url ) => url.href.startsWith( localRedirect ),
		( route ) => {
			returned = route.request().url();
			return route.fulfill( { status: 200, contentType: 'text/html', body: '<p>ok</p>' } );
		}
	);
	await consent.goto( authorizeUrl( app, localRedirect ), { waitUntil: 'domcontentloaded' } );
	await consent.getByRole( 'button', { name: 'Authorize' } ).click();
	await consent.waitForFunction( () => document.body.textContent.trim() === 'ok' );
	const granted = new URL( returned ).searchParams.get( 'code' );
	await consent.close();
	const tokens = await (
		await fetch( metadata.token_endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams( { grant_type: 'authorization_code', code: granted, redirect_uri: localRedirect, client_id: app.client_id, code_verifier: verifier } ).toString(),
		} )
	).json();

	if ( ! tokens.access_token ) {
		throw new Error( `No tokens: ${ JSON.stringify( tokens ) } (code ${ granted })` );
	}
	// The assistant works through the morning, over the connector.
	const as = ( channel, who ) => ( {
		run: async ( name, input = {} ) => {
			const response = await fetch( mcp, {
				method: 'POST',
				headers: { authorization: `Bearer ${ tokens.access_token }`, 'content-type': 'application/json' },
				body: JSON.stringify( {
					jsonrpc: '2.0',
					id: 1,
					method: 'tools/call',
					params: { name: 'ability_run', arguments: { name, input, request: { channel, requested_by: who } } },
				} ),
			} );
			const reply = await response.json();
			const text = reply.result?.content?.[ 0 ]?.text ?? JSON.stringify( reply );
			if ( reply.error || reply.result?.isError ) {
				return { status: 500, body: text };
			}
			return { status: 200, body: JSON.parse( text ) };
		},
	} );
	const claude = as( 'assistant', 'Anna' );
	const email = as( 'email', 'Nexe' );
	const whatsapp = as( 'whatsapp', 'Nexe' );
	const form = as( 'form', 'Nexe' );

	await must( claude, 'pressley/site-detect' );
	const pages = ( await must( claude, 'pressley/content-list', { per_page: 50 } ) ).items;
	const id = ( title ) => pages.find( ( item ) => item.title === title ).id;

	await must( form, 'pressley/content-update', {
		id: id( 'About us' ),
		replacements: [ { search: 'Family restaurant since 1998.', replace: 'Mountain cooking, by the same family since 1998.' } ],
		summary: 'About us text revised',
	} );
	await must( email, 'pressley/content-update', {
		id: id( 'Home' ),
		replacements: [ { search: 'Open every day from 12 to 16 h and from 20 to 23 h.', replace: 'From 24 to 26 December, lunch only.' } ],
		summary: 'Christmas opening hours on the home page',
	} );
	await must( whatsapp, 'pressley/blocks-insert', {
		id: id( 'Menu' ),
		markup: '<!-- wp:paragraph -->\n<p>Children’s menu: 9 €</p>\n<!-- /wp:paragraph -->',
		summary: 'Children’s menu added',
	} );
	await must( claude, 'pressley/content-update', {
		id: id( 'Menu' ),
		replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 16 €' } ],
		summary: 'Lunch menu price updated',
	} );

	// 5. Back in the wizard: the connection test now succeeds.
	await page.getByRole( 'button', { name: 'Test the connection' } ).click();
	await page.waitForSelector( '.pressley-test.is-ok' );
	await shotColumn( page, '05-connect-tested' );

	// 6. Home, connected.
	await openScreen( page, 'pressley' );
	await shot( page, '06-home', { fullPage: true } );

	// 7–9. The change log, the undo confirmation, and the undo itself.
	await openScreen( page, 'pressley-changes' );
	await page.waitForSelector( '.pressley-diff' );
	await shotColumn( page, '07-change-log' );
	await page.getByRole( 'button', { name: 'Undo this change' } ).click();
	await page.waitForSelector( '.pressley-confirm' );
	await shotColumn( page, '08-undo-confirm' );
	await page.getByRole( 'button', { name: 'Cancel' } ).click();

	await page.locator( '.pressley-row', { hasText: 'Children’s menu added' } ).click();
	await page.waitForSelector( '.pressley-diff' );
	await page.getByRole( 'button', { name: 'Undo this change' } ).click();
	await page.getByRole( 'button', { name: 'Yes, undo it' } ).click();
	await page.waitForSelector( '.pressley-toast' );
	await shotColumn( page, '09-undone' );

	// 10–11. Permissions.
	await openScreen( page, 'pressley-permissions' );
	await shotColumn( page, '10-permissions' );
	await page.getByRole( 'button', { name: 'Add a page' } ).click();
	await page.getByLabel( 'Page to lock' ).fill( 'Con' );
	await page.waitForSelector( '.components-form-token-field__suggestion, .components-combobox-control__suggestions-container li', { timeout: 5000 } ).catch( () => {} );
	await shot( page, '11-lock-a-page', { clip: await page.locator( '.pressley-locked' ).boundingBox().then( ( box ) => ( { x: box.x - 24, y: box.y - 24, width: box.width + 48, height: box.height + 220 } ) ) } );

	// 14. Approval mode: a change waiting for the owner.
	await page.evaluate( async () => {
		await window.wp.apiFetch( { path: '/pressley/v1/settings', method: 'POST', data: { require_approval: true } } );
	} );
	await must( claude, 'pressley/content-update', {
		id: id( 'Contact' ),
		replacements: [ { search: 'Call us on +376 000 000', replace: 'Call or WhatsApp us on +376 000 000' } ],
		summary: 'WhatsApp added to the contact details',
	} );
	await openScreen( page, 'pressley-changes' );
	await page.locator( '.pressley-row', { hasText: 'WhatsApp added to the contact details' } ).click();
	await page.getByRole( 'button', { name: 'Approve and publish' } ).waitFor();
	await shotColumn( page, '14-approval-waiting' );
	await page.evaluate( async () => {
		await window.wp.apiFetch( { path: '/pressley/v1/settings', method: 'POST', data: { require_approval: false } } );
	} );

	// 15–16. The other way in: an access key, for Claude Code, Cursor and local models.
	await openScreen( page, 'pressley-connect' );
	await page.getByRole( 'button', { name: 'Continue' } ).click();
	await page.getByRole( 'button', { name: /Use an access key instead/ } ).click();
	await page.waitForSelector( 'text=Create the access key' );
	await shotColumn( page, '15-connect-key-mode' );
	await page.locator( '.pressley-wizard__footer' ).getByRole( 'button', { name: 'Create the access key' } ).click();
	await page.waitForSelector( '#pressley-code' );
	await blurSecrets( page );
	await shotColumn( page, '16-connect-key' );

	// 12. Images, with a service configured (the key is a placeholder; nothing is generated).
	await page.evaluate( async () => {
		await window.wp.apiFetch( { path: '/pressley/v1/images', method: 'POST', data: { provider: 'huggingface', api_key: 'hf_placeholder_for_screenshots', monthly_limit: 50 } } );
	} );
	await openScreen( page, 'pressley-images' );
	await page.getByLabel( 'What should the image show?' ).fill( 'A cosy mountain restaurant dining room decorated for Christmas, warm light, photo' );
	await page.getByLabel( 'Alternative text' ).fill( 'Dining room with Christmas decorations' );
	await shotColumn( page, '12-images' );
	await page.evaluate( async () => {
		await window.wp.apiFetch( { path: '/pressley/v1/images', method: 'POST', data: { provider: '', api_key: '' } } );
	} );

	await browser.close();

	// 13. Home on a phone.
	const phone = await openDashboard( { width: 390, height: 844, scale: 3 } );
	await openScreen( phone.page, 'pressley' );
	await shot( phone.page, '13-home-phone' );
	await phone.browser.close();
}

/** Starts the portal with demo data on a free port; returns its links and a stop function. */
async function startPortal() {
	const dir = path.join( root, 'apps', 'portal' );
	const data = mkdtempSync( path.join( tmpdir(), 'pressley-portal-' ) );
	const port = 8799;
	const env = {
		...process.env,
		PORT: String( port ),
		HOST: '127.0.0.1',
		BASE_URL: `http://127.0.0.1:${ port }`,
		DATA_DIR: data,
		NODE_ENV: 'development',
		DEFAULT_LOCALE: 'en',
		CONTACT_WHATSAPP: '+376 600 000',
		CONTACT_EMAIL: 'canvis@nexe.example',
	};
	const seed = await new Promise( ( resolve, reject ) => {
		let text = '';
		const child = spawn( process.execPath, [ 'scripts/seed.js', '--demo', '--json' ], { cwd: dir, env } );
		child.stdout.on( 'data', ( chunk ) => ( text += chunk ) );
		child.on( 'exit', ( exitCode ) => ( exitCode === 0 ? resolve( JSON.parse( text.slice( text.indexOf( '{' ) ) ) ) : reject( new Error( 'portal seed failed' ) ) ) );
	} );
	const server = spawn( process.execPath, [ 'src/server.js' ], { cwd: dir, env, stdio: 'ignore' } );
	for ( let attempt = 0; attempt < 50; attempt++ ) {
		const ok = await fetch( `http://127.0.0.1:${ port }/healthz` ).then( ( response ) => response.ok ).catch( () => false );
		if ( ok ) {
			break;
		}
		await new Promise( ( resolve ) => setTimeout( resolve, 200 ) );
	}
	return {
		links: seed.links,
		stop: async () => {
			const exited = new Promise( ( resolve ) => server.once( 'exit', resolve ) );
			server.kill();
			await exited;
			// Windows can hold the SQLite files for a moment after the process exits.
			try {
				rmSync( data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 } );
			} catch {
				console.warn( `  (could not remove ${ data }; it is a temporary folder and safe to delete)` );
			}
		},
	};
}

/** Signs in to the portal through a one-time link. */
async function portalSignIn( browser, link, viewport ) {
	const context = await browser.newContext( { viewport, deviceScaleFactor: viewport.width < 500 ? 3 : 2, locale: 'en-GB', timezoneId: 'Europe/Andorra' } );
	const page = await context.newPage();
	await page.goto( link.url );
	await Promise.all( [ page.waitForNavigation(), page.click( '#confirm-sign-in' ) ] );
	await page.evaluate( () => document.fonts.ready );
	return page;
}

async function portal() {
	console.log( 'Request portal' );
	const { chromium } = await import( 'playwright-core' );
	const { links, stop } = await startPortal();
	const browser = await chromium.launch( { channel: process.env.PRESSLEY_BROWSER || 'chrome', headless: true } );
	try {
		const client = links.find( ( link ) => link.role === 'client' );
		const staff = links.find( ( link ) => link.role === 'staff' );

		const page = await portalSignIn( browser, client, { width: 1440, height: 900 } );
		const home = page.url();
		// The demo client works in Catalan; keep one view in it, then switch to English for the guide.
		await shot( page, '24-portal-catalan' );
		await Promise.all( [ page.waitForNavigation(), page.locator( 'button.languages__button[value="en"]' ).click() ] );
		await page.goto( home );
		await shot( page, '20-portal' );

		// Sign-in links are single use, so the phone view reuses this session.
		await page.setViewportSize( { width: 390, height: 844 } );
		await page.goto( home );
		await shot( page, '23-portal-phone', { fullPage: true } );
		await page.setViewportSize( { width: 1440, height: 900 } );

		await page.goto( home );
		await page.getByRole( 'link', { name: /report/i } ).first().click();
		await page.waitForLoadState( 'networkidle' );
		await shot( page, '21-portal-report', { fullPage: true } );

		const staffPage = await portalSignIn( browser, staff, { width: 1440, height: 900 } );
		await staffPage.goto( new URL( '/staff', client.url ).toString() );
		await shot( staffPage, '22-portal-staff' );
	} finally {
		await browser.close();
		await stop();
	}
}

if ( only !== 'portal' ) {
	await wordpress();
}
if ( only !== 'wp' ) {
	await portal();
}
console.log( `Screenshots written to ${ path.relative( root, out ) }` );
