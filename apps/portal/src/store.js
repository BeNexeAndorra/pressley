// Shared queries. Authorisation helpers live here so every route asks the
// same question the same way: "may this user see this site?"
import { LOCALES } from './config.js';
import { CHANNELS, STATUSES } from './db.js';
import { PLAN_IDS } from './plans.js';

/**
 * @typedef {{ id: number, key: string, name: string, url: string, plan: string, locale: string, created_at: number }} Site
 * @typedef {{ id: number, email: string, name: string, role: 'client' | 'staff', locale: string | null }} User
 * @typedef {{ id: number, site_id: number, text: string, channel: string, status: string, requested_by: string,
 *   external_id: string | null, done_summary: string | null, minutes_spent: number | null,
 *   created_at: number, updated_at: number, done_at: number | null }} RequestRow
 * @typedef {{ id: number, request_id: number, original_name: string, stored_name: string, mime: string, size: number }} Attachment
 */

export const SITE_KEY_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

/** @param {import('./db.js').Db} db @param {number} id @returns {User | undefined} */
export function getUser(db, id) {
	return db.get('SELECT id, email, name, role, locale FROM users WHERE id = ?', id);
}

/** @param {import('./db.js').Db} db @param {string} email @returns {User | undefined} */
export function getUserByEmail(db, email) {
	return db.get('SELECT id, email, name, role, locale FROM users WHERE email = ?', email);
}

/** @param {import('./db.js').Db} db @param {number} id @returns {Site | undefined} */
export function getSite(db, id) {
	return db.get('SELECT * FROM sites WHERE id = ?', id);
}

/** @param {import('./db.js').Db} db @param {string} key @returns {Site | undefined} */
export function getSiteByKey(db, key) {
	return db.get('SELECT * FROM sites WHERE key = ?', key);
}

/** @param {import('./db.js').Db} db @returns {Site[]} */
export function allSites(db) {
	return db.all('SELECT * FROM sites ORDER BY name COLLATE NOCASE, id');
}

/**
 * Sites a user is linked to.
 * @param {import('./db.js').Db} db
 * @param {number} userId
 * @returns {Site[]}
 */
export function linkedSites(db, userId) {
	return db.all(
		`SELECT s.* FROM sites s JOIN site_users su ON su.site_id = s.id
		  WHERE su.user_id = ? ORDER BY s.name COLLATE NOCASE, s.id`,
		userId,
	);
}

/**
 * The authorisation rule for everything that belongs to a site (requests,
 * attachments, reports): staff may see every site, clients only linked sites.
 * @param {import('./db.js').Db} db
 * @param {User} user
 * @param {number} siteId
 * @returns {boolean}
 */
export function canAccessSite(db, user, siteId) {
	if (user.role === 'staff') return true;
	return Boolean(db.get('SELECT 1 AS ok FROM site_users WHERE site_id = ? AND user_id = ?', siteId, user.id));
}

/**
 * Sites the user may open in the client area.
 * @param {import('./db.js').Db} db
 * @param {User} user
 * @returns {Site[]}
 */
export function visibleSites(db, user) {
	return user.role === 'staff' ? allSites(db) : linkedSites(db, user.id);
}

/**
 * @param {import('./db.js').Db} db
 * @param {{ key: string, name: string, url: string, plan: string, locale: string }} site
 * @param {number} now
 * @returns {number} the new site id
 */
export function createSite(db, site, now) {
	if (!SITE_KEY_PATTERN.test(site.key)) throw new Error('Invalid site key');
	if (!PLAN_IDS.includes(/** @type {any} */ (site.plan))) throw new Error('Invalid plan');
	if (!LOCALES.includes(/** @type {any} */ (site.locale))) throw new Error('Invalid locale');
	return db.run(
		'INSERT INTO sites (key, name, url, plan, locale, created_at) VALUES (?, ?, ?, ?, ?, ?)',
		site.key,
		site.name,
		site.url,
		site.plan,
		site.locale,
		now,
	).lastInsertRowid;
}

/**
 * Find a user by email or create one. Existing users keep their role.
 * @param {import('./db.js').Db} db
 * @param {{ email: string, name?: string, role?: 'client' | 'staff', locale?: string | null }} user
 * @param {number} now
 * @returns {{ user: User, created: boolean }}
 */
export function ensureUser(db, user, now) {
	const existing = getUserByEmail(db, user.email);
	if (existing) return { user: existing, created: false };
	const id = db.run(
		'INSERT INTO users (email, name, role, locale, created_at) VALUES (?, ?, ?, ?, ?)',
		user.email,
		user.name ?? '',
		user.role ?? 'client',
		user.locale ?? null,
		now,
	).lastInsertRowid;
	return { user: /** @type {User} */ (getUser(db, id)), created: true };
}

/**
 * @param {import('./db.js').Db} db
 * @param {number} siteId
 * @param {number} userId
 * @returns {boolean} true when a new link was created
 */
export function linkUserToSite(db, siteId, userId) {
	return db.run('INSERT OR IGNORE INTO site_users (site_id, user_id) VALUES (?, ?)', siteId, userId).changes === 1;
}

/**
 * @param {import('./db.js').Db} db
 * @param {{ siteId: number, text: string, channel: string, requestedBy: string, externalId?: string | null,
 *   status?: string, createdAt?: number }} request
 * @param {number} now
 * @returns {number} the new request id
 */
export function insertRequest(db, request, now) {
	if (!CHANNELS.includes(/** @type {any} */ (request.channel))) throw new Error('Invalid channel');
	const status = request.status ?? 'received';
	if (!STATUSES.includes(/** @type {any} */ (status))) throw new Error('Invalid status');
	const createdAt = request.createdAt ?? now;
	return db.run(
		`INSERT INTO requests (site_id, text, channel, status, requested_by, external_id, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		request.siteId,
		request.text,
		request.channel,
		status,
		request.requestedBy,
		request.externalId ?? null,
		createdAt,
		createdAt,
	).lastInsertRowid;
}

/** @param {import('./db.js').Db} db @param {number} id @returns {RequestRow | undefined} */
export function getRequest(db, id) {
	return db.get('SELECT * FROM requests WHERE id = ?', id);
}

/**
 * Attachments for a set of requests, grouped by request id.
 * @param {import('./db.js').Db} db
 * @param {number[]} requestIds
 * @returns {Map<number, Attachment[]>}
 */
export function attachmentsFor(db, requestIds) {
	/** @type {Map<number, Attachment[]>} */
	const byRequest = new Map();
	for (const id of requestIds) {
		const rows = db.all('SELECT * FROM attachments WHERE request_id = ? ORDER BY id', id);
		if (rows.length) byRequest.set(id, rows);
	}
	return byRequest;
}
