// BeNexe Pressley Pro licences: the plan table, key generation and hashing, and the
// operations shared by the staff screens and the public licence API. Issuing a
// licence goes through `issueLicense` so that anything else that sells one
// later (for example a payment webhook) creates it the same way.
import { createHash, randomBytes } from 'node:crypto';

import { LOCALES } from './config.js';
import { formatDate, zonedParts } from './dates.js';
import { translator } from './i18n/index.js';
import { renderMail } from './mail-template.js';
import { CUSTOMER_LINK_TTL_S, currentRelease, downloadUrl } from './releases.js';

/**
 * @typedef {'solo' | 'studio' | 'agency' | 'agency200'} LicensePlanId
 * @typedef {object} LicensePlan
 * @property {LicensePlanId} id
 * @property {string} name            display name (not translated)
 * @property {number} sites           active sites allowed at the same time
 * @property {number} price_month_eur display only: billing is not part of the portal
 * @property {number} price_year_eur  display only
 */

/**
 * The licence plans. This is the only place that knows the names, site limits
 * and prices; change them here. Plan ids are stored in the database, so rename
 * an id only together with a migration.
 * @type {Readonly<Record<LicensePlanId, Readonly<LicensePlan>>>}
 */
export const LICENSE_PLANS = Object.freeze({
	solo: Object.freeze({ id: 'solo', name: 'Solo', sites: 5, price_month_eur: 5.9, price_year_eur: 49 }),
	studio: Object.freeze({ id: 'studio', name: 'Studio', sites: 25, price_month_eur: 12.9, price_year_eur: 119 }),
	agency: Object.freeze({ id: 'agency', name: 'Agency', sites: 100, price_month_eur: 24.9, price_year_eur: 249 }),
	agency200: Object.freeze({ id: 'agency200', name: 'Agency 200', sites: 200, price_month_eur: 34.9, price_year_eur: 349 }),
});

export const LICENSE_PLAN_IDS = /** @type {LicensePlanId[]} */ (Object.keys(LICENSE_PLANS));

/** @param {unknown} id @returns {id is LicensePlanId} */
export function isLicensePlan(id) {
	return typeof id === 'string' && Object.hasOwn(LICENSE_PLANS, id);
}

export const LICENSE_STATUSES = /** @type {const} */ (['active', 'expired', 'revoked']);

/** Where the customer downloads BeNexe Pressley Pro. */
export const DOWNLOAD_URL = 'https://www.ne-xe.com';

/** Crockford base32: no I, L, O or U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const KEY_PREFIX = 'PRSLY';
export const LICENSE_KEY_PATTERN = /^PRSLY(?:-[0-9A-HJKMNP-TV-Z]{4}){4}$/;

/**
 * @typedef {object} License
 * @property {number} id
 * @property {string} key_hash
 * @property {string} key_last4
 * @property {string} plan
 * @property {string} customer_name
 * @property {string} customer_email
 * @property {string} note
 * @property {string} locale
 * @property {'active' | 'revoked'} status
 * @property {string | null} expires_at   YYYY-MM-DD, last valid day; null = no expiry
 * @property {number} created_at
 * @property {number} updated_at
 * @property {number | null} created_by
 *
 * @typedef {object} Activation
 * @property {number} id
 * @property {number} license_id
 * @property {string} instance_id
 * @property {string} site_url
 * @property {string} site_name
 * @property {string} wp_version
 * @property {string} plugin_version
 * @property {number} activated_at
 * @property {number} last_seen_at
 * @property {number | null} deactivated_at
 *
 * @typedef {object} LicenseSummary  what the API returns as `license`
 * @property {string} plan
 * @property {string} plan_name
 * @property {'active' | 'expired' | 'revoked'} status
 * @property {string | null} expires_at
 * @property {number} sites_limit
 * @property {number} sites_used
 * @property {string} licensee        customer name ('' when not set)
 * @property {string} licensee_email  customer email, masked: m***@client.com
 */

/**
 * A new licence key: PRSLY-XXXX-XXXX-XXXX-XXXX, 80 random bits in Crockford base32.
 * @returns {string}
 */
export function generateLicenseKey() {
	const bytes = randomBytes(10);
	let bits = 0n;
	for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
	let body = '';
	for (let i = 15; i >= 0; i -= 1) body += ALPHABET[Number((bits >> BigInt(i * 5)) & 31n)];
	return `${KEY_PREFIX}-${body.match(/.{4}/g)?.join('-')}`;
}

/**
 * Canonical form of a key typed or pasted by a person: spaces ignored, upper
 * case, hyphens optional, and the look-alikes Crockford allows (O → 0, I/L → 1).
 * @param {unknown} input
 * @returns {string | null} the canonical key, or null when it cannot be one
 */
export function normaliseLicenseKey(input) {
	if (typeof input !== 'string' || input.length > 200) return null;
	const compact = input.replace(/[\s-]+/g, '').toUpperCase();
	if (!compact.startsWith(KEY_PREFIX) || compact.length !== KEY_PREFIX.length + 16) return null;
	const body = compact.slice(KEY_PREFIX.length).replace(/O/g, '0').replace(/[IL]/g, '1');
	const key = `${KEY_PREFIX}-${body.match(/.{4}/g)?.join('-')}`;
	return LICENSE_KEY_PATTERN.test(key) ? key : null;
}

/**
 * The value stored in the database: SHA-256 (hex) of the canonical key.
 * @param {string} key a canonical key (normaliseLicenseKey output)
 */
export function hashLicenseKey(key) {
	return createHash('sha256').update(key, 'utf8').digest('hex');
}

/**
 * Normalise the address a WordPress site reports: origin + path, no trailing
 * slash, no query or fragment. Only http(s), no credentials.
 * @param {unknown} input
 * @returns {string | null}
 */
export function normaliseSiteUrl(input) {
	if (typeof input !== 'string') return null;
	const raw = input.trim();
	if (!raw || raw.length > 500) return null;
	let url;
	try {
		url = new URL(raw);
	} catch {
		return null;
	}
	if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password || !url.hostname) return null;
	const path = url.pathname.replace(/\/+$/, '');
	return `${url.origin}${path}`;
}

/**
 * Today's date (YYYY-MM-DD) in a time zone.
 * @param {number} now
 * @param {string} timeZone
 */
export function todayIn(now, timeZone) {
	const { year, month, day } = zonedParts(now, timeZone);
	return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * The same calendar day `years` later (29 February becomes 1 March).
 * @param {string} isoDate YYYY-MM-DD
 * @param {number} years
 */
export function addYears(isoDate, years) {
	const [y, m, d] = isoDate.split('-').map(Number);
	return new Date(Date.UTC(y + years, m - 1, d)).toISOString().slice(0, 10);
}

/**
 * A real calendar date written as YYYY-MM-DD, between 2020 and 2100.
 * @param {unknown} value
 * @returns {value is string}
 */
export function isIsoDate(value) {
	if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
	const [y, m, d] = value.split('-').map(Number);
	if (y < 2020 || y > 2100) return false;
	return new Date(Date.UTC(y, m - 1, d)).toISOString().slice(0, 10) === value;
}

/**
 * "5 December 2027" for a YYYY-MM-DD date (no time-zone shift: it is a calendar day).
 * @param {string} isoDate
 * @param {string} locale Intl locale
 */
export function formatIsoDate(isoDate, locale) {
	const [y, m, d] = isoDate.split('-').map(Number);
	return formatDate(Date.UTC(y, m - 1, d, 12), { locale, timeZone: 'UTC' });
}

/**
 * Effective status: revoked wins; otherwise expired once the last valid day has passed in `timeZone`.
 * @param {Pick<License, 'status' | 'expires_at'>} license
 * @param {number} now
 * @param {string} timeZone
 * @returns {'active' | 'expired' | 'revoked'}
 */
export function licenseStatus(license, now, timeZone) {
	if (license.status === 'revoked') return 'revoked';
	if (license.expires_at && license.expires_at < todayIn(now, timeZone)) return 'expired';
	return 'active';
}

/**
 * Site limit of a plan id (0 for an id that is no longer in the table).
 * @param {string} plan
 */
export function sitesLimit(plan) {
	return isLicensePlan(plan) ? LICENSE_PLANS[plan].sites : 0;
}

/**
 * @param {string} plan
 */
export function planName(plan) {
	return isLicensePlan(plan) ? LICENSE_PLANS[plan].name : plan;
}

/**
 * @param {import('./db.js').Db} db
 * @param {number} licenseId
 */
export function sitesUsed(db, licenseId) {
	return Number(db.get('SELECT COUNT(*) AS n FROM license_activations WHERE license_id = ? AND deactivated_at IS NULL', licenseId).n);
}

/**
 * The `license` object of the API.
 * @param {import('./db.js').Db} db
 * @param {License} license
 * @param {number} now
 * @param {string} timeZone
 * @returns {LicenseSummary}
 */
export function licenseSummary(db, license, now, timeZone) {
	return {
		plan: license.plan,
		plan_name: planName(license.plan),
		status: licenseStatus(license, now, timeZone),
		expires_at: license.expires_at,
		sites_limit: sitesLimit(license.plan),
		sites_used: sitesUsed(db, license.id),
		licensee: license.customer_name,
		licensee_email: maskEmail(license.customer_email),
	};
}

/**
 * First character of the local part, then *** and the domain: "m***@client.com".
 * Sites show who the licence belongs to without the API handing out the address.
 * @param {string} email
 */
export function maskEmail(email) {
	const at = email.lastIndexOf('@');
	if (at < 1) return email ? `${email.charAt(0)}***` : '';
	return `${email.charAt(0)}***${email.slice(at)}`;
}

/** @param {import('./db.js').Db} db @param {number} id @returns {License | undefined} */
export function getLicense(db, id) {
	return db.get('SELECT * FROM licenses WHERE id = ?', id);
}

/**
 * Look a licence up by the key a site sent. Unknown and malformed keys both give undefined.
 * @param {import('./db.js').Db} db
 * @param {string} key canonical key
 * @returns {License | undefined}
 */
export function findLicenseByKey(db, key) {
	return db.get('SELECT * FROM licenses WHERE key_hash = ?', hashLicenseKey(key));
}

/**
 * @typedef {object} NewLicense
 * @property {string} plan
 * @property {string} customerName
 * @property {string} customerEmail  already normalised
 * @property {string} [note]
 * @property {string} [locale]        language of the emails about this licence
 * @property {string | null} expiresAt  YYYY-MM-DD or null
 * @property {number | null} [createdBy] staff user id, or null when a machine issued it
 */

/**
 * Create a licence and return it with its key. The key exists only in the
 * return value: the database keeps its hash and last four characters. Runs in
 * its own transaction and writes the audit row.
 * @param {import('./db.js').Db} db
 * @param {NewLicense} input
 * @param {{ now: number, actor: string }} by
 * @returns {{ license: License, key: string }}
 */
export function issueLicense(db, input, { now, actor }) {
	if (!isLicensePlan(input.plan)) throw new Error('Invalid licence plan');
	if (input.expiresAt !== null && !isIsoDate(input.expiresAt)) throw new Error('Invalid expiry date');
	const locale = input.locale ?? 'en';
	if (!LOCALES.includes(/** @type {any} */ (locale))) throw new Error('Invalid locale');
	return db.transaction(() => {
		const key = generateLicenseKey();
		const id = db.run(
			`INSERT INTO licenses (key_hash, key_last4, plan, customer_name, customer_email, note, locale, status, expires_at,
			                       created_at, updated_at, created_by)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`,
			hashLicenseKey(key),
			key.slice(-4),
			input.plan,
			input.customerName,
			input.customerEmail,
			input.note ?? '',
			locale,
			input.expiresAt,
			now,
			now,
			input.createdBy ?? null,
		).lastInsertRowid;
		db.audit(now, actor, 'license.create', { license: id, plan: input.plan, customer: input.customerEmail, expires_at: input.expiresAt });
		return { license: /** @type {License} */ (getLicense(db, id)), key };
	});
}

/**
 * Replace the key of a licence. The old key stops working at once; activations stay.
 * @param {import('./db.js').Db} db
 * @param {number} licenseId
 * @param {{ now: number, actor: string }} by
 * @returns {{ license: License, key: string }}
 */
export function regenerateLicenseKey(db, licenseId, { now, actor }) {
	return db.transaction(() => {
		const key = generateLicenseKey();
		const changed = db.run('UPDATE licenses SET key_hash = ?, key_last4 = ?, updated_at = ? WHERE id = ?', hashLicenseKey(key), key.slice(-4), now, licenseId).changes;
		if (changed !== 1) throw new Error('No such licence');
		db.audit(now, actor, 'license.regenerate_key', { license: licenseId });
		return { license: /** @type {License} */ (getLicense(db, licenseId)), key };
	});
}

/**
 * The licence email: plan, site limit, expiry, the key and how to activate it.
 * @param {{ config: import('./config.js').Config, license: License, key: string, replaced?: boolean, download?: string }} input
 *   download: signed link to the current release ('' = none; the button then points at the Pressley site)
 */
export function licenseMail({ config, license, key, replaced = false, download = '' }) {
	const t = translator(license.locale);
	const expiry = license.expires_at ? t('mail.license.expires', { date: formatIsoDate(license.expires_at, t.intl) }) : t('mail.license.no_expiry');
	return renderMail({
		t,
		config,
		subject: replaced ? t('mail.license.subject_new') : t('mail.license.subject'),
		greeting: license.customer_name ? t('mail.hello_name', { name: license.customer_name }) : t('mail.hello'),
		paragraphs: [
			replaced ? t('mail.license.body_new') : t('mail.license.body'),
			t('mail.license.plan', { plan: planName(license.plan), sites: sitesLimit(license.plan) }),
			expiry,
			license.customer_name
				? t('mail.license.licensee_name', { name: license.customer_name, email: license.customer_email })
				: t('mail.license.licensee', { email: license.customer_email }),
		],
		code: key,
		followUp: [t('mail.license.steps')],
		button: { href: download || DOWNLOAD_URL, label: t('mail.license.button') },
		notes: [...(download ? [t('mail.license.download_expiry')] : []), ...(replaced ? [t('mail.license.replaced')] : []), t('mail.license.private')],
	});
}

/**
 * Email the key in the background, with a 7-day download link to the current
 * release when there is one. Failures are logged without the message (it holds the key).
 * @param {{ mailer: import('./mailer.js').Mailer, config: import('./config.js').Config, db: import('./db.js').Db,
 *   now: () => number, log: { error: (m: string) => void } }} app
 * @param {License} license
 * @param {string} key
 * @param {{ replaced?: boolean }} [options]
 * @returns {Promise<void>}
 */
export function sendLicenseEmail(app, license, key, { replaced = false } = {}) {
	const release = currentRelease(app.db);
	const download = release ? downloadUrl(app.config, release.version, app.now(), CUSTOMER_LINK_TTL_S) : '';
	const mail = licenseMail({ config: app.config, license, key, replaced, download });
	return app.mailer.send({ to: license.customer_email, ...mail }).catch((error) => {
		app.log.error(`licence email could not be sent: ${error instanceof Error ? error.message : 'unknown error'}`);
	});
}

/** @returns {string} 32 hex characters */
export function newInstanceId() {
	return randomBytes(16).toString('hex');
}

/**
 * @typedef {{ siteUrl: string, siteName: string, wpVersion: string, pluginVersion: string }} SiteReport
 * @typedef {{ ok: true, summary: LicenseSummary, instanceId: string, created: boolean }
 *   | { ok: false, reason: 'revoked' | 'expired' | 'limit', summary: LicenseSummary }} ActivationResult
 */

/**
 * Activate a licence on a site. The same site address always gets the same
 * active instance back, so re-activating never uses a second seat.
 * @param {import('./db.js').Db} db
 * @param {License} license
 * @param {SiteReport} site
 * @param {number} now
 * @param {string} timeZone
 * @returns {ActivationResult}
 */
export function activateLicense(db, license, site, now, timeZone) {
	return db.transaction(() => {
		const status = licenseStatus(license, now, timeZone);
		if (status !== 'active') return { ok: false, reason: status, summary: licenseSummary(db, license, now, timeZone) };

		/** @type {Activation | undefined} */
		const existing = db.get('SELECT * FROM license_activations WHERE license_id = ? AND site_url = ? AND deactivated_at IS NULL', license.id, site.siteUrl);
		if (existing) {
			db.run(
				'UPDATE license_activations SET site_name = ?, wp_version = ?, plugin_version = ?, last_seen_at = ? WHERE id = ?',
				site.siteName || existing.site_name,
				site.wpVersion || existing.wp_version,
				site.pluginVersion || existing.plugin_version,
				now,
				existing.id,
			);
			return { ok: true, summary: licenseSummary(db, license, now, timeZone), instanceId: existing.instance_id, created: false };
		}

		if (sitesUsed(db, license.id) >= sitesLimit(license.plan)) return { ok: false, reason: 'limit', summary: licenseSummary(db, license, now, timeZone) };

		const instanceId = newInstanceId();
		db.run(
			`INSERT INTO license_activations (license_id, instance_id, site_url, site_name, wp_version, plugin_version, activated_at, last_seen_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
			license.id,
			instanceId,
			site.siteUrl,
			site.siteName,
			site.wpVersion,
			site.pluginVersion,
			now,
			now,
		);
		return { ok: true, summary: licenseSummary(db, license, now, timeZone), instanceId, created: true };
	});
}

/**
 * The active activation `instanceId` of this licence.
 * @param {import('./db.js').Db} db
 * @param {number} licenseId
 * @param {string} instanceId
 * @returns {Activation | undefined}
 */
export function findActivation(db, licenseId, instanceId) {
	return db.get('SELECT * FROM license_activations WHERE license_id = ? AND instance_id = ? AND deactivated_at IS NULL', licenseId, instanceId);
}

/**
 * Free the seat of an activation. Returns false when it was not active.
 * @param {import('./db.js').Db} db
 * @param {number} activationId
 * @param {number} now
 */
export function deactivateActivation(db, activationId, now) {
	return db.run('UPDATE license_activations SET deactivated_at = ? WHERE id = ? AND deactivated_at IS NULL', now, activationId).changes === 1;
}
