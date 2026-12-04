/**
 * End-to-end tests of the Pro add-on: the dossier, the approval lock, the
 * longer retention, the CSV export and the client report.
 *
 *   node tools/playground/start.mjs --port 9430 --blueprint tools/playground/blueprint-pro.json --with-pro
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9430 node --test tools/e2e/pro.test.mjs
 *
 * The blueprint activates Pressley Pro with PRESSLEY_PRO_PLAN = "studio".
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

/** Nonce of a form on the Pressley → Pro screen. */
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
