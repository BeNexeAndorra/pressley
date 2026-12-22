/**
 * End-to-end tests of the WordPress plugin against a real WordPress.
 *
 *   npm run playground      # in one terminal
 *   npm run e2e             # in another
 *
 * The tests share one site and run in order: they tell the story of a
 * connection, a few changes, the refusals that must happen, and the undo.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { BASE, adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
let creds;
const pages = {};

/** Finds a seeded page by title. */
async function pageId( title ) {
	const found = await assistant.run( 'pressley/content-list', { search: title, per_page: 50 } );
	const page = found.body.items.find( ( item ) => item.title === title );
	assert.ok( page, `page "${ title }" should exist` );
	return page.id;
}

before( async () => {
	admin = await adminSession();
	// Start from a known Permissions state.
	const saved = await admin.call( 'POST', '/pressley/v1/settings', {
		areas: { content: true, design: false, store: false, system: false },
		allow_structural_on_live: false,
		environment: '',
		write_limit: 500,
	} );
	assert.equal( saved.status, 200 );
} );

test( 'the wizard issues an access key once and creates a restricted user', async () => {
	const response = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assert.equal( response.body.username, 'pressley-assistant' );
	assert.match( response.body.password, /\S{20,}/ );
	assert.match( response.body.connection_code, /^pressley1\.[A-Za-z0-9_-]+$/ );
	assert.equal( response.body.status.connection.status, 'active' );

	const decoded = JSON.parse( Buffer.from( response.body.connection_code.slice( 'pressley1.'.length ), 'base64url' ).toString() );
	assert.equal( decoded.n, 'pressley-assistant' );
	assert.equal( decoded.p, response.body.password );

	creds = { username: response.body.username, password: response.body.password };
	assistant = abilityClient( creds, { 'x-pressley-client': 'Claude Desktop', 'x-pressley-requested-by': 'Anna' } );

	// The status endpoint never echoes the key again.
	const status = await admin.call( 'GET', '/pressley/v1/status' );
	assert.ok( ! JSON.stringify( status.body ).includes( creds.password ) );
} );

test( 'the assistant can describe the site', async () => {
	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.status, 200, JSON.stringify( detect.body ) );
	assert.equal( detect.body.builder, 'blocks' );
	assert.deepEqual( detect.body.areas, { content: true, design: false, store: false, system: false } );

	const status = await assistant.run( 'pressley/site-status' );
	assert.equal( status.status, 200 );
	assert.match( status.body.php, /^8\./ );

	pages.menu = await pageId( 'Menu' );
	pages.about = await pageId( 'About us' );
	pages.legal = await pageId( 'Legal notice' );
} );

test( 'the assistant cannot use the dashboard API or sign in', async () => {
	const dashboard = await assistant.raw( 'GET', '/pressley/v1/status' );
	assert.equal( dashboard.status, 403 );

	const form = new URLSearchParams( { log: creds.username, pwd: creds.password, 'wp-submit': 'Log In' } );
	const login = await fetch( `${ BASE }/wp-login.php`, { method: 'POST', body: form, redirect: 'manual' } );
	assert.notEqual( login.status, 302, 'the assistant account must not be able to log in interactively' );
} );

test( 'the assistant cannot write through the plain REST API', async () => {
	const response = await assistant.raw( 'POST', `/wp/v2/pages/${ pages.menu }`, { content: 'bypassed' } );
	assert.equal( response.status, 403 );
	assert.equal( response.body.code, 'pressley_use_tools' );

	const users = await assistant.raw( 'GET', '/wp/v2/users?context=edit' );
	assert.ok( users.status >= 400, 'the assistant must not list users with private fields' );
} );

test( 'finding text says where it is', async () => {
	const found = await assistant.run( 'pressley/content-find', { query: 'Lunch menu' } );
	assert.equal( found.status, 200, JSON.stringify( found.body ) );
	const hit = found.body.results.find( ( result ) => result.id === pages.menu );
	assert.ok( hit, 'the Menu page should match' );
	assert.match( hit.matches[ 0 ].snippet, /Lunch menu: 15/ );
} );

let priceChange;

test( 'a text replacement is applied, copied and logged with a readable diff', async () => {
	const update = await assistant.run( 'pressley/content-update', {
		id: pages.menu,
		replacements: [ { search: 'Lunch menu: 15 €', replace: 'Lunch menu: 16 €' } ],
		summary: 'Lunch menu price updated',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.change.undoable, true );
	priceChange = update.body.change.id;

	const page = await assistant.run( 'pressley/content-get', { id: pages.menu } );
	assert.match( page.body.content, /Lunch menu: 16 €/ );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ priceChange }` );
	assert.equal( log.body.summary, 'Lunch menu price updated' );
	assert.equal( log.body.object_title, 'Menu' );
	assert.equal( log.body.before, 'Lunch menu: 15 €' );
	assert.equal( log.body.after, 'Lunch menu: 16 €' );
	assert.equal( log.body.origin, 'Claude Desktop' );
	assert.equal( log.body.requested_by, 'Anna' );
	assert.equal( log.body.undo.possible, true );
} );

test( 'ambiguous or missing text is refused with an explanation, and nothing is logged', async () => {
	const before = await admin.call( 'GET', '/pressley/v1/changes' );

	const missing = await assistant.run( 'pressley/content-update', {
		id: pages.menu,
		replacements: [ { search: 'Dinner menu: 99 €', replace: 'x' } ],
	} );
	assert.equal( missing.status, 404 );
	assert.equal( missing.body.code, 'pressley_text_not_found' );

	const ambiguous = await assistant.run( 'pressley/content-update', {
		id: pages.menu,
		replacements: [ { search: 'menu', replace: 'MENU' } ],
	} );
	assert.equal( ambiguous.status, 409 );
	assert.equal( ambiguous.body.code, 'pressley_text_ambiguous' );

	const after = await admin.call( 'GET', '/pressley/v1/changes' );
	assert.equal( after.body.total, before.body.total );
} );

test( 'a locked page can never be modified', async () => {
	const response = await assistant.run( 'pressley/content-update', { id: pages.legal, title: 'Hacked' } );
	assert.equal( response.status, 403 );
	assert.equal( response.body.code, 'pressley_page_locked' );

	const trash = await assistant.run( 'pressley/content-trash', { id: pages.legal } );
	assert.equal( trash.status, 403 );
} );

test( 'model output cannot add scripts, handlers or script URLs', async () => {
	const attempts = [
		'<p>Hello</p><script>alert(1)</script>',
		'<p onclick="alert(1)">Hello</p>',
		'<a href="javascript:alert(1)">Click</a>',
		'<img src="x" onerror="alert(1)">',
		'<iframe src="https://evil.example"></iframe>',
		'<p>Unfinished <img src="x" onerror="alert(1)"',
	];
	for ( const content of attempts ) {
		const response = await assistant.run( 'pressley/content-update', { id: pages.menu, content } );
		assert.equal( response.status, 400, `should refuse: ${ content }` );
		assert.equal( response.body.code, 'pressley_unsafe_html' );
	}
	// Attribute-context injection through a replacement.
	const sneaky = await assistant.run( 'pressley/content-update', {
		id: pages.menu,
		replacements: [ { search: 'class="wp-block-heading"', replace: 'class="x" onmouseover="alert(1)"' } ],
	} );
	assert.equal( sneaky.status, 400 );

	const page = await assistant.run( 'pressley/content-get', { id: pages.menu } );
	assert.ok( ! /alert\(1\)/.test( page.body.content ), 'the page must be untouched' );
} );

test( 'model output cannot add custom CSS, however it is written', async () => {
	const before = ( await assistant.run( 'pressley/content-get', { id: pages.menu } ) ).body.content;
	const red = '{"style":{"color":{"background":"#ff0000"}}}';
	const attempts = [
		'<p style="color:#ff0000">Hello</p>',
		'<div style="position:fixed;top:0">Hello</div>',
		'<p style="color:var(--wp--preset--color--accent, red)">Hello</p>',
		'<p style="background-image:url(https://evil.example/x.png)">Hello</p>',
		'<p style="height:40px">Hello</p>',
		'<div class="wp-block-spacer" style="height:40px;position:fixed">x</div>',
		'<div class="wp-block-column" style="flex-basis:calc(100% - 1px)">x</div>',
		// Everything WordPress reads as a block comment counts, not only the usual spelling.
		`<!-- wp:latest-posts ${ red } /-->`,
		`<!--  wp:latest-posts ${ red } /-->`,
		`<!--\twp:latest-posts ${ red } /-->`,
		`<!--\nwp:latest-posts ${ red }\n/-->`,
		`<!-- wp:my_plugin/box ${ red } /-->`,
		`<!-- wp:group --><div class="wp-block-group"><!--  wp:latest-posts ${ red } /--></div><!-- /wp:group -->`,
		'<!-- wp:group {"style":{"css":"color:red"}} --><div class="wp-block-group"></div><!-- /wp:group -->',
		'<!-- wp:group {"style":{"spacing":{"padding":{"top":"12px;color:red"}}}} --><div class="wp-block-group"></div><!-- /wp:group -->',
		'<!-- wp:other/box {"customCSS":"selector{color:red}"} /-->',
		'<!-- wp:other/box {"settings":{"custom_css":"selector{color:red}"}} /-->',
	];
	for ( const content of attempts ) {
		for ( const [ name, input ] of [
			[ 'pressley/content-update', { id: pages.menu, content } ],
			[ 'pressley/content-create', { title: 'Styled', content } ],
			[ 'pressley/blocks-insert', { id: pages.menu, markup: content } ],
		] ) {
			const response = await assistant.run( name, input );
			assert.equal( response.status, 400, `${ name } should refuse: ${ content } → ${ JSON.stringify( response.body ) }` );
			if ( name !== 'pressley/blocks-insert' ) {
				assert.equal( response.body.code, 'pressley_inline_style', content );
			}
		}
	}
	// Excerpts and captions print HTML too.
	const media = await assistant.run( 'pressley/media-upload', { filename: 'dot.png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } );
	assert.equal( media.status, 200, JSON.stringify( media.body ) );
	for ( const [ name, input ] of [
		[ 'pressley/content-update', { id: pages.menu, excerpt: attempts[ 0 ] } ],
		[ 'pressley/content-create', { title: 'Styled', content: '', excerpt: attempts[ 0 ] } ],
		[ 'pressley/media-update', { id: media.body.id, caption: attempts[ 0 ] } ],
	] ) {
		const response = await assistant.run( name, input );
		assert.equal( response.status, 400, `${ name }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, 'pressley_inline_style' );
	}
	await admin.call( 'DELETE', `/wp/v2/media/${ media.body.id }?force=true` );
	assert.equal( ( await assistant.run( 'pressley/content-get', { id: pages.menu } ) ).body.content, before );
} );

test( 'what the block editor writes for the theme\'s styles and block sizes is accepted', async () => {
	const content = [
		'<!-- wp:heading {"textColor":"accent-1","style":{"spacing":{"margin":{"top":"0","bottom":"var:preset|spacing|40"}}}} -->',
		'<h2 class="wp-block-heading has-accent-1-color has-text-color" style="margin-top:0;margin-bottom:var(--wp--preset--spacing--40)">Wines</h2>',
		'<!-- /wp:heading -->',
		'<!-- wp:columns --><div class="wp-block-columns"><!-- wp:column {"width":"66.66%"} --><div class="wp-block-column" style="flex-basis:66.66%"><!-- wp:paragraph --><p>Red</p><!-- /wp:paragraph --></div><!-- /wp:column --></div><!-- /wp:columns -->',
		'<!-- wp:spacer {"height":"40px"} --><div style="height:40px" aria-hidden="true" class="wp-block-spacer"></div><!-- /wp:spacer -->',
		'<!-- wp:image {"width":"300px","aspectRatio":"16/9","scale":"cover"} --><figure class="wp-block-image is-resized"><img src="https://elroure.example/a.jpg" alt="" style="aspect-ratio:16/9;object-fit:cover;width:300px"/></figure><!-- /wp:image -->',
		'<!-- wp:media-text {"mediaWidth":30} --><div class="wp-block-media-text is-stacked-on-mobile" style="grid-template-columns:30% auto"><figure class="wp-block-media-text__media"></figure><div class="wp-block-media-text__content"><!-- wp:paragraph --><p>x</p><!-- /wp:paragraph --></div></div><!-- /wp:media-text -->',
		'<!-- wp:group {"style":{"dimensions":{"minHeight":"50vh"},"layout":{"selfStretch":"fixed","flexSize":"200px"}},"layout":{"type":"flex"}} --><div class="wp-block-group" style="min-height:50vh"></div><!-- /wp:group -->',
	].join( '\n' );
	const created = await assistant.run( 'pressley/content-create', { title: 'Wines', content, summary: 'Wines page' } );
	assert.equal( created.status, 200, JSON.stringify( created.body ) );
	const page = await assistant.run( 'pressley/content-get', { id: created.body.id } );
	// New pages go through WordPress's own filter, which may reorder attributes.
	const styles = ( markup ) => [ ...markup.matchAll( /<!-- wp:.*?-->| style="[^"]*"/g ) ].map( ( [ match ] ) => match );
	assert.deepEqual( styles( page.body.content ), styles( content ), 'every block and style is kept' );
	await admin.call( 'DELETE', `/wp/v2/pages/${ created.body.id }?force=true` );
} );

test( 'every pattern of the site can be inserted as it comes, unless it carries code', async () => {
	const list = await assistant.run( 'pressley/patterns-list', {} );
	assert.equal( list.status, 200, JSON.stringify( list.body ) );
	assert.ok( list.body.patterns.length > 5, 'the theme brings patterns' );
	const created = await assistant.run( 'pressley/content-create', { title: 'Patterns', content: '<!-- wp:paragraph --><p>x</p><!-- /wp:paragraph -->' } );
	let inserted = 0;
	for ( const { name } of list.body.patterns.slice( 0, 40 ) ) {
		const { markup } = ( await assistant.run( 'pressley/patterns-list', { name } ) ).body;
		const response = await assistant.run( 'pressley/blocks-insert', { id: created.body.id, markup } );
		assert.notEqual( response.body.code, 'pressley_inline_style', `${ name }: ${ JSON.stringify( response.body ) }` );
		inserted += response.status === 200 ? 1 : 0;
	}
	assert.ok( inserted > 5, `${ inserted } patterns inserted` );
	await admin.call( 'DELETE', `/wp/v2/pages/${ created.body.id }?force=true` );
} );

test( 'styling the owner already gave a page does not get in the way of editing it', async () => {
	const styled = '<!-- wp:heading {"style":{"color":{"text":"#7a1f1f"}}} -->\n<h2 class="wp-block-heading has-text-color" style="color:#7a1f1f"><a href="/a" style="letter-spacing:3px">Wines</a></h2>\n<!-- /wp:heading -->';
	const page = await admin.call( 'POST', '/wp/v2/pages', { title: 'Styled by the owner', status: 'publish', content: styled } );
	assert.equal( page.status, 201, JSON.stringify( page.body ) );
	const id = page.body.id;
	const edit = ( search, replace ) => assistant.run( 'pressley/content-update', { id, replacements: [ { search, replace } ], summary: 'Edit' } );
	for ( const [ search, replace ] of [ [ '>Wines<', '>Our wines<' ], [ 'href="/a"', 'href="/b"' ], [ 'wp:heading {"style"', 'wp:heading {"level":2,"style"' ] ] ) {
		const response = await edit( search, replace );
		assert.equal( response.status, 200, `${ replace }: ${ JSON.stringify( response.body ) }` );
	}
	const recolour = await edit( 'style="color:#7a1f1f"', 'style="color:#00ff00"' );
	assert.equal( recolour.status, 400 );
	assert.equal( recolour.body.code, 'pressley_inline_style' );
	await admin.call( 'DELETE', `/wp/v2/pages/${ id }?force=true` );
} );

test( 'an embed the owner added survives an edit by the assistant', async () => {
	const update = await assistant.run( 'pressley/content-update', {
		id: pages.about,
		replacements: [ { search: 'Family restaurant since 1998.', replace: 'Mountain cooking, by the same family since 1998.' } ],
		summary: 'About us text revised',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );

	const page = await assistant.run( 'pressley/content-get', { id: pages.about } );
	assert.match( page.body.content, /<iframe src="https:\/\/www\.openstreetmap\.org/ );
	assert.match( page.body.content, /by the same family since 1998/ );
} );

test( 'switched-off areas are refused in plain words', async () => {
	const cache = await assistant.run( 'pressley/cache-flush' );
	assert.equal( cache.status, 403 );
	assert.equal( cache.body.code, 'pressley_area_disabled' );
	assert.match( cache.body.message, /System/ );
} );

test( 'the free plugin has no site design tools and no Design area', async () => {
	for ( const name of [ 'theme-mods-update', 'widget-update', 'custom-css-update', 'global-styles-update', 'custom-css-get' ] ) {
		const call = await assistant.run( `pressley/${ name }`, {} );
		assert.equal( call.status, 404, `${ name } must not exist without BeNexe Pressley Pro` );
	}
	const saved = await admin.call( 'POST', '/pressley/v1/settings', { areas: { design: true } } );
	assert.equal( saved.status, 200 );
	assert.deepEqual( saved.body.settings.available_areas, [ 'content', 'store', 'system' ] );
	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.body.areas.design, false );
	await admin.call( 'POST', '/pressley/v1/settings', { areas: { design: false } } );
} );

test( 'block tools edit one block and leave the rest alone', async () => {
	const outline = await assistant.run( 'pressley/blocks-get', { id: pages.menu } );
	assert.equal( outline.status, 200, JSON.stringify( outline.body ) );
	const tasting = outline.body.blocks.find( ( block ) => /Tasting menu/.test( block.text ) );
	assert.ok( tasting );

	const edit = await assistant.run( 'pressley/blocks-update', {
		id: pages.menu,
		path: tasting.path,
		replacements: [ { search: '42 €', replace: '45 €' } ],
		summary: 'Tasting menu price updated',
	} );
	assert.equal( edit.status, 200, JSON.stringify( edit.body ) );

	const insert = await assistant.run( 'pressley/blocks-insert', {
		id: pages.menu,
		path: tasting.path,
		markup: '<!-- wp:paragraph -->\n<p>Children\'s menu: 9 €</p>\n<!-- /wp:paragraph -->',
		summary: 'Children\'s menu added',
	} );
	assert.equal( insert.status, 200, JSON.stringify( insert.body ) );

	const page = await assistant.run( 'pressley/content-get', { id: pages.menu } );
	assert.match( page.body.content, /Tasting menu: 45 €/ );
	assert.match( page.body.content, /Children's menu: 9 €/ );
	assert.match( page.body.content, /Lunch menu: 16 €/ );
	assert.match( page.body.content, /Crema catalana/ );
} );

test( 'undo reverts exactly that change and keeps the later ones', async () => {
	const preview = await admin.call( 'GET', `/pressley/v1/changes/${ priceChange }` );
	assert.equal( preview.body.undo.possible, true );
	assert.ok( preview.body.undo.later >= 2, 'two later changes touched the same page' );
	assert.equal( preview.body.undo.exact, true, 'a text replacement can be reverted on its own' );

	const undone = await admin.call( 'POST', `/pressley/v1/changes/${ priceChange }/undo` );
	assert.equal( undone.status, 200, JSON.stringify( undone.body ) );
	assert.equal( undone.body.status, 'undone' );

	let page = await assistant.run( 'pressley/content-get', { id: pages.menu } );
	assert.match( page.body.content, /Lunch menu: 15 €/ );
	assert.match( page.body.content, /Tasting menu: 45 €/, 'the later change must survive' );
	assert.match( page.body.content, /Children's menu: 9 €/, 'the later change must survive' );

	const redone = await admin.call( 'POST', `/pressley/v1/changes/${ priceChange }/redo` );
	assert.equal( redone.status, 200, JSON.stringify( redone.body ) );
	assert.equal( redone.body.status, 'applied' );
	page = await assistant.run( 'pressley/content-get', { id: pages.menu } );
	assert.match( page.body.content, /Lunch menu: 16 €/ );
} );

test( 'creating and binning content can be undone by the assistant too', async () => {
	const created = await assistant.run( 'pressley/content-create', {
		title: 'New Year\'s Eve menu',
		content: '<!-- wp:paragraph -->\n<p>Seven courses, 95 €.</p>\n<!-- /wp:paragraph -->',
		summary: 'New Year\'s Eve page drafted',
	} );
	assert.equal( created.status, 200, JSON.stringify( created.body ) );
	assert.equal( created.body.status, 'draft' );

	const undo = await assistant.run( 'pressley/change-undo', { id: created.body.change.id } );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	const gone = await assistant.run( 'pressley/content-get', { id: created.body.id } );
	assert.equal( gone.body.status, 'trash' );

	const contact = await pageId( 'Contact' );
	const binned = await assistant.run( 'pressley/content-trash', { id: contact, summary: 'Contact page removed' } );
	assert.equal( binned.status, 200, JSON.stringify( binned.body ) );
	const restored = await assistant.run( 'pressley/change-undo', { id: binned.body.change.id } );
	assert.equal( restored.status, 200, JSON.stringify( restored.body ) );
	const back = await assistant.run( 'pressley/content-get', { id: contact } );
	assert.equal( back.body.status, 'publish' );
	assert.equal( back.body.slug, 'contact' );
} );

test( 'media upload trusts the bytes, not the file name', async () => {
	// A 1×1 PNG.
	const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
	const ok = await assistant.run( 'pressley/media-upload', { filename: 'dot.png', data: png, alt: 'A dot', summary: 'Test image uploaded' } );
	assert.equal( ok.status, 200, JSON.stringify( ok.body ) );
	assert.equal( ok.body.mime, 'image/png' );
	assert.equal( ok.body.alt, 'A dot' );

	const php = Buffer.from( '<?php echo "owned"; ?>' ).toString( 'base64' );
	for ( const filename of [ 'shell.php', 'shell.png', 'shell.php.png' ] ) {
		const bad = await assistant.run( 'pressley/media-upload', { filename, data: php } );
		assert.equal( bad.status, 415, `${ filename } must be refused` );
	}
	const svg = Buffer.from( '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' ).toString( 'base64' );
	const refused = await assistant.run( 'pressley/media-upload', { filename: 'logo.svg', data: svg } );
	assert.equal( refused.status, 415 );
} );

test( 'image generation says clearly when it is not set up', async () => {
	const response = await assistant.run( 'pressley/image-generate', { prompt: 'A cosy mountain restaurant dining room at Christmas' } );
	assert.equal( response.status, 409 );
	assert.equal( response.body.code, 'pressley_images_not_set_up' );
} );

test( 'image services with their own API key are not part of the free plugin', async () => {
	const secret = 'hf_test_key_that_must_never_come_back_123456';
	const saved = await admin.call( 'POST', '/pressley/v1/images', { provider: 'huggingface', api_key: secret, monthly_limit: 5 } );
	assert.equal( saved.status, 400, JSON.stringify( saved.body ) );
	assert.equal( saved.body.code, 'pressley_bad_provider' );
	assert.ok( ! JSON.stringify( saved.body ).includes( secret ) );

	const status = await admin.call( 'GET', '/pressley/v1/status' );
	assert.ok( ! JSON.stringify( status.body ).includes( secret ) );
	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.body.image_generation, false );
} );

test( 'revoking cuts the assistant off at once and keeps the log', async () => {
	const revoked = await admin.call( 'POST', '/pressley/v1/revoke' );
	assert.equal( revoked.body.connection.status, 'revoked' );

	const response = await assistant.run( 'pressley/site-detect' );
	assert.ok( response.status === 401 || response.status === 403, `expected 401/403, got ${ response.status }` );

	const log = await admin.call( 'GET', '/pressley/v1/changes' );
	assert.ok( log.body.total >= 5 );
} );
