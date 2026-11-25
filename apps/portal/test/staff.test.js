import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { getSiteByKey, insertRequest } from '../src/store.js';
import { csrfFrom, seedTwoSites, signIn, startApp } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;
/** @type {import('./helpers.js').Client} */
let staff;

before(async () => {
	ctx = await startApp();
	data = seedTwoSites(ctx);
	staff = await signIn(ctx, data.staff);
});
after(() => ctx.close());

const audit = (/** @type {string} */ action) => ctx.db.all('SELECT * FROM audit WHERE action = ? ORDER BY id', action).map((row) => ({ ...row, detail: JSON.parse(row.detail) }));
const request = (/** @type {number} */ id) => ctx.db.get('SELECT * FROM requests WHERE id = ?', id);
const add = (/** @type {number} */ siteId, /** @type {string} */ text, /** @type {object} */ extra = {}) =>
	insertRequest(ctx.db, { siteId, text, channel: 'email', requestedBy: 'someone@example.com', ...extra }, ctx.clock.now);

/**
 * @param {string} path
 * @param {Record<string, string>} fields
 * @param {string} [from] page to take the CSRF token from
 */
async function act(path, fields, from = '/staff') {
	return staff.post(path, { _csrf: await staff.csrf(from), ...fields });
}

test('staff land on the queue; it lists every site and filters by status, site and channel', async () => {
	const a = add(data.roure.id, 'QUEUE-ROURE-EMAIL');
	const b = add(data.pep.id, 'QUEUE-PEP-WHATSAPP', { channel: 'whatsapp' });
	const c = add(data.pep.id, 'QUEUE-PEP-DONE', { channel: 'form' });
	ctx.db.run(`UPDATE requests SET status = 'done', done_at = ? WHERE id = ?`, ctx.clock.now, c);

	const home = await staff.get('/');
	assert.equal(home.headers.get('location'), '/staff');

	const page = async (/** @type {string} */ query) => (await staff.get(`/staff${query}`)).text();
	const open = await page('');
	assert.match(open, /QUEUE-ROURE-EMAIL/);
	assert.match(open, /QUEUE-PEP-WHATSAPP/);
	assert.doesNotMatch(open, /QUEUE-PEP-DONE/, 'the default view is the open queue');
	assert.match(open, new RegExp(`href="/staff/requests/${a}"`));

	const done = await page('?status=done');
	assert.match(done, /QUEUE-PEP-DONE/);
	assert.doesNotMatch(done, /QUEUE-ROURE-EMAIL/);

	const bySite = await page('?status=all&site=cal-pep');
	assert.match(bySite, /QUEUE-PEP-WHATSAPP/);
	assert.match(bySite, /QUEUE-PEP-DONE/);
	assert.doesNotMatch(bySite, /QUEUE-ROURE-EMAIL/);

	const byChannel = await page('?status=all&channel=whatsapp');
	assert.match(byChannel, /QUEUE-PEP-WHATSAPP/);
	assert.doesNotMatch(byChannel, /QUEUE-PEP-DONE|QUEUE-ROURE-EMAIL/);

	// Hostile filter values are ignored, not interpolated.
	const odd = await staff.get(`/staff?status=${encodeURIComponent("' OR 1=1 --")}&site=${encodeURIComponent('x" onmouseover="1')}&channel=%00`);
	assert.equal(odd.status, 200);
	assert.equal(b > 0, true);
});

test('setting the status keeps done_at in step and writes an audit row', async () => {
	const id = add(data.roure.id, 'Status change');
	const detail = await staff.get(`/staff/requests/${id}`);
	assert.equal(detail.status, 200);
	const csrf = csrfFrom(await detail.text());

	let response = await staff.post(`/staff/requests/${id}/status`, { _csrf: csrf, status: 'in_progress' });
	assert.equal(response.status, 303);
	assert.equal(response.headers.get('location'), `/staff/requests/${id}?saved=1`);
	assert.deepEqual([request(id).status, request(id).done_at], ['in_progress', null]);

	response = await staff.post(`/staff/requests/${id}/status`, { _csrf: csrf, status: 'done' });
	assert.deepEqual([request(id).status, request(id).done_at], ['done', ctx.clock.now]);

	// Reopening takes it out of this month's quota again.
	response = await staff.post(`/staff/requests/${id}/status`, { _csrf: csrf, status: 'received' });
	assert.deepEqual([request(id).status, request(id).done_at], ['received', null]);

	response = await staff.post(`/staff/requests/${id}/status`, { _csrf: csrf, status: 'archived' });
	assert.equal(response.status, 422);
	assert.equal(request(id).status, 'received');

	const rows = audit('request.status').filter((row) => row.detail.request === id);
	assert.deepEqual(rows.map((row) => [row.actor, row.detail.from, row.detail.to]), [
		['staff@example.com', 'received', 'in_progress'],
		['staff@example.com', 'in_progress', 'done'],
		['staff@example.com', 'done', 'received'],
	]);
	assert.ok(rows.every((row) => row.at === ctx.clock.now));
});

test('marking done stores the summary and the minutes, and the client sees the summary', async () => {
	const id = add(data.roure.id, 'Needs a summary');
	const response = await act(`/staff/requests/${id}/done`, { done_summary: '  Preu actualitzat <b>ara</b>  ', minutes_spent: '25' });
	assert.equal(response.status, 303);
	const row = request(id);
	assert.deepEqual([row.status, row.done_summary, row.minutes_spent, row.done_at], ['done', 'Preu actualitzat <b>ara</b>', 25, ctx.clock.now]);
	assert.deepEqual(audit('request.done').filter((r) => r.detail.request === id).map((r) => [r.actor, r.detail.minutes_spent]), [['staff@example.com', 25]]);

	for (const minutes of ['-1', '1.5', 'abc', '99999']) {
		const bad = await act(`/staff/requests/${id}/done`, { done_summary: 'x', minutes_spent: minutes });
		assert.equal(bad.status, 422, minutes);
	}
	assert.equal(request(id).minutes_spent, 25);

	const anna = await signIn(ctx, data.anna);
	const page = await (await anna.get('/?tab=done')).text();
	assert.ok(page.includes('Preu actualitzat &lt;b&gt;ara&lt;/b&gt;'), 'summary shown, escaped');
});

test('reassigning moves a request to another site and is audited', async () => {
	const id = add(data.roure.id, 'MISROUTED', { externalId: 'mail-77' });
	ctx.db.run(`INSERT INTO changes (site_id, external_change_id, request_id, channel, status, at) VALUES (?, 'moved-1', ?, 'email', 'applied', ?)`, data.roure.id, id, ctx.clock.now);

	const response = await act(`/staff/requests/${id}/site`, { site: 'cal-pep' });
	assert.equal(response.status, 303);
	assert.equal(request(id).site_id, data.pep.id);
	assert.equal(ctx.db.get(`SELECT request_id FROM changes WHERE external_change_id = 'moved-1'`).request_id, null, 'a change never points at a request of another site');
	assert.deepEqual(audit('request.reassign').filter((r) => r.detail.request === id).map((r) => [r.actor, r.detail.from, r.detail.to]), [['staff@example.com', 'el-roure', 'cal-pep']]);

	// The new site's client now sees it; the old one does not.
	const pere = await signIn(ctx, data.pere);
	assert.match(await (await pere.get('/')).text(), /MISROUTED/);
	const anna = await signIn(ctx, data.anna);
	assert.doesNotMatch(await (await anna.get('/')).text(), /MISROUTED/);

	assert.equal((await act(`/staff/requests/${id}/site`, { site: 'nowhere' })).status, 422);

	// A clash on the per-site external id is reported, not swallowed.
	const twin = add(data.roure.id, 'Same external id', { externalId: 'mail-77' });
	const clash = await act(`/staff/requests/${twin}/site`, { site: 'cal-pep' });
	assert.equal(clash.status, 409);
	assert.equal(request(twin).site_id, data.roure.id);

	assert.equal((await staff.get('/staff/requests/999999')).status, 404);
});

test('staff can open attachments of any site and the client view of a site', async () => {
	const anna = await signIn(ctx, data.anna);
	const form = new FormData();
	form.set('_csrf', await anna.csrf('/'));
	form.set('site', 'el-roure');
	form.set('text', 'With a file');
	form.append('files', new Blob([Buffer.from('%PDF-1.4 demo')], { type: 'application/pdf' }), 'menu.pdf');
	assert.equal((await anna.postMultipart('/requests', form)).status, 303);
	const attachment = ctx.db.get('SELECT * FROM attachments ORDER BY id DESC LIMIT 1');

	const detail = await (await staff.get(`/staff/requests/${attachment.request_id}`)).text();
	assert.match(detail, new RegExp(`<a href="/attachments/${attachment.id}">menu.pdf</a>`));
	assert.equal((await staff.get(`/attachments/${attachment.id}`)).status, 200);
	assert.equal((await staff.get('/?site=el-roure')).status, 200);
});

test('admin: create a site, edit it and give someone access, all audited', async () => {
	const created = await act('/staff/sites', { name: 'Hotel Coma', key: 'hotel-coma', url: 'https://hotelcoma.example', plan: 'business', locale: 'fr' }, '/staff/sites');
	assert.equal(created.status, 303);
	const site = getSiteByKey(ctx.db, 'hotel-coma');
	assert.ok(site);
	assert.equal(created.headers.get('location'), `/staff/sites/${site.id}?saved=created`);
	assert.deepEqual([site.name, site.url, site.plan, site.locale], ['Hotel Coma', 'https://hotelcoma.example', 'business', 'fr']);
	assert.deepEqual(audit('site.create').map((r) => [r.actor, r.detail.site, r.detail.plan]), [['staff@example.com', 'hotel-coma', 'business']]);

	const invalid = /** @type {Record<string, string>[]} */ ([
		{ name: 'Dup', key: 'hotel-coma', url: '', plan: 'pro', locale: 'ca' },
		{ name: 'Bad key', key: 'Hotel Coma!', url: '', plan: 'pro', locale: 'ca' },
		{ name: '', key: 'no-name', url: '', plan: 'pro', locale: 'ca' },
		{ name: 'Bad plan', key: 'bad-plan', url: '', plan: 'gold', locale: 'ca' },
		{ name: 'Bad url', key: 'bad-url', url: 'javascript:alert(1)', plan: 'pro', locale: 'ca' },
		{ name: 'Bad locale', key: 'bad-locale', url: '', plan: 'pro', locale: 'xx' },
	]);
	const statuses = [];
	for (const fields of invalid) statuses.push((await act('/staff/sites', fields, '/staff/sites')).status);
	assert.deepEqual(statuses, [409, 422, 422, 422, 422, 422]);
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM sites').n), 3);

	const sitePath = `/staff/sites/${site.id}`;
	const edited = await act(sitePath, { name: 'Hotel Coma Pedrosa', key: 'renamed', url: '', plan: 'pro', locale: 'ca' }, sitePath);
	assert.equal(edited.status, 303);
	const after = getSiteByKey(ctx.db, 'hotel-coma');
	assert.deepEqual([after?.name, after?.plan, after?.locale], ['Hotel Coma Pedrosa', 'pro', 'ca'], 'the key cannot be changed');
	assert.deepEqual(audit('site.update').map((r) => [r.detail.site, r.detail.plan]), [['hotel-coma', { from: 'business', to: 'pro' }]]);

	ctx.mails.length = 0;
	const linked = await act(`${sitePath}/users`, { email: ' Marta@Example.com ', name: 'Marta', locale: '', send_link: '1' }, sitePath);
	assert.equal(linked.status, 303);
	assert.equal(linked.headers.get('location'), `${sitePath}?saved=linked`);
	const marta = ctx.db.get(`SELECT * FROM users WHERE email = 'marta@example.com'`);
	assert.deepEqual([marta.name, marta.role, marta.locale], ['Marta', 'client', null], 'invited people are clients');
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM site_users WHERE site_id = ? AND user_id = ?', site.id, marta.id).n), 1);
	assert.equal(ctx.mails.length, 1);
	assert.equal(ctx.mails[0].to, 'marta@example.com');
	assert.match(ctx.mails[0].subject, /Hotel Coma Pedrosa/);
	assert.match(ctx.mails[0].text, /http:\/\/portal\.test\/auth\/verify\?token=/);
	assert.match(ctx.mails[0].text, /^Hola, Marta,/, 'the invitation is written in the language of the site');
	assert.deepEqual(audit('site.user_link').map((r) => [r.actor, r.detail.site, r.detail.user, r.detail.user_created]), [['staff@example.com', 'hotel-coma', 'marta@example.com', true]]);
	assert.equal(audit('site.user_invite').length, 1);

	// Linking the same person again changes nothing; an existing staff user keeps their role.
	const again = await act(`${sitePath}/users`, { email: 'marta@example.com', name: '', locale: '' }, sitePath);
	assert.equal(again.headers.get('location'), `${sitePath}?saved=already`);
	await act(`${sitePath}/users`, { email: 'staff@example.com', name: '', locale: '' }, sitePath);
	assert.equal(ctx.db.get(`SELECT role FROM users WHERE email = 'staff@example.com'`).role, 'staff');
	assert.equal((await act(`${sitePath}/users`, { email: 'not-an-email', name: '', locale: '' }, sitePath)).status, 422);

	const page = await (await staff.get(sitePath)).text();
	assert.match(page, /marta@example\.com/);
	const list = await (await staff.get('/staff/sites')).text();
	assert.match(list, /Hotel Coma Pedrosa/);
});

test('every staff action needs a CSRF token', async () => {
	const id = add(data.roure.id, 'CSRF target');
	const paths = [`/staff/requests/${id}/status`, `/staff/requests/${id}/done`, `/staff/requests/${id}/site`, '/staff/sites', `/staff/sites/${data.roure.id}`, `/staff/sites/${data.roure.id}/users`];
	const before = Number(ctx.db.get('SELECT COUNT(*) AS n FROM audit').n);
	for (const path of paths) {
		const response = await staff.post(path, { status: 'done', site: 'cal-pep', name: 'x', key: 'csrf-site', plan: 'pro', locale: 'ca', email: 'x@example.com' });
		assert.equal(response.status, 403, path);
	}
	assert.equal(request(id).status, 'received');
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM audit').n), before);
});
