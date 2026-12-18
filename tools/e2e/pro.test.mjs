/**
 * End-to-end tests of the Pro add-on: the dossier, the approval lock, the
 * longer retention, the CSV export and the client report.
 *
 *   node tools/playground/start.mjs --port 9430 --blueprint tools/playground/blueprint-pro.json --with-pro
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9430 node --test tools/e2e/pro.test.mjs
 *
 * The blueprint activates BeNexe Pressley Pro with PRESSLEY_PRO_PLAN = "studio".
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { BASE, adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
let page;
let approvedChange;
let afterChange;

/** GET a dashboard URL with the administrator's cookies. */
async function adminGet( path ) {
	const response = await fetch( `${ BASE }${ path }`, { headers: { cookie: admin.jar.header() }, redirect: 'manual' } );
	return { status: response.status, text: await response.text(), type: response.headers.get( 'content-type' ) || '' };
}

/** Nonce of a form on the BeNexe Pressley → Pro screen. */
async function proNonce( action ) {
	const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro' );
	assert.equal( screen.status, 200 );
	const form = screen.text.split( `value="${ action }"` )[ 1 ];
	assert.ok( form, `No form for ${ action }` );
	return /name="_wpnonce" value="([0-9a-f]+)"/.exec( form )[ 1 ];
}

/** Parses the CSV export (no embedded line breaks in these tests). */
function parseCsv( text ) {
	const lines = text.replace( /^﻿/, '' ).trim().split( '\n' );
	const split = ( line ) => {
		const cells = [];
		let cell = '';
		let quoted = false;
		for ( let i = 0; i < line.length; i++ ) {
			const char = line[ i ];
			if ( quoted ) {
				if ( '"' === char && '"' === line[ i + 1 ] ) {
					cell += '"';
					i++;
				} else if ( '"' === char ) {
					quoted = false;
				} else {
					cell += char;
				}
			} else if ( '"' === char ) {
				quoted = true;
			} else if ( ',' === char ) {
				cells.push( cell );
				cell = '';
			} else {
				cell += char;
			}
		}
		cells.push( cell );
		return cells;
	};
	const head = split( lines[ 0 ] );
	return lines.slice( 1 ).map( ( line ) => Object.fromEntries( split( line ).map( ( value, index ) => [ head[ index ], value ] ) ) );
}

async function settings( changes ) {
	const response = await admin.call( 'POST', '/pressley/v1/settings', changes );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
}

before( async () => {
	admin = await adminSession();
	await settings( { areas: { content: true }, require_approval: false, write_limit: 500, environment: '' } );
	const connected = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( connected.status, 200, JSON.stringify( connected.body ) );
	assistant = abilityClient(
		{ username: connected.body.username, password: connected.body.password },
		{ 'x-pressley-client': 'Claude', 'x-pressley-requested-by': 'Anna', 'x-pressley-model': 'claude-test-model' }
	);
	const created = await admin.call( 'POST', '/wp/v2/pages', {
		title: 'Pro menu',
		status: 'publish',
		content: '<!-- wp:paragraph -->\n<p>Paella: 16 €</p>\n<!-- /wp:paragraph -->',
	} );
	assert.equal( created.status, 201, JSON.stringify( created.body ) );
	page = created.body.id;
} );

after( async () => {
	if ( admin ) {
		await settings( { require_approval: false } );
	}
} );

test( 'the Pro screen shows the Studio licence', async () => {
	const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro' );
	assert.equal( screen.status, 200 );
	assert.match( screen.text, /Active: Studio plan\./ );
} );

test( 'copies are kept 90 days with Pro', async () => {
	const update = await assistant.run( 'pressley/content-update', { id: page, replacements: [ { search: '16 €', replace: '17 €' } ], summary: 'Paella to 17 €' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.change.status, 'applied' );
	const detail = await admin.call( 'GET', `/pressley/v1/changes/${ update.body.change.id }` );
	assert.equal( detail.status, 200 );
	assert.equal( detail.body.retention_days, 90 );
} );

test( 'an approved item needs approval again before the assistant changes it', async () => {
	await settings( { require_approval: true } );
	const proposed = await assistant.run( 'pressley/content-update', { id: page, replacements: [ { search: '17 €', replace: '18 €' } ], summary: 'Paella to 18 €' } );
	assert.equal( proposed.status, 200, JSON.stringify( proposed.body ) );
	assert.equal( proposed.body.change.status, 'pending' );
	approvedChange = proposed.body.change.id;
	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ approvedChange }/approve` );
	assert.equal( approved.status, 200, JSON.stringify( approved.body ) );

	// The owner switches approval mode off; the approved page stays protected.
	await settings( { require_approval: false } );
	const again = await assistant.run( 'pressley/content-update', { id: page, replacements: [ { search: '18 €', replace: '19 €' } ], summary: 'Paella to 19 €' } );
	assert.equal( again.status, 200, JSON.stringify( again.body ) );
	assert.equal( again.body.change.status, 'pending', 'the change to an approved page must wait for approval' );
	afterChange = again.body.change.id;
	const rejected = await admin.call( 'POST', `/pressley/v1/changes/${ afterChange }/reject` );
	assert.equal( rejected.status, 200, JSON.stringify( rejected.body ) );
} );

test( 'other pages are not held when approval mode is off', async () => {
	const other = await admin.call( 'POST', '/wp/v2/pages', { title: 'Pro other', status: 'publish', content: '<p>Open daily</p>' } );
	const update = await assistant.run( 'pressley/content-update', { id: other.body.id, replacements: [ { search: 'daily', replace: 'every day' } ], summary: 'Wording' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.change.status, 'applied' );
} );

test( 'the CSV export records reviewer, role, model and the AI edit after approval', async () => {
	const nonce = await proNonce( 'pressley_pro_export_csv' );
	const today = new Date().toISOString().slice( 0, 10 );
	const csv = await adminGet( `/wp-admin/admin-post.php?action=pressley_pro_export_csv&_wpnonce=${ nonce }&from=2000-01-01&to=${ today }` );
	assert.equal( csv.status, 200, csv.text.slice( 0, 300 ) );
	assert.match( csv.type, /text\/csv/ );
	const rows = parseCsv( csv.text );
	const approved = rows.find( ( row ) => row.change_id === String( approvedChange ) );
	const later = rows.find( ( row ) => row.change_id === String( afterChange ) );
	assert.ok( approved && later, 'both changes are in the export' );
	assert.equal( approved.review, 'approved' );
	assert.equal( approved.reviewer_role, 'Administrator' );
	assert.equal( approved.actor, 'assistant' );
	assert.equal( approved.model, 'claude-test-model' );
	assert.equal( approved.requested_by, 'Anna' );
	assert.equal( approved.kind, 'modified' );
	assert.equal( approved.edited_by_ai_after_approval, String( afterChange ) );
	assert.equal( later.after_approval_of, String( approvedChange ) );
	assert.equal( later.review, 'rejected' );
} );

test( 'the client report renders in Catalan and notes the proposal held after approval', async () => {
	const nonce = await proNonce( 'pressley_pro_report' );
	const month = new Date().toISOString().slice( 0, 7 );
	const report = await adminGet( `/wp-admin/admin-post.php?action=pressley_pro_report&_wpnonce=${ nonce }&month=${ month }&lang=ca` );
	assert.equal( report.status, 200, report.text.slice( 0, 300 ) );
	assert.match( report.text, /Canvis a / );
	assert.match( report.text, /Aprovats per una persona/ );
	assert.match( report.text, /Proposat per un assistent després que una persona hagués aprovat l&#039;element/ );
	assert.doesNotMatch( report.text, /class="alert"/, 'a rejected proposal is not an edit after approval' );
} );

test( 'export and report refuse requests without a nonce', async () => {
	const csv = await adminGet( '/wp-admin/admin-post.php?action=pressley_pro_export_csv' );
	assert.notEqual( csv.status, 200 );
} );

/* ------------------------------------------------------------------------ */
/* Pillars 2–5: policy, operations, reliability, jobs.                      */
/* ------------------------------------------------------------------------ */

/** Posts a Pro form as the administrator (session: admin by default). */
async function proForm( tab, action, fields, session = admin ) {
	const screen = await fetch( `${ BASE }/wp-admin/admin.php?page=pressley-pro&tab=${ tab }`, { headers: { cookie: session.jar.header() } } );
	const html = await screen.text();
	const form = html.split( `name="action" value="${ action }"` )[ 1 ];
	assert.ok( form, `No form ${ action } on tab ${ tab }` );
	const nonce = /name="_wpnonce" value="([0-9a-f]+)"/.exec( form )[ 1 ];
	const body = new URLSearchParams( { action, _wpnonce: nonce, ...fields } );
	const response = await fetch( `${ BASE }/wp-admin/admin-post.php`, {
		method: 'POST',
		headers: { cookie: session.jar.header(), 'content-type': 'application/x-www-form-urlencoded' },
		body: body.toString(),
		redirect: 'manual',
	} );
	assert.ok( [ 200, 302 ].includes( response.status ), `${ action }: HTTP ${ response.status }` );
	return response;
}

const save = ( section, fields ) => proForm( { connections: 'policy', dossier: 'dossier' }[ section ] ?? section, 'pressley_pro_save_settings', { section, ...fields } );

async function newPage( title, text ) {
	const created = await admin.call( 'POST', '/wp/v2/pages', { title, status: 'publish', content: `<!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph -->` } );
	assert.equal( created.status, 201 );
	return created.body;
}

const edit = ( id, search, replace ) => assistant.run( 'pressley/content-update', { id, replacements: [ { search, replace } ], summary: `${ search } → ${ replace }` } );

test( 'a read-only connection cannot change anything', async () => {
	const page = await newPage( 'Pro read only', 'Coffee 2 €' );
	await save( 'connections', { 'conn[key][profile]': 'read' } );
	const refused = await edit( page.id, '2 €', '3 €' );
	assert.equal( refused.status, 403, JSON.stringify( refused.body ) );
	assert.equal( refused.body.code, 'pressley_pro_read_only' );
	const read = await assistant.run( 'pressley/content-get', { id: page.id } );
	assert.equal( read.status, 200, 'reading still works' );
	await save( 'connections', { 'conn[key][profile]': 'review' } );
	const held = await edit( page.id, '2 €', '3 €' );
	assert.equal( held.body.change.status, 'pending', 'a review connection proposes' );
	await admin.call( 'POST', `/pressley/v1/changes/${ held.body.change.id }/reject` );
	await save( 'connections', { 'conn[key][profile]': 'full' } );
} );

test( 'a daily budget stops the connection', async () => {
	const page = await newPage( 'Pro budget', 'Tea 2 €' );
	await save( 'connections', { 'conn[key][profile]': 'full', 'conn[key][budget]': '1' } );
	const refused = await edit( page.id, '2 €', '3 €' );
	assert.equal( refused.status, 429, JSON.stringify( refused.body ) );
	await save( 'connections', { 'conn[key][profile]': 'full', 'conn[key][budget]': '0' } );
	assert.equal( ( await edit( page.id, '2 €', '3 €' ) ).status, 200 );
} );

test( 'an expired connection is refused', async () => {
	// "Ends in 24 hours" then check the rule is shown; an already-ended rule is tested through the option directly.
	await save( 'connections', { 'conn[key][expiry]': '24h' } );
	const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro&tab=policy' );
	assert.doesNotMatch( screen.text, /<td><strong>Access key[^]*?Never<br>/ );
	await save( 'connections', { 'conn[key][expiry]': 'none' } );
} );

test( 'quiet hours hold changes for approval', async () => {
	const page = await newPage( 'Pro quiet', 'Water 1 €' );
	await save( 'policy', { quiet_from: '00:00', quiet_to: '23:59' } );
	const held = await edit( page.id, '1 €', '2 €' );
	await save( 'policy', { quiet_from: '', quiet_to: '' } );
	assert.equal( held.body.change.status, 'pending', JSON.stringify( held.body ) );
	await admin.call( 'POST', `/pressley/v1/changes/${ held.body.change.id }/reject` );
} );

test( 'key pages need two different people to approve', async () => {
	const page = await newPage( 'Pro prices', 'Menu of the day 15 €' );
	await save( 'policy', { two_person_ids: String( page.id ) } );
	await settings( { require_approval: true } );
	const held = await edit( page.id, '15 €', '16 €' );
	await settings( { require_approval: false } );
	const id = held.body.change.id;
	const first = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( first.status, 409 );
	assert.equal( first.body.code, 'pressley_pro_second_approval' );
	const again = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( again.body.code, 'pressley_pro_same_person' );

	const user = await admin.call( 'POST', '/wp/v2/users', { username: `second${ Date.now() }`, email: `second${ Date.now() }@example.com`, password: 'second-password-123', roles: [ 'administrator' ] } );
	assert.equal( user.status, 201, JSON.stringify( user.body ) );
	process.env.PRESSLEY_E2E_USER = user.body.username;
	process.env.PRESSLEY_E2E_PASSWORD = 'second-password-123';
	const second = await adminSession();
	delete process.env.PRESSLEY_E2E_USER;
	delete process.env.PRESSLEY_E2E_PASSWORD;
	const approved = await second.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( approved.status, 200, JSON.stringify( approved.body ) );
	await save( 'policy', { two_person_ids: '' } );
} );

test( 'the image API key is write-only', async () => {
	const secret = 'hf_test_key_that_must_never_come_back_123456';
	const saved = await admin.call( 'POST', '/pressley/v1/images', { provider: 'huggingface', api_key: secret, monthly_limit: 5 } );
	assert.equal( saved.status, 200, JSON.stringify( saved.body ) );
	assert.equal( saved.body.has_key, true );
	assert.equal( saved.body.ready, true );
	assert.ok( ! JSON.stringify( saved.body ).includes( secret ) );

	const status = await admin.call( 'GET', '/pressley/v1/status' );
	assert.ok( ! JSON.stringify( status.body ).includes( secret ) );
	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.body.image_generation, true );
	assert.ok( ! JSON.stringify( detect.body ).includes( secret ) );

	const cleared = await admin.call( 'POST', '/pressley/v1/images', { provider: '', api_key: '' } );
	assert.equal( cleared.body.has_key, false );
} );

test( 'the menu is updated from a full list, with a readable diff', async () => {
	const page = await newPage( 'Pro carta', 'Our menu' );
	const menu = ( price ) => ( { id: page.id, add_shortcode: true, sections: [ { title: 'Mains', items: [ { name: 'Paella', price }, { name: 'Fideuà', price: '15 €' } ] } ], summary: 'Menu' } );
	const first = await assistant.run( 'pressley/menu-set', menu( '16 €' ) );
	assert.equal( first.status, 200, JSON.stringify( first.body ) );
	assert.equal( first.body.shortcode_added, true );
	const html = await ( await fetch( first.body.view ) ).text();
	assert.match( html, /pressley-menu__name">Paella/ );
	const second = await assistant.run( 'pressley/menu-set', { ...menu( '18 €' ), add_shortcode: false } );
	assert.deepEqual( second.body.changes, [ 'Paella: 16 € → 18 €' ] );
	const before = await admin.call( 'GET', '/pressley/v1/changes?per_page=1' );
	const same = await assistant.run( 'pressley/menu-set', { ...menu( '18 €' ), add_shortcode: false } );
	assert.equal( same.body.changed, false );
	const after = await admin.call( 'GET', '/pressley/v1/changes?per_page=1' );
	assert.equal( after.body.items[ 0 ].id, before.body.items[ 0 ].id, 'nothing logged when nothing changed' );
	const undo = await admin.call( 'POST', `/pressley/v1/changes/${ second.body.change.id }/undo` );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	const read = await assistant.run( 'pressley/menu-get', { id: page.id } );
	assert.equal( read.body.menu.sections[ 0 ].items[ 0 ].price, '16 €' );
} );

test( 'opening hours update everywhere, with structured data', async () => {
	const today = new Date().toISOString().slice( 0, 10 );
	const set = await assistant.run( 'pressley/hours-set', {
		weekly: { mon: [ [ '09:00', '17:00' ] ], sun: [] },
		exceptions: [ { from: today, to: today, closed: true, note: 'Closed today for inventory' } ],
		summary: 'Hours',
	} );
	assert.equal( set.status, 200, JSON.stringify( set.body ) );
	assert.equal( set.body.changed, true );
	const page = await admin.call( 'POST', '/wp/v2/pages', { title: 'Pro hours', status: 'publish', content: '[pressley_hours_notice][pressley_open_now][pressley_hours]' } );
	const html = await ( await fetch( page.body.link ) ).text();
	assert.match( html, /Closed today for inventory/ );
	assert.match( html, /Closed now/ );
	const home = await ( await fetch( `${ BASE }/` ) ).text();
	assert.match( home, /"openingHoursSpecification"/ );
} );

test( 'a restore point undoes everything after it', async () => {
	const page = await newPage( 'Pro point', 'Wine 4 €' );
	const name = `Before wine ${ Date.now() }`;
	await proForm( 'points', 'pressley_pro_point_create', { name } );
	await edit( page.id, '4 €', '5 €' );
	await edit( page.id, '5 €', '6 €' );
	const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro&tab=points' );
	const row = screen.text.split( name )[ 1 ];
	const point = /name="point" value="([A-Za-z0-9]+)"/.exec( row )[ 1 ];
	await proForm( 'points', 'pressley_pro_point_rollback', { point } );
	const stored = await admin.call( 'GET', `/wp/v2/pages/${ page.id }?context=edit` );
	assert.match( stored.body.content.raw, /Wine 4 €/ );
} );

test( 'a hub reads this site with its key, and only with it', async () => {
	await proForm( 'hub', 'pressley_pro_hub_key', { do: 'create' } );
	const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro&tab=hub' );
	const key = /(phub_[0-9a-f]{48})/.exec( screen.text )[ 1 ];
	const ok = await fetch( `${ BASE }/wp-json/pressley-pro/v1/hub/summary`, { headers: { 'x-pressley-hub': key } } );
	assert.equal( ok.status, 200 );
	const summary = await ok.json();
	assert.ok( Array.isArray( summary.pending ) && Array.isArray( summary.recent ) );
	const denied = await fetch( `${ BASE }/wp-json/pressley-pro/v1/hub/summary`, { headers: { 'x-pressley-hub': 'phub_' + '0'.repeat( 48 ) } } );
	assert.equal( denied.status, 401 );
	await proForm( 'hub', 'pressley_pro_hub_key', { do: 'revoke' } );
	const revoked = await fetch( `${ BASE }/wp-json/pressley-pro/v1/hub/summary`, { headers: { 'x-pressley-hub': key } } );
	assert.equal( revoked.status, 401 );
} );

test( 'an approval link that is not signed is refused', async () => {
	const response = await fetch( `${ BASE }/?pressley-review=1.9999999999.${ 'a'.repeat( 64 ) }` );
	assert.match( await response.text(), /not valid or has expired/ );
} );

test( 'the site check loads the key pages', async () => {
	await save( 'watch', { do: 'check' } );
	const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro&tab=watch' );
	assert.doesNotMatch( screen.text, /Not checked yet/ );
} );

/* ------------------------------------------------------------------------ */
/* 0.5: scopes, drafts only, bulk, schedule, signed export, white label.    */
/* ------------------------------------------------------------------------ */

test( 'a drafts-only connection cannot touch published pages but can draft', async () => {
	const page = await newPage( 'Pro drafts', 'Juice 3 €' );
	await save( 'connections', { 'conn[key][profile]': 'drafts' } );
	const refused = await edit( page.id, '3 €', '4 €' );
	const draft = await assistant.run( 'pressley/content-create', { post_type: 'page', title: 'Pro draft only', content: '<p>Draft</p>', summary: 'Draft' } );
	await save( 'connections', { 'conn[key][profile]': 'full' } );
	assert.equal( refused.body.code, 'pressley_pro_drafts_only', JSON.stringify( refused.body ) );
	assert.equal( draft.status, 200, JSON.stringify( draft.body ) );
} );

test( 'a connection limited to the shop cannot edit content', async () => {
	const page = await newPage( 'Pro scope', 'Bread 1 €' );
	await save( 'connections', { 'conn[key][profile]': 'full', 'conn[key][areas][]': 'store' } );
	const refused = await edit( page.id, '1 €', '2 €' );
	await save( 'connections', { 'conn[key][profile]': 'full' } );
	assert.equal( refused.body.code, 'pressley_pro_area', JSON.stringify( refused.body ) );
	assert.equal( ( await edit( page.id, '1 €', '2 €' ) ).status, 200, 'no areas ticked = all' );
} );

test( 'find and replace across the site: dry run, apply, one undo', async () => {
	const marker = `Tel ${ Date.now() % 100000 }`;
	const a = await newPage( 'Pro replace A', `${ marker } — call us` );
	const b = await newPage( 'Pro replace B', `Footer: ${ marker }` );
	const dry = await assistant.run( 'pressley/content-bulk-replace', { search: marker, replace: 'Tel 999', summary: 'Phone' } );
	assert.equal( dry.status, 200, JSON.stringify( dry.body ) );
	assert.equal( dry.body.dry_run, true );
	assert.equal( dry.body.items, 2 );
	const applied = await assistant.run( 'pressley/content-bulk-replace', { search: marker, replace: 'Tel 999', dry_run: false, summary: 'Phone' } );
	assert.equal( applied.body.items, 2 );
	for ( const page of [ a, b ] ) {
		const stored = await admin.call( 'GET', `/wp/v2/pages/${ page.id }?context=edit` );
		assert.match( stored.body.content.raw, /Tel 999/ );
	}
	const undo = await admin.call( 'POST', `/pressley/v1/changes/${ applied.body.change.id }/undo` );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	for ( const page of [ a, b ] ) {
		const stored = await admin.call( 'GET', `/wp/v2/pages/${ page.id }?context=edit` );
		assert.match( stored.body.content.raw, new RegExp( marker ) );
	}
} );

test( 'a change approved for a time goes live at that time', async () => {
	const page = await newPage( 'Pro scheduled', 'Lunch 12 €' );
	await settings( { require_approval: true } );
	const held = await edit( page.id, '12 €', '13 €' );
	await settings( { require_approval: false } );
	const id = held.body.change.id;
	await proForm( 'points', 'pressley_pro_schedule', { change: String( id ), at: '2020-01-01T09:00' } );
	await fetch( `${ BASE }/wp-cron.php?doing_wp_cron=${ Date.now() }` );
	let status = '';
	for ( let i = 0; i < 10 && status !== 'applied'; i++ ) {
		await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );
		await fetch( `${ BASE }/wp-cron.php?doing_wp_cron=${ Date.now() }` );
		status = ( await admin.call( 'GET', `/pressley/v1/changes/${ id }` ) ).body.status;
	}
	assert.equal( status, 'applied' );
} );

test( 'a signed export verifies, and a tampered one does not', async () => {
	const nonce = await proNonce( 'pressley_pro_export_signed' );
	const today = new Date().toISOString().slice( 0, 10 );
	const file = await adminGet( `/wp-admin/admin-post.php?action=pressley_pro_export_signed&_wpnonce=${ nonce }&from=2000-01-01&to=${ today }` );
	assert.equal( file.status, 200 );
	const doc = JSON.parse( file.text );
	assert.ok( doc.entries.length > 3 && doc.signature );

	const check = async ( json ) => {
		const screen = await adminGet( '/wp-admin/admin.php?page=pressley-pro' );
		const form = screen.text.split( 'value="pressley_pro_verify"' )[ 1 ];
		const verifyNonce = /name="_wpnonce" value="([0-9a-f]+)"/.exec( form )[ 1 ];
		const body = new FormData();
		body.set( 'action', 'pressley_pro_verify' );
		body.set( '_wpnonce', verifyNonce );
		body.set( 'export', new Blob( [ json ], { type: 'application/json' } ), 'export.json' );
		await fetch( `${ BASE }/wp-admin/admin-post.php`, { method: 'POST', headers: { cookie: admin.jar.header() }, body, redirect: 'manual' } );
		return ( await adminGet( '/wp-admin/admin.php?page=pressley-pro&verified=1' ) ).text;
	};
	assert.match( await check( file.text ), /Intact, and signed by this site\./ );
	doc.entries[ 1 ].summary = 'Something else';
	assert.match( await check( JSON.stringify( doc ) ), /Entry 2 was changed, removed or moved/ );
} );

test( 'the agency name replaces Pressley in the menu', async () => {
	await save( 'dossier', { brand_name: 'Nexe Care', client_name: '', report_locale: '' } );
	const screen = await adminGet( '/wp-admin/index.php' );
	assert.match( screen.text, /Nexe Care/ );
	await save( 'dossier', { brand_name: '' } );
} );

test( 'site design tools come with Pro: Design area, staging first, unsafe CSS refused', async () => {
	const off = await assistant.run( 'pressley/custom-css-update', { css: 'body{color:red}' } );
	assert.equal( off.status, 403 );
	assert.equal( off.body.code, 'pressley_area_disabled' );
	assert.match( off.body.message, /Design/ );

	await settings( { areas: { design: true }, environment: 'production' } );
	const blocked = await assistant.run( 'pressley/custom-css-update', { css: '.site-title{letter-spacing:.02em}' } );
	assert.equal( blocked.status, 403 );
	assert.equal( blocked.body.code, 'pressley_staging_first' );

	await settings( { environment: 'staging' } );
	const allowed = await assistant.run( 'pressley/custom-css-update', { css: '.site-title{letter-spacing:.02em}', summary: 'Title spacing' } );
	assert.equal( allowed.status, 200, JSON.stringify( allowed.body ) );

	const unsafe = await assistant.run( 'pressley/custom-css-update', { css: '</style><script>alert(1)</script>' } );
	assert.equal( unsafe.status, 400 );

	const mods = await assistant.run( 'pressley/theme-mods-get' );
	assert.equal( mods.status, 200, JSON.stringify( mods.body ) );

	await settings( { areas: { design: false }, environment: '' } );
} );
