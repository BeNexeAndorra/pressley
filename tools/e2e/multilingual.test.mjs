/**
 * End-to-end tests of the multilingual tools (Polylang) against a real
 * WordPress started with the integrations blueprint:
 *
 *   node tools/playground/start.mjs --port 9424 --blueprint tools/playground/blueprint-integrations.json
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9424 node --test tools/e2e/multilingual.test.mjs
 *
 * The seed (tools/playground/integrations/polylang.php) creates Catalan
 * (default), Spanish and English, puts the demo pages in Catalan, links
 * "Menu" with its Spanish translation "Menú", and leaves "Summer opening
 * hours" without a language.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
let seededLocks = [];
const pages = {};

/** Finds a page by exact title. */
async function pageId( title ) {
	const found = await assistant.run( 'pressley/content-list', { search: title, per_page: 50 } );
	assert.equal( found.status, 200, JSON.stringify( found.body ) );
	const page = found.body.items.find( ( item ) => item.title === title );
	assert.ok( page, `page "${ title }" should exist` );
	return page.id;
}

/** translations-get, asserting success. */
async function translations( id ) {
	const response = await assistant.run( 'pressley/translations-get', { id } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	return response.body;
}

/** Number of entries in the change log. */
async function logTotal() {
	return ( await admin.call( 'GET', '/pressley/v1/changes' ) ).body.total;
}

/** Saves Permissions settings as the administrator. */
async function settings( changes ) {
	const response = await admin.call( 'POST', '/pressley/v1/settings', changes );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	return response.body;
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
} );

after( async () => {
	if ( admin ) {
		await settings( { require_approval: false, locked_posts: seededLocks } );
	}
} );

test( 'the assistant connects', async () => {
	const response = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assistant = abilityClient( { username: response.body.username, password: response.body.password }, { 'x-pressley-client': 'Claude Desktop' } );
} );

test( 'site-detect reports Polylang', async () => {
	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.status, 200, JSON.stringify( detect.body ) );
	assert.equal( detect.body.multilingual, 'polylang' );
	assert.ok( detect.body.modules.includes( 'multilingual' ) );

	pages.menu = await pageId( 'Menu' );
	pages.legal = await pageId( 'Legal notice' );
	pages.summer = await pageId( 'Summer opening hours' );
} );

test( 'languages-list gives the site languages and the default', async () => {
	const response = await assistant.run( 'pressley/languages-list' );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.plugin, 'polylang' );
	assert.equal( response.body.default, 'ca' );
	assert.deepEqual( response.body.languages.map( ( item ) => item.code ), [ 'ca', 'es', 'en' ] );
	const catalan = response.body.languages.find( ( item ) => item.code === 'ca' );
	assert.equal( catalan.default, true );
	assert.equal( catalan.name, 'Català' );
	assert.equal( response.body.languages.find( ( item ) => item.code === 'en' ).default, false );
} );

test( 'translations-get shows the seeded pair and what is missing', async () => {
	const menu = await translations( pages.menu );
	assert.equal( menu.language, 'ca' );
	assert.equal( menu.language_name, 'Català' );
	assert.equal( menu.translations.es.title, 'Menú' );
	assert.equal( menu.translations.es.status, 'publish' );
	assert.equal( menu.translations.es.linked_back, true );
	assert.equal( menu.translations.en, undefined );
	assert.deepEqual( menu.missing, [ 'en' ] );
	pages.menuEs = menu.translations.es.id;

	const spanish = await translations( pages.menuEs );
	assert.equal( spanish.language, 'es' );
	assert.equal( spanish.translations.ca.id, pages.menu );
	assert.deepEqual( spanish.missing, [ 'en' ] );
} );

let created;

test( 'translation-create makes a linked English draft', async () => {
	const response = await assistant.run( 'pressley/translation-create', {
		id: pages.menu,
		language: 'en',
		title: 'Menu',
		content: '<!-- wp:paragraph -->\n<p>Lunch menu: 15 €</p>\n<!-- /wp:paragraph -->',
		summary: 'English menu drafted',
	} );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.status, 'draft' );
	assert.equal( response.body.language, 'en' );
	assert.equal( response.body.translation_of, pages.menu );
	assert.equal( response.body.change.undoable, true );
	created = response.body;

	const menu = await translations( pages.menu );
	assert.equal( menu.translations.en.id, created.id );
	assert.equal( menu.translations.en.status, 'draft' );
	assert.equal( menu.translations.en.linked_back, true );
	assert.equal( menu.translations.es.linked_back, true );
	assert.deepEqual( menu.missing, [] );

	const english = await translations( created.id );
	assert.equal( english.language, 'en' );
	assert.equal( english.translations.ca.id, pages.menu );
	assert.equal( english.translations.es.id, pages.menuEs );

	const spanish = await translations( pages.menuEs );
	assert.equal( spanish.translations.en.id, created.id );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ created.change.id }` );
	assert.equal( log.body.summary, 'English menu drafted' );
	assert.equal( log.body.object_id, String( created.id ) );
	assert.equal( log.body.undo.possible, true );

	// A second English translation is refused.
	const again = await assistant.run( 'pressley/translation-create', { id: pages.menu, language: 'en', title: 'Menu 2' } );
	assert.equal( again.status, 409 );
	assert.equal( again.body.code, 'pressley_translation_exists' );
} );

test( 'undo removes the translation and leaves the group consistent', async () => {
	const undo = await assistant.run( 'pressley/change-undo', { id: created.change.id } );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	assert.equal( undo.body.status, 'undone' );

	const gone = await translations( created.id );
	assert.equal( gone.status, 'trash' );
	assert.deepEqual( gone.translations, {}, 'the removed draft must not belong to any translation group' );

	const menu = await translations( pages.menu );
	assert.equal( menu.translations.en, undefined );
	assert.deepEqual( menu.missing, [ 'en' ] );
	assert.equal( menu.translations.es.id, pages.menuEs );
	assert.equal( menu.translations.es.linked_back, true );

	const spanish = await translations( pages.menuEs );
	assert.equal( spanish.translations.ca.id, pages.menu );
	assert.equal( spanish.translations.en, undefined );

	// "Apply again" is refused cleanly (the group it created is gone), without touching anything.
	const redo = await admin.call( 'POST', `/pressley/v1/changes/${ created.change.id }/redo` );
	assert.equal( redo.status, 409 );
	assert.equal( ( await translations( created.id ) ).status, 'trash' );
	assert.deepEqual( ( await translations( pages.menu ) ).missing, [ 'en' ] );
} );

test( 'language-set gives a language to an unassigned page, and undo takes it away', async () => {
	const before = await translations( pages.summer );
	assert.equal( before.language, null );
	assert.deepEqual( before.missing, [ 'ca', 'es', 'en' ] );

	const create = await assistant.run( 'pressley/translation-create', { id: pages.summer, language: 'es', title: 'Horario de verano' } );
	assert.equal( create.status, 409 );
	assert.equal( create.body.code, 'pressley_no_language' );

	const set = await assistant.run( 'pressley/language-set', { id: pages.summer, language: 'ca', summary: 'Summer hours page marked as Catalan' } );
	assert.equal( set.status, 200, JSON.stringify( set.body ) );
	assert.equal( set.body.language, 'ca' );
	assert.equal( set.body.change.undoable, true );

	const after = await translations( pages.summer );
	assert.equal( after.language, 'ca' );
	assert.deepEqual( after.missing, [ 'es', 'en' ] );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ set.body.change.id }` );
	assert.equal( log.body.after, 'Català' );

	const twice = await assistant.run( 'pressley/language-set', { id: pages.summer, language: 'es' } );
	assert.equal( twice.status, 409 );
	assert.equal( twice.body.code, 'pressley_has_language' );

	const undo = await assistant.run( 'pressley/change-undo', { id: set.body.change.id } );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	const reverted = await translations( pages.summer );
	assert.equal( reverted.language, null );
	assert.deepEqual( reverted.translations, {} );
	assert.equal( reverted.status, 'publish' );

	const page = await assistant.run( 'pressley/content-get', { id: pages.summer } );
	assert.match( page.body.content, /Monday evenings/ );
} );

test( 'a translation keeps the look of its original, and adds no styling of its own', async () => {
	const styled = ( color, text ) => `<!-- wp:heading {"level":3,"style":{"color":{"text":"${ color }"}}} -->\n<h3 class="wp-block-heading has-text-color" style="color:${ color }">${ text }</h3>\n<!-- /wp:heading -->`;
	const page = await admin.call( 'POST', '/wp/v2/pages', { title: 'Cel·ler', status: 'publish', content: styled( '#7a1f1f', 'Cel·ler' ) } );
	assert.equal( page.status, 201, JSON.stringify( page.body ) );
	const id = page.body.id;
	try {
		const language = await assistant.run( 'pressley/language-set', { id, language: 'ca' } );
		assert.ok( [ 200, 409 ].includes( language.status ), JSON.stringify( language.body ) );
		const other = await assistant.run( 'pressley/translation-create', { id, language: 'en', title: 'Cellar', content: styled( '#00ff00', 'Cellar' ) } );
		assert.equal( other.status, 400, JSON.stringify( other.body ) );
		assert.equal( other.body.code, 'pressley_inline_style' );
		const same = await assistant.run( 'pressley/translation-create', { id, language: 'en', title: 'Cellar', content: styled( '#7a1f1f', 'Cellar' ) } );
		assert.equal( same.status, 200, JSON.stringify( same.body ) );
		await admin.call( 'DELETE', `/wp/v2/pages/${ same.body.id }?force=true` );
	} finally {
		await admin.call( 'DELETE', `/wp/v2/pages/${ id }?force=true` );
	}
} );

test( 'a script in the translated content is refused and nothing is created', async () => {
	const total = await logTotal();
	const attempts = [
		'<p>Hello</p><script>alert(1)</script>',
		'<p onclick="alert(1)">Hello</p>',
		'<a href="javascript:alert(1)">Click</a>',
	];
	for ( const content of attempts ) {
		const response = await assistant.run( 'pressley/translation-create', { id: pages.menu, language: 'en', title: 'Menu', content } );
		assert.equal( response.status, 400, `should refuse: ${ content }` );
		assert.equal( response.body.code, 'pressley_unsafe_html' );
	}
	assert.equal( await logTotal(), total );
	assert.deepEqual( ( await translations( pages.menu ) ).missing, [ 'en' ] );
} );

test( 'a locked page, or a page with a locked translation, gets no new translation', async () => {
	const total = await logTotal();
	const update = await assistant.run( 'pressley/content-update', { id: pages.legal, title: 'Changed' } );
	assert.equal( update.status, 403 );
	assert.equal( update.body.code, 'pressley_page_locked' );

	// Linking a translation changes the locked page's own translation group, so it is refused.
	const before = await assistant.run( 'pressley/content-get', { id: pages.legal } );
	const response = await assistant.run( 'pressley/translation-create', {
		id: pages.legal,
		language: 'en',
		title: 'Legal notice',
		content: '<!-- wp:paragraph -->\n<p>Legal information about this website.</p>\n<!-- /wp:paragraph -->',
		status: 'publish',
	} );
	assert.equal( response.status, 403, JSON.stringify( response.body ) );
	assert.equal( response.body.code, 'pressley_page_locked' );
	assert.match( response.body.message, /Legal notice/ );
	assert.match( response.body.message, /unlock it in BeNexe Pressley/ );

	const legal = await translations( pages.legal );
	assert.equal( legal.translations.en, undefined );
	assert.deepEqual( legal.missing, [ 'es', 'en' ] );
	const after = await assistant.run( 'pressley/content-get', { id: pages.legal } );
	assert.equal( after.body.content, before.body.content );
	assert.equal( after.body.modified, before.body.modified );

	// The same when the locked page is only another member of the group.
	await settings( { locked_posts: [ ...seededLocks, pages.menuEs ] } );
	try {
		const menuBefore = await assistant.run( 'pressley/content-get', { id: pages.menu } );
		const member = await assistant.run( 'pressley/translation-create', { id: pages.menu, language: 'en', title: 'Menu' } );
		assert.equal( member.status, 403, JSON.stringify( member.body ) );
		assert.equal( member.body.code, 'pressley_page_locked' );
		assert.match( member.body.message, /Menú/ );
		const menu = await translations( pages.menu );
		assert.deepEqual( menu.missing, [ 'en' ] );
		assert.equal( menu.translations.es.locked, true );
		assert.equal( menu.translations.es.linked_back, true );
		assert.equal( ( await assistant.run( 'pressley/content-get', { id: pages.menu } ) ).body.modified, menuBefore.body.modified );
	} finally {
		await settings( { locked_posts: seededLocks } );
	}
	assert.equal( await logTotal(), total );
} );

test( 'with approval mode on, a translation waits for the owner and goes live when approved', async () => {
	await settings( { require_approval: true } );
	let proposal;
	try {
		proposal = await assistant.run( 'pressley/translation-create', {
			id: pages.menu,
			language: 'en',
			title: 'Menu',
			content: '<!-- wp:paragraph -->\n<p>Lunch menu: 15 €</p>\n<!-- /wp:paragraph -->',
			status: 'publish',
			summary: 'English menu proposed',
		} );
		assert.equal( proposal.status, 200, JSON.stringify( proposal.body ) );
		assert.equal( proposal.body.pending_approval, true );
		assert.equal( proposal.body.change.status, 'pending' );

		// Nothing is live yet: the group is as it was, the new page is a draft.
		const menu = await translations( pages.menu );
		assert.equal( menu.translations.en, undefined );
		assert.deepEqual( menu.missing, [ 'en' ] );
		assert.equal( menu.translations.es.linked_back, true );
		assert.equal( ( await translations( pages.menuEs ) ).translations.en, undefined );
		assert.equal( ( await assistant.run( 'pressley/content-get', { id: proposal.body.id } ) ).body.status, 'draft' );

		// One rule in both modes: a locked page is refused, not turned into a proposal nobody can approve.
		const locked = await assistant.run( 'pressley/translation-create', { id: pages.legal, language: 'en', title: 'Legal notice' } );
		assert.equal( locked.status, 403, JSON.stringify( locked.body ) );
		assert.equal( locked.body.code, 'pressley_page_locked' );

		const detail = await admin.call( 'GET', `/pressley/v1/changes/${ proposal.body.change.id }` );
		assert.equal( detail.body.approve.possible, true, JSON.stringify( detail.body.approve ) );
		const approved = await admin.call( 'POST', `/pressley/v1/changes/${ proposal.body.change.id }/approve` );
		assert.equal( approved.status, 200, JSON.stringify( approved.body ) );
	} finally {
		await settings( { require_approval: false } );
	}

	const menu = await translations( pages.menu );
	assert.equal( menu.translations.en.id, proposal.body.id );
	assert.equal( menu.translations.en.status, 'publish' );
	assert.equal( menu.translations.en.linked_back, true );
	assert.equal( menu.translations.es.linked_back, true );
	const english = await translations( proposal.body.id );
	assert.equal( english.translations.ca.id, pages.menu );
	assert.equal( english.translations.es.id, pages.menuEs );

	const undo = await admin.call( 'POST', `/pressley/v1/changes/${ proposal.body.change.id }/undo` );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	assert.deepEqual( ( await translations( pages.menu ) ).missing, [ 'en' ] );
	assert.equal( ( await translations( pages.menuEs ) ).translations.ca.id, pages.menu );
} );

test( 'a translation is refused before anything is touched when a group member awaits approval', async () => {
	await settings( { require_approval: true } );
	let waiting;
	try {
		const proposed = await assistant.run( 'pressley/content-update', {
			id: pages.menuEs,
			replacements: [ { search: 'Menú del día', replace: 'Menú diario' } ],
			summary: 'Spanish menu wording',
		} );
		assert.equal( proposed.status, 200, JSON.stringify( proposed.body ) );
		assert.equal( proposed.body.change.status, 'pending' );
		waiting = proposed.body.change.id;

		const total = await logTotal();
		const before = await assistant.run( 'pressley/content-get', { id: pages.menu } );
		// Modified dates have one-second precision: wait, so that any rewrite would show.
		await new Promise( ( resolve ) => setTimeout( resolve, 1100 ) );
		const response = await assistant.run( 'pressley/translation-create', { id: pages.menu, language: 'en', title: 'Menu' } );
		assert.equal( response.status, 409, JSON.stringify( response.body ) );
		assert.equal( response.body.code, 'pressley_pending_approval' );
		const after = await assistant.run( 'pressley/content-get', { id: pages.menu } );
		assert.equal( after.body.modified, before.body.modified, 'the original must not be rewritten by the refusal' );
		assert.equal( after.body.content, before.body.content );
		assert.equal( await logTotal(), total );
	} finally {
		if ( waiting ) {
			await admin.call( 'POST', `/pressley/v1/changes/${ waiting }/reject` );
		}
		await settings( { require_approval: false } );
	}
	assert.deepEqual( ( await translations( pages.menu ) ).missing, [ 'en' ] );
} );

test( 'undoing an older translation keeps a newer one on the same page linked', async () => {
	const contact = await pageId( 'Contact' );
	const spanish = await assistant.run( 'pressley/translation-create', { id: contact, language: 'es', title: 'Contacto', content: '<p>Llámanos.</p>' } );
	assert.equal( spanish.status, 200, JSON.stringify( spanish.body ) );
	const english = await assistant.run( 'pressley/translation-create', { id: contact, language: 'en', title: 'Contact', content: '<p>Call us.</p>' } );
	assert.equal( english.status, 200, JSON.stringify( english.body ) );
	let group = await translations( contact );
	assert.equal( group.translations.es.id, spanish.body.id );
	assert.equal( group.translations.en.id, english.body.id );

	// The owner undoes the older one while the newer one is still applied.
	const undo = await admin.call( 'POST', `/pressley/v1/changes/${ spanish.body.change.id }/undo` );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );

	group = await translations( contact );
	assert.equal( group.translations.es, undefined );
	assert.equal( group.translations.en.id, english.body.id );
	assert.equal( group.translations.en.linked_back, true );
	assert.deepEqual( group.missing, [ 'es' ] );
	const fromEnglish = await translations( english.body.id );
	assert.equal( fromEnglish.translations.ca.id, contact );
	assert.equal( fromEnglish.translations.es, undefined, 'no group may point at the removed translation' );
	assert.deepEqual( fromEnglish.missing, [ 'es' ] );
	const removed = await translations( spanish.body.id );
	assert.equal( removed.status, 'trash' );
	assert.deepEqual( removed.translations, {} );

	// Undoing the newer one afterwards leaves the page with no translations.
	const second = await assistant.run( 'pressley/change-undo', { id: english.body.change.id } );
	assert.equal( second.status, 200, JSON.stringify( second.body ) );
	group = await translations( contact );
	assert.deepEqual( group.translations, {} );
	assert.deepEqual( group.missing, [ 'es', 'en' ] );
	assert.deepEqual( ( await translations( english.body.id ) ).translations, {} );
} );

test( 'a translation the assistant may not open is reported as taken, without its details', async () => {
	const about = await pageId( 'About us' );
	const draft = await assistant.run( 'pressley/translation-create', { id: about, language: 'es', title: 'Sobre nosotros secreto', content: '<p>Restaurante familiar.</p>' } );
	assert.equal( draft.status, 200, JSON.stringify( draft.body ) );
	const hidden = draft.body.id;

	// The owner takes it over, bins it and locks it: the assistant can no longer read it.
	assert.equal( ( await admin.call( 'POST', `/wp/v2/pages/${ hidden }`, { author: 1 } ) ).status, 200 );
	assert.equal( ( await admin.call( 'DELETE', `/wp/v2/pages/${ hidden }` ) ).status, 200 );
	await settings( { locked_posts: [ ...seededLocks, hidden ] } );
	try {
		const group = await translations( about );
		assert.equal( group.translations.es, undefined );
		assert.deepEqual( group.not_readable, [ 'es' ] );
		assert.deepEqual( group.missing, [ 'en' ] );
		assert.match( group.note, /not allowed to open/ );

		const again = await assistant.run( 'pressley/translation-create', { id: about, language: 'es', title: 'Sobre nosotros' } );
		assert.equal( again.status, 409, JSON.stringify( again.body ) );
		assert.equal( again.body.code, 'pressley_translation_exists' );
		assert.doesNotMatch( again.body.message, /secreto/ );
		assert.doesNotMatch( again.body.message, new RegExp( `\\b${ hidden }\\b` ) );
		assert.doesNotMatch( again.body.message, /trash/ );
		assert.equal( again.body.data?.id, undefined );
	} finally {
		await settings( { locked_posts: seededLocks } );
		// The owner deletes the binned page for good, so the suite can run again on the same site.
		await admin.call( 'DELETE', `/wp/v2/pages/${ hidden }?force=true` );
	}
	const cleaned = await translations( about );
	assert.equal( cleaned.translations.es, undefined );
	assert.deepEqual( cleaned.not_readable, [] );
	assert.deepEqual( cleaned.missing, [ 'es', 'en' ] );
} );

test( 'an Elementor page is only translated as a plain draft when the AI confirms it', async () => {
	const wine = await pageId( 'Wine list' );
	const input = { id: wine, language: 'es', title: 'Carta de vinos', content: '<p>Vinos tintos y blancos del Pirineo.</p>' };

	const refused = await assistant.run( 'pressley/translation-create', input );
	assert.equal( refused.status, 409 );
	assert.equal( refused.body.code, 'pressley_elementor_layout' );
	assert.match( refused.body.message, /cannot rebuild its Elementor layout/ );

	const confirmed = await assistant.run( 'pressley/translation-create', { ...input, confirm_without_layout: true } );
	assert.equal( confirmed.status, 200, JSON.stringify( confirmed.body ) );
	assert.notEqual( confirmed.body.builder, 'elementor' );
	assert.equal( confirmed.body.status, 'draft' );
	assert.ok( confirmed.body.notes.some( ( note ) => /Elementor/.test( note ) ) );
	assert.equal( ( await translations( wine ) ).translations.es.id, confirmed.body.id );

	const undo = await assistant.run( 'pressley/change-undo', { id: confirmed.body.change.id } );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	assert.equal( ( await translations( wine ) ).translations.es, undefined );
} );
