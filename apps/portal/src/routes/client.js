// Client area: dashboard, new request, attachments and the monthly report.
// Every handler resolves the site through `siteFor`, which only returns sites
// the signed-in user may see.
import { createReadStream, statSync } from 'node:fs';

import { addMonths, formatYearMonth, monthOf, monthRange, parseYearMonth } from '../dates.js';
import { HttpError, attachmentDisposition, securityHeaders } from '../http.js';
import { siteUsage } from '../plans.js';
import { attachmentsFor, canAccessSite, insertRequest, visibleSites } from '../store.js';
import { checkFiles, removeStored, storeFile, storedPath } from '../uploads.js';
import { dashboardPage, noSitePage } from '../views/dashboard.js';
import { reportPage } from '../views/report.js';

/** @typedef {import('../app.js').Context} Context */

const PAGE_SIZE = 50;
export const MAX_REQUEST_TEXT = 5000;

/**
 * The site a request is about, restricted to what the user may see.
 * @param {Context} ctx
 * @param {string | null | undefined} key  site key from the query or the form; empty = first site
 * @returns {{ site: import('../store.js').Site | null, sites: import('../store.js').Site[] }}
 */
function siteFor(ctx, key) {
	const user = /** @type {import('../store.js').User} */ (ctx.user);
	const sites = visibleSites(ctx.db, user);
	if (key) {
		const site = sites.find((s) => s.key === key);
		// Unknown and not-yours look the same.
		if (!site) throw new HttpError(404, 'not_found');
		return { site, sites };
	}
	return { site: sites[0] ?? null, sites };
}

/**
 * @param {Context} ctx
 * @param {import('../store.js').Site} site
 * @param {import('../store.js').Site[]} sites
 * @param {{ status?: number, draft?: string, error?: string, sent?: string }} [state]
 */
function renderDashboard(ctx, site, sites, { status = 200, draft = '', error = '', sent = '' } = {}) {
	const tab = ctx.url.searchParams.get('tab') === 'done' ? 'done' : 'open';
	const page = Math.min(Math.max(Number.parseInt(ctx.url.searchParams.get('page') ?? '1', 10) || 1, 1), 10_000);

	const counts = ctx.db.get(
		`SELECT COALESCE(SUM(status <> 'done'), 0) AS open, COALESCE(SUM(status = 'done'), 0) AS done
		   FROM requests WHERE site_id = ?`,
		site.id,
	);
	const rows = ctx.db.all(
		tab === 'done'
			? `SELECT * FROM requests WHERE site_id = ? AND status = 'done' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`
			: `SELECT * FROM requests WHERE site_id = ? AND status <> 'done' ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
		site.id,
		PAGE_SIZE + 1,
		(page - 1) * PAGE_SIZE,
	);
	const requests = rows.slice(0, PAGE_SIZE);
	const period = monthOf(ctx.now, ctx.config.timeZone);

	ctx.html(
		status,
		dashboardPage(ctx.view(), {
			site,
			sites,
			tab,
			counts: { open: Number(counts.open), done: Number(counts.done) },
			requests,
			attachments: attachmentsFor(
				ctx.db,
				requests.map((r) => r.id),
			),
			usage: siteUsage(ctx.db, site, monthRange(period.year, period.month, ctx.config.timeZone)),
			period,
			paging: { page, hasNext: rows.length > PAGE_SIZE },
			draft,
			error,
			sent,
		}),
	);
}

/** @type {import('../app.js').Route[]} */
export const clientRoutes = [
	{
		method: 'GET',
		path: '/',
		auth: 'user',
		handler(ctx) {
			const key = ctx.url.searchParams.get('site');
			// Staff land on the queue; they open a client view by choosing a site.
			if (!key && ctx.user?.role === 'staff') return ctx.redirect('/staff');
			const { site, sites } = siteFor(ctx, key);
			if (!site) return ctx.html(200, noSitePage(ctx.view()));
			renderDashboard(ctx, site, sites, { sent: ctx.url.searchParams.get('sent') === '1' ? ctx.t('form.sent') : '' });
		},
	},
	{
		method: 'POST',
		path: '/requests',
		auth: 'user',
		body: 'multipart',
		rate: { rule: 'requestsPerUser', by: 'user' },
		handler(ctx) {
			const user = /** @type {import('../store.js').User} */ (ctx.user);
			const { site, sites } = siteFor(ctx, ctx.form.get('site') || null);
			if (!site) throw new HttpError(404, 'not_found');

			const text = (ctx.form.get('text') ?? '').replace(/\r\n/g, '\n').trim();
			const fail = (/** @type {number} */ status, /** @type {string} */ key) =>
				renderDashboard(ctx, site, sites, { status, draft: text.slice(0, MAX_REQUEST_TEXT), error: ctx.t(key) });

			if (!text) return fail(422, 'form.error.empty');
			if (text.length > MAX_REQUEST_TEXT) return fail(422, 'form.error.too_long');

			const checked = checkFiles(ctx.files.filter((file) => file.field === 'files'));
			if (!checked.ok) return fail(checked.problem === 'file_too_large' ? 413 : 422, `form.error.${checked.problem}`);

			/** @type {string[]} */
			const stored = [];
			try {
				ctx.db.transaction(() => {
					const requestId = insertRequest(ctx.db, { siteId: site.id, text, channel: 'portal', requestedBy: user.name || user.email }, ctx.now);
					for (const file of checked.files) {
						const storedName = storeFile(ctx.config.dataDir, file);
						stored.push(storedName);
						ctx.db.run(
							'INSERT INTO attachments (request_id, original_name, stored_name, mime, size) VALUES (?, ?, ?, ?, ?)',
							requestId,
							file.originalName,
							storedName,
							file.mime,
							file.data.length,
						);
					}
				});
			} catch (error) {
				for (const name of stored) removeStored(ctx.config.dataDir, name);
				throw error;
			}
			ctx.redirect(`/?site=${encodeURIComponent(site.key)}&sent=1`);
		},
	},
	{
		method: 'GET',
		path: /^\/attachments\/([1-9]\d{0,14})$/,
		auth: 'user',
		handler(ctx) {
			const user = /** @type {import('../store.js').User} */ (ctx.user);
			const row = ctx.db.get(
				`SELECT a.original_name, a.stored_name, a.mime, r.site_id
				   FROM attachments a JOIN requests r ON r.id = a.request_id
				  WHERE a.id = ?`,
				Number(ctx.params[0]),
			);
			// Same answer for "does not exist" and "belongs to another site".
			if (!row || !canAccessSite(ctx.db, user, Number(row.site_id))) throw new HttpError(404, 'not_found');

			const path = storedPath(ctx.config.dataDir, String(row.stored_name));
			let size;
			try {
				size = path ? statSync(path).size : -1;
			} catch {
				size = -1;
			}
			if (!path || size < 0) throw new HttpError(404, 'not_found');

			/** @type {Record<string, string | string[]>} */
			const headers = {
				...securityHeaders(ctx.config),
				// Never render user uploads in this origin, even if a browser ignores the download header.
				'Content-Security-Policy': "default-src 'none'; sandbox",
				'Content-Type': String(row.mime),
				'Content-Length': String(size),
				'Content-Disposition': attachmentDisposition(String(row.original_name)),
				'Cache-Control': 'private, no-store',
			};
			if (ctx.setCookies.length) headers['Set-Cookie'] = ctx.setCookies;
			ctx.res.writeHead(200, headers);
			if (ctx.req.method === 'HEAD') return void ctx.res.end();
			const stream = createReadStream(path);
			stream.once('error', () => ctx.res.destroy());
			stream.pipe(ctx.res);
		},
	},
	{
		method: 'GET',
		path: /^\/reports\/([^/]{1,16})$/,
		auth: 'user',
		handler(ctx) {
			const ym = parseYearMonth(ctx.params[0]);
			if (!ym) throw new HttpError(404, 'not_found');
			const { site, sites } = siteFor(ctx, ctx.url.searchParams.get('site'));
			if (!site) throw new HttpError(404, 'not_found');

			const period = monthRange(ym.year, ym.month, ctx.config.timeZone);
			if (period.start > ctx.now) throw new HttpError(404, 'not_found');
			const next = addMonths(ym, 1);
			const hasNext = monthRange(next.year, next.month, ctx.config.timeZone).start <= ctx.now;

			const done = ctx.db.all(
				`SELECT * FROM requests
				  WHERE site_id = ? AND status = 'done' AND done_at >= ? AND done_at < ?
				  ORDER BY done_at, id`,
				site.id,
				period.start,
				period.end,
			);
			const changes = ctx.db.all('SELECT * FROM changes WHERE site_id = ? AND at >= ? AND at < ? ORDER BY at, id', site.id, period.start, period.end);
			const data = { site, sites, period, usage: siteUsage(ctx.db, site, period), done, changes, hasNext };

			if (ctx.url.searchParams.get('download') === '1') {
				const css = ['tokens.css', 'app.css'].map((name) => ctx.app.assets.get(name)?.body.toString('utf8') ?? '').join('\n');
				return ctx.html(200, reportPage(ctx.view(), { ...data, inlineCss: css }), {
					'Content-Disposition': attachmentDisposition(`pressley-${site.key}-${formatYearMonth(ym.year, ym.month)}.html`),
				});
			}
			ctx.html(200, reportPage(ctx.view(), data));
		},
	},
];
