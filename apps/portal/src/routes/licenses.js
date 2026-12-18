// BeNexe Pressley Pro licences: the staff screens (issue, renew, change plan, revoke,
// new key, free a seat) and the public JSON API that WordPress sites call to
// activate, check and deactivate a licence. The key is the API credential: no
// cookies, no signature.
import { randomBytes } from 'node:crypto';

import { normaliseEmail } from '../auth.js';
import { LOCALES } from '../config.js';
import { HttpError, readBody } from '../http.js';
import {
	LICENSE_STATUSES,
	activateLicense,
	addYears,
	deactivateActivation,
	findActivation,
	findLicenseByKey,
	getLicense,
	isIsoDate,
	isLicensePlan,
	issueLicense,
	licenseSummary,
	normaliseLicenseKey,
	normaliseSiteUrl,
	regenerateLicenseKey,
	sendLicenseEmail,
	todayIn,
} from '../licenses.js';
import { CUSTOMER_LINK_TTL_S, currentRelease, downloadUrl } from '../releases.js';
import { licensePage, licensesPage, newLicensePage } from '../views/licenses.js';

/** @typedef {import('../app.js').Context} Context */
/** @typedef {import('../licenses.js').License} License */

const ID = '([1-9]\\d{0,14})';
const PAGE_SIZE = 50;
const API_BODY_LIMIT = 8 * 1024;

/** @param {Context} ctx */
function actor(ctx) {
	return /** @type {import('../store.js').User} */ (ctx.user).email;
}

// ---------------------------------------------------------------------------
// Showing a new key once. The key is never stored; after creating or replacing
// it, the page that follows the redirect shows it from this short-lived,
// single-use, in-memory slot bound to the staff member who made it.

const REVEAL_TTL_MS = 10 * 60_000;
/** @type {Map<string, { userId: number, licenseId: number, key: string, expiresAt: number }>} */
const reveals = new Map();

/**
 * @param {Context} ctx
 * @param {number} licenseId
 * @param {string} key
 */
export function stashKey(ctx, licenseId, key) {
	for (const [token, entry] of reveals) if (entry.expiresAt <= ctx.now) reveals.delete(token);
	const token = randomBytes(18).toString('base64url');
	reveals.set(token, { userId: /** @type {import('../store.js').User} */ (ctx.user).id, licenseId, key, expiresAt: ctx.now + REVEAL_TTL_MS });
	return token;
}

/**
 * @param {Context} ctx
 * @param {number} licenseId
 * @returns {string} the key, or '' when there is nothing (left) to show
 */
function takeKey(ctx, licenseId) {
	const token = ctx.url.searchParams.get('reveal') ?? '';
	const entry = reveals.get(token);
	if (!entry) return '';
	if (entry.userId !== ctx.user?.id || entry.licenseId !== licenseId) return '';
	reveals.delete(token);
	return entry.expiresAt > ctx.now ? entry.key : '';
}

// ---------------------------------------------------------------------------
// Staff

/**
 * @param {Context} ctx
 * @returns {License}
 */
function loadLicense(ctx) {
	const license = getLicense(ctx.db, Number(ctx.params[0]));
	if (!license) throw new HttpError(404, 'not_found');
	return license;
}

/**
 * @param {Context} ctx
 * @param {License} license
 * @param {{ status?: number, saved?: string, error?: string, key?: string, download?: { version: string, url: string } | null }} [state]
 */
function renderLicense(ctx, license, { status = 200, saved = '', error = '', key = '', download = null } = {}) {
	ctx.html(
		status,
		licensePage(ctx.view(), {
			license,
			summary: licenseSummary(ctx.db, license, ctx.now, ctx.config.timeZone),
			activations: ctx.db.all('SELECT * FROM license_activations WHERE license_id = ? ORDER BY deactivated_at IS NOT NULL, last_seen_at DESC, id DESC', license.id),
			today: todayIn(ctx.now, ctx.config.timeZone),
			release: currentRelease(ctx.db) ?? null,
			download,
			key,
			saved,
			error,
		}),
	);
}

/**
 * @param {Context} ctx
 * @returns {{ plan: string, customer_name: string, customer_email: string, note: string, locale: string, expires_at: string, send_email: boolean }}
 */
function defaultForm(ctx) {
	return {
		plan: 'solo',
		customer_name: '',
		customer_email: '',
		note: '',
		locale: ctx.config.defaultLocale,
		expires_at: addYears(todayIn(ctx.now, ctx.config.timeZone), 1),
		send_email: true,
	};
}

/**
 * Expiry from a form: a date, or no expiry when the box is ticked.
 * @param {Context} ctx
 * @returns {{ ok: true, value: string | null } | { ok: false }}
 */
function readExpiry(ctx) {
	if (ctx.form.get('no_expiry') === '1') return { ok: true, value: null };
	const value = (ctx.form.get('expires_at') ?? '').trim();
	return isIsoDate(value) ? { ok: true, value } : { ok: false };
}

const NOTICES = /** @type {Record<string, string>} */ ({
	created: 'staff.notice.license_created',
	emailed: 'staff.notice.license_emailed',
	saved: 'staff.notice.saved',
	regenerated: 'staff.notice.license_regenerated',
	revoked: 'staff.notice.license_revoked',
	reactivated: 'staff.notice.license_reactivated',
	deactivated: 'staff.notice.activation_freed',
});

/** @type {import('../app.js').Route[]} */
export const licenseStaffRoutes = [
	{
		method: 'GET',
		path: '/staff/licenses',
		auth: 'staff',
		handler(ctx) {
			const query = ctx.url.searchParams;
			const q = (query.get('q') ?? '').trim().slice(0, 120);
			const plan = isLicensePlan(query.get('plan')) ? String(query.get('plan')) : '';
			const status = LICENSE_STATUSES.includes(/** @type {any} */ (query.get('status'))) ? String(query.get('status')) : '';
			const page = Math.min(Math.max(Number.parseInt(query.get('page') ?? '1', 10) || 1, 1), 10_000);
			const today = todayIn(ctx.now, ctx.config.timeZone);
			const like = `%${q.toLowerCase().replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;

			// One static statement; every filter is a bound parameter.
			const where = `WHERE (? = '' OR l.customer_email LIKE ? ESCAPE '\\' OR lower(l.customer_name) LIKE ? ESCAPE '\\' OR l.key_last4 = upper(?))
			                 AND (? = '' OR l.plan = ?)
			                 AND (? = ''
			                      OR (? = 'revoked' AND l.status = 'revoked')
			                      OR (? = 'expired' AND l.status = 'active' AND l.expires_at IS NOT NULL AND l.expires_at < ?)
			                      OR (? = 'active' AND l.status = 'active' AND (l.expires_at IS NULL OR l.expires_at >= ?)))`;
			const params = [q, like, like, q, plan, plan, status, status, status, today, status, today];
			const total = ctx.db.get(`SELECT COUNT(*) AS n FROM licenses l ${where}`, ...params);
			const rows = ctx.db.all(
				`SELECT l.*, (SELECT COUNT(*) FROM license_activations a WHERE a.license_id = l.id AND a.deactivated_at IS NULL) AS sites_used
				   FROM licenses l ${where} ORDER BY l.created_at DESC, l.id DESC LIMIT ? OFFSET ?`,
				...params,
				PAGE_SIZE + 1,
				(page - 1) * PAGE_SIZE,
			);
			ctx.html(
				200,
				licensesPage(ctx.view(), {
					licenses: rows.slice(0, PAGE_SIZE),
					filters: { q, plan, status },
					total: Number(total.n),
					today,
					paging: { page, hasNext: rows.length > PAGE_SIZE },
				}),
			);
		},
	},
	{
		method: 'GET',
		path: '/staff/licenses/new',
		auth: 'staff',
		handler(ctx) {
			ctx.html(200, newLicensePage(ctx.view(), { form: defaultForm(ctx) }));
		},
	},
	{
		method: 'POST',
		path: '/staff/licenses',
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const rawEmail = String(ctx.form.get('customer_email') ?? '');
			const form = {
				plan: ctx.form.get('plan') ?? '',
				customer_name: (ctx.form.get('customer_name') ?? '').trim(),
				customer_email: rawEmail.trim().slice(0, 254),
				note: (ctx.form.get('note') ?? '').replace(/\r\n/g, '\n').trim(),
				locale: ctx.form.get('locale') ?? '',
				expires_at: (ctx.form.get('expires_at') ?? '').trim().slice(0, 10),
				send_email: ctx.form.get('send_email') === '1',
			};
			const email = normaliseEmail(rawEmail);
			const expiry = readExpiry(ctx);
			if (!email || !isLicensePlan(form.plan) || !LOCALES.includes(/** @type {any} */ (form.locale)) || !expiry.ok || form.customer_name.length > 120 || form.note.length > 2000) {
				return ctx.html(422, newLicensePage(ctx.view(), { form, error: ctx.t('staff.error.invalid') }));
			}

			const { license, key } = issueLicense(
				ctx.db,
				{
					plan: form.plan,
					customerName: form.customer_name,
					customerEmail: email,
					note: form.note,
					locale: form.locale,
					expiresAt: expiry.value,
					createdBy: /** @type {import('../store.js').User} */ (ctx.user).id,
				},
				{ now: ctx.now, actor: actor(ctx) },
			);
			if (form.send_email) {
				sendLicenseEmail(ctx.app, license, key);
				ctx.db.audit(ctx.now, actor(ctx), 'license.email', { license: license.id, to: license.customer_email });
			}
			ctx.redirect(`/staff/licenses/${license.id}?saved=${form.send_email ? 'emailed' : 'created'}&reveal=${stashKey(ctx, license.id, key)}`);
		},
	},
	{
		method: 'GET',
		path: new RegExp(`^/staff/licenses/${ID}$`),
		auth: 'staff',
		handler(ctx) {
			const license = loadLicense(ctx);
			const notice = NOTICES[ctx.url.searchParams.get('saved') ?? ''];
			// "Get a download link": a fresh 7-day link to the current release, for staff to pass on.
			const release = ctx.url.searchParams.get('download') === '1' ? currentRelease(ctx.db) : undefined;
			const url = release ? downloadUrl(ctx.config, release.version, ctx.now, CUSTOMER_LINK_TTL_S) : '';
			if (release && url) ctx.db.audit(ctx.now, actor(ctx), 'license.download_link', { license: license.id, version: release.version });
			renderLicense(ctx, license, {
				saved: notice ? ctx.t(notice) : '',
				key: takeKey(ctx, license.id),
				download: release && url ? { version: release.version, url } : null,
			});
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/licenses/${ID}/expiry$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const license = loadLicense(ctx);
			const expiry = readExpiry(ctx);
			if (!expiry.ok) return renderLicense(ctx, license, { status: 422, error: ctx.t('staff.error.invalid') });
			ctx.db.transaction(() => {
				ctx.db.run('UPDATE licenses SET expires_at = ?, updated_at = ? WHERE id = ?', expiry.value, ctx.now, license.id);
				ctx.db.audit(ctx.now, actor(ctx), 'license.expiry', { license: license.id, from: license.expires_at, to: expiry.value });
			});
			ctx.redirect(`/staff/licenses/${license.id}?saved=saved`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/licenses/${ID}/plan$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const license = loadLicense(ctx);
			const plan = ctx.form.get('plan') ?? '';
			if (!isLicensePlan(plan)) return renderLicense(ctx, license, { status: 422, error: ctx.t('staff.error.invalid') });
			// Sites already active stay active after a downgrade; new ones wait for a free seat.
			ctx.db.transaction(() => {
				ctx.db.run('UPDATE licenses SET plan = ?, updated_at = ? WHERE id = ?', plan, ctx.now, license.id);
				ctx.db.audit(ctx.now, actor(ctx), 'license.plan', { license: license.id, from: license.plan, to: plan });
			});
			ctx.redirect(`/staff/licenses/${license.id}?saved=saved`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/licenses/${ID}/customer$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const license = loadLicense(ctx);
			const email = normaliseEmail(ctx.form.get('customer_email'));
			const name = (ctx.form.get('customer_name') ?? '').trim();
			const note = (ctx.form.get('note') ?? '').replace(/\r\n/g, '\n').trim();
			const locale = ctx.form.get('locale') ?? '';
			if (!email || name.length > 120 || note.length > 2000 || !LOCALES.includes(/** @type {any} */ (locale))) {
				return renderLicense(ctx, license, { status: 422, error: ctx.t('staff.error.invalid') });
			}
			ctx.db.transaction(() => {
				ctx.db.run('UPDATE licenses SET customer_name = ?, customer_email = ?, note = ?, locale = ?, updated_at = ? WHERE id = ?', name, email, note, locale, ctx.now, license.id);
				ctx.db.audit(ctx.now, actor(ctx), 'license.customer', { license: license.id, from: license.customer_email, to: email });
			});
			ctx.redirect(`/staff/licenses/${license.id}?saved=saved`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/licenses/${ID}/status$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const license = loadLicense(ctx);
			const status = ctx.form.get('status') ?? '';
			if (status !== 'active' && status !== 'revoked') return renderLicense(ctx, license, { status: 422, error: ctx.t('staff.error.invalid') });
			ctx.db.transaction(() => {
				ctx.db.run('UPDATE licenses SET status = ?, updated_at = ? WHERE id = ?', status, ctx.now, license.id);
				ctx.db.audit(ctx.now, actor(ctx), 'license.status', { license: license.id, from: license.status, to: status });
			});
			ctx.redirect(`/staff/licenses/${license.id}?saved=${status === 'revoked' ? 'revoked' : 'reactivated'}`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/licenses/${ID}/regenerate$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const current = loadLicense(ctx);
			const { license, key } = regenerateLicenseKey(ctx.db, current.id, { now: ctx.now, actor: actor(ctx) });
			if (ctx.form.get('send_email') === '1') {
				sendLicenseEmail(ctx.app, license, key, { replaced: true });
				ctx.db.audit(ctx.now, actor(ctx), 'license.email', { license: license.id, to: license.customer_email });
			}
			ctx.redirect(`/staff/licenses/${license.id}?saved=regenerated&reveal=${stashKey(ctx, license.id, key)}`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/licenses/${ID}/activations/${ID}/deactivate$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const license = loadLicense(ctx);
			/** @type {import('../licenses.js').Activation | undefined} */
			const activation = ctx.db.get('SELECT * FROM license_activations WHERE id = ? AND license_id = ?', Number(ctx.params[1]), license.id);
			if (!activation) throw new HttpError(404, 'not_found');
			ctx.db.transaction(() => {
				if (deactivateActivation(ctx.db, activation.id, ctx.now)) {
					ctx.db.audit(ctx.now, actor(ctx), 'license.deactivate', { license: license.id, site: activation.site_url, instance: activation.instance_id });
				}
			});
			ctx.redirect(`/staff/licenses/${license.id}?saved=deactivated`);
		},
	},
];

// ---------------------------------------------------------------------------
// Public API

/**
 * Read a JSON object of at most 8 KB. Sends the error itself and returns null
 * when the body is not acceptable.
 * @param {Context} ctx
 * @returns {Promise<Record<string, any> | null>}
 */
async function jsonBody(ctx) {
	let raw;
	try {
		raw = await readBody(ctx.req, API_BODY_LIMIT);
	} catch (error) {
		if (error instanceof HttpError && error.code === 'too_large') throw Object.assign(error, { apiMessage: 'The request body is larger than 8 KB.' });
		throw error;
	}
	try {
		const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
		if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('not an object');
		return payload;
	} catch {
		ctx.apiError(400, 'invalid_request', 'The body must be a JSON object encoded as UTF-8.');
		return null;
	}
}

/**
 * @param {Context} ctx
 * @param {string} message
 */
export function invalidRequest(ctx, message) {
	ctx.apiError(400, 'invalid_request', message);
}

/**
 * Optional short text from a site: a string or absent, trimmed and cut.
 * @param {unknown} value
 * @param {number} max
 * @returns {string | null} null = present but not a string
 */
export function siteText(value, max) {
	if (value === undefined || value === null) return '';
	if (typeof value !== 'string') return null;
	return value.trim().slice(0, max);
}

/**
 * Common start of every licence call: rate limit, body, key, licence.
 * @param {Context} ctx
 * @returns {Promise<{ body: Record<string, any>, license: License } | null>}
 */
export async function licenseCall(ctx) {
	const limited = ctx.app.hit('licensePerIp', ctx.ip);
	if (!limited.ok) {
		ctx.apiError(429, 'rate_limited', 'Too many requests. Try again later.', { 'Retry-After': String(limited.retryAfter) });
		return null;
	}
	const body = await jsonBody(ctx);
	if (!body) return null;
	if (typeof body.key !== 'string' || !body.key.trim()) {
		invalidRequest(ctx, 'key is required.');
		return null;
	}
	const key = normaliseLicenseKey(body.key);
	if (!key) {
		invalidRequest(ctx, 'key must look like PRSLY-XXXX-XXXX-XXXX-XXXX.');
		return null;
	}
	const license = findLicenseByKey(ctx.db, key);
	if (!license) {
		ctx.apiError(404, 'license_not_found', 'No licence matches that key.');
		return null;
	}
	return { body, license };
}

/**
 * @param {Context} ctx
 * @param {Record<string, any>} body
 * @returns {string | null}
 */
export function instanceIdFrom(ctx, body) {
	if (typeof body.instance_id !== 'string' || !/^[0-9a-f]{32}$/i.test(body.instance_id)) {
		invalidRequest(ctx, 'instance_id must be the 32-character id returned by activate.');
		return null;
	}
	return body.instance_id.toLowerCase();
}

/** @type {import('../app.js').Route[]} */
export const licenseApiRoutes = [
	{
		method: 'POST',
		path: '/api/v1/licenses/activate',
		kind: 'api',
		async handler(ctx) {
			const call = await licenseCall(ctx);
			if (!call) return;
			const { body, license } = call;

			const siteUrl = normaliseSiteUrl(body.site_url);
			if (!siteUrl) return invalidRequest(ctx, 'site_url must be the http(s) address of the WordPress site.');
			const siteName = siteText(body.site_name, 200);
			const wpVersion = siteText(body.wp_version, 40);
			const pluginVersion = siteText(body.plugin_version, 40);
			if (siteName === null) return invalidRequest(ctx, 'site_name must be a string.');
			if (wpVersion === null) return invalidRequest(ctx, 'wp_version must be a string.');
			if (pluginVersion === null) return invalidRequest(ctx, 'plugin_version must be a string.');

			const result = activateLicense(ctx.db, license, { siteUrl, siteName, wpVersion, pluginVersion }, ctx.now, ctx.config.timeZone);
			if (!result.ok) {
				const [status, code, message] = /** @type {const} */ ({
					revoked: [403, 'license_revoked', 'This licence has been revoked.'],
					expired: [403, 'license_expired', 'This licence has expired. Renew it to activate new sites.'],
					limit: [409, 'site_limit_reached', 'Every site this licence includes is in use. Deactivate one first or move to a larger plan.'],
				})[result.reason];
				return ctx.json(status, { error: { code, message }, license: result.summary });
			}
			if (result.created) ctx.db.audit(ctx.now, `site:${siteUrl}`, 'license.activate', { license: license.id, instance: result.instanceId });
			ctx.json(200, { license: result.summary, instance_id: result.instanceId });
		},
	},
	{
		method: 'POST',
		path: '/api/v1/licenses/check',
		kind: 'api',
		async handler(ctx) {
			const call = await licenseCall(ctx);
			if (!call) return;
			const { body, license } = call;
			const instanceId = instanceIdFrom(ctx, body);
			if (!instanceId) return;
			const activation = findActivation(ctx.db, license.id, instanceId);
			if (!activation) return ctx.apiError(404, 'activation_not_found', 'This site is not activated with that licence.');

			const wpVersion = siteText(body.wp_version, 40) || activation.wp_version;
			const pluginVersion = siteText(body.plugin_version, 40) || activation.plugin_version;
			ctx.db.run('UPDATE license_activations SET last_seen_at = ?, wp_version = ?, plugin_version = ? WHERE id = ?', ctx.now, wpVersion, pluginVersion, activation.id);
			ctx.json(200, { license: licenseSummary(ctx.db, license, ctx.now, ctx.config.timeZone), instance_id: activation.instance_id });
		},
	},
	{
		method: 'POST',
		path: '/api/v1/licenses/deactivate',
		kind: 'api',
		async handler(ctx) {
			const call = await licenseCall(ctx);
			if (!call) return;
			const { body, license } = call;
			const instanceId = instanceIdFrom(ctx, body);
			if (!instanceId) return;
			const activation = findActivation(ctx.db, license.id, instanceId);
			if (!activation) return ctx.apiError(404, 'activation_not_found', 'This site is not activated with that licence.');
			ctx.db.transaction(() => {
				deactivateActivation(ctx.db, activation.id, ctx.now);
				ctx.db.audit(ctx.now, `site:${activation.site_url}`, 'license.deactivate', { license: license.id, instance: activation.instance_id });
			});
			ctx.json(200, { ok: true });
		},
	},
];
