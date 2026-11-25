import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { sign } from '../src/signature.js';
import { EVENTS_SECRET, INTAKE_SECRET, startApp, seedTwoSites } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;

before(async () => {
	ctx = await startApp();
	data = seedTwoSites(ctx);
});
after(() => ctx.close());

const seconds = () => Math.floor(ctx.clock.now / 1000);

/**
 * @param {string} path
 * @param {unknown} payload
 * @param {{ secret?: string, t?: number, signature?: string | null, raw?: string }} [options]
 */
async function call(path, payload, { secret, t, signature, raw } = {}) {
	const body = raw ?? JSON.stringify(payload);
	/** @type {Record<string, string>} */
	const headers = { 'content-type': 'application/json' };
	const header = signature === undefined ? sign(secret ?? (path.endsWith('intake') ? INTAKE_SECRET : EVENTS_SECRET), body, t ?? seconds()) : signature;
	if (header !== null) headers['x-pressley-signature'] = header;
	const response = await fetch(ctx.base + path, { method: 'POST', headers, body });
	return { status: response.status, headers: response.headers, json: await response.json() };
}

const requestCount = () => Number(ctx.db.get('SELECT COUNT(*) AS n FROM requests').n);

test('GET /healthz answers { ok: true } with no details and no auth', async () => {
	const response = await fetch(`${ctx.base}/healthz`);
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { ok: true });
	assert.equal(response.headers.get('set-cookie'), null);
});

test('intake: a signed call creates a received request', async () => {
	const before = requestCount();
	const { status, json, headers } = await call('/api/v1/intake', { site: 'el-roure', channel: 'email', from: 'anna@example.com', text: '  Canvia el telèfon  ' });
	assert.equal(status, 201);
	assert.equal(json.status, 'received');
	assert.equal(typeof json.id, 'number');
	assert.equal(requestCount(), before + 1);
	assert.equal(headers.get('set-cookie'), null, 'machine endpoints never set cookies');

	const row = ctx.db.get('SELECT * FROM requests WHERE id = ?', json.id);
	assert.deepEqual([row.site_id, row.text, row.channel, row.status, row.requested_by, row.external_id], [data.roure.id, 'Canvia el telèfon', 'email', 'received', 'anna@example.com', null]);
});

test('intake: unsigned, badly signed and stale calls are rejected and create nothing', async () => {
	const before = requestCount();
	const payload = { site: 'el-roure', channel: 'form', from: 'x', text: 'Hola' };

	const unsigned = await call('/api/v1/intake', payload, { signature: null });
	assert.equal(unsigned.status, 401);
	assert.deepEqual(Object.keys(unsigned.json), ['error']);
	assert.equal(unsigned.json.error.code, 'signature_missing');
	assert.equal(typeof unsigned.json.error.message, 'string');

	const wrongSecret = await call('/api/v1/intake', payload, { secret: EVENTS_SECRET });
	assert.deepEqual([wrongSecret.status, wrongSecret.json.error.code], [401, 'signature_invalid']);

	const tampered = await call('/api/v1/intake', payload, { signature: sign(INTAKE_SECRET, JSON.stringify({ ...payload, text: 'Other' }), seconds()) });
	assert.deepEqual([tampered.status, tampered.json.error.code], [401, 'signature_invalid']);

	const malformed = await call('/api/v1/intake', payload, { signature: 'v1=nope' });
	assert.deepEqual([malformed.status, malformed.json.error.code], [401, 'signature_malformed']);

	const stale = await call('/api/v1/intake', payload, { t: seconds() - 301 });
	assert.deepEqual([stale.status, stale.json.error.code], [401, 'signature_expired']);
	const future = await call('/api/v1/intake', payload, { t: seconds() + 301 });
	assert.deepEqual([future.status, future.json.error.code], [401, 'signature_expired']);

	const edge = await call('/api/v1/intake', { ...payload, external_id: 'edge-of-window' }, { t: seconds() - 300 });
	assert.equal(edge.status, 201, 'exactly 300 seconds old is still accepted');

	assert.equal(requestCount(), before + 1);
});

test('intake: a repeated external_id for the same site returns 200 with the same id and creates nothing', async () => {
	const payload = { site: 'el-roure', channel: 'whatsapp', from: '+376 600 000', text: 'Foto nova', external_id: 'wa-123' };
	const first = await call('/api/v1/intake', payload);
	assert.equal(first.status, 201);
	const before = requestCount();

	const again = await call('/api/v1/intake', { ...payload, text: 'Foto nova (retry)' });
	assert.equal(again.status, 200);
	assert.equal(again.json.id, first.json.id);
	assert.equal(requestCount(), before);
	assert.equal(ctx.db.get('SELECT text FROM requests WHERE id = ?', first.json.id).text, 'Foto nova');

	// The key is per site: the same external id on another site is a new request.
	const other = await call('/api/v1/intake', { ...payload, site: 'cal-pep' });
	assert.equal(other.status, 201);
	assert.notEqual(other.json.id, first.json.id);
});

test('intake: validation, unknown site, bad JSON, body limit and method', async () => {
	const ok = { site: 'el-roure', channel: 'email', from: 'a', text: 'x' };
	const cases = /** @type {[object, number, string][]} */ ([
		[{ ...ok, site: 'nope' }, 404, 'unknown_site'],
		[{ ...ok, channel: 'portal' }, 422, 'validation_failed'],
		[{ ...ok, channel: 'assistant' }, 422, 'validation_failed'],
		[{ ...ok, text: '   ' }, 422, 'validation_failed'],
		[{ ...ok, text: 42 }, 422, 'validation_failed'],
		[{ ...ok, from: { a: 1 } }, 422, 'validation_failed'],
		[{ ...ok, external_id: '' }, 422, 'validation_failed'],
		[{ ...ok, site: undefined }, 422, 'validation_failed'],
	]);
	for (const [payload, status, code] of cases) {
		const result = await call('/api/v1/intake', payload);
		assert.deepEqual([result.status, result.json.error.code], [status, code], JSON.stringify(payload));
	}

	const notJson = await call('/api/v1/intake', null, { raw: 'site=el-roure' });
	assert.deepEqual([notJson.status, notJson.json.error.code], [400, 'invalid_json']);
	const array = await call('/api/v1/intake', [ok]);
	assert.deepEqual([array.status, array.json.error.code], [400, 'invalid_json']);

	const big = await call('/api/v1/intake', { ...ok, text: 'x'.repeat(70 * 1024) });
	assert.deepEqual([big.status, big.json.error.code], [413, 'payload_too_large']);

	const get = await fetch(`${ctx.base}/api/v1/intake`);
	assert.equal(get.status, 405);
	assert.equal(get.headers.get('allow'), 'POST');
	assert.equal((await get.json()).error.code, 'method_not_allowed');

	const missing = await fetch(`${ctx.base}/api/v1/nope`, { method: 'POST' });
	assert.equal(missing.status, 404);
	assert.equal((await missing.json()).error.code, 'not_found');
});

test('events: change.applied upserts by (site, change.id) and change.undone flips the status', async () => {
	const change = {
		id: 'chg_001',
		tool: 'pages_update',
		area: 'Pages',
		summary: 'Lunch menu price: 15 € → 16 €',
		object_title: 'Menu',
		client: 'Claude Desktop',
		channel: 'assistant',
		requested_by: 'Anna',
		at: '2026-11-25T09:40:00Z',
	};
	const count = () => Number(ctx.db.get('SELECT COUNT(*) AS n FROM changes').n);
	const before = count();

	const created = await call('/api/v1/events', { type: 'change.applied', site: 'el-roure', change });
	assert.equal(created.status, 201);
	assert.deepEqual(created.json, { id: 'chg_001', status: 'applied', request_id: null });
	assert.equal(count(), before + 1);

	// Same id again: updated in place, not duplicated.
	const updated = await call('/api/v1/events', { type: 'change.applied', site: 'el-roure', change: { ...change, summary: 'Lunch menu price updated' } });
	assert.equal(updated.status, 200);
	assert.equal(count(), before + 1);
	let row = ctx.db.get(`SELECT * FROM changes WHERE external_change_id = 'chg_001'`);
	assert.deepEqual(
		[row.site_id, row.summary, row.tool, row.area, row.object_title, row.client, row.channel, row.requested_by, row.status, row.at],
		[data.roure.id, 'Lunch menu price updated', 'pages_update', 'Pages', 'Menu', 'Claude Desktop', 'assistant', 'Anna', 'applied', Date.parse('2026-11-25T09:40:00Z')],
	);

	// Undo needs nothing but the id; the rest of the row stays as it was.
	const undone = await call('/api/v1/events', { type: 'change.undone', site: 'el-roure', change: { id: 'chg_001', at: '2026-11-25T10:00:00Z' } });
	assert.deepEqual([undone.status, undone.json.status], [200, 'undone']);
	row = ctx.db.get(`SELECT * FROM changes WHERE external_change_id = 'chg_001'`);
	assert.deepEqual([row.status, row.summary, row.at], ['undone', 'Lunch menu price updated', Date.parse('2026-11-25T09:40:00Z')]);
	assert.equal(count(), before + 1);

	// "Apply again" flips it back.
	const reapplied = await call('/api/v1/events', { type: 'change.applied', site: 'el-roure', change: { id: 'chg_001' } });
	assert.deepEqual([reapplied.status, reapplied.json.status], [200, 'applied']);

	// The same change id on another site is a different change.
	const other = await call('/api/v1/events', { type: 'change.applied', site: 'cal-pep', change });
	assert.equal(other.status, 201);
	assert.equal(count(), before + 2);
});

test('events: a change links only to a request of the same site', async () => {
	const mine = await call('/api/v1/intake', { site: 'el-roure', channel: 'email', from: 'a', text: 'Mine' });
	const theirs = await call('/api/v1/intake', { site: 'cal-pep', channel: 'email', from: 'b', text: 'Theirs' });
	const base = { tool: 't', summary: 's', channel: 'email', at: '2026-11-25T08:00:00Z' };

	const linked = await call('/api/v1/events', { type: 'change.applied', site: 'el-roure', change: { ...base, id: 'link-ok', request_id: mine.json.id } });
	assert.deepEqual([linked.status, linked.json.request_id], [201, mine.json.id]);

	const foreign = await call('/api/v1/events', { type: 'change.applied', site: 'el-roure', change: { ...base, id: 'link-foreign', request_id: theirs.json.id } });
	assert.equal(foreign.status, 201);
	assert.equal(foreign.json.request_id, null);
	assert.equal(foreign.json.warnings.length, 1);
	assert.equal(ctx.db.get(`SELECT request_id FROM changes WHERE external_change_id = 'link-foreign'`).request_id, null);
});

test('events: authentication uses its own secret; validation errors are explicit', async () => {
	const change = { id: 'v-1', channel: 'assistant', summary: 's', at: '2026-11-25T08:00:00Z' };
	const ok = { type: 'change.applied', site: 'el-roure', change };

	const intakeKey = await call('/api/v1/events', ok, { secret: INTAKE_SECRET });
	assert.deepEqual([intakeKey.status, intakeKey.json.error.code], [401, 'signature_invalid']);
	const unsigned = await call('/api/v1/events', ok, { signature: null });
	assert.equal(unsigned.status, 401);

	const cases = /** @type {[object, number, string][]} */ ([
		[{ ...ok, type: 'change.deleted' }, 422, 'validation_failed'],
		[{ ...ok, site: 'nope' }, 404, 'unknown_site'],
		[{ ...ok, change: 'x' }, 422, 'validation_failed'],
		[{ ...ok, change: { ...change, id: '' } }, 422, 'validation_failed'],
		[{ ...ok, change: { ...change, id: 7 } }, 422, 'validation_failed'],
		[{ ...ok, change: { ...change, channel: 'sms' } }, 422, 'validation_failed'],
		[{ ...ok, change: { ...change, at: 'yesterday' } }, 422, 'validation_failed'],
		[{ ...ok, change: { ...change, summary: ['x'] } }, 422, 'validation_failed'],
		[{ ...ok, change: { ...change, request_id: 'abc' } }, 422, 'validation_failed'],
		[{ type: 'change.undone', site: 'el-roure', change: { id: 'never-seen' } }, 422, 'validation_failed'],
	]);
	for (const [payload, status, code] of cases) {
		const result = await call('/api/v1/events', payload);
		assert.deepEqual([result.status, result.json.error.code], [status, code], JSON.stringify(payload));
	}
	assert.equal(ctx.db.get(`SELECT COUNT(*) AS n FROM changes WHERE external_change_id IN ('v-1', 'never-seen')`).n, 0);
});

test('machine endpoints are rate limited per address', async () => {
	const limited = await startApp({ limits: { apiPerIp: { limit: 2, windowMs: 60_000 } } });
	try {
		const hit = () => fetch(`${limited.base}/api/v1/intake`, { method: 'POST', body: '{}' });
		assert.equal((await hit()).status, 401);
		assert.equal((await hit()).status, 401);
		const third = await hit();
		assert.equal(third.status, 429);
		assert.ok(Number(third.headers.get('retry-after')) > 0);
		assert.equal((await third.json()).error.code, 'rate_limited');
		assert.equal((await fetch(`${limited.base}/healthz`)).status, 200, 'the health check is never limited');
	} finally {
		await limited.close();
	}
});

test('without a configured secret the endpoint answers 503 instead of accepting anything', async () => {
	const bare = await startApp({ env: { PORTAL_INTAKE_SECRET: '' } });
	try {
		const body = JSON.stringify({ site: 'x', channel: 'email', text: 'x' });
		const response = await fetch(`${bare.base}/api/v1/intake`, { method: 'POST', body, headers: { 'x-pressley-signature': sign('', body) } });
		assert.equal(response.status, 503);
		assert.equal((await response.json()).error.code, 'not_configured');
	} finally {
		await bare.close();
	}
});
