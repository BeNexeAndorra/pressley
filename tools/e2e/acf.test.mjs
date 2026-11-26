/**
 * End-to-end tests of the Advanced Custom Fields tools.
 *
 *   node tools/playground/start.mjs --port 9423 --blueprint tools/playground/blueprint-integrations.json
 *   PRESSLEY_E2E_URL=http://127.0.0.1:9423 node --test tools/e2e/acf.test.mjs
 *
 * Needs the integrations blueprint (ACF active) and the seed in
 * tools/playground/integrations/acf.php: a "Restaurant details" field group
 * on every page, with values on the "Menu" page.
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { adminSession, abilityClient } from './lib.mjs';

let admin;
let assistant;
const pages = {};
let original;
let change;
let image;
let seededLocks = [];

/** Finds a seeded page by title. */
async function pageId( title ) {
	const found = await assistant.run( 'pressley/content-list', { search: title, per_page: 50 } );
	assert.equal( found.status, 200, JSON.stringify( found.body ) );
	const page = found.body.items.find( ( item ) => item.title === title );
	assert.ok( page, `page "${ title }" should exist` );
	return page.id;
}

/** Reads the fields of a page and returns them by name, plus the raw result. */
async function fields( id ) {
	const response = await assistant.run( 'pressley/acf-fields-get', { id } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	const byName = Object.fromEntries( response.body.fields.map( ( field ) => [ field.name, field ] ) );
	return { body: response.body, byName };
}

/** Current values by field name; groups become objects of sub-field values. */
async function values( id ) {
	const { byName } = await fields( id );
	const out = {};
	for ( const [ name, field ] of Object.entries( byName ) ) {
		out[ name ] = field.type === 'group'
			? Object.fromEntries( field.sub_fields.map( ( sub ) => [ sub.name, sub.value ] ) )
			: field.value;
	}
	return out;
}

/** Saves Permissions settings as the administrator. */
async function settings( changes ) {
	const response = await admin.call( 'POST', '/pressley/v1/settings', changes );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	return response.body;
}

/** Reads the fields of an item as the administrator (who sees every field). */
async function adminFields( id ) {
	const response = await admin.call( 'GET', `/wp-abilities/v1/abilities/pressley/acf-fields-get/run?input%5Bid%5D=${ id }` );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	return response.body;
}

async function changeCount() {
	const log = await admin.call( 'GET', '/pressley/v1/changes' );
	assert.equal( log.status, 200 );
	return log.body.total;
}

before( async () => {
	admin = await adminSession();
	const saved = await settings( {
		areas: { content: true, design: false, store: false, system: false },
		allow_structural_on_live: false,
		environment: '',
		write_limit: 500,
	} );
	seededLocks = saved.settings.locked_posts;
} );

test( 'the assistant connects and sees ACF on the site', async () => {
	const response = await admin.call( 'POST', '/pressley/v1/connect', { assistant: 'claude', mode: 'full' } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	assistant = abilityClient( { username: response.body.username, password: response.body.password }, { 'x-pressley-client': 'Claude Desktop' } );

	const detect = await assistant.run( 'pressley/site-detect' );
	assert.equal( detect.status, 200, JSON.stringify( detect.body ) );
	assert.equal( detect.body.acf, true );
	assert.ok( detect.body.modules.includes( 'acf' ) );

	pages.menu = await pageId( 'Menu' );
	pages.legal = await pageId( 'Legal notice' );
} );

test( 'fields-get lists every field with its value, limits and editability', async () => {
	const { body, byName } = await fields( pages.menu );
	assert.equal( body.locked, false );
	assert.equal( body.can_edit, true );

	const opening = byName.opening_hours;
	assert.equal( opening.label, 'Opening hours' );
	assert.equal( opening.key, 'field_pressley_opening_hours' );
	assert.equal( opening.type, 'text' );
	assert.equal( opening.value, '12–16 h and 20–23 h' );
	assert.equal( opening.instructions, 'When the restaurant is open, as shown on the page.' );
	assert.equal( opening.maxlength, 120 );
	assert.equal( opening.editable, true );
	assert.equal( opening.field_group, 'Restaurant details' );

	assert.equal( byName.menu_price.value, 15 );
	assert.equal( byName.menu_price.min, 0 );
	assert.equal( byName.menu_price.max, 200 );
	assert.equal( byName.menu_price.step, 0.5 );
	assert.equal( byName.terrace_open.value, false );
	assert.equal( byName.price_range.value, 'mid' );
	assert.deepEqual( byName.price_range.choices.map( ( choice ) => choice.value ), [ 'budget', 'mid', 'premium' ] );
	assert.equal( byName.price_range.multiple, false );
	assert.equal( byName.season_start.value, '2026-04-01' );
	assert.match( byName.chef_note.value, /<strong>grilled river trout<\/strong>/ );
	assert.equal( byName.hero_image.value, null );
	assert.equal( byName.booking_url.value, 'https://elroure.example/book' );

	const group = byName.reservations;
	assert.equal( group.type, 'group' );
	assert.equal( group.editable, true );
	const subs = Object.fromEntries( group.sub_fields.map( ( sub ) => [ sub.name, sub ] ) );
	assert.equal( subs.phone.value, '+376 000 000' );
	assert.equal( subs.max_guests.value, 8 );
	assert.equal( subs.kitchen_closes.value, '22:30:00' );

	assert.equal( byName.related_pages.type, 'relationship' );
	assert.equal( byName.related_pages.editable, false );
	assert.match( byName.related_pages.reason, /relationship/ );

	original = await values( pages.menu );
} );

test( 'several fields change in one logged, undoable change', async () => {
	const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
	const upload = await assistant.run( 'pressley/media-upload', { filename: 'terrace.png', data: png, alt: 'The terrace', summary: 'Terrace photo uploaded' } );
	assert.equal( upload.status, 200, JSON.stringify( upload.body ) );
	image = upload.body.id;

	const update = await assistant.run( 'pressley/acf-fields-update', {
		id: pages.menu,
		fields: {
			opening_hours: '12–16 h and 19–23 h',
			menu_price: 16.5,
			price_range: 'premium',
			terrace_open: true,
			season_start: '2026-05-01',
			booking_url: 'https://elroure.example/reserve',
			chef_note: '<p>New this week: <em>wild mushroom</em> rice.</p>',
			hero_image: image,
			reservations: { max_guests: 10, kitchen_closes: '23:00' },
		},
		summary: 'Summer details updated',
	} );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.change.undoable, true );
	change = update.body.change.id;
	assert.ok( update.body.updated.some( ( item ) => item.field === 'reservations.max_guests' && item.before === '8' && item.after === '10' ) );

	const now = await values( pages.menu );
	assert.equal( now.opening_hours, '12–16 h and 19–23 h' );
	assert.equal( now.menu_price, 16.5 );
	assert.equal( now.price_range, 'premium' );
	assert.equal( now.terrace_open, true );
	assert.equal( now.season_start, '2026-05-01' );
	assert.equal( now.booking_url, 'https://elroure.example/reserve' );
	assert.match( now.chef_note, /<em>wild mushroom<\/em>/ );
	assert.equal( now.hero_image.id, image );
	assert.equal( now.hero_image.alt, 'The terrace' );
	assert.equal( now.reservations.max_guests, 10 );
	assert.equal( now.reservations.kitchen_closes, '23:00:00' );
	assert.equal( now.reservations.phone, '+376 000 000', 'sub-fields not mentioned stay as they were' );
	assert.equal( now.allergens, original.allergens, 'fields not mentioned stay as they were' );

	const log = await admin.call( 'GET', `/pressley/v1/changes/${ change }` );
	assert.equal( log.status, 200 );
	assert.equal( log.body.summary, 'Summer details updated' );
	assert.equal( log.body.object_title, 'Menu' );
	assert.match( log.body.before, /Menu price: 15/ );
	assert.match( log.body.after, /Menu price: 16\.5/ );
	assert.match( log.body.before, /Price range: Mid-range/ );
	assert.match( log.body.after, /Price range: Premium/ );
	assert.match( log.body.after, /Reservations › Largest table: 10/ );
	assert.equal( log.body.undo.possible, true );
} );

test( 'without a summary, the log says "Label: before → after"', async () => {
	const update = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: { allergens: 'Ask us about gluten, nuts and lactose.' } } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	assert.equal( update.body.change.summary, 'Allergens: Ask us about gluten and nuts. → Ask us about gluten, nuts and lactose.' );
	const undo = await assistant.run( 'pressley/change-undo', { id: update.body.change.id } );
	assert.equal( undo.status, 200, JSON.stringify( undo.body ) );
	assert.equal( ( await values( pages.menu ) ).allergens, original.allergens );
} );

test( 'invalid values are refused with an explanation, and nothing changes', async () => {
	const beforeValues = await values( pages.menu );
	const beforeCount = await changeCount();

	const attempts = [
		[ { menu_price: 500 }, 'pressley_acf_invalid', /at most 200/ ],
		[ { menu_price: -1 }, 'pressley_acf_invalid', /at least 0/ ],
		[ { menu_price: 16.3 }, 'pressley_acf_invalid', /steps of 0\.5/ ],
		[ { menu_price: 'cheap' }, 'pressley_acf_invalid', /number/ ],
		[ { reservations: { max_guests: 0 } }, 'pressley_acf_invalid', /Largest table/ ],
		[ { price_range: 'luxury' }, 'pressley_acf_invalid', /"budget", "mid", "premium"/ ],
		[ { terrace_open: 'maybe' }, 'pressley_acf_invalid', /true or false/ ],
		[ { season_start: '2026-02-30' }, 'pressley_acf_invalid', /YYYY-MM-DD/ ],
		[ { reservations: { kitchen_closes: '25:00' } }, 'pressley_acf_invalid', /HH:MM/ ],
		[ { reservations: { email: 'not-an-email' } }, 'pressley_acf_invalid', /email/ ],
		// Refused, not silently "fixed" into a different address.
		[ { reservations: { email: 'ana maria@example.com' } }, 'pressley_acf_invalid', /email/ ],
		[ { reservations: { email: 'ana(maria)@example.com' } }, 'pressley_acf_invalid', /email/ ],
		[ { hero_image: 999999 }, 'pressley_acf_invalid', /no media item/ ],
		[ { booking_url: 'javascript:alert(1)' }, 'pressley_unsafe_html', /javascript:/ ],
		[ { booking_url: 'not a url' }, 'pressley_acf_invalid', /https:\/\// ],
		[ { chef_note: '<p>Hello</p><script>alert(1)</script>' }, 'pressley_unsafe_html', /script/ ],
		[ { chef_note: '<p onclick="alert(1)">Hello</p>' }, 'pressley_unsafe_html', /p/ ],
		[ { opening_hours: '<img src="x" onerror="alert(1)">' }, 'pressley_unsafe_html', /img/ ],
		[ { opening_hours: 'x'.repeat( 121 ) }, 'pressley_acf_invalid', /at most 120 characters/ ],
		// One bad value refuses the whole batch.
		[ { opening_hours: 'Closed on Mondays', menu_price: 1000 }, 'pressley_acf_invalid', /Menu price/ ],
	];
	for ( const [ input, code, message ] of attempts ) {
		const response = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: input } );
		assert.equal( response.status, 400, `should refuse ${ JSON.stringify( input ) }: ${ JSON.stringify( response.body ) }` );
		assert.equal( response.body.code, code, JSON.stringify( response.body ) );
		assert.match( response.body.message, message );
	}

	const unknown = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: { wine_list: 'Rioja' } } );
	assert.equal( unknown.status, 404 );
	assert.equal( unknown.body.code, 'pressley_acf_unknown_field' );
	assert.match( unknown.body.message, /opening_hours/ );

	const same = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: { price_range: 'premium' } } );
	assert.equal( same.status, 409 );
	assert.equal( same.body.code, 'pressley_nothing_to_do' );

	assert.deepEqual( await values( pages.menu ), beforeValues, 'no field may have changed' );
	assert.equal( await changeCount(), beforeCount, 'nothing may have been logged' );
} );

test( 'unsupported field types are refused by name and type', async () => {
	const response = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: { related_pages: [ pages.legal ] } } );
	assert.equal( response.status, 400, JSON.stringify( response.body ) );
	assert.equal( response.body.code, 'pressley_acf_unsupported' );
	assert.match( response.body.message, /Related pages/ );
	assert.match( response.body.message, /relationship/ );
} );

test( 'undo restores every field exactly', async () => {
	const undone = await admin.call( 'POST', `/pressley/v1/changes/${ change }/undo` );
	assert.equal( undone.status, 200, JSON.stringify( undone.body ) );
	assert.equal( undone.body.status, 'undone' );
	assert.deepEqual( await values( pages.menu ), original );

	const redone = await admin.call( 'POST', `/pressley/v1/changes/${ change }/redo` );
	assert.equal( redone.status, 200, JSON.stringify( redone.body ) );
	const again = await values( pages.menu );
	assert.equal( again.menu_price, 16.5 );
	assert.equal( again.hero_image.id, image );
	assert.equal( again.reservations.max_guests, 10 );

	const back = await assistant.run( 'pressley/change-undo', { id: change } );
	assert.equal( back.status, 200, JSON.stringify( back.body ) );
	assert.deepEqual( await values( pages.menu ), original );
} );

test( 'a locked page can be read but never modified', async () => {
	const { body } = await fields( pages.legal );
	assert.equal( body.locked, true );
	assert.equal( body.can_edit, false );
	assert.ok( body.fields.some( ( field ) => field.name === 'opening_hours' ) );

	const response = await assistant.run( 'pressley/acf-fields-update', { id: pages.legal, fields: { opening_hours: 'Hacked' } } );
	assert.equal( response.status, 403 );
	assert.equal( response.body.code, 'pressley_page_locked' );
	assert.equal( ( await values( pages.legal ) ).opening_hours, '' );
} );

test( 'fields the site hides from the assistant are neither shown nor changeable', async () => {
	// The administrator sees them: the seed really stored these values.
	const owner = await adminFields( pages.menu );
	const ownerNames = owner.fields.map( ( field ) => field.name );
	assert.ok( ownerNames.includes( 'internal_notes' ), 'the administrators-only group is seeded' );
	assert.ok( ownerNames.includes( 'kitchen_code' ), 'the field hidden with acf/prepare_field is seeded' );
	const ownerReservations = owner.fields.find( ( field ) => field.name === 'reservations' );
	assert.ok( ownerReservations.sub_fields.some( ( sub ) => sub.name === 'door_code' ), 'the hidden sub-field is seeded' );

	const response = await assistant.run( 'pressley/acf-fields-get', { id: pages.menu } );
	assert.equal( response.status, 200, JSON.stringify( response.body ) );
	const names = response.body.fields.map( ( field ) => field.name );
	assert.ok( names.includes( 'opening_hours' ) );
	assert.ok( ! names.includes( 'internal_notes' ), 'a group shown only to administrators is left out, even with a stored value' );
	assert.ok( ! names.includes( 'kitchen_code' ), 'a field hidden with acf/prepare_field is left out' );
	const reservations = response.body.fields.find( ( field ) => field.name === 'reservations' );
	assert.ok( ! reservations.sub_fields.some( ( sub ) => sub.name === 'door_code' ), 'a hidden sub-field is left out' );
	const text = JSON.stringify( response.body );
	for ( const secret of [ 'Supplier PIN 4417', 'alarm-5590', 'door-7731' ] ) {
		assert.ok( ! text.includes( secret ), `"${ secret }" must not reach the model` );
	}

	const beforeCount = await changeCount();
	for ( const input of [ { internal_notes: 'Changed' }, { kitchen_code: 'Changed' }, { reservations: { door_code: 'Changed' } } ] ) {
		const refused = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: input } );
		assert.equal( refused.status, 404, `should refuse ${ JSON.stringify( input ) }: ${ JSON.stringify( refused.body ) }` );
		assert.equal( refused.body.code, 'pressley_acf_unknown_field' );
		const listed = refused.body.message.split( 'fields are:' )[ 1 ] || '';
		assert.ok( listed, refused.body.message );
		assert.doesNotMatch( listed, /internal_notes|kitchen_code|door_code/, 'hidden field names are not listed' );
	}
	assert.equal( await changeCount(), beforeCount );
	const after = await adminFields( pages.menu );
	assert.equal( after.fields.find( ( field ) => field.name === 'internal_notes' ).value, 'Supplier PIN 4417' );
	assert.equal( after.fields.find( ( field ) => field.name === 'kitchen_code' ).value, 'alarm-5590' );
} );

test( 'values of container fields (repeater) are never shown, so nested passwords cannot leak', async () => {
	// The seed stores the rows as ACF Pro returns them (keyed by sub-field key), with or without Pro.
	const owner = await adminFields( pages.menu );
	assert.ok( owner.fields.some( ( field ) => field.name === 'staff' ), 'the repeater is seeded' );
	const { byName, body } = await fields( pages.menu );
	assert.equal( byName.staff.type, 'repeater' );
	assert.equal( byName.staff.value, null );
	assert.equal( byName.staff.editable, false );
	assert.match( byName.staff.reason, /does not show their values/ );
	assert.ok( ! JSON.stringify( body ).includes( 'trout-wifi-8812' ), 'the password sub-field value must not reach the model' );
	assert.ok( ! JSON.stringify( owner ).includes( 'trout-wifi-8812' ) );
} );

test( 'can_edit is false while Content (or, for a product, Store) is switched off', async () => {
	try {
		await settings( { areas: { content: false, store: true } } );
		const { body } = await fields( pages.menu );
		assert.equal( body.can_edit, false );
		assert.match( body.note, /switched off "Content"/ );

		const products = await assistant.run( 'pressley/products-list', { per_page: 5 } );
		assert.equal( products.status, 200, JSON.stringify( products.body ) );
		if ( products.body.items.length ) {
			const product = await assistant.run( 'pressley/acf-fields-get', { id: products.body.items[ 0 ].id } );
			assert.equal( product.status, 200, JSON.stringify( product.body ) );
			assert.equal( product.body.can_edit, false, 'Store is on, but the custom-field tools belong to Content' );
		}

		await settings( { areas: { content: true, store: false } } );
		if ( products.body.items.length ) {
			const product = await assistant.run( 'pressley/acf-fields-get', { id: products.body.items[ 0 ].id } );
			assert.equal( product.status, 200, JSON.stringify( product.body ) );
			assert.equal( product.body.can_edit, false );
		}
		assert.equal( ( await fields( pages.menu ) ).body.can_edit, true );
	} finally {
		await settings( { areas: { content: true, store: false } } );
	}
} );

// Needs a core fix outside the ACF files: Changes::authorize_objects() (class-changes.php)
// must also check the page of 'meta' snapshots. Remove the todo once it lands.
test( 'undo and redo by the assistant are refused once the page is locked', { todo: 'needs the meta-snapshot lock check in Changes::authorize_objects()' }, async () => {
	const update = await assistant.run( 'pressley/acf-fields-update', { id: pages.menu, fields: { allergens: 'Locked-page check.' } } );
	assert.equal( update.status, 200, JSON.stringify( update.body ) );
	const id = update.body.change.id;
	try {
		await settings( { locked_posts: [ ...seededLocks, pages.menu ] } );
		const undo = await assistant.run( 'pressley/change-undo', { id } );
		assert.equal( undo.status, 403, JSON.stringify( undo.body ) );
		assert.equal( undo.body.code, 'pressley_page_locked' );
		assert.equal( ( await values( pages.menu ) ).allergens, 'Locked-page check.' );

		// The owner is not bound by locks; once undone, the assistant cannot redo it either.
		const ownerUndo = await admin.call( 'POST', `/pressley/v1/changes/${ id }/undo` );
		assert.equal( ownerUndo.status, 200, JSON.stringify( ownerUndo.body ) );
		const redo = await assistant.run( 'pressley/change-redo', { id } );
		assert.equal( redo.status, 403, JSON.stringify( redo.body ) );
		assert.equal( redo.body.code, 'pressley_page_locked' );
		assert.equal( ( await values( pages.menu ) ).allergens, original.allergens );
	} finally {
		await settings( { locked_posts: seededLocks } );
		const row = await admin.call( 'GET', `/pressley/v1/changes/${ id }` );
		if ( 'applied' === row.body?.status ) {
			await admin.call( 'POST', `/pressley/v1/changes/${ id }/undo` );
		}
	}
} );
