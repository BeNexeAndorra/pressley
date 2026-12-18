// BeNexe Pressley Pro releases: the plugin zip is kept in DATA_DIR/releases (never
// public) and handed out through short-lived signed links, to licensed sites
// (update check) and to customers (licence email, staff). The staff screen and
// scripts/release.js both publish through `publishRelease`.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { isUniqueViolation } from './db.js';
import { html } from './html.js';
import { ZipError, listZip, readZipEntry } from './zip.js';

export const RELEASE_SLUG = 'pressley-pro';
export const MAIN_FILE = `${RELEASE_SLUG}/${RELEASE_SLUG}.php`;
export const MAX_RELEASE_BYTES = 25 * 1024 * 1024;
export const VERSION_PATTERN = /^\d{1,4}(?:\.\d{1,4}){0,3}(?:-[0-9A-Za-z.]{1,20})?$/;
/** Links in update-check answers. */
export const UPDATE_LINK_TTL_S = 60 * 60;
/** Links in emails and the ones staff copy for a customer. */
export const CUSTOMER_LINK_TTL_S = 7 * 24 * 60 * 60;

/**
 * @typedef {object} Release
 * @property {number} id
 * @property {string} version
 * @property {string} requires       "Requires at least" (WordPress)
 * @property {string} tested         "Tested up to"
 * @property {string} requires_php
 * @property {string} changelog      plain text as staff wrote it
 * @property {string} file_name
 * @property {number} size
 * @property {string} sha256
 * @property {number} is_current     1 for the release sites are offered
 * @property {number} created_at
 * @property {number | null} created_by
 */

export class ReleaseError extends Error {
	/**
	 * @param {'no_file' | 'too_large' | 'not_zip' | 'no_main_file' | 'wrong_folder' | 'no_version' | 'exists'} code
	 * @param {string} message
	 */
	constructor(code, message) {
		super(message);
		this.name = 'ReleaseError';
		this.code = code;
	}
}

/**
 * Read WordPress plugin header fields the way WordPress does: the first 8 KB,
 * "Name: value" on its own line, inside a comment.
 * @param {string} source
 * @returns {{ version: string, requires: string, tested: string, requiresPhp: string }}
 */
export function parsePluginHeader(source) {
	const head = source.slice(0, 8192).replace(/\r/g, '\n');
	const field = (/** @type {string} */ name) => {
		const match = new RegExp(`^[ \\t/*#@]*${name}:(.*)$`, 'mi').exec(head);
		return match ? match[1].replace(/\s*(?:\*\/|\?>).*$/, '').trim().slice(0, 40) : '';
	};
	return { version: field('Version'), requires: field('Requires at least'), tested: field('Tested up to'), requiresPhp: field('Requires PHP') };
}

/**
 * Check an uploaded zip and read its version fields.
 * @param {Buffer} zip
 */
export function inspectRelease(zip) {
	if (!zip.length) throw new ReleaseError('no_file', 'No file was uploaded.');
	if (zip.length > MAX_RELEASE_BYTES) throw new ReleaseError('too_large', 'The zip is larger than 25 MB.');
	let entries;
	try {
		entries = listZip(zip);
	} catch (error) {
		if (error instanceof ZipError) throw new ReleaseError('not_zip', error.message);
		throw error;
	}
	// WordPress installs into the folder named in the zip: it must be pressley-pro/.
	if (!entries.length || entries.some((e) => !e.name.startsWith(`${RELEASE_SLUG}/`) || e.name.split('/').includes('..') || e.name.includes('\\'))) {
		throw new ReleaseError('wrong_folder', `Every file in the zip must be inside ${RELEASE_SLUG}/.`);
	}
	const main = entries.find((e) => e.name === MAIN_FILE);
	if (!main) throw new ReleaseError('no_main_file', `The zip has no ${MAIN_FILE}.`);
	let source;
	try {
		source = readZipEntry(zip, main, 2 * 1024 * 1024).toString('utf8');
	} catch (error) {
		if (error instanceof ZipError) throw new ReleaseError('not_zip', error.message);
		throw error;
	}
	const header = parsePluginHeader(source);
	if (!VERSION_PATTERN.test(header.version)) throw new ReleaseError('no_version', `${MAIN_FILE} has no valid "Version:" header.`);
	return header;
}

/** @param {string} dataDir */
export function releasesDir(dataDir) {
	return join(dataDir, 'releases');
}

/**
 * @param {string} dataDir
 * @param {Release} release
 */
export function releaseFilePath(dataDir, release) {
	return join(releasesDir(dataDir), release.file_name);
}

/** @param {import('./db.js').Db} db @returns {Release | undefined} */
export function currentRelease(db) {
	return db.get('SELECT * FROM releases WHERE is_current = 1');
}

/** @param {import('./db.js').Db} db @param {string} version @returns {Release | undefined} */
export function getReleaseByVersion(db, version) {
	return db.get('SELECT * FROM releases WHERE version = ?', version);
}

/** @param {import('./db.js').Db} db @returns {Release[]} */
export function allReleases(db) {
	return db.all('SELECT * FROM releases ORDER BY created_at DESC, id DESC');
}

/**
 * Store a release zip and record it. Throws ReleaseError for anything the
 * uploader can fix.
 * @param {import('./db.js').Db} db
 * @param {string} dataDir
 * @param {{ zip: Buffer, changelog?: string, makeCurrent?: boolean, createdBy?: number | null }} input
 * @param {{ now: number, actor: string }} by
 * @returns {Release}
 */
export function publishRelease(db, dataDir, { zip, changelog = '', makeCurrent = true, createdBy = null }, { now, actor }) {
	const header = inspectRelease(zip);
	if (getReleaseByVersion(db, header.version)) throw new ReleaseError('exists', `Version ${header.version} has already been published.`);

	const dir = releasesDir(dataDir);
	mkdirSync(dir, { recursive: true });
	const fileName = `${RELEASE_SLUG}-${header.version}.zip`;
	const target = join(dir, fileName);
	const temp = `${target}.${process.pid}.${now}.part`;
	writeFileSync(temp, zip, { flag: 'wx', mode: 0o640 });
	try {
		const id = db.transaction(() => {
			if (makeCurrent) db.run('UPDATE releases SET is_current = 0 WHERE is_current = 1');
			const releaseId = db.run(
				`INSERT INTO releases (version, requires, tested, requires_php, changelog, file_name, size, sha256, is_current, created_at, created_by)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				header.version,
				header.requires,
				header.tested,
				header.requiresPhp,
				changelog.replace(/\r\n/g, '\n').trim().slice(0, 20_000),
				fileName,
				zip.length,
				createHash('sha256').update(zip).digest('hex'),
				makeCurrent ? 1 : 0,
				now,
				createdBy,
			).lastInsertRowid;
			db.audit(now, actor, 'release.publish', { version: header.version, current: makeCurrent, size: zip.length });
			renameSync(temp, target);
			return releaseId;
		});
		return /** @type {Release} */ (db.get('SELECT * FROM releases WHERE id = ?', id));
	} catch (error) {
		rmSync(temp, { force: true });
		if (isUniqueViolation(error)) throw new ReleaseError('exists', `Version ${header.version} has already been published.`);
		throw error;
	}
}

/**
 * Offer this release to sites (and in emails) from now on.
 * @param {import('./db.js').Db} db
 * @param {number} releaseId
 * @param {{ now: number, actor: string }} by
 */
export function setCurrentRelease(db, releaseId, { now, actor }) {
	db.transaction(() => {
		const release = db.get('SELECT version FROM releases WHERE id = ?', releaseId);
		if (!release) throw new Error('No such release');
		db.run('UPDATE releases SET is_current = 0 WHERE is_current = 1 AND id <> ?', releaseId);
		db.run('UPDATE releases SET is_current = 1 WHERE id = ?', releaseId);
		db.audit(now, actor, 'release.current', { version: release.version });
	});
}

/**
 * @param {string} secret
 * @param {string} version
 * @param {number} exp unix seconds
 */
export function signDownload(secret, version, exp) {
	return createHmac('sha256', secret).update(`${RELEASE_SLUG}/${version}.zip:${exp}`).digest('hex');
}

/**
 * A signed download link, or '' when no download secret is configured.
 * @param {import('./config.js').Config} config
 * @param {string} version
 * @param {number} now ms
 * @param {number} ttlSeconds
 */
export function downloadUrl(config, version, now, ttlSeconds) {
	if (!config.downloadSecret) return '';
	const exp = Math.floor(now / 1000) + ttlSeconds;
	const url = new URL(`/download/${RELEASE_SLUG}/${version}.zip`, config.baseUrl);
	url.searchParams.set('exp', String(exp));
	url.searchParams.set('sig', signDownload(config.downloadSecret, version, exp));
	return url.href;
}

/**
 * @param {string} secret
 * @param {string} version
 * @param {string | null} expRaw
 * @param {string | null} sig
 * @param {number} nowSeconds
 * @returns {'ok' | 'invalid' | 'expired'}
 */
export function verifyDownload(secret, version, expRaw, sig, nowSeconds) {
	if (!secret || !expRaw || !/^\d{1,12}$/.test(expRaw) || !sig || !/^[0-9a-f]{64}$/.test(sig)) return 'invalid';
	const exp = Number(expRaw);
	const expected = Buffer.from(signDownload(secret, version, exp), 'hex');
	if (!timingSafeEqual(expected, Buffer.from(sig, 'hex'))) return 'invalid';
	return exp < nowSeconds ? 'expired' : 'ok';
}

/**
 * The changelog as small, escaped HTML for the WordPress update screen:
 * "= 1.2.0 =" or "## 1.2.0" lines become headings, "- " / "* " lines a list,
 * everything else paragraphs.
 * @param {string} text
 */
export function changelogHtml(text) {
	/** @type {import('./html.js').SafeHtml[]} */
	const out = [];
	/** @type {string[]} */
	let list = [];
	const flush = () => {
		if (list.length) out.push(html`<ul>${list.map((item) => html`<li>${item}</li>`)}</ul>`);
		list = [];
	};
	for (const raw of text.replace(/\r\n/g, '\n').split('\n')) {
		const line = raw.trim();
		const heading = /^(?:=+\s*(.+?)\s*=+|#{1,6}\s+(.+))$/.exec(line);
		const item = /^[-*]\s+(.+)$/.exec(line);
		if (item) {
			list.push(item[1]);
			continue;
		}
		flush();
		if (!line) continue;
		out.push(heading ? html`<h4>${heading[1] ?? heading[2]}</h4>` : html`<p>${line}</p>`);
	}
	flush();
	return out.map(String).join('\n');
}
