// BeNexe Pressley Pro releases: the staff upload screen, the update check that
// licensed WordPress sites call, and the signed download.
import { createReadStream, statSync } from 'node:fs';

import { HttpError, securityHeaders } from '../http.js';
import { findActivation, licenseStatus } from '../licenses.js';
import {
	RELEASE_SLUG,
	ReleaseError,
	UPDATE_LINK_TTL_S,
	VERSION_PATTERN,
	allReleases,
	changelogHtml,
	currentRelease,
	downloadUrl,
	getReleaseByVersion,
	publishRelease,
	releaseFilePath,
	setCurrentRelease,
	verifyDownload,
} from '../releases.js';
import { releasesPage } from '../views/releases.js';
import { instanceIdFrom, invalidRequest, licenseCall, siteText } from './licenses.js';

/** @typedef {import('../app.js').Context} Context */

const ID = '([1-9]\\d{0,14})';

/** Translation key for each problem an uploader can fix. */
const UPLOAD_ERRORS = /** @type {Record<string, string>} */ ({
	no_file: 'staff.releases.error.no_file',
	too_large: 'staff.releases.error.too_large',
	not_zip: 'staff.releases.error.not_zip',
	no_main_file: 'staff.releases.error.no_main_file',
	wrong_folder: 'staff.releases.error.wrong_folder',
	no_version: 'staff.releases.error.no_version',
	exists: 'staff.releases.error.exists',
});

/** @param {Context} ctx */
function actor(ctx) {
	return /** @type {import('../store.js').User} */ (ctx.user).email;
}

/**
 * @param {Context} ctx
 * @param {{ status?: number, error?: string, saved?: string, changelog?: string }} [state]
 */
function render(ctx, { status = 200, error = '', saved = '', changelog = '' } = {}) {
	ctx.html(status, releasesPage(ctx.view(), { releases: allReleases(ctx.db), error, saved, changelog }));
}

/** @type {import('../app.js').Route[]} */
export const releaseStaffRoutes = [
	{
		method: 'GET',
		path: '/staff/releases',
		auth: 'staff',
		handler(ctx) {
			const saved = ctx.url.searchParams.get('saved');
			render(ctx, { saved: saved === 'published' ? ctx.t('staff.notice.release_published') : saved === 'current' ? ctx.t('staff.notice.release_current') : '' });
		},
	},
	{
		method: 'POST',
		path: '/staff/releases',
		auth: 'staff',
		body: 'multipart',
		handler(ctx) {
			const changelog = (ctx.form.get('changelog') ?? '').slice(0, 20_000);
			const file = ctx.files.find((f) => f.field === 'zip');
			try {
				if (!file) throw new ReleaseError('no_file', 'No file was uploaded.');
				publishRelease(
					ctx.db,
					ctx.config.dataDir,
					{ zip: file.data, changelog, makeCurrent: ctx.form.get('make_current') === '1', createdBy: /** @type {import('../store.js').User} */ (ctx.user).id },
					{ now: ctx.now, actor: actor(ctx) },
				);
			} catch (error) {
				if (error instanceof ReleaseError) return render(ctx, { status: error.code === 'exists' ? 409 : 422, error: ctx.t(UPLOAD_ERRORS[error.code]), changelog });
				throw error;
			}
			ctx.redirect('/staff/releases?saved=published');
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/releases/${ID}/current$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const id = Number(ctx.params[0]);
			if (!ctx.db.get('SELECT 1 AS ok FROM releases WHERE id = ?', id)) throw new HttpError(404, 'not_found');
			setCurrentRelease(ctx.db, id, { now: ctx.now, actor: actor(ctx) });
			ctx.redirect('/staff/releases?saved=current');
		},
	},
];

/** @type {import('../app.js').Route[]} */
export const releaseApiRoutes = [
	{
		method: 'POST',
		path: '/api/v1/updates/check',
		kind: 'api',
		async handler(ctx) {
			const call = await licenseCall(ctx);
			if (!call) return;
			const { body, license } = call;
			const instanceId = instanceIdFrom(ctx, body);
			if (!instanceId) return;
			if (body.slug !== RELEASE_SLUG) return invalidRequest(ctx, `slug must be ${RELEASE_SLUG}.`);
			const version = siteText(body.version, 40);
			if (version === null || (version !== '' && !VERSION_PATTERN.test(version))) return invalidRequest(ctx, 'version must be the installed plugin version, such as 1.2.0.');

			const activation = findActivation(ctx.db, license.id, instanceId);
			if (!activation) return ctx.apiError(404, 'activation_not_found', 'This site is not activated with that licence.');
			ctx.db.run('UPDATE license_activations SET last_seen_at = ?, plugin_version = ? WHERE id = ?', ctx.now, version || activation.plugin_version, activation.id);

			const release = currentRelease(ctx.db);
			if (!release) return ctx.apiError(404, 'no_release', 'No BeNexe Pressley Pro release has been published yet.');
			// Expired or revoked: sites still learn about the update, but get no file.
			const active = licenseStatus(license, ctx.now, ctx.config.timeZone) === 'active';
			ctx.json(200, {
				version: release.version,
				requires: release.requires,
				requires_php: release.requires_php,
				tested: release.tested,
				last_updated: new Date(release.created_at).toISOString(),
				changelog_html: changelogHtml(release.changelog),
				download_url: active ? downloadUrl(ctx.config, release.version, ctx.now, UPDATE_LINK_TTL_S) : '',
			});
		},
	},
	{
		method: 'GET',
		path: new RegExp(`^/download/${RELEASE_SLUG}/([0-9A-Za-z.-]{1,60})\\.zip$`),
		kind: 'api',
		handler(ctx) {
			const version = ctx.params[0];
			const check = verifyDownload(ctx.config.downloadSecret, version, ctx.url.searchParams.get('exp'), ctx.url.searchParams.get('sig'), Math.floor(ctx.now / 1000));
			if (check === 'invalid') return ctx.apiError(403, 'link_invalid', 'This download link is not valid.');
			if (check === 'expired') return ctx.apiError(403, 'link_expired', 'This download link has expired. Ask for a new one.');
			const release = getReleaseByVersion(ctx.db, version);
			if (!release) throw new HttpError(404, 'not_found');

			const path = releaseFilePath(ctx.config.dataDir, release);
			let size;
			try {
				size = statSync(path).size;
			} catch {
				throw new HttpError(404, 'not_found');
			}
			ctx.res.writeHead(200, {
				...securityHeaders(ctx.config),
				'Content-Type': 'application/zip',
				'Content-Length': String(size),
				// WordPress installs into the folder inside the zip; the name keeps downloads tidy.
				'Content-Disposition': `attachment; filename="${RELEASE_SLUG}.zip"`,
				'Cache-Control': 'private, no-store',
				'X-Content-Type-Options': 'nosniff',
			});
			if (ctx.req.method === 'HEAD') return void ctx.res.end();
			const stream = createReadStream(path);
			stream.on('error', () => ctx.res.destroy());
			stream.pipe(ctx.res);
		},
	},
];
