/**
 * End-to-end tests of the Elementor and WooCommerce tools, and of the policy
 * for abilities registered by other plugins, against a real WordPress with
 * Elementor, WooCommerce, Yoast SEO, ACF and Polylang (integrations blueprint):
 *
 *   node tools/playground/start.mjs --port 9425 --blueprint tools/playground/blueprint-integrations.json
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9425 node --test tools/e2e/builders.test.mjs
 *
 * The data comes from tools/playground/integrations/elementor-woo.php. The
 * tests share one site and run in order; each one leaves the data as it found
 * it (changes are undone).
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { BASE, adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
let creds;
const ids = {};

/** Encodes ability input the way PHP reads query strings. */
function query( input ) {
	const out = [];
	const encode = ( prefix, value ) => {
		if ( value === undefined || value === null ) {
			return;
		}
		if ( typeof value === 'object' ) {
			for ( const [ key, item ] of Object.entries( value ) ) {
				encode( `${ prefix }[${ key }]`, item );
			}
		} else {
			out.push( `${ encodeURIComponent( prefix ) }=${ encodeURIComponent( String( value ) ) }` );
		}
	};
	encode( 'input', input );
	return out.length ? `?${ out.join( '&' ) }` : '';
}

/** Runs an ability as the assistant with an explicit HTTP method. */
function run( method, name, input = {} ) {
	if ( method === 'GET' || method === 'DELETE' ) {
		return assistant.raw( method, `/wp-abilities/v1/abilities/${ name }/run${ query( input ) }` );
	}
	return assistant.raw( 'POST', `/wp-abilities/v1/abilities/${ name }/run`, { input } );
}
const read = ( name, input ) => run( 'GET', name, input );
const write = ( name, input ) => run( 'POST', name, input );

/** Runs an ability as the administrator. */
function adminRun( method, name, input = {} ) {
	if ( method === 'GET' || method === 'DELETE' ) {
		return admin.call( method, `/wp-abilities/v1/abilities/${ name }/run${ query( input ) }` );
	}
	return admin.call( 'POST', `/wp-abilities/v1/abilities/${ name }/run`, { input } );
}

/** Public HTML of a page, bypassing any cache. */
async function frontEnd( id ) {
	const response = await fetch( `${ BASE }/?page_id=${ id }&nocache=${ Date.now() }` );
	assert.equal( response.status, 200 );
	return response.text();
}

/** Outline plus the full settings of every element: the page as the tools see it. */
async function elementorState( id ) {
	const outline = await read( 'pressley/elementor-get', { id } );
	assert.equal( outline.status, 200, JSON.stringify( outline.body ) );
	const settings = {};
	for ( const element of outline.body.elements ) {
		const one = await read( 'pressley/elementor-get', { id, element_id: element.id } );
		assert.equal( one.status, 200, JSON.stringify( one.body ) );
		settings[ element.id ] = one.body.element;
	}
	return { outline: outline.body.elements, settings };
}

/** Price and stock as WooCommerce itself reports them. */
async function wooState( id ) {
	const response = await admin.call( 'GET', `/wc/v3/products/${ id }` );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	const { price, regular_price, sale_price, manage_stock, stock_quantity, stock_status } = response.body;
	return { price, regular_price, sale_price, manage_stock, stock_quantity, stock_status };
}

async function changeCount() {
	return ( await admin.call( 'GET', '/pressley/v1/changes' ) ).body.total;
}

async function undo( change ) {
	const response = await admin.call( 'POST', `/pressley/v1/changes/${ change }/undo` );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.status, 'undone' );
}

async function redo( change ) {
	const response = await admin.call( 'POST', `/pressley/v1/changes/${ change }/redo` );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.status, 'applied' );
}

async function findPage( title ) {
	const found = await read( 'pressley/content-list', { search: title, per_page: 50 } );
	assert.equal( found.status, 200, JSON.stringify( found.body ) );
	const page = found.body.items.find( ( item ) => item.title === title );
	assert.ok( page, `page "${ title }" should exist (seeded by tools/playground/integrations/elementor-woo.php)` );
	return page.id;
}

async function findProduct( name ) {
	const found = await read( 'pressley/products-list', { search: name, per_page: 50 } );
	assert.equal( found.status, 200, JSON.stringify( found.body ) );
	const product = found.body.items.find( ( item ) => item.name === name );
	assert.ok( product, `product "${ name }" should exist` );
	return product.id;
}

before( async () => {
	admin = await adminSession();
	const saved = await admin.call( 'POST', '/pressley/v1/settings', {
		areas: { content: true, design: false, store: true, system: false },
		allow_structural_on_live: false,
		environment: '',
		write_limit: 500,
	} );
	assert.equal( saved.status, 200, JSON.stringify( saved.body ) );
	const connected = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( connected.status, 200, JSON.stringify( connected.body ) );
	creds = { username: connected.body.username, password: connected.body.password };
	assistant = abilityClient( creds );
} );

after( async () => {
	if ( admin ) {
		await admin.call( 'POST', '/pressley/v1/settings', { areas: { store: false, system: false } } );
	}
} );

// ---------------------------------------------------------------- Elementor

test( 'the seeded Elementor pages are read the way Elementor stores them', async () => {
	ids.menu = await findPage( 'Elementor menu' );
	ids.cellar = await findPage( 'Wine cellar' );

	const detect = await read( 'pressley/site-detect' );
	assert.equal( detect.body.builder, 'elementor' );
	assert.equal( detect.body.elementor.active, true );

	const menu = await read( 'pressley/elementor-get', { id: ids.menu } );
	assert.equal( menu.status, 200, JSON.stringify( menu.body ) );
	const byType = Object.fromEntries( menu.body.elements.map( ( element ) => [ element.type, element ] ) );
	assert.ok( byType.container, 'a container' );
	assert.equal( byType.heading.texts.title, 'Our menu' );
	assert.match( byType[ 'text-editor' ].texts.editor, /Lunch menu: 15 €/ );
	assert.equal( byType.button.texts[ 'link.url' ], 'https://elroure.example/book' );
	ids.heading = byType.heading.id;
	ids.text = byType[ 'text-editor' ].id;
	ids.button = byType.button.id;

	// Atomic (V4) elements: texts sit inside {"$$type","value"} pairs.
	const cellar = await read( 'pressley/elementor-get', { id: ids.cellar } );
	assert.equal( cellar.status, 200, JSON.stringify( cellar.body ) );
	const atomic = Object.fromEntries( cellar.body.elements.map( ( element ) => [ element.type, element ] ) );
	assert.equal( atomic[ 'e-heading' ].texts[ 'title.value' ], 'Wine cellar' );
	assert.equal( atomic[ 'e-paragraph' ].texts[ 'paragraph.value' ], 'House red: 18 € a bottle' );
	assert.equal( atomic[ 'e-button' ].texts[ 'link.value.destination.value' ], 'https://elroure.example/cellar' );
	ids.atomicHeading = atomic[ 'e-heading' ].id;
	ids.atomicParagraph = atomic[ 'e-paragraph' ].id;
	ids.atomicButton = atomic[ 'e-button' ].id;

	// Elementor renders both.
	const html = await frontEnd( ids.menu );
	assert.match( html, /elementor-widget-heading/ );
	assert.match( html, /Our menu/ );
	assert.match( html, /Lunch menu: 15 €/ );
	assert.match( html, /href="https:\/\/elroure\.example\/book"/ );
	const atomicHtml = await frontEnd( ids.cellar );
	assert.match( atomicHtml, /House red: 18 € a bottle/ );
	assert.match( atomicHtml, /href="https:\/\/elroure\.example\/cellar"/ );

	const found = await read( 'pressley/content-find', { query: 'Lunch menu' } );
	const hit = found.body.results.find( ( result ) => result.id === ids.menu );
	assert.ok( hit, 'content-find looks inside Elementor widgets' );
	assert.equal( hit.matches[ 0 ].element_id, ids.text );
} );

test( 'elementor-replace-text changes the live page, and undo and redo restore it exactly', async () => {
	const original = await elementorState( ids.menu );

	const update = await write( 'pressley/elementor-replace-text', {
		id: ids.menu,
		search: 'Lunch menu: 15 €',
		replace: 'Lunch menu: 16 €',
		summary: 'Lunch menu price updated',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.replaced, 1 );
	assert.equal( update.body.change.undoable, true );
	const change = update.body.change.id;

	let html = await frontEnd( ids.menu );
	assert.match( html, /Lunch menu: 16 €/, 'the visitor sees the new price' );
	assert.doesNotMatch( html, /Lunch menu: 15 €/ );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( log.body.summary, 'Lunch menu price updated' );
	assert.equal( log.body.object_title, 'Elementor menu' );
	assert.equal( log.body.before, 'Lunch menu: 15 €' );
	assert.equal( log.body.after, 'Lunch menu: 16 €' );
	assert.equal( log.body.undo.exact, true );
	const edited = await elementorState( ids.menu );

	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original, 'undo restores every setting exactly' );
	html = await frontEnd( ids.menu );
	assert.match( html, /Lunch menu: 15 €/ );

	await redo( change );
	assert.deepEqual( await elementorState( ids.menu ), edited, 'redo puts the edit back exactly' );
	assert.match( await frontEnd( ids.menu ), /Lunch menu: 16 €/ );

	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'elementor-update-element changes one setting, and undo and redo restore it exactly', async () => {
	const original = await elementorState( ids.menu );

	const update = await write( 'pressley/elementor-update-element', {
		id: ids.menu,
		element_id: ids.heading,
		settings: { title: 'Our winter menu' },
		summary: 'Heading renamed',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	const change = update.body.change.id;

	const element = await read( 'pressley/elementor-get', { id: ids.menu, element_id: ids.heading } );
	assert.equal( element.body.element.settings.title, 'Our winter menu' );
	assert.equal( element.body.element.settings.header_size, 'h2', 'other settings are kept' );
	assert.match( await frontEnd( ids.menu ), /Our winter menu/ );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( log.body.before, 'Our menu' );
	assert.equal( log.body.after, 'Our winter menu' );
	const edited = await elementorState( ids.menu );

	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original );
	assert.doesNotMatch( await frontEnd( ids.menu ), /Our winter menu/ );

	await redo( change );
	assert.deepEqual( await elementorState( ids.menu ), edited );

	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'undo of a replacement whose new text was already in the same setting restores exactly', async () => {
	const original = await elementorState( ids.menu );

	// "42 €" is already the tasting menu price: only the lunch price changes.
	const update = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: '15 €', replace: '42 €', summary: 'Lunch price' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.replaced, 1 );
	const change = update.body.change.id;
	const edited = await elementorState( ids.menu );
	assert.match( edited.settings[ ids.text ].settings.editor, /Lunch menu: 42 €.*Tasting menu: 42 €/ );

	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original, 'the tasting menu keeps its 42 €' );
	assert.match( await frontEnd( ids.menu ), /Tasting menu: 42 €/ );

	await redo( change );
	assert.deepEqual( await elementorState( ids.menu ), edited );
	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'undo of a replacement that runs into the text around it restores exactly', async () => {
	const original = await elementorState( ids.menu );

	// ": 15 €" becomes ":   " (three spaces): the two new spaces cannot be told
	// apart from the one before them, so running the replacement backwards
	// would give ":15 € " instead of ": 15 €".
	const update = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: '15 €', replace: '  ', summary: 'Lunch price removed' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	const change = update.body.change.id;
	const log = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( log.body.undo.exact, true );
	const edited = await elementorState( ids.menu );

	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original, 'the text around the replacement is unchanged' );
	await redo( change );
	assert.deepEqual( await elementorState( ids.menu ), edited );
	await undo( change );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'elementor-replace-text can delete text, and undo puts it back', async () => {
	const original = await elementorState( ids.menu );

	const update = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: '<p>Tasting menu: 42 €</p>', replace: '', summary: 'Tasting menu removed' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.replaced, 1 );
	const html = await frontEnd( ids.menu );
	assert.doesNotMatch( html, /Tasting menu/ );
	assert.match( html, /Lunch menu: 15 €/ );

	await undo( update.body.change.id );
	assert.deepEqual( await elementorState( ids.menu ), original );
	assert.match( await frontEnd( ids.menu ), /Tasting menu: 42 €/ );
} );

test( 'element_id limits elementor-replace-text to that element and everything inside it', async () => {
	const original = await elementorState( ids.menu );
	const container = original.outline.find( ( element ) => element.type === 'container' ).id;

	const inside = await write( 'pressley/elementor-replace-text', { id: ids.menu, element_id: container, search: 'Lunch menu: 15 €', replace: 'Lunch menu: 17 €', summary: 'Lunch price' } );
	assert.equal( inside.status, 200, JSON.stringify( inside.body ) );
	assert.deepEqual( inside.body.elements, [ ids.text ] );
	assert.match( await frontEnd( ids.menu ), /Lunch menu: 17 €/ );
	await undo( inside.body.change.id );
	assert.deepEqual( await elementorState( ids.menu ), original );

	const elsewhere = await write( 'pressley/elementor-replace-text', { id: ids.menu, element_id: ids.heading, search: 'Lunch menu: 15 €', replace: 'Lunch menu: 17 €' } );
	assert.equal( elsewhere.status, 404 );
	assert.equal( elsewhere.body.code, 'pressley_text_not_found' );
	const missing = await write( 'pressley/elementor-replace-text', { id: ids.menu, element_id: 'zzzzzzz', search: 'Lunch', replace: 'Dinner' } );
	assert.equal( missing.status, 404 );
	assert.equal( missing.body.code, 'pressley_not_found' );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'an exact undo only takes back its own replacement and keeps later edits elsewhere on the page', async () => {
	const original = await elementorState( ids.menu );

	const price = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: 'Lunch menu: 15 €', replace: 'Lunch menu: 16 €', summary: 'Lunch price' } );
	assert.equal( price.status, 200, JSON.stringify( price.body ) );
	const heading = await write( 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.heading, settings: { title: 'Our winter menu' }, summary: 'Heading' } );
	assert.equal( heading.status, 200, JSON.stringify( heading.body ) );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ price.body.change.id }` );
	assert.equal( log.body.undo.later, 1 );
	assert.equal( log.body.undo.exact, true, 'the later edit did not touch the replaced text' );
	await undo( price.body.change.id );
	const state = await elementorState( ids.menu );
	assert.equal( state.settings[ ids.text ].settings.editor, original.settings[ ids.text ].settings.editor );
	assert.equal( state.settings[ ids.heading ].settings.title, 'Our winter menu', 'the later edit is kept' );

	// Back to the seeded page.
	const back = await write( 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.heading, settings: { title: 'Our menu' } } );
	assert.equal( back.status, 200, JSON.stringify( back.body ) );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'undoing a replacement can never turn later text into markup that was never checked', async () => {
	const original = await elementorState( ids.menu );

	// 1. Every "<p" becomes "QQ": no new tag, so this is allowed.
	const first = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: '<p', replace: 'QQ', all: true } );
	assert.equal( first.status, 200, JSON.stringify( first.body ) );
	assert.equal( first.body.replaced, 2 );
	// 2. Plain text (no "<") that would become an event handler if "QQ" turned back into "<p".
	const second = await write( 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.text, settings: { editor: 'QQ onmouseover="alert(1)">x QQ>y' } } );
	assert.equal( second.status, 200, JSON.stringify( second.body ) );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ first.body.change.id }` );
	assert.equal( log.body.undo.exact, false, 'the replaced text was edited since' );

	// 3. Undo the first change, as the assistant and as the owner would.
	const undone = await write( 'pressley/change-undo', { id: first.body.change.id } );
	assert.equal( undone.status, 200, JSON.stringify( undone.body ) );
	const state = await elementorState( ids.menu );
	assert.doesNotMatch( state.settings[ ids.text ].settings.editor, /onmouseover/ );
	assert.deepEqual( state, original, 'the copy from before the change is restored instead' );
	assert.doesNotMatch( await frontEnd( ids.menu ), /onmouseover/ );
} );

test( 'custom CSS in Elementor is the owner\'s: never written or changed, and never in the way of other edits', async () => {
	const original = await elementorState( ids.menu );
	const css = original.settings[ ids.heading ].settings.custom_css;
	assert.match( css, /@import/ );

	const colour = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: '#7a1f1f', replace: '#8b2f2f' } );
	assert.equal( colour.status, 400, JSON.stringify( colour.body ) );
	assert.equal( colour.body.code, 'pressley_custom_code' );

	for ( const custom_css of [
		'selector { color: red; }',
		`${ css }\n@import url(https://evil.example/x.css);`,
		css.replace( 'fonts.googleapis.com', 'evil.example' ),
		`${ css }\nselector { background: url(java/**/script:alert(1)); }`,
	] ) {
		const response = await write( 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.heading, settings: { custom_css } } );
		assert.equal( response.status, 400, `should refuse ${ custom_css }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, 'pressley_custom_code' );
	}
	assert.deepEqual( await elementorState( ids.menu ), original );

	// The heading that carries it can still be edited.
	const title = await write( 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.heading, settings: { title: 'Our dishes' }, summary: 'Heading' } );
	assert.equal( title.status, 200, JSON.stringify( title.body ) );
	assert.equal( ( await elementorState( ids.menu ) ).settings[ ids.heading ].settings.custom_css, css );
	await undo( title.body.change.id );
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'Elementor style fields take a value, not a way out of it into custom CSS', async () => {
	const original = await elementorState( ids.menu );
	const set = ( element_id, settings ) => write( 'pressley/elementor-update-element', { id: ids.menu, element_id, settings, summary: 'Style field' } );
	for ( const [ element_id, settings ] of [
		[ ids.heading, { title_color: 'red;position:fixed;inset:0' } ],
		[ ids.heading, { title_color: 'red}body{display:none' } ],
		[ ids.heading, { title_color_mobile: 'red;}body{display:none' } ],
		[ ids.heading, { typography_typography: 'custom', typography_font_size: { unit: 'px', size: '20px;position:fixed', sizes: [] } } ],
		[ ids.button, { button_text_color: 'url(https://evil.example/x)' } ],
		[ ids.heading, { unheard_of_color: 'red;position:fixed' } ],
	] ) {
		const response = await set( element_id, settings );
		assert.equal( response.status, 400, `should refuse ${ JSON.stringify( settings ) }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, 'pressley_custom_code' );
	}
	assert.deepEqual( await elementorState( ids.menu ), original );

	for ( const [ element_id, settings ] of [
		[ ids.heading, { title_color: '#7a1f1f' } ],
		[ ids.heading, { title_color: 'rgba(122, 31, 31, 0.8)', typography_typography: 'custom', typography_font_size: { unit: 'px', size: 20, sizes: [] } } ],
		// Not a style field: braces and semicolons are just text.
		[ ids.heading, { title: 'Lunch; from 13 h {weekdays}' } ],
	] ) {
		const response = await set( element_id, settings );
		assert.equal( response.status, 200, `should accept ${ JSON.stringify( settings ) }: ${ JSON.stringify( response.body ) }` );
		await undo( response.body.change.id );
	}
	assert.deepEqual( await elementorState( ids.menu ), original );
} );

test( 'atomic (V4) styles are not accepted from the assistant, unless the page already has them', async () => {
	const variants = ( color ) => [ { meta: { breakpoint: 'desktop', state: null }, props: { color: { $$type: 'color', value: color }, position: { $$type: 'string', value: 'fixed' } }, custom_css: null } ];
	const tree = ( id, styles, title = 'Christmas menu' ) => JSON.stringify( [
		{
			id, elType: 'widget', widgetType: 'e-heading', settings: { title: { $$type: 'escaped-html', value: title } }, elements: [],
			styles, editor_settings: [], version: '0.4',
		},
	] );
	const original = await elementorState( ids.cellar );
	const styled = { 'e-1-a': { id: 'e-1-a', label: 'local', type: 'class', variants: variants( '#ff0000' ) } };
	const refused = await write( 'pressley/elementor-set-data', { id: ids.cellar, data: tree( 'c1d2e3f', styled ) } );
	assert.equal( refused.status, 400, JSON.stringify( refused.body ) );
	assert.equal( refused.body.code, 'pressley_custom_code' );
	assert.deepEqual( await elementorState( ids.cellar ), original );

	// Styles the owner made can be kept when the page is rebuilt, but not altered.
	const owner = await adminRun( 'POST', 'pressley/elementor-set-data', { id: ids.cellar, data: tree( 'c1d2e3f', styled ) } );
	assert.equal( owner.status, 400, 'no tool writes custom CSS, whoever runs it' );
	const seeded = await admin.call( 'POST', `/pressley-e2e/v1/elementor-data/${ ids.cellar }`, { data: tree( 'c1d2e3f', styled ) } );
	assert.equal( seeded.status, 200, JSON.stringify( seeded.body ) );
	try {
		const kept = await write( 'pressley/elementor-set-data', { id: ids.cellar, data: tree( 'c9d9e9f', { 'e-2-b': { ...styled[ 'e-1-a' ], id: 'e-2-b' } }, 'New title' ), summary: 'Rebuilt' } );
		assert.equal( kept.status, 200, JSON.stringify( kept.body ) );
		const altered = await write( 'pressley/elementor-set-data', { id: ids.cellar, data: tree( 'c9d9e9f', { 'e-2-b': { ...styled[ 'e-1-a' ], id: 'e-2-b', variants: variants( '#00ff00' ) } } ) } );
		assert.equal( altered.status, 400, JSON.stringify( altered.body ) );
		assert.equal( altered.body.code, 'pressley_custom_code' );
	} finally {
		const restored = await admin.call( 'POST', `/pressley-e2e/v1/elementor-data/${ ids.cellar }`, { data: seeded.body.previous } );
		assert.equal( restored.status, 200 );
	}
	assert.deepEqual( await elementorState( ids.cellar ), original );
} );

test( 'scripts, handlers and script links in Elementor settings are refused and change nothing', async () => {
	const original = await elementorState( ids.menu );
	const originalAtomic = await elementorState( ids.cellar );
	const count = await changeCount();

	const attempts = [
		[ 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.button, settings: { link: { url: 'javascript:alert(1)', is_external: '', nofollow: '', custom_attributes: '' } } } ],
		[ 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.button, settings: { link: { url: ' JaVaScRiPt:alert(1)' } } } ],
		[ 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.button, settings: { link: { url: 'https://elroure.example/book', custom_attributes: 'onclick|alert(1)' } } } ],
		[ 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.text, settings: { editor: '<p>Lunch</p><script>alert(1)</script>' } } ],
		[ 'pressley/elementor-update-element', { id: ids.menu, element_id: ids.text, settings: { editor: '<p onmouseover="alert(1)">Lunch</p>' } } ],
		[ 'pressley/elementor-replace-text', { id: ids.menu, search: 'Tasting menu: 42 €', replace: '<img src=x onerror=alert(1)>' } ],
		[ 'pressley/elementor-replace-text', { id: ids.menu, search: 'https://elroure.example/book', replace: 'javascript:alert(1)' } ],
		// Atomic (V4) link and custom attribute.
		[ 'pressley/elementor-update-element', { id: ids.cellar, element_id: ids.atomicButton, settings: { link: { $$type: 'link', value: { destination: { $$type: 'url', value: 'javascript:alert(1)' } } } } } ],
		[ 'pressley/elementor-update-element', { id: ids.cellar, element_id: ids.atomicButton, settings: { attributes: { $$type: 'attributes', value: [ { $$type: 'key-value', value: { key: { $$type: 'string', value: 'onclick' }, value: { $$type: 'string', value: 'alert(1)' } } } ] } } } ],
		[ 'pressley/elementor-replace-text', { id: ids.cellar, search: 'https://elroure.example/cellar', replace: 'javascript:alert(1)' } ],
		// Atomic attribute names that print as an event handler, and values that break out of their quotes.
		...[ 'x onclick', 'onclick=alert(1)//', ' ONCLICK ', 'on-click', 'x-on:click', 'srcdoc', 'data-x"' ].map( ( key ) => [
			'pressley/elementor-update-element',
			{ id: ids.cellar, element_id: ids.atomicButton, settings: { attributes: { $$type: 'attributes', value: [ { $$type: 'key-value', value: { key: { $$type: 'string', value: key }, value: { $$type: 'string', value: 'alert(1)' } } } ] } } },
		] ),
		[ 'pressley/elementor-update-element', { id: ids.cellar, element_id: ids.atomicButton, settings: { attributes: { $$type: 'attributes', value: [ { $$type: 'key-value', value: { key: { $$type: 'string', value: 'data-x' }, value: { $$type: 'string', value: 'x" onclick="alert(1)' } } } ] } } } ],
	];
	for ( const [ name, input ] of attempts ) {
		const response = await write( name, input );
		assert.equal( response.status, 400, `should refuse ${ JSON.stringify( input ) }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, 'pressley_unsafe_html' );
	}

	assert.deepEqual( await elementorState( ids.menu ), original, 'the classic page is untouched' );
	assert.deepEqual( await elementorState( ids.cellar ), originalAtomic, 'the atomic page is untouched' );
	assert.equal( await changeCount(), count, 'refusals are not logged as changes' );
	assert.doesNotMatch( await frontEnd( ids.menu ), /alert\(1\)/ );
} );

test( 'atomic (V4) elements can be edited without breaking their structure', async () => {
	const original = await elementorState( ids.cellar );

	// The type tags are structure, not text.
	const tag = await write( 'pressley/elementor-replace-text', { id: ids.cellar, search: 'escaped-html', replace: 'x' } );
	assert.equal( tag.status, 404 );

	const price = await write( 'pressley/elementor-replace-text', { id: ids.cellar, search: '18 €', replace: '19 €', summary: 'House red price' } );
	assert.equal( price.status, 200, JSON.stringify( price.body ) );

	// A plain value keeps the setting's type tag.
	const heading = await write( 'pressley/elementor-update-element', {
		id: ids.cellar,
		element_id: ids.atomicHeading,
		settings: { title: 'Our wines' },
		summary: 'Cellar heading',
	} );
	assert.equal( heading.status, 200, JSON.stringify( heading.body ) );
	const element = await read( 'pressley/elementor-get', { id: ids.cellar, element_id: ids.atomicHeading } );
	assert.deepEqual( element.body.element.settings.title, { $$type: 'escaped-html', value: 'Our wines' } );

	const html = await frontEnd( ids.cellar );
	assert.match( html, /Our wines/ );
	assert.match( html, /House red: 19 € a bottle/ );

	await undo( heading.body.change.id );
	await undo( price.body.change.id );
	assert.deepEqual( await elementorState( ids.cellar ), original );
	assert.match( await frontEnd( ids.cellar ), /House red: 18 € a bottle/ );
} );

test( 'Elementor\'s last-editor record follows the assistant\'s changes through undo and apply again', async () => {
	const original = await elementorState( ids.cellar );
	const trust = async () => {
		const response = await admin.call( 'GET', `/pressley-e2e/v1/elementor-trust/${ ids.cellar }` );
		assert.equal( response.status, 200, JSON.stringify( response.body ) );
		return response.body;
	};
	const before = await trust();

	const attributes = { $$type: 'attributes', value: [ { $$type: 'key-value', value: { key: { $$type: 'string', value: 'data-track' }, value: { $$type: 'string', value: 'cellar' } } } ] };
	const update = await write( 'pressley/elementor-update-element', { id: ids.cellar, element_id: ids.atomicButton, settings: { attributes }, summary: 'Tracking attribute' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	const change = update.body.change.id;
	const mine = await trust();
	assert.equal( mine.login, creds.username, 'the assistant is recorded as the last editor' );
	assert.notEqual( mine.trusted, true, 'what the assistant wrote is not trusted as unfiltered' );

	await undo( change );
	assert.deepEqual( await trust(), before, 'undo puts the earlier record back' );
	assert.deepEqual( await elementorState( ids.cellar ), original );

	// The owner clicks Apply again: the content is still the assistant's work.
	await redo( change );
	assert.deepEqual( await trust(), mine, 'apply again does not make the owner the last editor' );

	await undo( change );
	assert.deepEqual( await trust(), before );
	assert.deepEqual( await elementorState( ids.cellar ), original );
} );

test( 'elementor-set-data rebuilds a page after checking it, and undo brings the old one back', async () => {
	const original = await elementorState( ids.menu );
	const tree = [
		{
			id: 'b1c2d3e',
			elType: 'container',
			settings: { content_width: 'boxed' },
			elements: [
				{ id: 'b4c5d6e', elType: 'widget', widgetType: 'heading', settings: { title: 'Christmas menu' }, elements: [] },
				{ id: 'b7c8d9e', elType: 'widget', widgetType: 'text-editor', settings: { editor: '<p>Five courses, 65 €.</p>' }, elements: [] },
			],
		},
	];

	const unsafe = structuredClone( tree );
	unsafe[ 0 ].elements[ 1 ].settings.editor = '<p>Five courses</p><script>alert(1)</script>';
	const refused = await write( 'pressley/elementor-set-data', { id: ids.menu, data: JSON.stringify( unsafe ) } );
	assert.equal( refused.status, 400 );
	assert.equal( refused.body.code, 'pressley_unsafe_html' );

	const malformed = await write( 'pressley/elementor-set-data', { id: ids.menu, data: '[{"elType":"widget"}]' } );
	assert.equal( malformed.status, 400 );
	assert.equal( malformed.body.code, 'pressley_bad_json' );
	assert.deepEqual( await elementorState( ids.menu ), original );

	const rebuilt = await write( 'pressley/elementor-set-data', { id: ids.menu, data: JSON.stringify( tree ), summary: 'Christmas menu page' } );
	assert.equal( rebuilt.status, 200, JSON.stringify( rebuilt.body ) );
	assert.equal( rebuilt.body.elements, 3 );
	const html = await frontEnd( ids.menu );
	assert.match( html, /Christmas menu/ );
	assert.match( html, /Five courses, 65 €\./ );

	await undo( rebuilt.body.change.id );
	assert.deepEqual( await elementorState( ids.menu ), original );
	assert.match( await frontEnd( ids.menu ), /Lunch menu: 15 €/ );
} );

test( 'a locked Elementor page can never be modified', async () => {
	const status = await admin.call( 'GET', '/pressley/v1/status' );
	const locked = status.body.settings.locked_posts;
	await admin.call( 'POST', '/pressley/v1/settings', { locked_posts: [ ...locked, ids.menu ] } );
	try {
		const response = await write( 'pressley/elementor-replace-text', { id: ids.menu, search: 'Lunch menu: 15 €', replace: 'Lunch menu: 1 €' } );
		assert.equal( response.status, 403 );
		assert.equal( response.body.code, 'pressley_page_locked' );
	} finally {
		await admin.call( 'POST', '/pressley/v1/settings', { locked_posts: locked } );
	}
	assert.match( await frontEnd( ids.menu ), /Lunch menu: 15 €/ );
} );

test( 'elementor-css-regenerate needs the System area', async () => {
	const off = await write( 'pressley/elementor-css-regenerate', { id: ids.menu } );
	assert.equal( off.status, 403 );
	assert.equal( off.body.code, 'pressley_area_disabled' );

	await admin.call( 'POST', '/pressley/v1/settings', { areas: { system: true } } );
	try {
		const one = await write( 'pressley/elementor-css-regenerate', { id: ids.menu, summary: 'Menu page CSS rebuilt' } );
		assert.equal( one.status, 200, JSON.stringify( one.body ) );
		assert.equal( one.body.regenerated, true );
		const all = await write( 'pressley/elementor-css-regenerate', {} );
		assert.equal( all.status, 200, JSON.stringify( all.body ) );
	} finally {
		await admin.call( 'POST', '/pressley/v1/settings', { areas: { system: false } } );
	}
	const html = await frontEnd( ids.menu );
	assert.match( html, /Lunch menu: 15 €/, 'the page still renders after its CSS was cleared' );
} );

// -------------------------------------------------------------- WooCommerce

test( 'the seeded shop is read through WooCommerce', async () => {
	ids.voucher = await findProduct( 'Gift voucher 50 €' );
	ids.daily = await findProduct( 'Menu of the day' );

	const voucher = await read( 'pressley/product-get', { id: ids.voucher } );
	assert.equal( voucher.status, 200, JSON.stringify( voucher.body ) );
	assert.equal( voucher.body.type, 'simple' );
	assert.equal( voucher.body.regular_price, '50' );
	assert.equal( voucher.body.price, '50' );
	assert.equal( voucher.body.stock_quantity, 20 );

	const daily = await read( 'pressley/product-get', { id: ids.daily } );
	assert.equal( daily.body.type, 'variable' );
	assert.equal( daily.body.variations.length, 2 );
	const prices = daily.body.variations.map( ( variation ) => variation.regular_price ).sort();
	assert.deepEqual( prices, [ '15', '9' ] );
	assert.equal( daily.body.price, '9', 'a variable product costs from its cheapest variation' );
	ids.half = daily.body.variations.find( ( variation ) => variation.regular_price === '9' ).id;

	const instock = await read( 'pressley/products-list', { stock_status: 'instock' } );
	assert.ok( instock.body.items.some( ( item ) => item.id === ids.voucher ) );
} );

test( 'product-update changes price and stock, and undo and redo restore both exactly', async () => {
	const original = await wooState( ids.voucher );
	assert.equal( original.regular_price, '50' );
	assert.equal( original.stock_quantity, 20 );

	const update = await write( 'pressley/product-update', {
		id: ids.voucher,
		regular_price: '55',
		stock_quantity: 12,
		summary: 'Voucher price and stock',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.regular_price, '55' );
	assert.equal( update.body.stock_quantity, 12 );
	const change = update.body.change.id;

	const edited = await wooState( ids.voucher );
	assert.equal( edited.price, '55', 'WooCommerce charges the new price' );
	assert.equal( edited.stock_quantity, 12 );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( log.body.object_title, 'Gift voucher 50 €' );
	assert.match( log.body.before, /50/ );
	assert.match( log.body.before, /20/ );
	assert.match( log.body.after, /55/ );
	assert.match( log.body.after, /12/ );

	await undo( change );
	assert.deepEqual( await wooState( ids.voucher ), original, 'price and stock are back exactly' );

	await redo( change );
	assert.deepEqual( await wooState( ids.voucher ), edited );

	await undo( change );
	assert.deepEqual( await wooState( ids.voucher ), original );
} );

test( 'undoing a stock change on a product sold out by hand makes it sold out again', async () => {
	const box = await findProduct( 'Tasting box' );
	const original = await wooState( box );
	assert.equal( original.manage_stock, false );
	assert.equal( original.stock_status, 'outofstock' );

	const update = await write( 'pressley/product-update', { id: box, stock_quantity: 10, summary: 'Tasting boxes back' } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	const edited = await wooState( box );
	assert.equal( edited.manage_stock, true );
	assert.equal( edited.stock_quantity, 10 );
	assert.equal( edited.stock_status, 'instock' );

	await undo( update.body.change.id );
	assert.deepEqual( await wooState( box ), original, 'the product cannot be bought again after the undo' );
	await redo( update.body.change.id );
	assert.deepEqual( await wooState( box ), edited );
	await undo( update.body.change.id );
	assert.deepEqual( await wooState( box ), original );
} );

test( 'prices are checked, and variations are changed by their own ID', async () => {
	const original = await wooState( ids.voucher );
	const count = await changeCount();
	for ( const input of [
		{ id: ids.voucher, regular_price: '16,50' },
		{ id: ids.voucher, regular_price: '-1' },
		{ id: ids.voucher, sale_price: '60' },
	] ) {
		const response = await write( 'pressley/product-update', input );
		assert.equal( response.status, 400, JSON.stringify( input ) );
		assert.equal( response.body.code, 'pressley_bad_price' );
	}
	const parent = await write( 'pressley/product-update', { id: ids.daily, regular_price: '12' } );
	assert.equal( parent.status, 400 );
	assert.equal( parent.body.code, 'pressley_variable_price' );
	const script = await write( 'pressley/product-update', { id: ids.voucher, description: '<p>Gift</p><script>alert(1)</script>' } );
	assert.equal( script.status, 400 );
	assert.equal( script.body.code, 'pressley_unsafe_html' );
	assert.deepEqual( await wooState( ids.voucher ), original );
	assert.equal( await changeCount(), count );

	const before = await wooState( ids.half );
	const variation = await write( 'pressley/product-update', { id: ids.half, regular_price: '8', summary: 'Half menu cheaper' } );
	assert.equal( variation.status, 200, JSON.stringify( variation.body ) );
	assert.equal( ( await wooState( ids.half ) ).price, '8' );
	await undo( variation.body.change.id );
	assert.deepEqual( await wooState( ids.half ), before );
} );

test( 'orders-list never includes customer names, e-mail or address', async () => {
	const orders = await read( 'pressley/orders-list' );
	assert.equal( orders.status, 200, JSON.stringify( orders.body ) );
	assert.ok( orders.body.orders.length >= 1 );
	const order = orders.body.orders.find( ( item ) => item.items.some( ( line ) => line.name === 'Gift voucher 50 €' ) );
	assert.ok( order, 'the seeded order is listed' );
	assert.equal( order.total, '50.00' );
	ids.order = Number( order.number );

	const text = JSON.stringify( orders.body );
	for ( const secret of [ 'Marta', 'Puig', 'marta.puig@example.com', 'Carrer Major', '+376 111 222', 'AD500', 'Andorra la Vella', 'billing', 'shipping', 'email', 'phone' ] ) {
		assert.ok( ! text.includes( secret ), `orders-list must not include "${ secret }"` );
	}

	const processing = await read( 'pressley/orders-list', { status: 'processing' } );
	assert.ok( processing.body.orders.every( ( item ) => item.status === 'processing' ) );
} );

// ------------------------------------------------- Other plugins' abilities

test( 'as the assistant, other plugins\' abilities that bypass Pressley are refused and change nothing', async () => {
	const voucher = await wooState( ids.voucher );
	const orderBefore = await admin.call( 'GET', `/wc/v3/orders/${ ids.order }` );
	assert.equal( orderBefore.status, 200, JSON.stringify( orderBefore.body ) );
	const count = await changeCount();

	const refused = [
		[ 'GET', 'woocommerce/orders-query', {}, 'pressley_personal_data', /pressley\/orders-list/ ],
		[ 'GET', 'woocommerce/order-notes-query', { id: ids.order }, 'pressley_personal_data', /pressley\/orders-list/ ],
		[ 'POST', 'woocommerce/product-update', { id: ids.voucher, name: 'Hacked' }, 'pressley_use_pressley_tool', /pressley\/product-update/ ],
		[ 'POST', 'woocommerce/product-create', { name: 'Hacked product' }, 'pressley_foreign_ability_blocked', /may not use woocommerce\/product-create/ ],
		[ 'DELETE', 'woocommerce/product-delete', { id: ids.voucher }, 'pressley_foreign_ability_blocked', /deletes/ ],
		[ 'POST', 'woocommerce/order-update-status', { id: ids.order, status: 'cancelled' }, 'pressley_foreign_ability_blocked', /orders/ ],
		[ 'POST', 'woocommerce/order-add-note', { id: ids.order, note: 'Hello' }, 'pressley_foreign_ability_blocked', /orders/ ],
		[ 'POST', 'yoast-seo/set-xml-sitemap-status', { enabled: false }, 'pressley_foreign_ability_blocked', /settings/ ],
		[
			'POST',
			'acf/register-field-group',
			{ title: 'Hacked', fields: [ { label: 'Hacked', name: 'hacked', type: 'text' } ], location: [ [ { param: 'post_type', operator: '==', value: 'post' } ] ] },
			'pressley_foreign_ability_blocked',
			/structure/,
		],
	];
	for ( const [ method, name, input, code, mentions ] of refused ) {
		const response = await run( method, name, input );
		assert.equal( response.status, 403, `${ name }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, code, name );
		assert.match( response.body.message, mentions, name );
		assert.ok( ! JSON.stringify( response.body ).includes( 'marta.puig@example.com' ), 'no customer data in a refusal' );
	}

	assert.deepEqual( await wooState( ids.voucher ), voucher );
	const product = await admin.call( 'GET', `/wc/v3/products/${ ids.voucher }` );
	assert.equal( product.body.name, 'Gift voucher 50 €' );
	assert.equal( product.body.status, 'publish' );
	const orderAfter = await admin.call( 'GET', `/wc/v3/orders/${ ids.order }` );
	assert.equal( orderAfter.body.status, orderBefore.body.status );
	const notes = await admin.call( 'GET', `/wc/v3/orders/${ ids.order }/notes` );
	assert.ok( ! JSON.stringify( notes.body ).includes( 'Hello' ) );
	const created = await admin.call( 'GET', '/wc/v3/products?search=Hacked' );
	assert.equal( created.body.length, 0 );
	assert.equal( await changeCount(), count );
} );

test( 'as the assistant, read-only abilities without personal data still work', async () => {
	const products = await run( 'GET', 'woocommerce/products-query', {} );
	assert.equal( products.status, 200, JSON.stringify( products.body ) );
	assert.ok( JSON.stringify( products.body ).includes( 'Gift voucher 50 €' ) );

	const me = await run( 'GET', 'core/get-user-info', {} );
	assert.equal( me.status, 200, JSON.stringify( me.body ) );

	// Reading the shop still needs the Store area, as with Pressley's own tools.
	await admin.call( 'POST', '/pressley/v1/settings', { areas: { store: false } } );
	try {
		const off = await run( 'GET', 'woocommerce/products-query', {} );
		assert.equal( off.status, 403, JSON.stringify( off.body ) );
		assert.equal( off.body.code, 'pressley_area_disabled' );
		assert.ok( ! JSON.stringify( off.body ).includes( 'Gift voucher' ) );
		const own = await read( 'pressley/products-list' );
		assert.equal( own.status, 403, JSON.stringify( own.body ) );
		assert.equal( ( await run( 'GET', 'core/get-user-info', {} ) ).status, 200, 'content is always readable' );
	} finally {
		await admin.call( 'POST', '/pressley/v1/settings', { areas: { store: true } } );
	}
} );

test( 'the refusals also hold over MCP, which runs abilities without the REST permission check', async ( t ) => {
	const auth = 'Basic ' + Buffer.from( `${ creds.username }:${ creds.password }` ).toString( 'base64' );
	const endpoint = `${ BASE }/wp-json/mcp/mcp-adapter-default-server`;
	const probe = await fetch( endpoint, { method: 'OPTIONS' } );
	if ( probe.status === 404 ) {
		// The MCP Adapter ships inside Elementor 4.x, which the integrations blueprint installs.
		const detect = await read( 'pressley/site-detect' );
		const major = Number.parseInt( String( detect.body?.elementor?.version || '0' ), 10 );
		assert.ok( major < 4, `Elementor ${ detect.body?.elementor?.version } is active but its MCP Adapter route is missing, so the refusals over MCP cannot be tested` );
		t.skip( 'no MCP Adapter on this site' );
		return;
	}
	let session = null;
	const rpc = async ( id, method, params ) => {
		const response = await fetch( endpoint, {
			method: 'POST',
			headers: {
				authorization: auth,
				'content-type': 'application/json',
				accept: 'application/json, text/event-stream',
				'mcp-protocol-version': '2025-06-18',
				...( session ? { 'mcp-session-id': session } : {} ),
			},
			body: JSON.stringify( { jsonrpc: '2.0', id, method, params } ),
		} );
		session = session || response.headers.get( 'mcp-session-id' );
		return { status: response.status, body: await response.json() };
	};
	const init = await rpc( 1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'pressley-e2e', version: '1' } } );
	assert.equal( init.status, 200, JSON.stringify( init.body ) );

	const execute = ( id, name, parameters ) => rpc( id, 'tools/call', { name: 'mcp-adapter-execute-ability', arguments: { ability_name: name, parameters } } );
	const orders = await execute( 2, 'woocommerce/orders-query', {} );
	assert.equal( orders.body.result.isError, true, JSON.stringify( orders.body ) );
	assert.match( orders.body.result.content[ 0 ].text, /pressley\/orders-list/ );
	assert.ok( ! JSON.stringify( orders.body ).includes( 'marta.puig@example.com' ) );

	const update = await execute( 3, 'woocommerce/product-update', { id: ids.voucher, name: 'Hacked over MCP' } );
	assert.equal( update.body.result.isError, true, JSON.stringify( update.body ) );
	assert.match( update.body.result.content[ 0 ].text, /pressley\/product-update/ );
	assert.equal( ( await admin.call( 'GET', `/wc/v3/products/${ ids.voucher }` ) ).body.name, 'Gift voucher 50 €' );

	const allowed = await execute( 4, 'woocommerce/products-query', {} );
	assert.notEqual( allowed.body.result.isError, true, JSON.stringify( allowed.body ) );
} );

test( 'as an administrator, other plugins\' abilities are untouched by the policy', async () => {
	const orders = await adminRun( 'GET', 'woocommerce/orders-query', {} );
	assert.equal( orders.status, 200, JSON.stringify( orders.body ) );
	assert.ok( JSON.stringify( orders.body ).includes( 'marta.puig@example.com' ), 'the owner sees customer data' );

	const notes = await adminRun( 'GET', 'woocommerce/order-notes-query', { id: ids.order } );
	assert.equal( notes.status, 200, JSON.stringify( notes.body ) );

	const sitemap = await adminRun( 'POST', 'yoast-seo/set-xml-sitemap-status', { enabled: true } );
	assert.equal( sitemap.status, 200, JSON.stringify( sitemap.body ) );
} );
