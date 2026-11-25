// Small HTTP helpers: bounded body reading, cookies, client address and the
// response headers every reply carries.

export class HttpError extends Error {
	/**
	 * @param {number} status
	 * @param {string} code Machine-readable code (also the i18n key suffix for HTML error pages).
	 * @param {string} [message]
	 */
	constructor(status, code, message = code) {
		super(message);
		this.name = 'HttpError';
		this.status = status;
		this.code = code;
	}
}

/**
 * Read a request body with a hard size limit.
 *
 * When the limit is exceeded the rest of the upload is discarded (up to
 * `drainBytes`) so the client can still receive the 413 reply; beyond that the
 * connection is destroyed.
 *
 * @param {import('node:http').IncomingMessage} req
 * @param {number} limit Maximum body size in bytes.
 * @param {number} [drainBytes] How much of an oversized body to discard before giving up.
 * @returns {Promise<Buffer>}
 */
export function readBody(req, limit, drainBytes = limit * 2) {
	return new Promise((resolve, reject) => {
		const declared = Number(req.headers['content-length']);
		let tooLarge = Number.isFinite(declared) && declared > limit;
		if (tooLarge && declared > limit + drainBytes) {
			// Far too large to be worth reading: answer and drop the connection.
			req.once('error', () => {});
			reject(Object.assign(new HttpError(413, 'too_large'), { closeConnection: true }));
			return;
		}

		/** @type {Buffer[]} */
		const chunks = [];
		let received = 0;
		req.on('data', (chunk) => {
			received += chunk.length;
			if (!tooLarge && received > limit) {
				tooLarge = true;
				chunks.length = 0;
			}
			if (tooLarge) {
				if (received > limit + drainBytes) {
					req.destroy();
					reject(Object.assign(new HttpError(413, 'too_large'), { closeConnection: true }));
				}
				return;
			}
			chunks.push(chunk);
		});
		req.once('end', () => {
			if (tooLarge) reject(new HttpError(413, 'too_large'));
			else resolve(Buffer.concat(chunks));
		});
		req.once('close', () => {
			if (!req.complete) reject(new HttpError(400, 'aborted'));
		});
		req.once('error', () => reject(new HttpError(400, 'aborted')));
	});
}

/**
 * Parse a Cookie header into a map (first value wins).
 * @param {string | undefined} header
 * @returns {Map<string, string>}
 */
export function parseCookies(header) {
	const cookies = new Map();
	if (!header) return cookies;
	for (const pair of header.split(';')) {
		const eq = pair.indexOf('=');
		if (eq === -1) continue;
		const name = pair.slice(0, eq).trim();
		let value = pair.slice(eq + 1).trim();
		if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1);
		if (name && !cookies.has(name)) cookies.set(name, value);
	}
	return cookies;
}

/**
 * Build a Set-Cookie header value. Values written by the portal are base64url
 * tokens or locale codes, so no encoding is needed; anything else is refused.
 * @param {string} name
 * @param {string} value
 * @param {{ maxAge?: number, secure: boolean, httpOnly?: boolean }} options maxAge in seconds; 0 deletes
 * @returns {string}
 */
export function serializeCookie(name, value, { maxAge, secure, httpOnly = true }) {
	if (!/^[A-Za-z0-9_-]*$/.test(value)) throw new Error('Cookie value has unexpected characters');
	const parts = [`${name}=${value}`, 'Path=/', 'SameSite=Lax'];
	if (httpOnly) parts.push('HttpOnly');
	if (secure) parts.push('Secure');
	if (maxAge !== undefined) parts.push(`Max-Age=${Math.floor(maxAge)}`);
	return parts.join('; ');
}

/**
 * The client address. X-Forwarded-For is honoured only when TRUST_PROXY=1, and
 * then only its last entry: the one appended by our own reverse proxy.
 * @param {import('node:http').IncomingMessage} req
 * @param {boolean} trustProxy
 * @returns {string}
 */
export function clientIp(req, trustProxy) {
	if (trustProxy) {
		const header = req.headers['x-forwarded-for'];
		const value = Array.isArray(header) ? header.join(',') : header;
		const last = value?.split(',').pop()?.trim();
		if (last && /^[0-9a-fA-F:.]{2,45}$/.test(last)) return last;
	}
	return req.socket.remoteAddress ?? 'unknown';
}

export const CONTENT_SECURITY_POLICY = [
	"default-src 'none'",
	"style-src 'self'",
	"img-src 'self'",
	"font-src 'self'",
	"script-src 'self'",
	"form-action 'self'",
	"frame-ancestors 'none'",
	"base-uri 'none'",
].join('; ');

/**
 * Headers sent with every response.
 * @param {{ secure: boolean }} config
 * @returns {Record<string, string>}
 */
export function securityHeaders(config) {
	/** @type {Record<string, string>} */
	const headers = {
		'Content-Security-Policy': CONTENT_SECURITY_POLICY,
		'X-Content-Type-Options': 'nosniff',
		'Referrer-Policy': 'same-origin',
		'X-Frame-Options': 'DENY',
		'Cross-Origin-Opener-Policy': 'same-origin',
		'Cross-Origin-Resource-Policy': 'same-origin',
		'Permissions-Policy': 'camera=(), geolocation=(), microphone=(), payment=()',
	};
	if (config.secure) headers['Strict-Transport-Security'] = 'max-age=31536000';
	return headers;
}

/**
 * Content-Disposition for a download, with an ASCII fallback and the UTF-8 name.
 * @param {string} filename
 * @returns {string}
 */
export function attachmentDisposition(filename) {
	const ascii = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
	const encoded = encodeURIComponent(filename).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
	return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/**
 * Pick the best supported locale from an Accept-Language header.
 * @param {string | undefined} header
 * @param {readonly string[]} supported
 * @returns {string | null}
 */
export function pickLocale(header, supported) {
	if (!header) return null;
	const wanted = header
		.split(',')
		.slice(0, 20)
		.map((item) => {
			const [tag, ...params] = item.trim().split(';');
			const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)).find(Boolean);
			return { tag: tag.trim().toLowerCase(), q: q ? Number(q[1]) : 1 };
		})
		.filter((item) => item.tag && Number.isFinite(item.q) && item.q > 0)
		.sort((a, b) => b.q - a.q);
	for (const { tag } of wanted) {
		const primary = tag.split('-')[0];
		if (supported.includes(primary)) return primary;
	}
	return null;
}
