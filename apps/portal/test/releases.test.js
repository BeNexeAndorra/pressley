import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { Db } from '../src/db.js';
import { issueLicense } from '../src/licenses.js';
import { ReleaseError, changelogHtml, inspectRelease, parsePluginHeader, signDownload } from '../src/releases.js';
import { listZip } from '../src/zip.js';
import { DOWNLOAD_SECRET, csrfFrom, makeZip, proZip, seedTwoSites, signIn, startApp } from './helpers.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;
/** @type {import('./helpers.js').Client} */
let staff;

before(async () => {
	ctx = await startApp({ limits: { licensePerIp: { limit: 10_000, windowMs: 60_000 } } });
	data = seedTwoSites(ctx);
	staff = await signIn(ctx, data.staff);
});
after(() => ctx.close());

/**
 * @param {string} path
 * @param {unknown} payload
 */
async function api(path, payload) {
	const response = await fetch(ctx.base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
	return { status: response.status, json: await response.json() };
}

/**
 * @param {Buffer} zip
 * @param {{ changelog?: string, current?: boolean }} [options]
 */
async function upload(zip, { changelog = '', current = true } = {}) {
	const form = new FormData();
	form.set('_csrf', await staff.csrf('/staff/releases'));
	form.set('changelog', changelog);
	if (current) form.set('make_current', '1');
	form.append('zip', new Blob([zip], { type: 'application/zip' }), 'pressley-pro.zip');
	return staff.postMultipart('/staff/releases', form);
}

/** A licence with one activated site. */
async function licensedSite(expiresAt = '2027-11-25') {
	const { key, license } = issueLicense(ctx.db, { plan: 'solo', customerName: 'Upd', customerEmail: 'upd@example.com', expiresAt, locale: 'en' }, { now: ctx.clock.now, actor: 'test' });
	const activated = await api('/api/v1/licenses/activate', { key, site_url: `https://upd-${license.id}.example` });
	assert.equal(activated.status, 200);
	return { key, license, instanceId: activated.json.instance_id };
}

test('zip reader and plugin header', () => {
	const zip = proZip('1.2.0');
	assert.deepEqual(listZip(zip).map((e) => e.name), ['pressley-pro/pressley-pro.php', 'pressley-pro/readme.txt']);
	assert.deepEqual(inspectRelease(zip), { version: '1.2.0', requires: '6.4', tested: '6.7', requiresPhp: '8.1' });
	assert.deepEqual(parsePluginHeader('<?php\r\n/*\r\nVersion: 2.0.0-beta.1 */'), { version: '2.0.0-beta.1', requires: '', tested: '', requiresPhp: '' });

	const code = (/** @type {Buffer} */ buffer) => {
		try {
			inspectRelease(buffer);
			return 'ok';
		} catch (error) {
			assert.ok(error instanceof ReleaseError);
			return error.code;
		}
	};
	assert.equal(code(Buffer.alloc(0)), 'no_file');
	assert.equal(code(Buffer.from('%PDF-1.7 not a zip at all')), 'not_zip');
	assert.equal(code(zip.subarray(0, zip.length - 30)), 'not_zip', 'truncated');
	assert.equal(code(makeZip({ 'pressley-pro/readme.txt': 'x' })), 'no_main_file');
	assert.equal(code(makeZip({ 'pressley-pro/pressley-pro.php': '<?php // Version: 1.0', 'other/evil.php': 'x' })), 'wrong_folder');
	assert.equal(code(makeZip({ 'pressley-pro/../../evil.php': 'x', 'pressley-pro/pressley-pro.php': 'x' })), 'wrong_folder');
	assert.equal(code(makeZip({ 'pressley-pro/pressley-pro.php': '<?php\n/* Plugin Name: BeNexe Pressley Pro */' })), 'no_version');
	assert.equal(code(makeZip({ 'pressley-pro/pressley-pro.php': '<?php\n/* Version: <script> */' })), 'no_version');

	const damaged = Buffer.from(zip);
	damaged[60] ^= 0xff; // inside the compressed main file
	assert.equal(code(damaged), 'not_zip');
});

test('changelog becomes small, escaped HTML', () => {
	assert.equal(
		changelogHtml('= 1.2.0 =\n- Faster <b>saves</b>\n* Fixed "quotes"\n\nThanks & enjoy'),
		'<h4>1.2.0</h4>\n<ul><li>Faster &lt;b&gt;saves&lt;/b&gt;</li><li>Fixed &quot;quotes&quot;</li></ul>\n<p>Thanks &amp; enjoy</p>',
	);
	assert.equal(changelogHtml(''), '');
});

test('before any release, update checks answer no_release; staff see a hint instead of a link', async () => {
	const { key, license, instanceId } = await licensedSite();
	const result = await api('/api/v1/updates/check', { key, instance_id: instanceId, slug: 'pressley-pro', version: '1.0.0' });
	assert.deepEqual([result.status, result.json.error.code], [404, 'no_release']);
	const page = await (await staff.get(`/staff/licenses/${license.id}?download=1`)).text();
	assert.match(page, /No release has been published yet\./);
});

test('only staff reach the release screens', async () => {
	const anna = await signIn(ctx, data.anna);
	assert.equal((await anna.get('/staff/releases')).status, 404);
	assert.match(await (await staff.get('/staff')).text(), /href="\/staff\/releases">Releases</);
	const form = new FormData();
	form.set('_csrf', await anna.csrf('/'));
	form.append('zip', new Blob([proZip('9.9.9')]), 'x.zip');
	assert.equal((await anna.postMultipart('/staff/releases', form)).status, 404);
	assert.equal(ctx.db.get(`SELECT COUNT(*) AS n FROM releases`).n, 0);

	// Staff need the CSRF token too.
	const noToken = new FormData();
	noToken.append('zip', new Blob([proZip('9.9.9')]), 'x.zip');
	assert.equal((await staff.postMultipart('/staff/releases', noToken)).status, 403);
	assert.equal(ctx.db.get(`SELECT COUNT(*) AS n FROM releases`).n, 0);
});

test('staff publish a release; the file is stored privately and duplicates are refused', async () => {
	const zip = proZip('1.1.0');
	const response = await upload(zip, { changelog: '= 1.1.0 =\n- First Pro release' });
	assert.equal(response.status, 303);
	assert.equal(response.headers.get('location'), '/staff/releases?saved=published');
	const release = ctx.db.get(`SELECT * FROM releases WHERE version = '1.1.0'`);
	assert.deepEqual([release.requires, release.tested, release.requires_php, release.is_current, release.file_name, release.size], ['6.4', '6.7', '8.1', 1, 'pressley-pro-1.1.0.zip', zip.length]);
	assert.deepEqual(readFileSync(join(ctx.dataDir, 'releases', 'pressley-pro-1.1.0.zip')), zip);
	assert.equal((await fetch(`${ctx.base}/static/releases/pressley-pro-1.1.0.zip`)).status, 404, 'not public');

	const page = await (await staff.get('/staff/releases?saved=published')).text();
	assert.match(page, /Release published\./);
	assert.match(page, /<strong>1\.1\.0<\/strong>/);

	assert.equal((await upload(zip)).status, 409);
	const bad = await upload(Buffer.from('not a zip'), { changelog: 'kept text' });
	assert.equal(bad.status, 422);
	const badPage = await bad.text();
	assert.match(badPage, /That file is not a valid zip\./);
	assert.match(badPage, />kept text<\/textarea>/);
	assert.equal(ctx.db.get(`SELECT COUNT(*) AS n FROM releases`).n, 1);
});

test('update check: licensed sites get the version and a one-hour signed link that downloads the zip', async () => {
	const { key, instanceId } = await licensedSite();
	const result = await api('/api/v1/updates/check', { key, instance_id: instanceId, slug: 'pressley-pro', version: '1.0.0' });
	assert.equal(result.status, 200);
	const { download_url: url, ...info } = result.json;
	assert.deepEqual(info, {
		version: '1.1.0',
		requires: '6.4',
		requires_php: '8.1',
		tested: '6.7',
		last_updated: new Date(ctx.clock.now).toISOString(),
		changelog_html: '<h4>1.1.0</h4>\n<ul><li>First Pro release</li></ul>',
	});
	const link = new URL(url);
	assert.equal(link.origin + link.pathname, 'http://portal.test/download/pressley-pro/1.1.0.zip');
	assert.equal(Number(link.searchParams.get('exp')), Math.floor(ctx.clock.now / 1000) + 3600);
	assert.equal(ctx.db.get('SELECT plugin_version FROM license_activations WHERE instance_id = ?', instanceId).plugin_version, '1.0.0');

	const download = await fetch(`${ctx.base}${link.pathname}${link.search}`);
	assert.equal(download.status, 200);
	assert.equal(download.headers.get('content-type'), 'application/zip');
	assert.equal(download.headers.get('content-disposition'), 'attachment; filename="pressley-pro.zip"');
	assert.equal(download.headers.get('set-cookie'), null);
	assert.deepEqual(Buffer.from(await download.arrayBuffer()), readFileSync(join(ctx.dataDir, 'releases', 'pressley-pro-1.1.0.zip')));

	// Tampered, foreign-version and expired links are refused.
	const tampered = new URL(link);
	tampered.searchParams.set('exp', String(Number(link.searchParams.get('exp')) + 1));
	assert.equal((await fetch(`${ctx.base}${tampered.pathname}${tampered.search}`)).status, 403);
	assert.equal((await fetch(`${ctx.base}/download/pressley-pro/1.0.0.zip${link.search}`)).status, 403);
	assert.equal((await fetch(`${ctx.base}${link.pathname}`)).status, 403);
	const exp = Math.floor(ctx.clock.now / 1000) - 1;
	const old = await fetch(`${ctx.base}${link.pathname}?exp=${exp}&sig=${signDownload(DOWNLOAD_SECRET, '1.1.0', exp)}`);
	assert.deepEqual([old.status, (await old.json()).error.code], [403, 'link_expired']);
	const future = Math.floor(ctx.clock.now / 1000) + 60;
	assert.equal((await fetch(`${ctx.base}/download/pressley-pro/7.7.7.zip?exp=${future}&sig=${signDownload(DOWNLOAD_SECRET, '7.7.7', future)}`)).status, 404);

	// Errors as in /check.
	assert.equal((await api('/api/v1/updates/check', { key, instance_id: 'a'.repeat(32), slug: 'pressley-pro', version: '1.0.0' })).json.error.code, 'activation_not_found');
	assert.equal((await api('/api/v1/updates/check', { key: 'PRSLY-0000-0000-0000-0000', instance_id: instanceId, slug: 'pressley-pro' })).json.error.code, 'license_not_found');
	assert.equal((await api('/api/v1/updates/check', { key, instance_id: instanceId, slug: 'akismet', version: '1.0.0' })).status, 400);
});

test('update check: expired or revoked licences learn the version but get no link', async () => {
	const { key, license, instanceId } = await licensedSite();
	ctx.db.run(`UPDATE licenses SET expires_at = '2026-01-31' WHERE id = ?`, license.id);
	const expired = await api('/api/v1/updates/check', { key, instance_id: instanceId, slug: 'pressley-pro', version: '1.0.0' });
	assert.deepEqual([expired.status, expired.json.version, expired.json.download_url], [200, '1.1.0', '']);

	ctx.db.run(`UPDATE licenses SET expires_at = NULL, status = 'revoked' WHERE id = ?`, license.id);
	const revoked = await api('/api/v1/updates/check', { key, instance_id: instanceId, slug: 'pressley-pro', version: '1.0.0' });
	assert.deepEqual([revoked.status, revoked.json.download_url], [200, '']);
});

test('making an older release current again changes what sites are offered', async () => {
	assert.equal((await upload(proZip('1.2.0'), { current: false })).status, 303);
	assert.equal(ctx.db.get('SELECT version FROM releases WHERE is_current = 1').version, '1.1.0', 'not offered until made current');
	const id = ctx.db.get(`SELECT id FROM releases WHERE version = '1.2.0'`).id;
	const page = await (await staff.get('/staff/releases')).text();
	const response = await staff.post(`/staff/releases/${id}/current`, { _csrf: csrfFrom(page) });
	assert.equal(response.headers.get('location'), '/staff/releases?saved=current');
	assert.deepEqual(ctx.db.all('SELECT version FROM releases WHERE is_current = 1').map((r) => r.version), ['1.2.0']);
	assert.equal((await staff.post('/staff/releases/99999/current', { _csrf: csrfFrom(page) })).status, 404);
	assert.equal((await staff.post(`/staff/releases/${id}/current`, {})).status, 403);
});

test('the licence email and the staff page carry a 7-day download link to the current release', async () => {
	ctx.mails.length = 0;
	const csrf = await staff.csrf('/staff/licenses/new');
	const created = await staff.post('/staff/licenses', { _csrf: csrf, plan: 'solo', customer_email: 'dl@example.com', locale: 'en', expires_at: '2027-11-25', send_email: '1' });
	assert.equal(created.status, 303);
	await new Promise((resolve) => setImmediate(resolve));
	const mail = ctx.mails[0];
	const href = /href="(http:\/\/portal\.test\/download\/pressley-pro\/1\.2\.0\.zip\?[^"]+)"/.exec(String(mail.html))?.[1].replace(/&amp;/g, '&');
	assert.ok(href, 'the button links to the signed download');
	assert.equal(Number(new URL(href).searchParams.get('exp')), Math.floor(ctx.clock.now / 1000) + 7 * 86400);
	assert.match(mail.text, /works for 7 days/);
	const link = new URL(href);
	assert.equal((await fetch(`${ctx.base}${link.pathname}${link.search}`)).status, 200);

	const id = /\/staff\/licenses\/(\d+)/.exec(String(created.headers.get('location')))?.[1];
	const plain = await (await staff.get(`/staff/licenses/${id}`)).text();
	assert.match(plain, /Get a download link/);
	assert.doesNotMatch(plain, /id="download-link"/);
	const withLink = await (await staff.get(`/staff/licenses/${id}?download=1`)).text();
	const value = /id="download-link" type="text" readonly value="([^"]+)"/.exec(withLink)?.[1].replace(/&amp;/g, '&') ?? '';
	assert.match(value, /^http:\/\/portal\.test\/download\/pressley-pro\/1\.2\.0\.zip\?exp=\d+&sig=[0-9a-f]{64}$/);
	assert.match(withLink, /data-copy="download-link"/);
});

test('scripts/release.js publishes from the command line', () => {
	const dataDir = mkdtempSync(join(tmpdir(), 'pressley-release-cli-'));
	try {
		const zipPath = join(dataDir, 'pressley-pro-3.0.0.zip');
		writeFileSync(zipPath, proZip('3.0.0'));
		const env = { ...process.env, NODE_ENV: 'test', DATA_DIR: dataDir, BASE_URL: 'http://portal.test' };
		const out = execFileSync(process.execPath, ['scripts/release.js', zipPath, '--changelog=- From CI', '--json'], { cwd: ROOT, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
		const result = JSON.parse(out.trim().split('\n').pop() ?? '{}');
		assert.deepEqual([result.version, result.current, result.requires_php], ['3.0.0', true, '8.1']);
		assert.ok(existsSync(join(dataDir, 'releases', 'pressley-pro-3.0.0.zip')));
		const db = new Db(join(dataDir, 'portal.sqlite'));
		assert.deepEqual({ ...db.get('SELECT version, changelog, is_current FROM releases') }, { version: '3.0.0', changelog: '- From CI', is_current: 1 });
		assert.equal(db.get(`SELECT actor FROM audit WHERE action = 'release.publish'`).actor, 'cli:release');
		db.close();

		// The same version twice fails with a clear message and a non-zero exit code.
		assert.throws(() => execFileSync(process.execPath, ['scripts/release.js', zipPath], { cwd: ROOT, env, stdio: 'pipe' }), /already been published/);
	} finally {
		rmSync(dataDir, { recursive: true, force: true });
	}
});
