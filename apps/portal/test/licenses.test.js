import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import {
	LICENSE_KEY_PATTERN,
	LICENSE_PLANS,
	addYears,
	generateLicenseKey,
	hashLicenseKey,
	issueLicense,
	maskEmail,
	normaliseLicenseKey,
	normaliseSiteUrl,
} from '../src/licenses.js';
import { Client, csrfFrom, seedTwoSites, signIn, startApp } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;
/** @type {import('./helpers.js').Client} */
let staff;

before(async () => {
	// The per-address limit has its own test (on a second app); here every call comes from 127.0.0.1.
	ctx = await startApp({ limits: { licensePerIp: { limit: 10_000, windowMs: 60_000 } } });
	data = seedTwoSites(ctx);
	staff = await signIn(ctx, data.staff);
});
after(() => ctx.close());

const DAY = 86_400_000;

/**
 * @param {string} path
 * @param {unknown} payload
 * @param {{ raw?: string, base?: string }} [options]
 */
async function api(path, payload, { raw, base } = {}) {
	const response = await fetch((base ?? ctx.base) + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw ?? JSON.stringify(payload) });
	return { status: response.status, headers: response.headers, json: await response.json() };
}

/**
 * Create a licence through the staff form; returns its id and the key shown once.
 * @param {Record<string, string>} fields
 */
async function createViaStaff(fields) {
	const csrf = await staff.csrf('/staff/licenses/new');
	const response = await staff.post('/staff/licenses', { _csrf: csrf, plan: 'solo', customer_name: '', customer_email: 'x@example.com', locale: 'en', expires_at: addYears('2026-11-25', 1), note: '', ...fields });
	assert.equal(response.status, 303);
	const location = String(response.headers.get('location'));
	const id = Number(/^\/staff\/licenses\/(\d+)\?/.exec(location)?.[1]);
	const page = await (await staff.get(location)).text();
	const key = /<p class="license-key">([^<]+)<\/p>/.exec(page)?.[1] ?? '';
	return { id, key, location, page };
}

/** @param {string} plan @param {string | null} [expiresAt] */
function issue(plan = 'solo', expiresAt = '2027-11-25') {
	return issueLicense(ctx.db, { plan, customerName: 'Test', customerEmail: 'test@example.com', expiresAt, locale: 'en' }, { now: ctx.clock.now, actor: 'test' });
}

test('plan table: limits and display prices live in one place', () => {
	assert.deepEqual(
		Object.values(LICENSE_PLANS).map((p) => [p.id, p.name, p.sites, p.price_month_eur, p.price_year_eur]),
		[
			['solo', 'Solo', 5, 5.9, 49],
			['studio', 'Studio', 25, 12.9, 119],
			['agency', 'Agency', 100, 24.9, 249],
			['agency200', 'Agency 200', 200, 34.9, 349],
		],
	);
});

test('keys: format, randomness and normalisation of what people type', () => {
	const keys = new Set();
	for (let i = 0; i < 500; i += 1) {
		const key = generateLicenseKey();
		assert.match(key, LICENSE_KEY_PATTERN);
		assert.doesNotMatch(key.slice(6), /[ILOU]/, 'Crockford base32 only');
		keys.add(key);
	}
	assert.equal(keys.size, 500);

	const key = 'PRSLY-AB12-CD34-EF56-GH78';
	assert.equal(normaliseLicenseKey(key), key);
	assert.equal(normaliseLicenseKey('  prsly-ab12-cd34-ef56-gh78 \n'), key);
	assert.equal(normaliseLicenseKey('PRSLY AB12 CD34 EF56 GH78'), key);
	assert.equal(normaliseLicenseKey('prslyab12cd34ef56gh78'), key);
	assert.equal(normaliseLicenseKey('PRSLY-0I1L-0000-0000-0000'), 'PRSLY-0111-0000-0000-0000', 'look-alikes map like Crockford says');
	assert.equal(normaliseLicenseKey('PRSLY-o000-0000-0000-0000'), 'PRSLY-0000-0000-0000-0000');
	for (const bad of ['', 'PRSLY-AB12', 'XXXXX-AB12-CD34-EF56-GH78', 'PRSLY-AB12-CD34-EF56-GH7U', 'PRSLY-AB12-CD34-EF56-GH789', 42, null]) {
		assert.equal(normaliseLicenseKey(/** @type {any} */ (bad)), null, String(bad));
	}
	assert.equal(hashLicenseKey(key), hashLicenseKey(/** @type {string} */ (normaliseLicenseKey(' prsly ab12cd34ef56gh78'))));
	assert.match(hashLicenseKey(key), /^[0-9a-f]{64}$/);

	assert.equal(maskEmail('marta@client.com'), 'm***@client.com');
	assert.equal(maskEmail('a@b.example'), 'a***@b.example');

	assert.equal(normaliseSiteUrl('https://Example.com/'), 'https://example.com');
	assert.equal(normaliseSiteUrl(' https://example.com/blog/?x=1#y '), 'https://example.com/blog');
	assert.equal(normaliseSiteUrl('http://example.com:8080/wp//'), 'http://example.com:8080/wp');
	for (const bad of ['ftp://example.com', 'javascript:alert(1)', 'https://user:pw@example.com', 'example.com', '', 5]) {
		assert.equal(normaliseSiteUrl(bad), null, String(bad));
	}
	assert.equal(addYears('2028-02-29', 1), '2029-03-01');
});

test('only staff reach the licence screens', async () => {
	const anna = await signIn(ctx, data.anna);
	for (const path of ['/staff/licenses', '/staff/licenses/new', '/staff/licenses/1']) {
		assert.equal((await anna.get(path)).status, 404, path);
	}
	const csrf = await anna.csrf('/');
	assert.equal((await anna.post('/staff/licenses', { _csrf: csrf, plan: 'solo', customer_email: 'evil@example.com', locale: 'en', expires_at: '2027-01-01' })).status, 404);
	const anonymous = new Client(ctx.base);
	const response = await anonymous.get('/staff/licenses');
	assert.equal(response.status, 302);
	assert.match(String(response.headers.get('location')), /^\/login\?next=/);
	assert.equal(Number(ctx.db.get(`SELECT COUNT(*) AS n FROM licenses WHERE customer_email = 'evil@example.com'`).n), 0);
});

test('staff create a licence: the key is shown once, stored hashed and emailed', async () => {
	const nav = await (await staff.get('/staff')).text();
	assert.match(nav, /<a class="nav-link" href="\/staff\/licenses">Licences<\/a>/);
	const form = await (await staff.get('/staff/licenses/new')).text();
	assert.match(form, /name="expires_at" type="date" value="2027-11-25"/, 'expiry defaults to a year from today');
	assert.match(form, /name="send_email" value="1" checked/);
	assert.match(form, /Studio: 25 sites, €12\.90\/month or €119\/year/);

	// No CSRF token, no licence.
	const before = Number(ctx.db.get('SELECT COUNT(*) AS n FROM licenses').n);
	assert.equal((await staff.post('/staff/licenses', { plan: 'solo', customer_email: 'a@example.com', locale: 'en', expires_at: '2027-01-01' })).status, 403);
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM licenses').n), before);

	ctx.mails.length = 0;
	const { id, key, location, page } = await createViaStaff({ plan: 'studio', customer_name: 'Marta Vila', customer_email: ' Marta@Client.com ', locale: 'ca', note: 'Factura 2026-118', send_email: '1' });
	assert.match(key, LICENSE_KEY_PATTERN);
	assert.match(page, /Llicència creada i clau enviada|Licence created and key emailed/);
	assert.match(page, /marta@client\.com/, 'staff see the full email');

	const row = ctx.db.get('SELECT * FROM licenses WHERE id = ?', id);
	assert.deepEqual([row.plan, row.customer_name, row.customer_email, row.note, row.locale, row.status, row.expires_at, row.created_by], ['studio', 'Marta Vila', 'marta@client.com', 'Factura 2026-118', 'ca', 'active', '2027-11-25', data.staff.id]);
	assert.equal(row.key_hash, hashLicenseKey(key));
	assert.equal(row.key_last4, key.slice(-4));
	assert.ok(!JSON.stringify(ctx.db.all('SELECT * FROM licenses')).includes(key), 'the key itself is stored nowhere');
	assert.ok(!JSON.stringify(ctx.db.all('SELECT * FROM audit')).includes(key), 'nor in the audit trail');

	// Shown once: reloading the same URL no longer shows it.
	assert.doesNotMatch(await (await staff.get(location)).text(), /class="license-key"/);

	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(ctx.mails.length, 1);
	const mail = ctx.mails[0];
	assert.equal(mail.to, 'marta@client.com');
	assert.equal(mail.subject, 'La teva clau de llicència de BeNexe Pressley Pro', 'written in the licence language');
	assert.ok(mail.text.includes(key) && String(mail.html).includes(key));
	assert.match(mail.text, /Pla: Studio, per a un màxim de 25 webs\./);
	assert.match(mail.text, /Vàlida fins al 25 de novembre del 2027\./);
	assert.match(mail.text, /Llicència a nom de Marta Vila \(marta@client\.com\)\./);
	assert.match(mail.text, /BeNexe Pressley → Pro → Llicència/);
	assert.match(String(mail.html), /font-family:ui-monospace/, 'the key sits in a monospace box');
	assert.match(String(mail.html), /href="https:\/\/www\.ne-xe\.com"/);

	// Without the box ticked, nothing is sent.
	ctx.mails.length = 0;
	await createViaStaff({ customer_email: 'quiet@example.com' });
	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(ctx.mails.length, 0);

	// Invalid input is refused and keeps what was typed.
	const csrf = await staff.csrf('/staff/licenses/new');
	for (const fields of [
		{ plan: 'gold', customer_email: 'a@example.com', locale: 'en', expires_at: '2027-01-01' },
		{ plan: 'solo', customer_email: 'not-an-email', locale: 'en', expires_at: '2027-01-01' },
		{ plan: 'solo', customer_email: 'a@example.com', locale: 'de', expires_at: '2027-01-01' },
		{ plan: 'solo', customer_email: 'a@example.com', locale: 'en', expires_at: '2027-02-30' },
	]) {
		const response = await staff.post('/staff/licenses', { _csrf: csrf, ...fields });
		assert.equal(response.status, 422, JSON.stringify(fields));
	}
	const noExpiry = await createViaStaff({ customer_email: 'forever@example.com', expires_at: '', no_expiry: '1' });
	assert.equal(ctx.db.get('SELECT expires_at FROM licenses WHERE id = ?', noExpiry.id).expires_at, null);
});

test('API: activate, check and deactivate', async () => {
	const { key, license } = issue('solo');
	const site = { key: key.toLowerCase().replace(/-/g, ' '), site_url: 'https://www.client.com/', site_name: 'Client', wp_version: '6.7.1', plugin_version: '1.0.0' };
	const first = await api('/api/v1/licenses/activate', site);
	assert.equal(first.status, 200);
	assert.equal(first.headers.get('set-cookie'), null);
	assert.match(first.json.instance_id, /^[0-9a-f]{32}$/);
	assert.deepEqual(first.json.license, {
		plan: 'solo',
		plan_name: 'Solo',
		status: 'active',
		expires_at: '2027-11-25',
		sites_limit: 5,
		sites_used: 1,
		licensee: 'Test',
		licensee_email: 't***@example.com',
	});
	const stored = ctx.db.get('SELECT * FROM license_activations WHERE instance_id = ?', first.json.instance_id);
	assert.deepEqual([stored.site_url, stored.site_name, stored.wp_version, stored.plugin_version], ['https://www.client.com', 'Client', '6.7.1', '1.0.0']);

	// The same site again (other spelling) reuses its seat and its instance.
	const again = await api('/api/v1/licenses/activate', { ...site, site_url: 'https://WWW.client.com?x=1', plugin_version: '1.0.1' });
	assert.equal(again.status, 200);
	assert.equal(again.json.instance_id, first.json.instance_id);
	assert.equal(again.json.license.sites_used, 1);
	assert.equal(ctx.db.get('SELECT plugin_version FROM license_activations WHERE id = ?', stored.id).plugin_version, '1.0.1');

	ctx.clock.now += DAY;
	const check = await api('/api/v1/licenses/check', { key, instance_id: first.json.instance_id });
	assert.equal(check.status, 200);
	assert.equal(check.json.instance_id, first.json.instance_id);
	assert.equal(check.json.license.status, 'active');
	assert.equal(ctx.db.get('SELECT last_seen_at FROM license_activations WHERE id = ?', stored.id).last_seen_at, ctx.clock.now);

	assert.equal((await api('/api/v1/licenses/check', { key, instance_id: 'f'.repeat(32) })).json.error.code, 'activation_not_found');
	const other = issue('solo');
	const foreign = await api('/api/v1/licenses/check', { key: other.key, instance_id: first.json.instance_id });
	assert.deepEqual([foreign.status, foreign.json.error.code], [404, 'activation_not_found'], 'an instance only answers to its own licence');

	const off = await api('/api/v1/licenses/deactivate', { key, instance_id: first.json.instance_id });
	assert.deepEqual([off.status, off.json], [200, { ok: true }]);
	assert.equal((await api('/api/v1/licenses/check', { key, instance_id: first.json.instance_id })).status, 404);
	assert.equal((await api('/api/v1/licenses/deactivate', { key, instance_id: first.json.instance_id })).json.error.code, 'activation_not_found');

	// Reactivating after a deactivation gives a new instance.
	const back = await api('/api/v1/licenses/activate', site);
	assert.notEqual(back.json.instance_id, first.json.instance_id);
	assert.equal(back.json.license.sites_used, 1);
	assert.ok(license.id > 0);
	ctx.clock.now -= DAY;
});

test('API: the site limit holds and freeing a seat makes room', async () => {
	const { key, license } = issue('solo');
	const ids = [];
	for (let i = 1; i <= 5; i += 1) {
		const result = await api('/api/v1/licenses/activate', { key, site_url: `https://site${i}.example` });
		assert.equal(result.status, 200);
		ids.push(result.json.instance_id);
	}
	const full = await api('/api/v1/licenses/activate', { key, site_url: 'https://site6.example' });
	assert.equal(full.status, 409);
	assert.equal(full.json.error.code, 'site_limit_reached');
	assert.deepEqual([full.json.license.sites_used, full.json.license.sites_limit], [5, 5]);
	assert.equal((await api('/api/v1/licenses/activate', { key, site_url: 'https://site3.example/' })).status, 200, 'an active site can always re-activate');

	// Staff free a seat from the detail page.
	const activation = ctx.db.get('SELECT id FROM license_activations WHERE instance_id = ?', ids[0]);
	const path = `/staff/licenses/${license.id}`;
	const page = await (await staff.get(path)).text();
	assert.match(page, /site2\.example/);
	assert.match(page, /5 of 5/);
	const freed = await staff.post(`${path}/activations/${activation.id}/deactivate`, { _csrf: csrfFrom(page) });
	assert.equal(freed.status, 303);
	assert.equal(freed.headers.get('location'), `${path}?saved=deactivated`);
	assert.equal((await api('/api/v1/licenses/activate', { key, site_url: 'https://site6.example' })).status, 200);

	// Upgrading the plan raises the limit at once.
	const csrf = await staff.csrf(path);
	assert.equal((await staff.post(`${path}/plan`, { _csrf: csrf, plan: 'studio' })).status, 303);
	const seventh = await api('/api/v1/licenses/activate', { key, site_url: 'https://site7.example' });
	assert.deepEqual([seventh.status, seventh.json.license.sites_limit, seventh.json.license.plan_name], [200, 25, 'Studio']);
	assert.equal((await staff.post(`${path}/plan`, { _csrf: csrf, plan: 'platinum' })).status, 422);
});

test('API: expired licences cannot activate but checks report the status; renewing fixes it', async () => {
	ctx.clock.now = Date.UTC(2026, 10, 25, 11, 0);
	const { key, license } = issue('solo', '2026-11-25');
	const active = await api('/api/v1/licenses/activate', { key, site_url: 'https://expiring.example' });
	assert.equal(active.status, 200, 'still valid on its last day');

	// 2026-11-26 00:30 in Andorra is still the 25th in UTC: the portal time zone decides.
	ctx.clock.now = Date.UTC(2026, 10, 25, 23, 30);
	const refused = await api('/api/v1/licenses/activate', { key, site_url: 'https://new.example' });
	assert.equal(refused.status, 403);
	assert.equal(refused.json.error.code, 'license_expired');
	assert.equal(refused.json.license.status, 'expired');
	const check = await api('/api/v1/licenses/check', { key, instance_id: active.json.instance_id });
	assert.deepEqual([check.status, check.json.license.status], [200, 'expired']);

	const path = `/staff/licenses/${license.id}`;
	const csrf = await staff.csrf(path);
	assert.equal((await staff.post(`${path}/expiry`, { _csrf: csrf, expires_at: '2027-11-26' })).status, 303);
	assert.equal(ctx.db.get('SELECT expires_at FROM licenses WHERE id = ?', license.id).expires_at, '2027-11-26');
	assert.equal((await api('/api/v1/licenses/activate', { key, site_url: 'https://new.example' })).status, 200);
	assert.equal((await staff.post(`${path}/expiry`, { _csrf: csrf, expires_at: 'soon' })).status, 422);
	const lifetime = await staff.post(`${path}/expiry`, { _csrf: csrf, expires_at: '', no_expiry: '1' });
	assert.equal(lifetime.status, 303);
	assert.equal(ctx.db.get('SELECT expires_at FROM licenses WHERE id = ?', license.id).expires_at, null);
	ctx.clock.now = Date.UTC(2026, 10, 25, 11, 0);
});

test('API: revoked licences are refused; reactivating restores them', async () => {
	const { key, license } = issue('agency');
	const active = await api('/api/v1/licenses/activate', { key, site_url: 'https://revoked.example' });
	const path = `/staff/licenses/${license.id}`;
	const csrf = await staff.csrf(path);
	const revoke = await staff.post(`${path}/status`, { _csrf: csrf, status: 'revoked' });
	assert.equal(revoke.headers.get('location'), `${path}?saved=revoked`);

	const refused = await api('/api/v1/licenses/activate', { key, site_url: 'https://another.example' });
	assert.deepEqual([refused.status, refused.json.error.code, refused.json.license.status], [403, 'license_revoked', 'revoked']);
	const check = await api('/api/v1/licenses/check', { key, instance_id: active.json.instance_id });
	assert.deepEqual([check.status, check.json.license.status], [200, 'revoked']);

	await staff.post(`${path}/status`, { _csrf: csrf, status: 'active' });
	assert.equal((await api('/api/v1/licenses/activate', { key, site_url: 'https://another.example' })).status, 200);
	assert.deepEqual(
		ctx.db.all(`SELECT detail FROM audit WHERE action = 'license.status'`).map((r) => JSON.parse(r.detail)).filter((d) => d.license === license.id).map((d) => d.to),
		['revoked', 'active'],
	);
});

test('regenerating the key invalidates the old one, shows the new one once and can email it', async () => {
	const { key: oldKey, license } = issue('studio');
	const active = await api('/api/v1/licenses/activate', { key: oldKey, site_url: 'https://keeps.example' });
	const path = `/staff/licenses/${license.id}`;
	ctx.mails.length = 0;
	const response = await staff.post(`${path}/regenerate`, { _csrf: await staff.csrf(path), send_email: '1' });
	assert.equal(response.status, 303);
	const page = await (await staff.get(String(response.headers.get('location')))).text();
	const newKey = /<p class="license-key">([^<]+)<\/p>/.exec(page)?.[1] ?? '';
	assert.match(newKey, LICENSE_KEY_PATTERN);
	assert.notEqual(newKey, oldKey);

	assert.equal((await api('/api/v1/licenses/check', { key: oldKey, instance_id: active.json.instance_id })).json.error.code, 'license_not_found');
	assert.equal((await api('/api/v1/licenses/activate', { key: oldKey, site_url: 'https://x.example' })).status, 404);
	assert.equal((await api('/api/v1/licenses/check', { key: newKey, instance_id: active.json.instance_id })).status, 200, 'active sites keep their seat');

	await new Promise((resolve) => setImmediate(resolve));
	assert.equal(ctx.mails.length, 1);
	assert.equal(ctx.mails[0].subject, 'Your new BeNexe Pressley Pro licence key');
	assert.ok(ctx.mails[0].text.includes(newKey));
	assert.match(ctx.mails[0].text, /replaces the previous one/);
});

test('API: input checks, unknown keys, body size and rate limit', async () => {
	assert.deepEqual((await api('/api/v1/licenses/activate', null, { raw: 'not json' })).json.error.code, 'invalid_request');
	assert.equal((await api('/api/v1/licenses/activate', [1, 2])).status, 400);
	assert.equal((await api('/api/v1/licenses/activate', { site_url: 'https://a.example' })).json.error.code, 'invalid_request');
	assert.match((await api('/api/v1/licenses/activate', { key: 'hello', site_url: 'https://a.example' })).json.error.message, /PRSLY/);
	const unknown = await api('/api/v1/licenses/activate', { key: generateLicenseKey(), site_url: 'https://a.example' });
	assert.deepEqual([unknown.status, unknown.json], [404, { error: { code: 'license_not_found', message: 'No licence matches that key.' } }]);

	const { key } = issue('solo');
	assert.equal((await api('/api/v1/licenses/activate', { key, site_url: 'javascript:alert(1)' })).status, 400);
	assert.equal((await api('/api/v1/licenses/activate', { key, site_url: 'https://a.example', site_name: 42 })).status, 400);
	assert.equal((await api('/api/v1/licenses/check', { key, instance_id: 'nope' })).status, 400);

	const big = await api('/api/v1/licenses/activate', null, { raw: JSON.stringify({ key, site_url: 'https://a.example', site_name: 'x'.repeat(9000) }) });
	assert.deepEqual([big.status, big.json.error.code, big.json.error.message], [413, 'payload_too_large', 'The request body is larger than 8 KB.']);

	assert.equal((await fetch(`${ctx.base}/api/v1/licenses/activate`)).status, 405);

	const limited = await startApp({ limits: { licensePerIp: { limit: 2, windowMs: 60_000 } } });
	try {
		const statuses = [];
		for (let i = 0; i < 3; i += 1) statuses.push((await api('/api/v1/licenses/check', { key, instance_id: 'f'.repeat(32) }, { base: limited.base })).status);
		assert.deepEqual(statuses, [404, 404, 429]);
	} finally {
		await limited.close();
	}
});

test('staff list: search, plan and status filters, counts and expiry', async () => {
	await createViaStaff({ plan: 'agency200', customer_name: 'Filter Target', customer_email: 'filter-target@example.com', expires_at: '2026-01-01' });
	const list = async (/** @type {string} */ query) => (await staff.get(`/staff/licenses${query}`)).text();
	const all = await list('');
	assert.match(all, /Filter Target/);
	assert.match(all, /filter-target@example\.com/);

	assert.match(await list('?q=FILTER-target'), /Filter Target/);
	assert.doesNotMatch(await list('?q=nobody-here'), /Filter Target/);
	assert.match(await list('?plan=agency200'), /Filter Target/);
	assert.doesNotMatch(await list('?plan=solo'), /Filter Target/);
	const expired = await list('?status=expired');
	assert.match(expired, /Filter Target/);
	assert.match(expired, /chip--license-expired/);
	assert.doesNotMatch(await list('?status=active'), /Filter Target/);
	assert.doesNotMatch(await list('?status=revoked'), /Filter Target/);
	assert.match(all, /0 of 200/);

	// Hostile filter values are ignored, not interpolated.
	assert.equal((await staff.get(`/staff/licenses?q=${encodeURIComponent("%' OR 1=1 --")}&plan=x&status=%00`)).status, 200);
});

test('every licence action needs a CSRF token', async () => {
	const { license } = issue('solo');
	const activation = await api('/api/v1/licenses/activate', { key: issue('solo').key, site_url: 'https://csrf.example' });
	assert.equal(activation.status, 200);
	const base = `/staff/licenses/${license.id}`;
	const before = Number(ctx.db.get('SELECT COUNT(*) AS n FROM audit').n);
	for (const path of ['/staff/licenses', `${base}/expiry`, `${base}/plan`, `${base}/status`, `${base}/regenerate`, `${base}/customer`, `${base}/activations/1/deactivate`]) {
		const response = await staff.post(path, { plan: 'agency', status: 'revoked', expires_at: '2030-01-01', customer_email: 'x@example.com', locale: 'en' });
		assert.equal(response.status, 403, path);
	}
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM audit').n), before);
	assert.equal(ctx.db.get('SELECT status FROM licenses WHERE id = ?', license.id).status, 'active');
});
