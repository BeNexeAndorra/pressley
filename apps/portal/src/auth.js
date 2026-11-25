// Magic-link tokens, sessions and CSRF tokens. Raw tokens and session ids are
// only ever handed to the browser; the database stores their SHA-256 hashes.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const LOGIN_TOKEN_TTL_MS = 15 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
/** A session's expiry slides forward at most once per this interval. */
export const SESSION_REFRESH_MS = 60 * 60_000;

/** @param {string} value */
export function sha256(value) {
	return createHash('sha256').update(value).digest('hex');
}

/** 32 random bytes, URL-safe. */
export function randomToken() {
	return randomBytes(32).toString('base64url');
}

/**
 * Constant-time string comparison.
 * @param {string} a
 * @param {string} b
 */
export function safeEqual(a, b) {
	const left = createHash('sha256').update(a).digest();
	const right = createHash('sha256').update(b).digest();
	return timingSafeEqual(left, right);
}

/**
 * Normalise an email address, or return null when it is not plausible.
 * @param {unknown} value
 * @returns {string | null}
 */
export function normaliseEmail(value) {
	const email = String(value ?? '').trim().toLowerCase();
	if (email.length > 254 || !/^[^\s@<>"',;:\\]+@[^\s@<>"',;:\\]+\.[^\s@<>"',;:\\.]{2,}$/.test(email)) return null;
	return email;
}

// ---------------------------------------------------------------------------
// Magic links

/**
 * Create a single-use sign-in token for a user. Returns the raw token; only
 * its hash is stored.
 * @param {import('./db.js').Db} db
 * @param {number} userId
 * @param {number} now
 * @returns {string}
 */
export function createLoginToken(db, userId, now) {
	const token = randomToken();
	db.run(
		'INSERT INTO login_tokens (token_hash, user_id, expires_at, used_at, created_at) VALUES (?, ?, ?, NULL, ?)',
		sha256(token),
		userId,
		now + LOGIN_TOKEN_TTL_MS,
		now,
	);
	return token;
}

/**
 * Whether a token could still be used (no side effects).
 * @param {import('./db.js').Db} db
 * @param {string} token
 * @param {number} now
 */
export function isLoginTokenValid(db, token, now) {
	if (typeof token !== 'string' || token.length < 20 || token.length > 128) return false;
	const row = db.get('SELECT 1 AS ok FROM login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?', sha256(token), now);
	return Boolean(row);
}

/**
 * Consume a token. The UPDATE is the single-use guarantee: only one caller can
 * flip used_at from NULL.
 * @param {import('./db.js').Db} db
 * @param {string} token
 * @param {number} now
 * @returns {number | null} the user id, or null when the token is unknown, used or expired
 */
export function consumeLoginToken(db, token, now) {
	if (typeof token !== 'string' || token.length < 20 || token.length > 128) return null;
	const hash = sha256(token);
	const result = db.run('UPDATE login_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?', now, hash, now);
	if (result.changes !== 1) return null;
	const row = db.get('SELECT user_id FROM login_tokens WHERE token_hash = ?', hash);
	return row ? Number(row.user_id) : null;
}

// ---------------------------------------------------------------------------
// Sessions

/**
 * @typedef {object} Session
 * @property {string} idHash
 * @property {number} userId
 * @property {string} csrfSecret
 * @property {number} expiresAt
 * @property {boolean} refreshed  true when the expiry slid forward on this request
 */

/**
 * @param {import('./db.js').Db} db
 * @param {number} userId
 * @param {number} now
 * @returns {{ id: string, session: Session }} `id` is the raw cookie value
 */
export function createSession(db, userId, now) {
	const id = randomToken();
	const csrfSecret = randomToken();
	const expiresAt = now + SESSION_TTL_MS;
	db.run(
		'INSERT INTO sessions (id_hash, user_id, csrf_secret, expires_at, last_seen, created_at) VALUES (?, ?, ?, ?, ?, ?)',
		sha256(id),
		userId,
		csrfSecret,
		expiresAt,
		now,
		now,
	);
	return { id, session: { idHash: sha256(id), userId, csrfSecret, expiresAt, refreshed: false } };
}

/**
 * Look up a session by its raw cookie value and slide its expiry.
 * @param {import('./db.js').Db} db
 * @param {string | undefined} id
 * @param {number} now
 * @returns {Session | null}
 */
export function loadSession(db, id, now) {
	if (!id || id.length < 20 || id.length > 128) return null;
	const idHash = sha256(id);
	const row = db.get('SELECT user_id, csrf_secret, expires_at, last_seen FROM sessions WHERE id_hash = ?', idHash);
	if (!row) return null;
	if (Number(row.expires_at) <= now) {
		db.run('DELETE FROM sessions WHERE id_hash = ?', idHash);
		return null;
	}
	let expiresAt = Number(row.expires_at);
	let refreshed = false;
	if (now - Number(row.last_seen) >= SESSION_REFRESH_MS) {
		expiresAt = now + SESSION_TTL_MS;
		db.run('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE id_hash = ?', now, expiresAt, idHash);
		refreshed = true;
	}
	return { idHash, userId: Number(row.user_id), csrfSecret: String(row.csrf_secret), expiresAt, refreshed };
}

/**
 * @param {import('./db.js').Db} db
 * @param {string} idHash
 */
export function destroySession(db, idHash) {
	db.run('DELETE FROM sessions WHERE id_hash = ?', idHash);
}

/**
 * Remove expired sessions and old login tokens.
 * @param {import('./db.js').Db} db
 * @param {number} now
 */
export function purgeExpired(db, now) {
	db.run('DELETE FROM sessions WHERE expires_at <= ?', now);
	// Keep used/expired tokens for a day so a reused link can be told apart in support.
	db.run('DELETE FROM login_tokens WHERE expires_at <= ?', now - 24 * 60 * 60_000);
}

// ---------------------------------------------------------------------------
// CSRF

/**
 * The CSRF token bound to a secret: the session's csrf_secret for signed-in
 * users, the pre-session cookie for anonymous forms (login, language).
 * @param {string} secret
 * @returns {string}
 */
export function csrfTokenFor(secret) {
	return createHmac('sha256', secret).update('pressley-portal-csrf-v1').digest('base64url');
}

/**
 * @param {string | undefined | null} secret
 * @param {unknown} token
 * @returns {boolean}
 */
export function csrfTokenMatches(secret, token) {
	if (!secret || typeof token !== 'string' || token.length === 0 || token.length > 128) return false;
	return safeEqual(csrfTokenFor(secret), token);
}

// ---------------------------------------------------------------------------
// Redirect targets

/**
 * Accept only same-site relative paths for post-login redirects.
 * @param {unknown} next
 * @returns {string} a path beginning with a single "/" ("/" when unsafe)
 */
export function safeNext(next) {
	if (typeof next !== 'string' || next.length === 0 || next.length > 512) return '/';
	// Must be an absolute path, and never "//host" or "/\host" (protocol-relative).
	if (next[0] !== '/' || next[1] === '/' || next[1] === '\\') return '/';
	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001f\u007f\\]/.test(next)) return '/';
	try {
		const base = 'http://portal.invalid';
		const url = new URL(next, base);
		if (url.origin !== base) return '/';
		const path = url.pathname + url.search;
		return path.startsWith('//') ? '/' : path;
	} catch {
		return '/';
	}
}
