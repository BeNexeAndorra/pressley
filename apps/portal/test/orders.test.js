import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { loadConfig } from '../src/config.js';
import { formatIban, generateReference, paypalTarget } from '../src/orders.js';
import { Client, csrfFrom, seedTwoSites, signIn, startApp } from './helpers.js';

const ENV = { SELLER_NAME: 'BeNexe S.L.', SELLER_TAX_ID: 'L-706916-E', TERMS_URL: 'ca=https://www.ne-xe.com/condicions/,en=https://www.ne-xe.com/en/terms/', PAYMENT_IBAN: 'AD71 0003 1101 1037 9211 0102', PAYMENT_HOLDER: 'Nexe Disseny Digital', PAYMENT_PAYPAL: 'pay@nexe.example', ORDERS_EMAIL: 'orders@nexe.example', LIFETIME_LIMIT: '1' };

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;
/** @type {Client} */
let staff;

before(async () => {
	ctx = await startApp({ env: ENV, limits: { ordersPerIp: { limit: 1000, windowMs: 60_000 } } });
	data = seedTwoSites(ctx);
	staff = await signIn(ctx, data.staff);
});
after(() => ctx.close());

/**
 * Place an order as a visitor.
 * @param {Record<string, string>} fields
 * @param {{ client?: Client, path?: string }} [options]
 */
async function order(fields = {}, { client = new Client(ctx.base), path = '/buy' } = {}) {
	const csrf = await client.csrf(path);
	const response = await client.post('/buy', {
		_csrf: csrf,
		offer: 'studio:year',
		method: 'transfer',
		customer_name: 'Laia Serra',
		customer_email: 'Laia@Example.com',
		country: 'Andorra',
		company: '',
		tax_id: '',
		note: '',
		website: '',
		accept_terms: '1',
		accept_delivery: '1',
		...fields,
	});
	return { client, response };
}

test('reference, IBAN and PayPal helpers', () => {
	assert.match(generateReference(), /^PRS-[2-9A-HJKMNP-TV-Z]{6}$/);
	assert.equal(formatIban('AD7100031101103792110102'), 'AD71 0003 1101 1037 9211 0102');
	const me = loadConfig({ PAYMENT_PAYPAL: 'https://paypal.me/nexe/' });
	assert.equal(paypalTarget(me, 49).href, 'https://paypal.me/nexe/49EUR');
	assert.equal(paypalTarget(loadConfig({ PAYMENT_PAYPAL: 'pay@nexe.example' }), 49).label, 'pay@nexe.example');
	assert.throws(() => loadConfig({ PAYMENT_IBAN: 'not an iban' }), /PAYMENT_IBAN/);
	assert.throws(() => loadConfig({ PAYMENT_PAYPAL: 'http://evil.example' }), /PAYMENT_PAYPAL/);
});

test('the order form lists the plans in the visitor language', async () => {
	const page = await (await new Client(ctx.base).get('/buy?plan=agency&lang=ca')).text();
	assert.match(page, /<html lang="ca">/);
	assert.match(page, /value="agency:year" checked/);
	assert.match(page, /value="solo:lifetime"/);
	assert.match(page, /Transferència bancària/);
});

test('an order gives a reference, instructions and two emails', async () => {
	ctx.mails.length = 0;
	const { client, response } = await order();
	assert.equal(response.status, 303);
	const location = String(response.headers.get('location'));
	assert.match(location, /^\/buy\/order\/[A-Za-z0-9_-]{32}$/);
	const page = await (await client.get(location)).text();
	const reference = /<p class="buy-ref" id="order-ref">(PRS-[A-Z0-9]{6})<\/p>/.exec(page)?.[1];
	assert.ok(reference);
	assert.match(page, /AD71 0003 1101 1037 9211 0102/);
	assert.match(page, /Nexe Disseny Digital/);
	assert.doesNotMatch(page, /laia@example\.com/, 'the public page never shows the customer');

	const row = ctx.db.get('SELECT * FROM orders WHERE reference = ?', reference);
	assert.equal(row.amount_eur, 119);
	assert.equal(row.customer_email, 'laia@example.com');
	assert.equal(row.status, 'pending');

	assert.equal(ctx.mails.length, 2);
	const toCustomer = ctx.mails.find((m) => m.to === 'laia@example.com');
	const toStaff = ctx.mails.find((m) => m.to === 'orders@nexe.example');
	assert.ok(toCustomer && toStaff);
	assert.match(toCustomer.text, new RegExp(reference));
	assert.match(toCustomer.text, /http:\/\/portal\.test\/buy\/order\//);
	assert.match(toStaff.text, new RegExp(`http://portal.test/staff/orders/${row.id}`), 'the owner gets a link to manage the order');
});

test('invalid orders are refused and bots store nothing', async () => {
	const before = ctx.db.get('SELECT COUNT(*) AS n FROM orders').n;
	assert.equal((await order({ offer: 'agency:lifetime' })).response.status, 422);
	assert.equal((await order({ method: 'bitcoin' })).response.status, 422);
	assert.equal((await order({ customer_email: 'nope' })).response.status, 422);
	assert.equal((await order({ country: '' })).response.status, 422);
	assert.equal((await order({ accept_terms: '' })).response.status, 422, 'the conditions must be accepted');
	assert.equal((await order({ accept_delivery: '' })).response.status, 422, 'immediate delivery must be accepted');
	assert.equal((await order({ website: 'http://spam.example' })).response.status, 200);
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM orders').n, before);
});

test('staff mark an order paid: the licence is issued once and emailed', async () => {
	const { response } = await order({ offer: 'solo:lifetime', method: 'paypal', customer_email: 'pau@example.com', company: 'Pau SL', tax_id: 'L-123' });
	assert.equal(response.status, 303);
	const row = ctx.db.get("SELECT * FROM orders WHERE customer_email = 'pau@example.com'");
	assert.equal(row.amount_eur, 149);

	const list = await (await staff.get('/staff/orders')).text();
	assert.match(list, new RegExp(row.reference));

	ctx.mails.length = 0;
	const detail = await (await staff.get(`/staff/orders/${row.id}`)).text();
	const paid = await staff.post(`/staff/orders/${row.id}/paid`, { _csrf: csrfFrom(detail) });
	assert.equal(paid.status, 303);
	assert.match(String(paid.headers.get('location')), /^\/staff\/licenses\/\d+\?saved=emailed&reveal=/);

	const after = ctx.db.get('SELECT * FROM orders WHERE id = ?', row.id);
	assert.equal(after.status, 'paid');
	const license = ctx.db.get('SELECT * FROM licenses WHERE id = ?', after.license_id);
	assert.equal(license.plan, 'solo');
	assert.equal(license.expires_at, null, 'lifetime licences never expire');
	assert.match(license.note, new RegExp(row.reference));
	assert.equal(ctx.mails.length, 1);
	assert.equal(ctx.mails[0].to, 'pau@example.com');
	assert.match(ctx.mails[0].text, /PRSLY-/);

	// A second click does nothing.
	const again = await staff.post(`/staff/orders/${row.id}/paid`, { _csrf: csrfFrom(detail) });
	assert.match(String(again.headers.get('location')), /saved=already/);
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM licenses WHERE customer_email = ?', 'pau@example.com').n, 1);

	// LIFETIME_LIMIT=1: the founder offer is now sold out.
	const form = await (await new Client(ctx.base).get('/buy')).text();
	assert.doesNotMatch(form, /:lifetime/);
});

test('staff can cancel a pending order; yearly licences expire after a year', async () => {
	await order({ customer_email: 'cancel@example.com' });
	const row = ctx.db.get("SELECT * FROM orders WHERE customer_email = 'cancel@example.com'");
	const detail = await (await staff.get(`/staff/orders/${row.id}`)).text();
	const response = await staff.post(`/staff/orders/${row.id}/cancel`, { _csrf: csrfFrom(detail) });
	assert.match(String(response.headers.get('location')), /saved=cancelled/);
	assert.equal(ctx.db.get('SELECT status FROM orders WHERE id = ?', row.id).status, 'cancelled');

	await order({ customer_email: 'year@example.com' });
	const yearly = ctx.db.get("SELECT * FROM orders WHERE customer_email = 'year@example.com'");
	const page = await (await staff.get(`/staff/orders/${yearly.id}`)).text();
	await staff.post(`/staff/orders/${yearly.id}/paid`, { _csrf: csrfFrom(page) });
	const license = ctx.db.get('SELECT l.* FROM licenses l JOIN orders o ON o.license_id = l.id WHERE o.id = ?', yearly.id);
	assert.equal(license.expires_at, '2027-11-25');
});

test('order pages are hidden from clients and strangers', async () => {
	const anna = await signIn(ctx, data.anna);
	assert.equal((await anna.get('/staff/orders')).status, 404);
	assert.equal((await new Client(ctx.base).get('/buy/order/' + 'x'.repeat(32))).status, 404);
});

test('without payment settings the form says orders are closed', async () => {
	const closed = await startApp();
	try {
		const page = await (await new Client(closed.base).get('/buy')).text();
		assert.doesNotMatch(page, /name="offer"/);
	} finally {
		await closed.close();
	}
});

test('the order records the accepted conditions and shows the seller', async () => {
	const { client, response } = await order({ customer_email: 'legal@example.com' }, { path: '/buy?lang=ca' });
	assert.equal(response.status, 303);
	const row = ctx.db.get("SELECT * FROM orders WHERE customer_email = 'legal@example.com'");
	assert.equal(row.delivery_consent, 1);
	assert.equal(row.terms_version, '2026-12-05');
	assert.ok(row.terms_accepted_at);
	const form = await (await client.get('/buy?lang=ca')).text();
	assert.match(form, /name="accept_terms" value="1" required>/, 'never pre-ticked');
	assert.match(form, /href="https:\/\/www\.ne-xe\.com\/condicions\/"/);
	assert.match(form, /BeNexe S\.L\. · NRT L-706916-E/);
	const mail = ctx.mails.find((m) => m.to === 'legal@example.com');
	assert.ok(mail);
	assert.match(mail.text, /2026-12-05/);
	assert.match(mail.text, /ne-xe\.com\/condicions/);
});
