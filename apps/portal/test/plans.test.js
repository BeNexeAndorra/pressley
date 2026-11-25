import assert from 'node:assert/strict';
import { test } from 'node:test';

import { monthRange } from '../src/dates.js';
import { Db } from '../src/db.js';
import { PLANS, computeUsage, siteUsage } from '../src/plans.js';
import { createSite, getSiteByKey, insertRequest } from '../src/store.js';

const TZ = 'Europe/Andorra';
const NOVEMBER = monthRange(2026, 11, TZ);
const day = (/** @type {number} */ d, /** @type {number} */ h = 12) => Date.UTC(2026, 10, d, h);

test('the plan table matches the offer', () => {
	assert.deepEqual({ ...PLANS.basic }, { id: 'basic', kind: 'count', quota: 3, responseHours: 48 });
	assert.deepEqual({ ...PLANS.pro }, { id: 'pro', kind: 'count', quota: 10, responseHours: 24 });
	assert.deepEqual({ ...PLANS.business }, { id: 'business', kind: 'time', quota: 240, responseHours: null });
});

test('Basic: 3 changes a month, done requests plus direct assistant changes', () => {
	const usage = computeUsage('basic', { doneRequests: 1, assistantChanges: 1, minutes: 500 });
	assert.equal(usage.used, 2);
	assert.equal(usage.quota, 3);
	assert.equal(usage.remaining, 1);
	assert.equal(usage.over, false);
	const over = computeUsage('basic', { doneRequests: 3, assistantChanges: 2, minutes: 0 });
	assert.deepEqual([over.used, over.remaining, over.over], [5, 0, true]);
});

test('Pro: 10 changes a month', () => {
	const usage = computeUsage('pro', { doneRequests: 3, assistantChanges: 3, minutes: 0 });
	assert.deepEqual([usage.used, usage.quota, usage.remaining, usage.over], [6, 10, 4, false]);
	assert.equal(computeUsage('pro', { doneRequests: 10, assistantChanges: 0, minutes: 0 }).over, false);
	assert.equal(computeUsage('pro', { doneRequests: 10, assistantChanges: 1, minutes: 0 }).over, true);
});

test('Business: up to 4 hours of work, counted in minutes; the number of changes does not matter', () => {
	const usage = computeUsage('business', { doneRequests: 40, assistantChanges: 25, minutes: 90 });
	assert.deepEqual([usage.used, usage.quota, usage.remaining, usage.over], [90, 240, 150, false]);
	assert.equal(computeUsage('business', { doneRequests: 1, assistantChanges: 0, minutes: 241 }).over, true);
});

test('unknown plans are refused', () => {
	assert.throws(() => computeUsage('gold', { doneRequests: 0, assistantChanges: 0, minutes: 0 }));
});

/** A database with one site per plan and the same activity on each. */
function fixture() {
	const db = new Db(':memory:');
	for (const plan of ['basic', 'pro', 'business']) {
		createSite(db, { key: plan, name: plan, url: '', plan, locale: 'en' }, day(1));
		const site = getSiteByKey(db, plan);
		assert.ok(site);
		const done = (/** @type {number} */ at, /** @type {number | null} */ minutes) => {
			const id = insertRequest(db, { siteId: site.id, text: 'x', channel: 'email', requestedBy: 'a', createdAt: at }, at);
			db.run(`UPDATE requests SET status = 'done', done_at = ?, minutes_spent = ? WHERE id = ?`, at, minutes, id);
			return id;
		};
		const change = (/** @type {string} */ id, /** @type {Record<string, any>} */ overrides = {}) => {
			const c = { channel: 'assistant', status: 'applied', at: day(10), request: null, ...overrides };
			db.run('INSERT INTO changes (site_id, external_change_id, request_id, channel, status, at) VALUES (?, ?, ?, ?, ?, ?)', site.id, id, c.request, c.channel, c.status, c.at);
		};

		const first = done(day(3), 30); // counts
		done(day(20), 45); // counts
		done(Date.UTC(2026, 9, 31, 22, 30), 60); // 23:30 on 31 October in Andorra: previous month
		done(Date.UTC(2026, 10, 30, 23, 30), 15); // 00:30 on 1 December in Andorra: next month
		insertRequest(db, { siteId: site.id, text: 'open', channel: 'portal', requestedBy: 'a', createdAt: day(5) }, day(5)); // not done

		change('direct-1'); // counts
		change('direct-2', { at: Date.UTC(2026, 9, 31, 23, 0) }); // exactly 00:00 on 1 November in Andorra: counts
		change('undone', { status: 'undone' }); // undone: no
		change('linked', { request: first }); // already paid for by its request: no
		change('staff-work', { channel: 'email' }); // not an assistant change: no
		change('october', { at: Date.UTC(2026, 9, 15) }); // another month: no
	}
	return db;
}

test('siteUsage counts the calendar month in the portal time zone, per plan', () => {
	const db = fixture();
	const site = (/** @type {string} */ key) => /** @type {import('../src/store.js').Site} */ (getSiteByKey(db, key));

	const basic = siteUsage(db, site('basic'), NOVEMBER);
	assert.deepEqual([basic.doneRequests, basic.assistantChanges, basic.used, basic.over], [2, 2, 4, true]);

	const pro = siteUsage(db, site('pro'), NOVEMBER);
	assert.deepEqual([pro.used, pro.quota, pro.remaining, pro.over], [4, 10, 6, false]);

	const business = siteUsage(db, site('business'), NOVEMBER);
	assert.deepEqual([business.minutes, business.used, business.quota, business.remaining], [75, 75, 240, 165]);

	const december = siteUsage(db, site('pro'), monthRange(2026, 12, TZ));
	assert.deepEqual([december.doneRequests, december.assistantChanges], [1, 0]);
	db.close();
});
