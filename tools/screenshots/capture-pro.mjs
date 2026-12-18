#!/usr/bin/env node
/**
 * Captures the screenshots of the BeNexe Pressley Pro guide, from the real product.
 *
 *   node tools/playground/start.mjs --port 9430 --blueprint tools/playground/blueprint-pro-agency.json --with-pro
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9430 node tools/screenshots/capture-pro.mjs
 *
 * Plays a week at "Restaurant El Roure" with the Agency plan: the assistant
 * updates the menu and the opening hours, a restore point is taken, a price
 * change waits for approval. Then it photographs each Pro tab and the
 * visitor's view of the menu and the hours. Secrets on screen are blurred.
 */
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { BASE, openDashboard } from './browser.mjs';
import { adminSession, abilityClient } from '../e2e/lib.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const out = path.join( root, 'docs', 'guide', 'screenshots' );
mkdirSync( out, { recursive: true } );

async function must( promise, what ) {
	const result = await promise;
	if ( ! [ 200, 201 ].includes( result.status ) ) {
		throw new Error( `${ what } failed: ${ JSON.stringify( result.body ) }` );
	}
	return result.body;
}

/** Posts a form of the Pro screen as the administrator. */
async function proForm( admin, tab, action, fields ) {
	const html = await ( await fetch( `${ BASE }/wp-admin/admin.php?page=pressley-pro&tab=${ tab }`, { headers: { cookie: admin.jar.header() } } ) ).text();
	const form = html.split( `name="action" value="${ action }"` )[ 1 ];
	if ( ! form ) {
		throw new Error( `No form ${ action } on tab ${ tab }` );
	}
	const nonce = /name="_wpnonce" value="([0-9a-f]+)"/.exec( form )[ 1 ];
	await fetch( `${ BASE }/wp-admin/admin-post.php`, {
		method: 'POST',
		headers: { cookie: admin.jar.header(), 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams( { action, _wpnonce: nonce, ...fields } ).toString(),
		redirect: 'manual',
	} );
}

async function seed() {
	const admin = await adminSession();
	await must( admin.call( 'POST', '/pressley/v1/settings', { areas: { content: true }, require_approval: false, write_limit: 500, environment: '' } ), 'settings' );
	const connected = await must( admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } ), 'connect' );
	const assistant = abilityClient(
		{ username: connected.username, password: connected.password },
		{ 'x-pressley-client': 'Claude', 'x-pressley-requested-by': 'Anna', 'x-pressley-model': 'claude' }
	);

	await proForm( admin, 'dossier', 'pressley_pro_save_settings', { section: 'dossier', client_name: 'Restaurant El Roure', brand_name: '', report_locale: '' } );

	// The menu, kept as data and shown with [pressley_menu].
	const carta = await must( admin.call( 'POST', '/wp/v2/pages', { title: 'Our menu', status: 'publish', content: '<!-- wp:paragraph -->\n<p>Seasonal cooking from the Pyrenees.</p>\n<!-- /wp:paragraph -->' } ), 'menu page' );
	const menu = ( paella, removeDessert ) => ( {
		id: carta.id,
		add_shortcode: ! removeDessert,
		summary: removeDessert ? 'Winter menu' : 'Menu',
		sections: [
			{ title: 'Starters', items: [ { name: 'Escudella', price: '9 €' }, { name: 'Pa amb tomàquet with ham', price: '11 €' } ] },
			{ title: 'Mains', items: [ { name: 'Paella', price: paella }, { name: 'Trinxat with bacon', price: '14 €' }, { name: 'Grilled trout', price: '17 €' } ] },
			{ title: 'Desserts', items: removeDessert ? [ { name: 'Crema catalana', price: '6 €' } ] : [ { name: 'Crema catalana', price: '6 €' }, { name: 'Mel i mató', price: '6 €' } ] },
		],
	} );
	await must( assistant.run( 'pressley/menu-set', menu( '16 €', false ) ), 'menu' );

	// A restore point before the winter menu, then the new menu.
	await proForm( admin, 'points', 'pressley_pro_point_create', { name: 'Before the winter menu' } );
	await must( assistant.run( 'pressley/menu-set', menu( '18 €', true ) ), 'winter menu' );

	// Opening hours with a holiday closing, and a page that shows them.
	const today = new Date();
	const day = ( offset ) => new Date( today.getTime() + offset * 86400000 ).toISOString().slice( 0, 10 );
	const lunch = [ '13:00', '16:00' ];
	await must( assistant.run( 'pressley/hours-set', {
		weekly: { mon: [], tue: [ lunch ], wed: [ lunch ], thu: [ lunch ], fri: [ lunch, [ '20:00', '23:00' ] ], sat: [ lunch, [ '20:00', '23:00' ] ], sun: [ lunch ] },
		exceptions: [ { from: day( 18 ), to: day( 26 ), closed: true, note: 'Closed for the Christmas holidays' } ],
		summary: 'Christmas closing',
	} ), 'hours' );
	await must( admin.call( 'POST', '/wp/v2/pages', { title: 'Opening hours', status: 'publish', content: '[pressley_hours_notice]\n\n[pressley_open_now]\n\n[pressley_hours]' } ), 'hours page' );

	// A price change that waits for approval, for "approve for a date".
	const wine = await must( admin.call( 'POST', '/wp/v2/pages', { title: 'Wine list', status: 'publish', content: '<!-- wp:paragraph -->\n<p>House wine: 4 € a glass</p>\n<!-- /wp:paragraph -->' } ), 'wine page' );
	await must( admin.call( 'POST', '/pressley/v1/settings', { require_approval: true } ), 'approval on' );
	await must( assistant.run( 'pressley/content-update', { id: wine.id, replacements: [ { search: '4 €', replace: '4,50 €' } ], summary: 'House wine to 4,50 € from 1 January' } ), 'wine' );
	await must( admin.call( 'POST', '/pressley/v1/settings', { require_approval: false } ), 'approval off' );

	// A hub key, so the Hub tab shows its key (blurred).
	await proForm( admin, 'hub', 'pressley_pro_hub_key', { do: 'create' } );
	return { carta };
}

async function shotClip( page, name, selectorTop, height ) {
	await page.waitForTimeout( 250 );
	const top = await page.locator( selectorTop ).first().boundingBox();
	const body = await page.locator( '#wpbody-content' ).boundingBox();
	const full = await page.evaluate( () => document.body.scrollHeight );
	const y = Math.max( 0, top.y - 16 );
	await page.screenshot( {
		path: path.join( out, `${ name }.png` ),
		fullPage: true,
		clip: { x: body.x, y, width: body.width, height: Math.min( height, full - y ) },
	} );
	console.log( `  ✓ ${ name }.png` );
}

async function tab( page, key ) {
	await page.goto( `${ BASE }/wp-admin/admin.php?page=pressley-pro&tab=${ key }`, { waitUntil: 'networkidle' } );
	await page.evaluate( () => document.fonts.ready );
}

const carta = process.argv.includes( '--no-seed' ) ? { link: `${ BASE }/our-menu/` } : ( await seed() ).carta;
console.log( 'BeNexe Pressley Pro' );
const { browser, context, page } = await openDashboard( { width: 1280, height: 900 } );
try {
	await tab( page, 'dossier' );
	await shotClip( page, '30-pro-dossier', 'h1', 760 );

	// The client report opens in a new tab; show this month, when the changes were made.
	await page.fill( '#pressley-pro-month', new Date().toISOString().slice( 0, 7 ) );
	const [ report ] = await Promise.all( [ context.waitForEvent( 'page' ), page.click( 'input[value="Open the report"], button:has-text("Open the report")' ) ] );
	await report.waitForLoadState( 'networkidle' );
	await report.screenshot( { path: path.join( out, '31-pro-report.png' ), fullPage: false } );
	console.log( '  ✓ 31-pro-report.png' );
	await report.close();

	await tab( page, 'policy' );
	await shotClip( page, '32-pro-policy', '.nav-tab-wrapper', 980 );

	await tab( page, 'bridge' );
	await shotClip( page, '33-pro-other-plugins', '.nav-tab-wrapper', 360 );

	await tab( page, 'jobs' );
	await shotClip( page, '34-pro-menu-hours', '.nav-tab-wrapper', 480 );

	await tab( page, 'points' );
	await shotClip( page, '36-pro-restore-points', '.nav-tab-wrapper', 470 );

	await tab( page, 'hub' );
	await page.evaluate( () => document.querySelectorAll( 'code, input[readonly], .pressley-pro-key' ).forEach( ( el ) => { if ( /phub_/.test( el.textContent + ( el.value || '' ) ) ) el.style.filter = 'blur(5px)'; } ) );
	await shotClip( page, '37-pro-hub', '.nav-tab-wrapper', 620 );

	// What visitors see.
	const visitor = await browser.newPage( { viewport: { width: 1100, height: 900 }, deviceScaleFactor: 2 } );
	await visitor.goto( carta.link, { waitUntil: 'networkidle' } );
	await visitor.screenshot( { path: path.join( out, '35-pro-menu-page.png' ), fullPage: false } );
	console.log( '  ✓ 35-pro-menu-page.png' );
	await visitor.goto( `${ BASE }/opening-hours/`, { waitUntil: 'networkidle' } );
	await visitor.screenshot( { path: path.join( out, '38-pro-hours-page.png' ), fullPage: false } );
	console.log( '  ✓ 38-pro-hours-page.png' );
} finally {
	await browser.close();
}
console.log( `Screenshots written to ${ path.relative( root, out ) }` );
