/**
 * End-to-end tests of the SEO tools (Yoast SEO and Rank Math) against the
 * integrations Playground:
 *
 *   node tools/playground/start.mjs --port 9422 --blueprint tools/playground/blueprint-integrations.json
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9422 node --test tools/e2e/seo.test.mjs
 *
 * Seed data: tools/playground/integrations/seo.php. The tests run in order and
 * end with Yoast SEO active again, as the blueprint left it.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
let seededLocks = [];
const pages = {};
const plugins = {};

/** Number of changes in the log. */
async function changeCount() {
	const log = await admin.call( 'GET', '/pressley/v1/changes' );
	assert.equal( log.status, 200 );
	return log.body.total;
}

/** Undoes a change as the site owner. */
async function ownerUndo( id ) {
	const undone = await admin.call( 'POST', `/pressley/v1/changes/${ id }/undo` );
	assert.equal( undone.status, 200, JSON.stringify( undone.body ) );
	assert.equal( undone.body.status, 'undone' );
}

/** Asserts that an SEO update is refused as "nothing to do" and logs nothing. */
async function nothingToDo( input, message ) {
	const count = await changeCount();
	const response = await assistant.run( 'pressley/seo-update', input );
	assert.equal( response.status, 409, `${ message }: ${ JSON.stringify( response.body ) }` );
	assert.equal( response.body.code, 'pressley_nothing_to_do' );
	assert.equal( await changeCount(), count, message );
}

/** Finds a page by title. */
async function pageId( title ) {
	const found = await assistant.run( 'pressley/content-list', { search: title, per_page: 50 } );
	assert.equal( found.status, 200, JSON.stringify( found.body ) );
	const page = found.body.items.find( ( item ) => item.title === title );
	assert.ok( page, `page "${ title }" should exist` );
	return page.id;
}

/** Switches a plugin on or off through the core REST API, as the administrator. */
async function setPlugin( file, status ) {
	const response = await admin.call( 'POST', `/wp/v2/plugins/${ file }`, { status } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.status, status );
}

/** Makes Rank Math (or Yoast) the only active SEO plugin. */
async function useSeoPlugin( name ) {
	if ( name === 'rankmath' ) {
		await setPlugin( plugins.yoast, 'inactive' );
		await setPlugin( plugins.rankmath, 'active' );
	} else {
		await setPlugin( plugins.rankmath, 'inactive' );
		await setPlugin( plugins.yoast, 'active' );
	}
	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.status, 200, JSON.stringify( detect.body ) );
	assert.equal( detect.body.seo, name );
}

/** Updates, reads back, undoes and checks the change log, with whichever plugin is active. */
async function roundTrip( plugin ) {
	const before = await assistant.run( 'pressley/seo-get', { id: pages.hours } );
	assert.equal( before.status, 200, JSON.stringify( before.body ) );
	assert.equal( before.body.plugin, plugin );
	const oldDescription = before.body.seo.description;
	assert.match( oldDescription, /^Opening hours of Restaurant El Roure/ );
	assert.equal( before.body.seo.title, 'Opening hours | Restaurant El Roure' );
	assert.equal( before.body.seo.focus_keyphrase, 'opening hours' );
	assert.equal( before.body.seo.noindex, false );

	const description = `Lunch 12–16 h, dinner 20–23 h, every day at Restaurant El Roure (${ plugin }). Mountain cooking in the heart of Andorra. Book a table online.`;
	const update = await assistant.run( 'pressley/seo-update', {
		id: pages.hours,
		title: 'Opening hours %%sep%% El Roure'.replace( /%%/g, plugin === 'yoast' ? '%%' : '%' ),
		description,
		focus_keyphrase: 'restaurant hours',
		noindex: true,
		canonical: 'https://elroure.example/opening-hours/',
		summary: 'SEO of the opening hours page improved',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.change.undoable, true );
	assert.equal( update.body.seo.description, description );
	assert.ok( update.body.changed.some( ( line ) => line.startsWith( 'Meta description: Opening hours of' ) && line.includes( ' → Lunch 12–16 h' ) ), JSON.stringify( update.body.changed ) );

	const read = await assistant.run( 'pressley/seo-get', { id: pages.hours } );
	assert.equal( read.status, 200, JSON.stringify( read.body ) );
	assert.equal( read.body.seo.description, description );
	assert.equal( read.body.seo.focus_keyphrase, 'restaurant hours' );
	assert.equal( read.body.seo.noindex, true );
	assert.equal( read.body.seo.canonical, 'https://elroure.example/opening-hours/' );
	assert.match( read.body.seo.title, /^Opening hours %%?sep%%? El Roure$/ );
	if ( plugin === 'rankmath' ) {
		assert.deepEqual( read.body.seo.extra_keyphrases, [ 'restaurant andorra' ], 'secondary keyphrases are kept' );
	}
	// What search engines get: the template variable is filled in.
	assert.ok( read.body.effective, `the rendered values should be available: ${ JSON.stringify( read.body ) }` );
	assert.equal( read.body.effective.description, description );
	assert.match( read.body.effective.title, /^Opening hours \S+ El Roure$/ );
	assert.ok( ! read.body.effective.title.includes( '%' ), read.body.effective.title );
	assert.match( read.body.effective.robots, /noindex/ );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ update.body.change.id }` );
	assert.equal( log.status, 200 );
	assert.equal( log.body.summary, 'SEO of the opening hours page improved' );
	assert.equal( log.body.object_title, 'SEO Opening hours' );
	assert.match( log.body.before, /Meta description: Opening hours of Restaurant El Roure/ );
	assert.match( log.body.after, /Meta description: Lunch 12–16 h/ );
	assert.match( log.body.after, /Hidden from search engines: Yes/ );
	assert.equal( log.body.undo.possible, true );

	const undone = await admin.call( 'POST', `/pressley/v1/changes/${ update.body.change.id }/undo` );
	assert.equal( undone.status, 200, JSON.stringify( undone.body ) );
	assert.equal( undone.body.status, 'undone' );

	const restored = await assistant.run( 'pressley/seo-get', { id: pages.hours } );
	assert.equal( restored.body.seo.description, oldDescription );
	assert.equal( restored.body.seo.title, 'Opening hours | Restaurant El Roure' );
	assert.equal( restored.body.seo.focus_keyphrase, 'opening hours' );
	assert.equal( restored.body.seo.canonical, '' );
	assert.equal( restored.body.seo.noindex, false );
	if ( restored.body.effective ) {
		assert.equal( restored.body.effective.description, oldDescription, 'the plugin picks up the restored value' );
		assert.doesNotMatch( restored.body.effective.robots, /noindex/ );
	}
}

before( async () => {
	admin = await adminSession();
	const saved = await admin.call( 'POST', '/pressley/v1/settings', {
		areas: { content: true, design: false, store: false, system: false },
		allow_structural_on_live: false,
		environment: '',
		write_limit: 500,
	} );
	assert.equal( saved.status, 200 );
	seededLocks = saved.body.settings.locked_posts;

	const list = await admin.call( 'GET', '/wp/v2/plugins' );
	assert.equal( list.status, 200, JSON.stringify( list.body ) );
	plugins.yoast = list.body.find( ( plugin ) => plugin.plugin.startsWith( 'wordpress-seo/' ) )?.plugin;
	plugins.rankmath = list.body.find( ( plugin ) => plugin.plugin.startsWith( 'seo-by-rank-math/' ) )?.plugin;
	assert.ok( plugins.yoast && plugins.rankmath, `both SEO plugins should be installed: ${ list.body.map( ( plugin ) => plugin.plugin ).join( ', ' ) }` );
} );

after( async () => {
	// Leave the site as the blueprint built it, even when a test failed.
	if ( admin && plugins.yoast ) {
		await admin.call( 'POST', `/wp/v2/plugins/${ plugins.rankmath }`, { status: 'inactive' } );
		await admin.call( 'POST', `/wp/v2/plugins/${ plugins.yoast }`, { status: 'active' } );
	}
} );

test( 'the assistant connects and sees Yoast SEO', async () => {
	const response = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assistant = abilityClient( { username: response.body.username, password: response.body.password }, { 'x-pressley-client': 'Claude Desktop' } );

	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.status, 200, JSON.stringify( detect.body ) );
	assert.equal( detect.body.seo, 'yoast' );
	assert.ok( detect.body.modules.includes( 'seo' ) );

	pages.hours = await pageId( 'SEO Opening hours' );
	pages.dining = await pageId( 'SEO Private dining' );
	pages.legal = await pageId( 'Legal notice' );
} );

test( 'Yoast: update, read back and undo', async () => {
	await roundTrip( 'yoast' );
} );

test( 'a locked page is refused', async () => {
	const response = await assistant.run( 'pressley/seo-update', { id: pages.legal, description: 'Hacked description' } );
	assert.equal( response.status, 403, JSON.stringify( response.body ) );
	assert.equal( response.body.code, 'pressley_page_locked' );
} );

test( 'HTML and script URLs are refused, and nothing is logged', async () => {
	const before = await admin.call( 'GET', '/pressley/v1/changes' );
	for ( const input of [
		{ title: 'Opening hours <script>alert(1)</script>' },
		{ description: 'Open <b>every</b> day' },
		{ focus_keyphrase: '<img src=x onerror=alert(1)>' },
	] ) {
		const response = await assistant.run( 'pressley/seo-update', { id: pages.hours, ...input } );
		assert.equal( response.status, 400, `should refuse ${ JSON.stringify( input ) }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, 'pressley_plain_text_only' );
	}
	const script = await assistant.run( 'pressley/seo-update', { id: pages.hours, canonical: 'javascript:alert(1)' } );
	assert.equal( script.status, 400 );
	assert.equal( script.body.code, 'pressley_unsafe_html' );
	const relative = await assistant.run( 'pressley/seo-update', { id: pages.hours, canonical: '/opening-hours/' } );
	assert.equal( relative.status, 400 );
	assert.equal( relative.body.code, 'pressley_bad_url' );

	const same = await assistant.run( 'pressley/seo-update', { id: pages.hours, title: 'Opening hours | Restaurant El Roure' } );
	assert.equal( same.status, 409 );
	assert.equal( same.body.code, 'pressley_nothing_to_do' );

	const after = await admin.call( 'GET', '/pressley/v1/changes' );
	assert.equal( after.body.total, before.body.total );
	const page = await assistant.run( 'pressley/seo-get', { id: pages.hours } );
	assert.equal( page.body.seo.title, 'Opening hours | Restaurant El Roure' );
} );

test( 'the audit finds the page without a description', async () => {
	let page = 1;
	const items = [];
	for ( let guard = 0; guard < 20 && page; guard++ ) {
		const audit = await assistant.run( 'pressley/seo-audit', { post_type: 'page', page, per_page: 5 } );
		assert.equal( audit.status, 200, JSON.stringify( audit.body ) );
		assert.equal( audit.body.recommended.title_max, 60 );
		assert.equal( audit.body.recommended.description_min, 120 );
		assert.equal( audit.body.recommended.description_max, 158 );
		items.push( ...audit.body.items );
		page = audit.body.next_page;
	}
	const dining = items.find( ( item ) => item.id === pages.dining );
	assert.ok( dining, `the page without a description should be listed: ${ JSON.stringify( items.map( ( item ) => item.post_title ) ) }` );
	assert.ok( dining.issues.some( ( issue ) => issue.code === 'missing_description' ) );
	assert.match( dining.seo_title, /SEO Private dining/, 'the title template is filled in for each page' );
	assert.ok( ! items.some( ( item ) => item.id === pages.hours ), 'the page with good settings is not listed' );
} );

test( 'Yoast: noindex is only written when the visibility changes', async () => {
	// "Always index" stored explicitly ("2"), same effect as the page default.
	await nothingToDo( { id: pages.dining, noindex: false }, 'an indexed page asked to stay indexed' );
	await nothingToDo( { id: pages.hours, noindex: false }, 'a page on the default asked to stay indexed' );

	const hide = await assistant.run( 'pressley/seo-update', { id: pages.hours, noindex: true } );
	assert.equal( hide.status, 200, JSON.stringify( hide.body ) );
	assert.deepEqual( hide.body.changed, [ 'Hidden from search engines: No → Yes' ] );
	try {
		await nothingToDo( { id: pages.hours, noindex: true }, 'a hidden page asked to stay hidden' );
	} finally {
		await ownerUndo( hide.body.change.id );
	}
	const page = await assistant.run( 'pressley/seo-get', { id: pages.hours } );
	assert.equal( page.body.seo.noindex, false );
} );

test( 'undo and redo by the assistant are refused once the page is locked', { todo: 'needs the core fix in Changes::authorize_objects (meta snapshots are not checked against locks)' }, async () => {
	const update = await assistant.run( 'pressley/seo-update', { id: pages.dining, description: 'A private room for up to twenty guests at Restaurant El Roure, for family celebrations, birthdays and company dinners in Andorra.' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	const id = update.body.change.id;
	try {
		const locked = await admin.call( 'POST', '/pressley/v1/settings', { locked_posts: [ ...seededLocks, pages.dining ] } );
		assert.equal( locked.status, 200, JSON.stringify( locked.body ) );
		const undo = await assistant.run( 'pressley/change-undo', { id } );
		assert.equal( undo.status, 403, JSON.stringify( undo.body ) );
		assert.equal( undo.body.code, 'pressley_page_locked' );

		// The owner is not bound by locks; once undone, the assistant cannot redo it either.
		await ownerUndo( id );
		const redo = await assistant.run( 'pressley/change-redo', { id } );
		assert.equal( redo.status, 403, JSON.stringify( redo.body ) );
		assert.equal( redo.body.code, 'pressley_page_locked' );
	} finally {
		await admin.call( 'POST', '/pressley/v1/settings', { locked_posts: seededLocks } );
		const row = await admin.call( 'GET', `/pressley/v1/changes/${ id }` );
		if ( 'applied' === row.body?.status ) {
			await ownerUndo( id );
		}
	}
	const page = await assistant.run( 'pressley/seo-get', { id: pages.dining } );
	assert.equal( page.body.seo.description, '' );
} );

test( 'Rank Math: update, read back and undo', async () => {
	await useSeoPlugin( 'rankmath' );
	await roundTrip( 'rankmath' );

	const audit = await assistant.run( 'pressley/seo-audit', { post_type: 'page', per_page: 50 } );
	assert.equal( audit.status, 200, JSON.stringify( audit.body ) );
	const dining = audit.body.items.find( ( item ) => item.id === pages.dining );
	assert.ok( dining && dining.issues.some( ( issue ) => issue.code === 'missing_description' ) );
	assert.match( dining.seo_title, /SEO Private dining/ );

	const locked = await assistant.run( 'pressley/seo-update', { id: pages.legal, title: 'Hacked' } );
	assert.equal( locked.status, 403 );
} );

test( 'Rank Math: the focus keyphrase replaces only the main one, without commas or repeats', async () => {
	const keyphrases = async () => {
		const page = await assistant.run( 'pressley/seo-get', { id: pages.hours } );
		assert.equal( page.status, 200, JSON.stringify( page.body ) );
		return [ page.body.seo.focus_keyphrase, ...page.body.seo.extra_keyphrases ];
	};
	assert.deepEqual( await keyphrases(), [ 'opening hours', 'restaurant andorra' ] );

	// A comma would turn one keyphrase into several.
	const count = await changeCount();
	const comma = await assistant.run( 'pressley/seo-update', { id: pages.hours, focus_keyphrase: 'tapas, Andorra' } );
	assert.equal( comma.status, 400, JSON.stringify( comma.body ) );
	assert.equal( comma.body.code, 'pressley_keyphrase_comma' );
	assert.equal( await changeCount(), count );
	assert.deepEqual( await keyphrases(), [ 'opening hours', 'restaurant andorra' ] );

	// Replacing the main one keeps the others; the same call again changes nothing.
	const tapas = await assistant.run( 'pressley/seo-update', { id: pages.hours, focus_keyphrase: 'tapas andorra' } );
	assert.equal( tapas.status, 200, JSON.stringify( tapas.body ) );
	assert.deepEqual( await keyphrases(), [ 'tapas andorra', 'restaurant andorra' ] );
	try {
		await nothingToDo( { id: pages.hours, focus_keyphrase: 'tapas andorra' }, 'the same keyphrase again' );
	} finally {
		await ownerUndo( tapas.body.change.id );
	}
	assert.deepEqual( await keyphrases(), [ 'opening hours', 'restaurant andorra' ] );

	// A secondary keyphrase made the main one is not listed twice.
	const promoted = await assistant.run( 'pressley/seo-update', { id: pages.hours, focus_keyphrase: 'Restaurant Andorra' } );
	assert.equal( promoted.status, 200, JSON.stringify( promoted.body ) );
	try {
		assert.deepEqual( await keyphrases(), [ 'Restaurant Andorra' ] );
		assert.ok( promoted.body.notes?.some( ( note ) => /already a secondary keyphrase/.test( note ) ), JSON.stringify( promoted.body ) );
	} finally {
		await ownerUndo( promoted.body.change.id );
	}

	// "" removes the main one; the result says which secondary keyphrase took its place.
	const cleared = await assistant.run( 'pressley/seo-update', { id: pages.hours, focus_keyphrase: '' } );
	assert.equal( cleared.status, 200, JSON.stringify( cleared.body ) );
	try {
		assert.deepEqual( await keyphrases(), [ 'restaurant andorra' ] );
		assert.deepEqual( cleared.body.changed, [ 'Focus keyphrase: opening hours → restaurant andorra' ] );
		assert.ok( cleared.body.notes?.some( ( note ) => note.includes( '"restaurant andorra" is now the main focus keyphrase' ) ), JSON.stringify( cleared.body ) );
	} finally {
		await ownerUndo( cleared.body.change.id );
	}
	assert.deepEqual( await keyphrases(), [ 'opening hours', 'restaurant andorra' ] );
} );

test( 'Rank Math: noindex is only written when the visibility changes', async () => {
	// No robots stored at all (Rank Math default: index), and robots stored as [ 'index' ].
	await nothingToDo( { id: pages.dining, noindex: false }, 'a page without robots asked to stay indexed' );
	await nothingToDo( { id: pages.hours, noindex: false }, 'an indexed page asked to stay indexed' );

	const hide = await assistant.run( 'pressley/seo-update', { id: pages.dining, noindex: true } );
	assert.equal( hide.status, 200, JSON.stringify( hide.body ) );
	assert.deepEqual( hide.body.changed, [ 'Hidden from search engines: No → Yes' ] );
	try {
		await nothingToDo( { id: pages.dining, noindex: true }, 'a hidden page asked to stay hidden' );
	} finally {
		await ownerUndo( hide.body.change.id );
	}
	const page = await assistant.run( 'pressley/seo-get', { id: pages.dining } );
	assert.equal( page.body.seo.noindex, false );
	assert.equal( page.body.seo.indexing_setting, 'default' );
} );

test( 'Yoast SEO is active again at the end', async () => {
	await useSeoPlugin( 'yoast' );
} );
