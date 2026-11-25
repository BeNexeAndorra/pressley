// A client must never read or write anything that belongs to another site.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { insertRequest } from '../src/store.js';
import { storeFile } from '../src/uploads.js';
import { Client, PNG, seedTwoSites, signIn, startApp } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;
/** @type {{ roureRequest: number, pepRequest: number, roureAttachment: number, pepAttachment: number }} */
let ids;

before(async () => {
	ctx = await startApp();
	data = seedTwoSites(ctx);
	const { db, clock, config } = ctx;

	const add = (/** @type {number} */ siteId, /** @type {string} */ text) => {
		const requestId = insertRequest(db, { siteId, text, channel: 'portal', requestedBy: 'x' }, clock.now);
		db.run(`UPDATE requests SET status = 'done', done_at = ?, done_summary = ? WHERE id = ?`, clock.now, `summary of ${text}`, requestId);
		const stored = storeFile(config.dataDir, { originalName: `${text}.png`, mime: 'image/png', ext: 'png', data: PNG });
		const attachmentId = db.run('INSERT INTO attachments (request_id, original_name, stored_name, mime, size) VALUES (?, ?, ?, ?, ?)', requestId, `${text}.png`, stored, 'image/png', PNG.length).lastInsertRowid;
		db.run(`INSERT INTO changes (site_id, external_change_id, summary, channel, status, at) VALUES (?, ?, ?, 'assistant', 'applied', ?)`, siteId, `chg-${text}`, `change for ${text}`, clock.now);
		return { requestId, attachmentId };
	};
	const roure = add(data.roure.id, 'SECRET-ROURE');
	const pep = add(data.pep.id, 'SECRET-PEP');
	ids = { roureRequest: roure.requestId, pepRequest: pep.requestId, roureAttachment: roure.attachmentId, pepAttachment: pep.attachmentId };
});
after(() => ctx.close());

test('each client sees only their own site on the dashboard', async () => {
	const anna = await signIn(ctx, data.anna);
	const own = await (await anna.get('/?tab=done')).text();
	assert.match(own, /SECRET-ROURE/);
	assert.doesNotMatch(own, /SECRET-PEP/);
	assert.doesNotMatch(own, /Cal Pep/);
	assert.doesNotMatch(own, /id="site-switch"/, 'one site: no switcher');

	const foreign = await anna.get('/?site=cal-pep&tab=done');
	assert.equal(foreign.status, 404);
	assert.doesNotMatch(await foreign.text(), /SECRET-PEP|Cal Pep/);
	// A site that does not exist answers exactly the same.
	assert.equal((await anna.get('/?site=does-not-exist')).status, 404);
});

test("a client cannot download another site's attachment", async () => {
	const anna = await signIn(ctx, data.anna);
	const pere = await signIn(ctx, data.pere);

	const own = await anna.get(`/attachments/${ids.roureAttachment}`);
	assert.equal(own.status, 200);
	assert.equal(own.headers.get('content-type'), 'image/png');
	assert.match(own.headers.get('content-disposition') ?? '', /^attachment; filename="SECRET-ROURE\.png"/);
	assert.equal(own.headers.get('x-content-type-options'), 'nosniff');
	assert.deepEqual(Buffer.from(await own.arrayBuffer()), PNG);

	const foreign = await anna.get(`/attachments/${ids.pepAttachment}`);
	assert.equal(foreign.status, 404);
	assert.ok(!Buffer.from(await foreign.arrayBuffer()).includes(PNG));
	assert.equal((await anna.get('/attachments/999999')).status, 404, 'same answer as a missing file');
	assert.equal((await pere.get(`/attachments/${ids.roureAttachment}`)).status, 404);
	assert.equal((await pere.get(`/attachments/${ids.pepAttachment}`)).status, 200);

	const anonymous = await new Client(ctx.base).get(`/attachments/${ids.roureAttachment}`);
	assert.equal(anonymous.status, 302);
	assert.match(anonymous.headers.get('location') ?? '', /^\/login/);
});

test("a client cannot open another site's report", async () => {
	const anna = await signIn(ctx, data.anna);
	const own = await (await anna.get('/reports/2026-11')).text();
	assert.match(own, /SECRET-ROURE/);
	assert.match(own, /change for SECRET-ROURE/);
	assert.doesNotMatch(own, /SECRET-PEP/);

	for (const path of ['/reports/2026-11?site=cal-pep', '/reports/2026-11?site=cal-pep&download=1']) {
		const foreign = await anna.get(path);
		assert.equal(foreign.status, 404, path);
		assert.doesNotMatch(await foreign.text(), /SECRET-PEP|Cal Pep/);
	}
});

test('a client cannot create a request on another site', async () => {
	const anna = await signIn(ctx, data.anna);
	const before = Number(ctx.db.get('SELECT COUNT(*) AS n FROM requests WHERE site_id = ?', data.pep.id).n);
	const form = new FormData();
	form.set('_csrf', await anna.csrf('/'));
	form.set('site', 'cal-pep');
	form.set('text', 'I should not be here');
	const response = await anna.postMultipart('/requests', form);
	assert.equal(response.status, 404);
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM requests WHERE site_id = ?', data.pep.id).n), before);
});

test('the staff area does not exist for clients', async () => {
	const anna = await signIn(ctx, data.anna);
	for (const path of ['/staff', `/staff/requests/${ids.pepRequest}`, `/staff/requests/${ids.roureRequest}`, '/staff/sites', `/staff/sites/${data.pep.id}`]) {
		const response = await anna.get(path);
		assert.equal(response.status, 404, path);
		assert.doesNotMatch(await response.text(), /SECRET-/);
	}
	const csrf = await anna.csrf('/');
	const posts = /** @type {[string, Record<string, string>][]} */ ([
		[`/staff/requests/${ids.roureRequest}/status`, { status: 'received' }],
		[`/staff/requests/${ids.pepRequest}/done`, { done_summary: 'x', minutes_spent: '1' }],
		[`/staff/requests/${ids.roureRequest}/site`, { site: 'cal-pep' }],
		['/staff/sites', { name: 'X', key: 'xx', url: '', plan: 'pro', locale: 'en' }],
		[`/staff/sites/${data.pep.id}/users`, { email: 'anna@example.com', name: 'Anna' }],
	]);
	for (const [path, fields] of posts) {
		const response = await anna.post(path, { _csrf: csrf, ...fields });
		assert.equal(response.status, 404, path);
	}
	assert.equal(ctx.db.get('SELECT status FROM requests WHERE id = ?', ids.roureRequest).status, 'done');
	assert.equal(Number(ctx.db.get('SELECT COUNT(*) AS n FROM site_users WHERE user_id = ?', data.anna.id).n), 1);
	assert.equal(Number(ctx.db.get(`SELECT COUNT(*) AS n FROM sites WHERE key = 'xx'`).n), 0);
});

test('a user linked to two sites gets a switcher and both sites, nothing else', async () => {
	ctx.db.run('INSERT INTO site_users (site_id, user_id) VALUES (?, ?)', data.pep.id, data.anna.id);
	try {
		const anna = await signIn(ctx, data.anna);
		const first = await (await anna.get('/?site=el-roure&tab=done')).text();
		assert.match(first, /SECRET-ROURE/);
		assert.doesNotMatch(first, /SECRET-PEP/);
		assert.match(first, /id="site-switch"/);
		assert.match(first, /<option value="cal-pep">Cal Pep<\/option>/);
		assert.match(first, /<option value="el-roure" selected>Restaurant El Roure<\/option>/);
		const second = await anna.get('/?site=cal-pep&tab=done');
		assert.equal(second.status, 200);
		const body = await second.text();
		assert.match(body, /SECRET-PEP/);
		assert.doesNotMatch(body, /SECRET-ROURE/);
		assert.match(body, /<html lang="es">/, 'the page follows the language of the site');
	} finally {
		ctx.db.run('DELETE FROM site_users WHERE site_id = ? AND user_id = ?', data.pep.id, data.anna.id);
	}
});
