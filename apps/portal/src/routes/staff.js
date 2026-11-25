// Staff area. Every route here is `auth: 'staff'`, and every action that
// changes something writes an audit row naming the staff member.
import { normaliseEmail } from '../auth.js';
import { LOCALES } from '../config.js';
import { CHANNELS, STATUSES, isUniqueViolation } from '../db.js';
import { HttpError } from '../http.js';
import { isLocale } from '../i18n/index.js';
import { PLAN_IDS } from '../plans.js';
import { SITE_KEY_PATTERN, allSites, createSite, ensureUser, getRequest, getSite, getSiteByKey, linkUserToSite } from '../store.js';
import { queuePage, requestPage, sitePage, sitesPage } from '../views/staff.js';
import { sendSignInLink } from './auth.js';

/** @typedef {import('../app.js').Context} Context */

const PAGE_SIZE = 50;
const ID = '([1-9]\\d{0,14})';

/** @param {Context} ctx */
function actor(ctx) {
	return /** @type {import('../store.js').User} */ (ctx.user).email;
}

/**
 * @param {Context} ctx
 * @returns {{ request: import('../store.js').RequestRow, site: import('../store.js').Site }}
 */
function loadRequest(ctx) {
	const request = getRequest(ctx.db, Number(ctx.params[0]));
	const site = request && getSite(ctx.db, request.site_id);
	if (!request || !site) throw new HttpError(404, 'not_found');
	return { request, site };
}

/**
 * @param {Context} ctx
 * @param {{ status?: number, error?: string, saved?: string }} [state]
 */
function renderRequest(ctx, { status = 200, error = '', saved = '' } = {}) {
	const { request, site } = loadRequest(ctx);
	ctx.html(
		status,
		requestPage(ctx.view(), {
			request,
			site,
			sites: allSites(ctx.db),
			attachments: ctx.db.all('SELECT * FROM attachments WHERE request_id = ? ORDER BY id', request.id),
			saved,
			error,
		}),
	);
}

/**
 * Read and validate the site form.
 * @param {Context} ctx
 * @returns {{ values: { name: string, key: string, url: string, plan: string, locale: string }, valid: boolean }}
 */
function readSiteForm(ctx) {
	const values = {
		name: (ctx.form.get('name') ?? '').trim().slice(0, 200),
		key: (ctx.form.get('key') ?? '').trim().toLowerCase().slice(0, 100),
		url: (ctx.form.get('url') ?? '').trim().slice(0, 400),
		plan: ctx.form.get('plan') ?? '',
		locale: ctx.form.get('locale') ?? '',
	};
	let urlOk = values.url === '';
	if (!urlOk && values.url.length <= 300) {
		try {
			const url = new URL(values.url);
			urlOk = url.protocol === 'https:' || url.protocol === 'http:';
		} catch {
			urlOk = false;
		}
	}
	const valid =
		values.name.length >= 1 &&
		values.name.length <= 120 &&
		urlOk &&
		PLAN_IDS.includes(/** @type {any} */ (values.plan)) &&
		LOCALES.includes(/** @type {any} */ (values.locale));
	return { values, valid };
}

/** @param {Context} ctx */
function listSites(ctx) {
	return ctx.db.all(
		`SELECT s.*,
		        (SELECT COUNT(*) FROM site_users su WHERE su.site_id = s.id) AS users,
		        (SELECT COUNT(*) FROM requests r WHERE r.site_id = s.id AND r.status <> 'done') AS open
		   FROM sites s ORDER BY s.name COLLATE NOCASE, s.id`,
	);
}

/**
 * @param {Context} ctx
 * @param {import('../store.js').Site} site
 * @param {{ status?: number, form?: any, userForm?: any, error?: string, userError?: string, saved?: string }} [state]
 */
function renderSite(ctx, site, { status = 200, form, userForm, error = '', userError = '', saved = '' } = {}) {
	ctx.html(
		status,
		sitePage(ctx.view(), {
			site,
			users: ctx.db.all(
				`SELECT u.id, u.email, u.name, u.role, u.locale FROM users u JOIN site_users su ON su.user_id = u.id
				  WHERE su.site_id = ? ORDER BY u.email`,
				site.id,
			),
			form: form ?? { name: site.name, key: site.key, url: site.url, plan: site.plan, locale: site.locale },
			userForm: userForm ?? { email: '', name: '', locale: '' },
			error,
			userError,
			saved,
		}),
	);
}

/** @type {import('../app.js').Route[]} */
export const staffRoutes = [
	{
		method: 'GET',
		path: '/staff',
		auth: 'staff',
		handler(ctx) {
			const query = ctx.url.searchParams;
			const sites = allSites(ctx.db);
			const status = ['open', 'all', ...STATUSES].includes(query.get('status') ?? '') ? String(query.get('status')) : 'open';
			const site = sites.find((s) => s.key === query.get('site'));
			const channel = CHANNELS.includes(/** @type {any} */ (query.get('channel'))) ? String(query.get('channel')) : '';
			const page = Math.min(Math.max(Number.parseInt(query.get('page') ?? '1', 10) || 1, 1), 10_000);

			// One static statement per sort order; every filter is a bound parameter.
			const where = `WHERE (? = 'all' OR (? = 'open' AND r.status <> 'done') OR r.status = ?)
			                 AND (? = 0 OR r.site_id = ?)
			                 AND (? = '' OR r.channel = ?)`;
			const params = [status, status, status, site?.id ?? 0, site?.id ?? 0, channel, channel];
			const total = ctx.db.get(`SELECT COUNT(*) AS n FROM requests r ${where}`, ...params);
			// Work the oldest open request first; browse finished ones newest first.
			const order = status === 'done' || status === 'all' ? 'ORDER BY r.created_at DESC, r.id DESC' : 'ORDER BY r.created_at ASC, r.id ASC';
			const rows = ctx.db.all(
				`SELECT r.*, s.name AS site_name FROM requests r JOIN sites s ON s.id = r.site_id ${where} ${order} LIMIT ? OFFSET ?`,
				...params,
				PAGE_SIZE + 1,
				(page - 1) * PAGE_SIZE,
			);

			ctx.html(
				200,
				queuePage(ctx.view(), {
					requests: rows.slice(0, PAGE_SIZE),
					filters: { status, site: site?.key ?? '', channel },
					sites,
					total: Number(total.n),
					paging: { page, hasNext: rows.length > PAGE_SIZE },
				}),
			);
		},
	},
	{
		method: 'GET',
		path: new RegExp(`^/staff/requests/${ID}$`),
		auth: 'staff',
		handler(ctx) {
			renderRequest(ctx, { saved: ctx.url.searchParams.get('saved') === '1' ? ctx.t('staff.notice.saved') : '' });
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/requests/${ID}/status$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const { request } = loadRequest(ctx);
			const status = ctx.form.get('status') ?? '';
			if (!STATUSES.includes(/** @type {any} */ (status))) return renderRequest(ctx, { status: 422, error: ctx.t('staff.error.invalid') });

			// done_at follows the status: set when a request becomes done, cleared when it is reopened.
			const doneAt = status === 'done' ? (request.done_at ?? ctx.now) : null;
			ctx.db.transaction(() => {
				ctx.db.run('UPDATE requests SET status = ?, done_at = ?, updated_at = ? WHERE id = ?', status, doneAt, ctx.now, request.id);
				ctx.db.audit(ctx.now, actor(ctx), 'request.status', { request: request.id, from: request.status, to: status });
			});
			ctx.redirect(`/staff/requests/${request.id}?saved=1`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/requests/${ID}/done$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const { request } = loadRequest(ctx);
			const summary = (ctx.form.get('done_summary') ?? '').replace(/\r\n/g, '\n').trim();
			const minutesRaw = (ctx.form.get('minutes_spent') ?? '').trim();
			const minutes = minutesRaw === '' ? null : Number(minutesRaw);
			if (summary.length > 2000 || (minutes !== null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 6000))) {
				return renderRequest(ctx, { status: 422, error: ctx.t('staff.error.invalid') });
			}

			ctx.db.transaction(() => {
				ctx.db.run(
					`UPDATE requests SET status = 'done', done_summary = ?, minutes_spent = ?, done_at = ?, updated_at = ? WHERE id = ?`,
					summary || null,
					minutes,
					request.done_at ?? ctx.now,
					ctx.now,
					request.id,
				);
				ctx.db.audit(ctx.now, actor(ctx), 'request.done', { request: request.id, from: request.status, minutes_spent: minutes });
			});
			ctx.redirect(`/staff/requests/${request.id}?saved=1`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/requests/${ID}/site$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const { request, site } = loadRequest(ctx);
			const target = getSiteByKey(ctx.db, ctx.form.get('site') ?? '');
			if (!target) return renderRequest(ctx, { status: 422, error: ctx.t('staff.error.invalid') });
			if (target.id !== site.id) {
				try {
					ctx.db.transaction(() => {
						ctx.db.run('UPDATE requests SET site_id = ?, updated_at = ? WHERE id = ?', target.id, ctx.now, request.id);
						// A change stays with the site it was made on; it just no longer points at this request.
						ctx.db.run('UPDATE changes SET request_id = NULL WHERE request_id = ? AND site_id <> ?', request.id, target.id);
						ctx.db.audit(ctx.now, actor(ctx), 'request.reassign', { request: request.id, from: site.key, to: target.key });
					});
				} catch (error) {
					if (isUniqueViolation(error)) return renderRequest(ctx, { status: 409, error: ctx.t('staff.error.duplicate_external') });
					throw error;
				}
			}
			ctx.redirect(`/staff/requests/${request.id}?saved=1`);
		},
	},
	{
		method: 'GET',
		path: '/staff/sites',
		auth: 'staff',
		handler(ctx) {
			ctx.html(200, sitesPage(ctx.view(), { sites: listSites(ctx), form: { name: '', key: '', url: '', plan: 'basic', locale: ctx.config.defaultLocale } }));
		},
	},
	{
		method: 'POST',
		path: '/staff/sites',
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const { values, valid } = readSiteForm(ctx);
			const fail = (/** @type {number} */ status, /** @type {string} */ key) =>
				ctx.html(status, sitesPage(ctx.view(), { sites: listSites(ctx), form: values, error: ctx.t(key) }));
			if (!valid || !SITE_KEY_PATTERN.test(values.key)) return fail(422, 'staff.error.invalid');

			let id;
			try {
				id = ctx.db.transaction(() => {
					const siteId = createSite(ctx.db, values, ctx.now);
					ctx.db.audit(ctx.now, actor(ctx), 'site.create', { site: values.key, plan: values.plan, locale: values.locale });
					return siteId;
				});
			} catch (error) {
				if (isUniqueViolation(error)) return fail(409, 'staff.error.key_taken');
				throw error;
			}
			ctx.redirect(`/staff/sites/${id}?saved=created`);
		},
	},
	{
		method: 'GET',
		path: new RegExp(`^/staff/sites/${ID}$`),
		auth: 'staff',
		handler(ctx) {
			const site = getSite(ctx.db, Number(ctx.params[0]));
			if (!site) throw new HttpError(404, 'not_found');
			const notices = /** @type {Record<string, string>} */ ({
				created: 'staff.notice.site_created',
				saved: 'staff.notice.saved',
				linked: 'staff.notice.user_linked',
				already: 'staff.notice.user_already',
			});
			const key = notices[ctx.url.searchParams.get('saved') ?? ''];
			renderSite(ctx, site, { saved: key ? ctx.t(key) : '' });
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/sites/${ID}$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const site = getSite(ctx.db, Number(ctx.params[0]));
			if (!site) throw new HttpError(404, 'not_found');
			const { values, valid } = readSiteForm(ctx);
			values.key = site.key; // The key is the API contract with n8n and the MCP server: it never changes.
			if (!valid) return renderSite(ctx, site, { status: 422, form: values, error: ctx.t('staff.error.invalid') });

			ctx.db.transaction(() => {
				ctx.db.run('UPDATE sites SET name = ?, url = ?, plan = ?, locale = ? WHERE id = ?', values.name, values.url, values.plan, values.locale, site.id);
				ctx.db.audit(ctx.now, actor(ctx), 'site.update', {
					site: site.key,
					name: values.name,
					url: values.url,
					plan: { from: site.plan, to: values.plan },
					locale: values.locale,
				});
			});
			ctx.redirect(`/staff/sites/${site.id}?saved=saved`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/sites/${ID}/users$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const site = getSite(ctx.db, Number(ctx.params[0]));
			if (!site) throw new HttpError(404, 'not_found');
			const email = normaliseEmail(ctx.form.get('email'));
			const name = (ctx.form.get('name') ?? '').trim();
			const locale = ctx.form.get('locale') ?? '';
			if (!email || name.length > 120 || (locale !== '' && !isLocale(locale))) {
				return renderSite(ctx, site, {
					status: 422,
					userForm: { email: String(ctx.form.get('email') ?? '').slice(0, 254), name: name.slice(0, 120), locale },
					userError: ctx.t('staff.error.invalid'),
				});
			}

			const { user, created, linked } = ctx.db.transaction(() => {
				const ensured = ensureUser(ctx.db, { email, name, role: 'client', locale: locale || null }, ctx.now);
				const isNewLink = linkUserToSite(ctx.db, site.id, ensured.user.id);
				ctx.db.audit(ctx.now, actor(ctx), 'site.user_link', { site: site.key, user: email, user_created: ensured.created, linked: isNewLink });
				return { ...ensured, linked: isNewLink };
			});
			if (ctx.form.get('send_link') === '1') {
				sendSignInLink(ctx, user, { invitedTo: site.name });
				ctx.db.audit(ctx.now, actor(ctx), 'site.user_invite', { site: site.key, user: email });
			}
			ctx.redirect(`/staff/sites/${site.id}?saved=${linked || created ? 'linked' : 'already'}`);
		},
	},
];
