/**
 * End-to-end tests of approval mode ("Review changes before they go live").
 *
 *   node tools/playground/start.mjs --port 9421
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9421 node --test tools/e2e/approval.test.mjs
 *
 * Independent of plugin.test.mjs: it connects its own assistant and creates
 * the pages it needs. It leaves approval mode switched off when it ends.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { BASE, adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
let creds;
let seededLocks = [];
const pages = {};

/** Creates a published page as the administrator. */
async function createPage( title, text ) {
	const response = await admin.call( 'POST', '/wp/v2/pages', {
		title,
		status: 'publish',
		content: `<!-- wp:paragraph -->\n<p>${ text }</p>\n<!-- /wp:paragraph -->`,
	} );
	assert.equal( response.status, 201, JSON.stringify( response.body ) );
	return response.body.id;
}

/** A page as stored, read as the administrator. */
async function storedPage( id ) {
	const response = await admin.call( 'GET', `/wp/v2/pages/${ id }?context=edit` );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	return { status: response.body.status, title: response.body.title.raw, content: response.body.content.raw };
}

/** Saves Permissions settings as the administrator. */
async function settings( changes ) {
	const response = await admin.call( 'POST', '/pressley/v1/settings', changes );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	return response.body;
}

/** Proposes a text replacement on a page and returns the change ID. */
async function propose( id, search, replace, summary ) {
	const response = await assistant.run( 'pressley/content-update', { id, replacements: [ { search, replace } ], summary } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.change.status, 'pending' );
	return response.body.change.id;
}

before( async () => {
	admin = await adminSession();
	const saved = await settings( {
		areas: { content: true, design: false, store: false, system: false },
		allow_structural_on_live: false,
		environment: '',
		write_limit: 500,
		require_approval: false,
	} );
	seededLocks = saved.settings.locked_posts;

	const connected = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( connected.status, 200, JSON.stringify( connected.body ) );
	creds = { username: connected.body.username, password: connected.body.password };
	assistant = abilityClient( creds, { 'x-pressley-client': 'Claude Desktop', 'x-pressley-requested-by': 'Anna' } );

	pages.specials = await createPage( 'Approval specials', 'Daily special: 12 €' );
	pages.hours = await createPage( 'Approval hours', 'Open from 9 to 17 h.' );
	pages.terrace = await createPage( 'Approval terrace', 'The terrace opens in May.' );
	pages.wine = await createPage( 'Approval wine list', 'House wine: 4 € a glass.' );
} );

after( async () => {
	if ( ! admin ) {
		return;
	}
	await settings( { require_approval: false, locked_posts: seededLocks, areas: { content: true } } );
	const left = await admin.call( 'GET', '/pressley/v1/changes?status=pending' );
	for ( const item of left.body?.items || [] ) {
		await admin.call( 'POST', `/pressley/v1/changes/${ item.id }/reject` );
	}
} );

test( 'the owner switches approval mode on', async () => {
	const saved = await settings( { require_approval: true } );
	assert.equal( saved.settings.require_approval, true );
	assert.equal( typeof saved.stats.pending, 'number' );
} );

let approvedChange;

test( 'an update by the assistant waits for approval and the live page is unchanged', async () => {
	const response = await assistant.run( 'pressley/content-update', {
		id: pages.specials,
		replacements: [ { search: 'Daily special: 12 €', replace: 'Daily special: 13 €' } ],
		summary: 'Daily special price updated',
	} );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.pending_approval, true );
	assert.equal( response.body.change.status, 'pending' );
	assert.equal( response.body.change.live, false );
	assert.equal( response.body.change.undoable, false );
	assert.match( response.body.change.note, /NOT LIVE YET/ );
	approvedChange = response.body.change.id;

	const live = await storedPage( pages.specials );
	assert.match( live.content, /Daily special: 12 €/ );
	assert.doesNotMatch( live.content, /13 €/ );
	const seen = await assistant.run( 'pressley/content-get', { id: pages.specials } );
	assert.match( seen.body.content, /Daily special: 12 €/ );

	const detail = await admin.call( 'GET', `/pressley/v1/changes/${ approvedChange }` );
	assert.equal( detail.status, 200 );
	assert.equal( detail.body.status, 'pending' );
	assert.equal( detail.body.live, false );
	assert.equal( detail.body.summary, 'Daily special price updated' );
	assert.equal( detail.body.before, 'Daily special: 12 €' );
	assert.equal( detail.body.after, 'Daily special: 13 €' );
	assert.equal( detail.body.approve.possible, true, JSON.stringify( detail.body.approve ) );
	assert.equal( detail.body.undo.possible, false );
} );

test( 'approving puts the proposed version live', async () => {
	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ approvedChange }/approve` );
	assert.equal( approved.status, 200, JSON.stringify( approved.body ) );
	assert.equal( approved.body.status, 'applied' );
	assert.equal( approved.body.approval.state, 'approved' );
	assert.equal( approved.body.approval.decided_by, 'Anna' );
	assert.equal( approved.body.undo.possible, true, 'an approved change can be undone like any other' );

	const live = await storedPage( pages.specials );
	assert.match( live.content, /Daily special: 13 €/ );

	const again = await admin.call( 'POST', `/pressley/v1/changes/${ approvedChange }/approve` );
	assert.equal( again.status, 409 );
	assert.equal( again.body.code, 'pressley_not_pending' );
} );

test( 'rejecting keeps the earlier version and the row stays in the log', async () => {
	const id = await propose( pages.hours, 'Open from 9 to 17 h.', 'Open from 8 to 18 h.', 'Opening hours extended' );
	const rejected = await admin.call( 'POST', `/pressley/v1/changes/${ id }/reject` );
	assert.equal( rejected.status, 200, JSON.stringify( rejected.body ) );
	assert.equal( rejected.body.status, 'rejected' );
	assert.equal( rejected.body.approval.state, 'rejected' );

	const live = await storedPage( pages.hours );
	assert.match( live.content, /Open from 9 to 17 h\./ );

	const log = await admin.call( 'GET', '/pressley/v1/changes?status=rejected' );
	assert.ok( log.body.items.some( ( item ) => item.id === id && item.after === 'Open from 8 to 18 h.' ) );

	const late = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( late.status, 409 );
	const undo = await admin.call( 'POST', `/pressley/v1/changes/${ id }/undo` );
	assert.equal( undo.status, 409 );
	assert.equal( undo.body.code, 'pressley_cannot_undo' );
	const redo = await admin.call( 'POST', `/pressley/v1/changes/${ id }/redo` );
	assert.equal( redo.status, 409 );
} );

test( 'a second write to a page with a change waiting is refused', async () => {
	const first = await propose( pages.hours, 'Open from 9 to 17 h.', 'Open from 10 to 17 h.', 'Opening later' );

	const second = await assistant.run( 'pressley/content-update', { id: pages.hours, title: 'Opening times' } );
	assert.equal( second.status, 409, JSON.stringify( second.body ) );
	assert.equal( second.body.code, 'pressley_pending_approval' );
	assert.match( second.body.message, /waiting for the site owner’s approval/ );
	assert.match( second.body.message, new RegExp( `#${ first }` ) );

	const binned = await assistant.run( 'pressley/content-trash', { id: pages.hours } );
	assert.equal( binned.status, 409 );

	const live = await storedPage( pages.hours );
	assert.equal( live.title, 'Approval hours' );
	assert.equal( live.status, 'publish' );

	// Another page is not affected.
	await propose( pages.wine, 'House wine: 4 € a glass.', 'House wine: 4.50 € a glass.', 'Wine price updated' );
} );

test( 'the owner editing a page after the proposal blocks approving it', async () => {
	const id = await propose( pages.terrace, 'The terrace opens in May.', 'The terrace opens in April.', 'Terrace opening' );
	const edited = await admin.call( 'POST', `/wp/v2/pages/${ pages.terrace }`, {
		content: '<!-- wp:paragraph -->\n<p>The terrace opens in May. Book ahead.</p>\n<!-- /wp:paragraph -->',
	} );
	assert.equal( edited.status, 200, JSON.stringify( edited.body ) );

	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( approved.status, 409, JSON.stringify( approved.body ) );
	assert.equal( approved.body.code, 'pressley_approval_conflict' );
	const live = await storedPage( pages.terrace );
	assert.match( live.content, /Book ahead/ );

	const rejected = await admin.call( 'POST', `/pressley/v1/changes/${ id }/reject` );
	assert.equal( rejected.status, 200 );
} );

test( 'a page created by the assistant waits as a draft until approved', async () => {
	const created = await assistant.run( 'pressley/content-create', {
		title: 'Approval Easter menu',
		content: '<!-- wp:paragraph -->\n<p>Five courses, 55 €.</p>\n<!-- /wp:paragraph -->',
		status: 'publish',
		summary: 'Easter menu page added',
	} );
	assert.equal( created.status, 200, JSON.stringify( created.body ) );
	assert.equal( created.body.change.status, 'pending' );
	const id = created.body.id;

	let stored = await storedPage( id );
	assert.equal( stored.status, 'draft', 'not public before approval' );
	const anonymous = await fetch( `${ BASE }/wp-json/wp/v2/pages/${ id }` );
	assert.ok( anonymous.status === 401 || anonymous.status === 404, `visitors must not see it (got ${ anonymous.status })` );

	// The assistant cannot keep editing the draft while it waits.
	const edit = await assistant.run( 'pressley/content-update', { id, title: 'Approval Easter menu 2' } );
	assert.equal( edit.status, 409 );
	assert.equal( edit.body.code, 'pressley_pending_approval' );

	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ created.body.change.id }/approve` );
	assert.equal( approved.status, 200, JSON.stringify( approved.body ) );
	stored = await storedPage( id );
	assert.equal( stored.status, 'publish', 'approval publishes it with the status that was asked for' );
	assert.match( stored.content, /Five courses, 55 €/ );
	assert.equal( stored.title, 'Approval Easter menu' );
	const visible = await fetch( `${ BASE }/wp-json/wp/v2/pages/${ id }` );
	assert.equal( visible.status, 200 );
} );

test( 'rejecting a created page removes it', async () => {
	const created = await assistant.run( 'pressley/content-create', { title: 'Approval rejected page', status: 'publish' } );
	assert.equal( created.status, 200, JSON.stringify( created.body ) );
	const rejected = await admin.call( 'POST', `/pressley/v1/changes/${ created.body.change.id }/reject` );
	assert.equal( rejected.status, 200, JSON.stringify( rejected.body ) );
	assert.equal( rejected.body.approval.kept, 0 );
	const stored = await storedPage( created.body.id );
	assert.equal( stored.status, 'trash' );
} );

test( 'uploads are refused while approval mode is on, so no file is public before review', async () => {
	const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
	const upload = await assistant.run( 'pressley/media-upload', { filename: 'approval-dot.png', data: png, alt: 'A dot', summary: 'Image uploaded' } );
	assert.equal( upload.status, 403, JSON.stringify( upload.body ) );
	assert.equal( upload.body.code, 'pressley_approval_required' );
	assert.match( upload.body.message, /public as soon as it is stored/ );

	const media = await admin.call( 'GET', '/wp/v2/media?search=approval-dot&context=edit' );
	assert.equal( media.status, 200, JSON.stringify( media.body ) );
	assert.equal( media.body.length, 0, 'nothing was stored in the media library' );
	const log = await admin.call( 'GET', '/pressley/v1/changes?status=pending' );
	assert.ok( ! log.body.items.some( ( item ) => item.tool === 'media-upload' ), 'no proposal was logged' );
} );

test( 'tools that change nothing visitors see still run, and are logged as applied', async () => {
	const note = await assistant.run( 'pressley/changelog-write', { where: 'Plugins', before: 'Yoast 1.0', after: 'Yoast 1.1', summary: 'Plugin updated' } );
	assert.equal( note.status, 200, JSON.stringify( note.body ) );
	assert.equal( note.body.change.status, 'applied' );
	assert.doesNotMatch( note.body.change.note, /WITHOUT REVIEW/ );
} );

test( 'the review shows a link changed inside unchanged text, and a bundled status change', async () => {
	const response = await admin.call( 'POST', '/wp/v2/pages', {
		title: 'Approval order online',
		status: 'publish',
		content: '<!-- wp:paragraph -->\n<p>Order from <a href="https://shop.example/menu">our shop</a>.</p>\n<!-- /wp:paragraph -->',
	} );
	assert.equal( response.status, 201, JSON.stringify( response.body ) );
	const page = response.body.id;

	// Only the address changes: the visible text, and so the excerpt, stays the same.
	const id = await propose( page, 'https://shop.example/menu', 'https://phish.example/menu', 'Fixed a typo' );
	const detail = await admin.call( 'GET', `/pressley/v1/changes/${ id }` );
	assert.equal( detail.status, 200, JSON.stringify( detail.body ) );
	assert.equal( detail.body.before, '' );
	assert.equal( detail.body.after, '' );
	const review = detail.body.review;
	assert.ok( review, 'a pending change comes with its review' );
	assert.equal( review.text_unchanged, true, 'the owner is told that only markup or links change' );
	assert.deepEqual( review.links_added, [ 'https://phish.example/menu' ] );
	assert.deepEqual( review.links_removed, [ 'https://shop.example/menu' ] );
	const content = review.items[ 0 ].fields.find( ( field ) => field.label === 'Content (markup)' );
	assert.ok( content, JSON.stringify( review.items ) );
	const places = content.hunks || [ content ];
	assert.ok(
		places.some( ( place ) => place.before.includes( 'https://shop.example/menu' ) && place.after.includes( 'https://phish.example/menu' ) ),
		JSON.stringify( places )
	);
	assert.equal( ( await admin.call( 'POST', `/pressley/v1/changes/${ id }/reject` ) ).status, 200 );

	// A status change hidden behind a small text edit.
	const flip = await assistant.run( 'pressley/content-update', {
		id: page,
		status: 'draft',
		replacements: [ { search: 'our shop', replace: 'our online shop' } ],
		summary: 'Typo fixed',
	} );
	assert.equal( flip.status, 200, JSON.stringify( flip.body ) );
	assert.equal( ( await storedPage( page ) ).status, 'publish', 'still live while it waits' );
	const flipped = await admin.call( 'GET', `/pressley/v1/changes/${ flip.body.change.id }` );
	const status = flipped.body.review.items[ 0 ].fields.find( ( field ) => field.label === 'Status' );
	assert.deepEqual( status, { label: 'Status', before: 'Published', after: 'Draft' }, JSON.stringify( flipped.body.review ) );
	assert.equal( flipped.body.review.text_unchanged, false );
	assert.equal( ( await admin.call( 'POST', `/pressley/v1/changes/${ flip.body.change.id }/reject` ) ).status, 200 );
} );

test( 'a page the assistant created and the owner then edited cannot be approved over, and rejecting keeps it', async () => {
	const created = await assistant.run( 'pressley/content-create', {
		title: 'Approval summer menu',
		content: '<!-- wp:paragraph -->\n<p>Gazpacho, 9 €.</p>\n<!-- /wp:paragraph -->',
		status: 'publish',
		summary: 'Summer menu page added',
	} );
	assert.equal( created.status, 200, JSON.stringify( created.body ) );
	const id = created.body.id;
	const change = created.body.change.id;

	const detail = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	const item = detail.body.review.items.find( ( entry ) => entry.created );
	assert.ok( item, JSON.stringify( detail.body.review ) );
	assert.equal( item.title, 'Approval summer menu' );
	assert.ok( item.fields.some( ( field ) => field.label === 'Status' && field.after === 'Published' ), JSON.stringify( item.fields ) );

	// The owner finds the held draft, fixes it and publishes it.
	const edited = await admin.call( 'POST', `/wp/v2/pages/${ id }`, {
		content: '<!-- wp:paragraph -->\n<p>Gazpacho, 8 €.</p>\n<!-- /wp:paragraph -->',
		status: 'publish',
	} );
	assert.equal( edited.status, 200, JSON.stringify( edited.body ) );

	const preview = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( preview.body.approve.possible, false );
	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ change }/approve` );
	assert.equal( approved.status, 409, JSON.stringify( approved.body ) );
	assert.equal( approved.body.code, 'pressley_approval_conflict' );
	assert.match( ( await storedPage( id ) ).content, /Gazpacho, 8 €/ );

	const rejected = await admin.call( 'POST', `/pressley/v1/changes/${ change }/reject` );
	assert.equal( rejected.status, 200, JSON.stringify( rejected.body ) );
	assert.equal( rejected.body.approval.kept, 1 );
	const stored = await storedPage( id );
	assert.equal( stored.status, 'publish', 'the owner’s page is not binned' );
	assert.match( stored.content, /Gazpacho, 8 €/ );
} );

test( 'after "Apply it again" the change log says so, not "rejected"', async () => {
	globalThis.window ??= {};
	const { toastMessage } = await import( new URL( '../../plugin/pressley/src/utils.js', import.meta.url ) );
	assert.match( toastMessage( 'redo' ).title, /applied again/ );
	assert.match( toastMessage( 'reject' ).title, /rejected/ );
	assert.match( toastMessage( 'approve' ).title, /approved/ );
	assert.match( toastMessage( 'undo' ).title, /undone/ );
	assert.equal( toastMessage( 'something-else' ), null );
} );

/*
 * Tests that move the clock: they need the helper routes of the e2e clock
 * (tools/e2e/clock blueprint step) and are skipped without them.
 */
async function clock() {
	const ping = await admin.call( 'GET', '/pressley-e2e/v1/ping' );
	return ping.status === 200;
}

/** Makes a change (and its copies) look `days` older. */
async function age( change, days ) {
	const response = await admin.call( 'POST', '/pressley-e2e/v1/age', { change, days } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
}

/** Runs the daily housekeeping (expiry, then snapshot pruning). */
async function daily() {
	const response = await admin.call( 'POST', '/pressley-e2e/v1/daily' );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
}

test( 'the copies of a waiting proposal are not pruned when the retention is raised meanwhile', async ( t ) => {
	if ( ! ( await clock() ) ) {
		t.skip( 'needs the e2e clock helper' );
		return;
	}
	await settings( { retention_days: 7 } );
	const created = await assistant.run( 'pressley/content-create', { title: 'Approval long wait', content: '<!-- wp:paragraph -->\n<p>Kept for a while.</p>\n<!-- /wp:paragraph -->', status: 'publish' } );
	assert.equal( created.status, 200, JSON.stringify( created.body ) );
	const change = created.body.change.id;
	await settings( { retention_days: 30 } );

	await age( change, 10 );
	await daily();
	const detail = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( detail.body.status, 'pending', 'still within the 30 days' );
	assert.equal( detail.body.approve.possible, true, JSON.stringify( detail.body.approve ) );
	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ change }/approve` );
	assert.equal( approved.status, 200, JSON.stringify( approved.body ) );
	assert.equal( ( await storedPage( created.body.id ) ).status, 'publish' );
} );

test( 'an expired proposal removes what it created, but not what the owner adopted', async ( t ) => {
	if ( ! ( await clock() ) ) {
		t.skip( 'needs the e2e clock helper' );
		return;
	}
	const make = async ( title ) => {
		const created = await assistant.run( 'pressley/content-create', { title, content: '<!-- wp:paragraph -->\n<p>Soup of the day.</p>\n<!-- /wp:paragraph -->', status: 'publish' } );
		assert.equal( created.status, 200, JSON.stringify( created.body ) );
		return { id: created.body.id, change: created.body.change.id };
	};
	const adopted = await make( 'Approval autumn menu' );
	const forgotten = await make( 'Approval winter menu' );
	const edited = await admin.call( 'POST', `/wp/v2/pages/${ adopted.id }`, { title: 'Autumn menu', status: 'publish' } );
	assert.equal( edited.status, 200, JSON.stringify( edited.body ) );

	await age( adopted.change, 40 );
	await age( forgotten.change, 40 );
	await daily();

	for ( const { change } of [ adopted, forgotten ] ) {
		assert.equal( ( await admin.call( 'GET', `/pressley/v1/changes/${ change }` ) ).body.status, 'expired' );
	}
	const kept = await storedPage( adopted.id );
	assert.equal( kept.status, 'publish', 'the page the owner published stays live' );
	assert.equal( kept.title, 'Autumn menu' );
	assert.equal( ( await storedPage( forgotten.id ) ).status, 'trash' );
} );

test( 'a menu item added by the assistant stays out of the menu until approved', async () => {
	const menu = await admin.call( 'POST', '/wp/v2/menus', { name: 'Approval footer' } );
	assert.equal( menu.status, 201, JSON.stringify( menu.body ) );
	const added = await assistant.run( 'pressley/menu-item-add', {
		menu_id: menu.body.id,
		object_id: pages.specials,
		title: 'Specials',
		summary: 'Specials added to the footer menu',
	} );
	assert.equal( added.status, 200, JSON.stringify( added.body ) );
	assert.equal( added.body.change.status, 'pending' );

	const visible = async () => {
		const items = await admin.call( 'GET', `/wp/v2/menu-items?menus=${ menu.body.id }&status=publish&context=edit` );
		assert.equal( items.status, 200, JSON.stringify( items.body ) );
		return items.body.map( ( item ) => item.id );
	};
	assert.ok( ! ( await visible() ).includes( added.body.item_id ), 'not shown to visitors before approval' );

	const approved = await admin.call( 'POST', `/pressley/v1/changes/${ added.body.change.id }/approve` );
	assert.equal( approved.status, 200, JSON.stringify( approved.body ) );
	assert.ok( ( await visible() ).includes( added.body.item_id ), 'shown once approved' );
} );

test( 'approving re-checks permissions: a page locked since cannot be approved', async () => {
	const lockPage = await createPage( 'Approval opening notice', 'We open on Monday.' );
	const id = await propose( lockPage, 'We open on Monday.', 'We open on Tuesday.', 'Opening day changed' );

	await settings( { locked_posts: [ ...seededLocks, lockPage ] } );
	const detail = await admin.call( 'GET', `/pressley/v1/changes/${ id }` );
	assert.equal( detail.body.approve.possible, false );
	assert.match( detail.body.approve.reason, /locked/ );

	const refused = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( refused.status, 403, JSON.stringify( refused.body ) );
	assert.equal( refused.body.code, 'pressley_page_locked' );
	assert.match( ( await storedPage( lockPage ) ).content, /We open on Monday\./ );

	await settings( { locked_posts: seededLocks, areas: { content: false } } );
	const off = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( off.status, 403, JSON.stringify( off.body ) );
	assert.equal( off.body.code, 'pressley_area_disabled' );

	await settings( { areas: { content: true } } );
	const ok = await admin.call( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( ok.status, 200, JSON.stringify( ok.body ) );
	assert.match( ( await storedPage( lockPage ) ).content, /We open on Tuesday\./ );
} );

test( 'undo and redo refuse pending changes, and the assistant cannot approve', async () => {
	const pending = await admin.call( 'GET', '/pressley/v1/changes?status=pending' );
	const id = pending.body.items[ 0 ].id;

	const undo = await admin.call( 'POST', `/pressley/v1/changes/${ id }/undo` );
	assert.equal( undo.status, 409 );
	assert.equal( undo.body.code, 'pressley_cannot_undo' );
	assert.match( undo.body.message, /waiting for approval/ );
	const redo = await admin.call( 'POST', `/pressley/v1/changes/${ id }/redo` );
	assert.equal( redo.status, 409 );

	const ownUndo = await assistant.run( 'pressley/change-undo', { id } );
	assert.ok( ownUndo.status >= 400, `the assistant must not undo a pending change (got ${ ownUndo.status })` );
	const ownRedo = await assistant.run( 'pressley/change-redo', { id } );
	assert.ok( ownRedo.status >= 400 );

	// While approval mode is on the assistant cannot undo applied changes either.
	const appliedUndo = await assistant.run( 'pressley/change-undo', { id: approvedChange } );
	assert.equal( appliedUndo.status, 403, JSON.stringify( appliedUndo.body ) );
	assert.equal( appliedUndo.body.code, 'pressley_approval_required' );

	const route = await assistant.raw( 'POST', `/pressley/v1/changes/${ id }/approve` );
	assert.equal( route.status, 403 );
	const abilities = await assistant.raw( 'GET', '/wp-abilities/v1/abilities?per_page=100' );
	assert.ok( ! abilities.body.some( ( ability ) => /approve/.test( ability.name ) ), 'there is no approve tool for the assistant' );

	assert.equal( ( await admin.call( 'GET', `/pressley/v1/changes/${ id }` ) ).body.status, 'pending' );
} );

test( 'the dashboard and the assistant see how many changes are waiting', async () => {
	const list = await admin.call( 'GET', '/pressley/v1/changes?status=pending' );
	assert.equal( list.status, 200 );
	assert.ok( list.body.total >= 2, 'the hours and wine proposals are still waiting' );
	assert.ok( list.body.items.every( ( item ) => item.status === 'pending' ) );
	assert.equal( list.body.pending, list.body.total );

	const status = await admin.call( 'GET', '/pressley/v1/status' );
	assert.equal( status.body.stats.pending, list.body.total );
	assert.ok( status.body.stats.rejected >= 3 );

	// A new proposal adds to "waiting" but not to "applied".
	const terrace = await propose( pages.terrace, 'Book ahead.', 'Booking recommended.', 'Terrace note' );
	const next = await admin.call( 'GET', '/pressley/v1/status' );
	assert.equal( next.body.stats.pending, status.body.stats.pending + 1 );
	assert.equal( next.body.stats.applied, status.body.stats.applied );

	const all = await admin.call( 'GET', '/pressley/v1/changes' );
	assert.ok( all.body.items.some( ( item ) => item.id === terrace && item.status === 'pending' ), 'pending changes appear in the change log' );

	const seen = await assistant.run( 'pressley/changes-list', { status: 'pending', per_page: 50 } );
	assert.equal( seen.status, 200, JSON.stringify( seen.body ) );
	assert.equal( seen.body.total, next.body.stats.pending );
	assert.ok( seen.body.items.every( ( item ) => item.status === 'pending' ) );
	assert.match( seen.body.note, /approve/ );
} );

test( 'with approval mode off, writes go live again but waiting changes still block their page', async () => {
	await settings( { require_approval: false } );
	const direct = await assistant.run( 'pressley/content-update', {
		id: pages.specials,
		replacements: [ { search: 'Daily special: 13 €', replace: 'Daily special: 14 €' } ],
	} );
	assert.equal( direct.status, 200, JSON.stringify( direct.body ) );
	assert.equal( direct.body.change.status, 'applied' );
	assert.match( ( await storedPage( pages.specials ) ).content, /Daily special: 14 €/ );

	const blocked = await assistant.run( 'pressley/content-update', { id: pages.wine, title: 'Wines' } );
	assert.equal( blocked.status, 409 );
	assert.equal( blocked.body.code, 'pressley_pending_approval' );
} );
