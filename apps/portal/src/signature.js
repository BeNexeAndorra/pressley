// Request signing shared with the n8n workflow and the MCP server.
//
//   X-Pressley-Signature: t=<unix seconds>,v1=<hex>
//   v1 = HMAC-SHA256(secret, t + "." + rawBody)
//
// The scheme is a contract with other components: do not change it.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const SIGNATURE_HEADER = 'x-pressley-signature';
export const TOLERANCE_SECONDS = 300;

/**
 * Build the signature header value for a request body.
 * @param {string} secret
 * @param {string | Buffer} body Raw request body, byte for byte as sent.
 * @param {number} [t] Unix time in seconds (defaults to now).
 * @returns {string} `t=<t>,v1=<hex>`
 */
export function sign(secret, body, t = Math.floor(Date.now() / 1000)) {
	const mac = createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
	return `t=${t},v1=${mac}`;
}

/**
 * Verify a signature header.
 * @param {string} secret
 * @param {string | undefined} header Value of X-Pressley-Signature.
 * @param {string | Buffer} body Raw request body.
 * @param {number} [nowSeconds]
 * @returns {{ ok: true } | { ok: false, reason: 'missing' | 'malformed' | 'stale' | 'mismatch' }}
 */
export function verify(secret, header, body, nowSeconds = Math.floor(Date.now() / 1000)) {
	if (!header) return { ok: false, reason: 'missing' };
	const match = /^t=(\d{1,12}),\s?v1=([0-9a-f]{64})$/.exec(header.trim());
	if (!match) return { ok: false, reason: 'malformed' };
	const t = Number(match[1]);
	// Sign over the timestamp exactly as it was sent.
	const expected = createHmac('sha256', secret).update(`${match[1]}.`).update(body).digest();
	const given = Buffer.from(match[2], 'hex');
	// Compare before looking at the timestamp so both failures take the same time.
	const same = given.length === expected.length && timingSafeEqual(given, expected);
	if (!same) return { ok: false, reason: 'mismatch' };
	if (Math.abs(nowSeconds - t) > TOLERANCE_SECONDS) return { ok: false, reason: 'stale' };
	return { ok: true };
}
