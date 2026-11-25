// Machine API: signed JSON, no cookies. Errors are always
// { "error": { "code", "message" } }.
import { CHANNELS, isUniqueViolation } from '../db.js';
import { readBody } from '../http.js';
import { SIGNATURE_HEADER, verify } from '../signature.js';
import { getSiteByKey, insertRequest } from '../store.js';

/** @typedef {import('../app.js').Context} Context */

const BODY_LIMIT = 64 * 1024;
const INTAKE_CHANNELS = ['email', 'whatsapp', 'form'];
const MAX_INTAKE_TEXT = 20_000;

const SIGNATURE_ERRORS = /** @type {const} */ ({
	missing: ['signature_missing', 'The X-Pressley-Signature header is required.'],
	malformed: ['signature_malformed', 'X-Pressley-Signature must look like t=<unix seconds>,v1=<hex hmac>.'],
	mismatch: ['signature_invalid', 'The signature does not match the request body.'],
	stale: ['signature_expired', 'The signature timestamp is more than 300 seconds from the server time.'],
});

/**
 * Read, authenticate and parse a signed JSON body. Sends the error response
 * itself and returns null when the request is not acceptable.
 * @param {Context} ctx
 * @param {string} secret
 * @returns {Promise<Record<string, any> | null>}
 */
async function signedJson(ctx, secret) {
	if (!secret) {
		ctx.apiError(503, 'not_configured', 'This endpoint has no signing secret configured.');
		return null;
	}
	const raw = await readBody(ctx.req, BODY_LIMIT);

	const header = ctx.req.headers[SIGNATURE_HEADER];
	const result = verify(secret, Array.isArray(header) ? header[0] : header, raw, Math.floor(ctx.now / 1000));
	if (!result.ok) {
		const [code, message] = SIGNATURE_ERRORS[result.reason];
		ctx.apiError(401, code, message);
		return null;
	}

	try {
		const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw));
		if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('not an object');
		return payload;
	} catch {
		ctx.apiError(400, 'invalid_json', 'The body must be a JSON object encoded as UTF-8.');
		return null;
	}
}

/**
 * @param {Context} ctx
 * @param {string} field
 * @param {string} problem
 */
function invalid(ctx, field, problem) {
	ctx.apiError(422, 'validation_failed', `${field} ${problem}`);
	return null;
}

/**
 * Optional descriptive text: must be a string when present, cut to `max`.
 * @param {unknown} value
 * @param {number} max
 * @returns {string | undefined | null} undefined = absent, null = wrong type
 */
function optionalText(value, max) {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== 'string') return null;
	return value.trim().slice(0, max);
}

/** @type {import('../app.js').Route[]} */
export const apiRoutes = [
	{
		method: 'GET',
		path: '/healthz',
		kind: 'api',
		handler(ctx) {
			ctx.json(200, { ok: true });
		},
	},
	{
		method: 'POST',
		path: '/api/v1/intake',
		kind: 'api',
		async handler(ctx) {
			const body = await signedJson(ctx, ctx.config.intakeSecret);
			if (!body) return;

			if (typeof body.site !== 'string' || !body.site) return void invalid(ctx, 'site', 'is required.');
			if (!INTAKE_CHANNELS.includes(body.channel)) return void invalid(ctx, 'channel', `must be one of ${INTAKE_CHANNELS.join(', ')}.`);
			if (typeof body.text !== 'string' || !body.text.trim()) return void invalid(ctx, 'text', 'is required.');
			const text = body.text.replace(/\r\n/g, '\n').trim();
			if (text.length > MAX_INTAKE_TEXT) return void invalid(ctx, 'text', `must be at most ${MAX_INTAKE_TEXT} characters.`);
			const from = optionalText(body.from, 200);
			if (from === null) return void invalid(ctx, 'from', 'must be a string.');
			let externalId = null;
			if (body.external_id !== undefined && body.external_id !== null) {
				if (typeof body.external_id !== 'string' || !body.external_id || body.external_id.length > 200) {
					return void invalid(ctx, 'external_id', 'must be a non-empty string of at most 200 characters.');
				}
				externalId = body.external_id;
			}

			const site = getSiteByKey(ctx.db, body.site);
			if (!site) return ctx.apiError(404, 'unknown_site', 'No site has that key.');

			const existing = () => ctx.db.get('SELECT id, status FROM requests WHERE site_id = ? AND external_id = ?', site.id, externalId);
			if (externalId !== null) {
				const row = existing();
				if (row) return ctx.json(200, { id: Number(row.id), status: row.status, duplicate: true });
			}
			try {
				const id = insertRequest(ctx.db, { siteId: site.id, text, channel: body.channel, requestedBy: from ?? '', externalId }, ctx.now);
				ctx.json(201, { id, status: 'received' });
			} catch (error) {
				// Two deliveries of the same message raced: the unique index decided.
				const row = externalId !== null && isUniqueViolation(error) ? existing() : undefined;
				if (!row) throw error;
				ctx.json(200, { id: Number(row.id), status: row.status, duplicate: true });
			}
		},
	},
	{
		method: 'POST',
		path: '/api/v1/events',
		kind: 'api',
		async handler(ctx) {
			const body = await signedJson(ctx, ctx.config.eventsSecret);
			if (!body) return;

			if (body.type !== 'change.applied' && body.type !== 'change.undone') {
				return void invalid(ctx, 'type', 'must be change.applied or change.undone.');
			}
			if (typeof body.site !== 'string' || !body.site) return void invalid(ctx, 'site', 'is required.');
			const change = body.change;
			if (change === null || typeof change !== 'object' || Array.isArray(change)) return void invalid(ctx, 'change', 'must be an object.');
			if (typeof change.id !== 'string' || !change.id || change.id.length > 200) {
				return void invalid(ctx, 'change.id', 'must be a non-empty string of at most 200 characters.');
			}

			/** @type {Record<string, string | undefined>} */
			const text = {};
			for (const [field, max] of /** @type {const} */ ([
				['tool', 100],
				['area', 100],
				['summary', 500],
				['object_title', 300],
				['client', 100],
				['requested_by', 200],
			])) {
				const value = optionalText(change[field], max);
				if (value === null) return void invalid(ctx, `change.${field}`, 'must be a string.');
				text[field] = value;
			}
			if (change.channel !== undefined && !CHANNELS.includes(change.channel)) {
				return void invalid(ctx, 'change.channel', `must be one of ${CHANNELS.join(', ')}.`);
			}
			let at;
			if (change.at !== undefined) {
				at = typeof change.at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(change.at) ? Date.parse(change.at) : NaN;
				if (!Number.isFinite(at)) return void invalid(ctx, 'change.at', 'must be an ISO 8601 date and time.');
			}
			let requestId;
			if (change.request_id !== undefined && change.request_id !== null) {
				requestId = typeof change.request_id === 'string' && /^\d{1,15}$/.test(change.request_id) ? Number(change.request_id) : change.request_id;
				if (!Number.isInteger(requestId) || requestId < 1) return void invalid(ctx, 'change.request_id', 'must be a portal request id.');
			}

			const site = getSiteByKey(ctx.db, body.site);
			if (!site) return ctx.apiError(404, 'unknown_site', 'No site has that key.');

			const status = body.type === 'change.applied' ? 'applied' : 'undone';
			/** @type {string[]} */
			const warnings = [];
			// A change can only be linked to a request of the same site.
			let linkedRequest;
			if (requestId !== undefined) {
				linkedRequest = ctx.db.get('SELECT id FROM requests WHERE id = ? AND site_id = ?', requestId, site.id) ? requestId : null;
				if (linkedRequest === null) warnings.push('change.request_id does not belong to this site; the change was stored without a request.');
			}

			const outcome = ctx.db.transaction(() => {
				const row = ctx.db.get('SELECT * FROM changes WHERE site_id = ? AND external_change_id = ?', site.id, change.id);
				if (!row) {
					if (change.channel === undefined) return { error: 'change.channel is required the first time a change is reported.' };
					ctx.db.run(
						`INSERT INTO changes (site_id, external_change_id, request_id, tool, area, summary, object_title, client,
						                      channel, requested_by, status, at)
						 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
						site.id,
						change.id,
						linkedRequest ?? null,
						text.tool ?? '',
						text.area ?? '',
						text.summary ?? '',
						text.object_title ?? '',
						text.client ?? '',
						change.channel,
						text.requested_by ?? '',
						status,
						at ?? ctx.now,
					);
					return { created: true, requestId: linkedRequest ?? null };
				}
				// Known change: the event type sets the status; fields that were sent replace the stored ones.
				const nextRequest = linkedRequest === undefined ? row.request_id : linkedRequest;
				ctx.db.run(
					`UPDATE changes SET request_id = ?, tool = ?, area = ?, summary = ?, object_title = ?, client = ?,
					                    channel = ?, requested_by = ?, status = ?, at = ?
					  WHERE id = ?`,
					nextRequest,
					text.tool ?? row.tool,
					text.area ?? row.area,
					text.summary ?? row.summary,
					text.object_title ?? row.object_title,
					text.client ?? row.client,
					change.channel ?? row.channel,
					text.requested_by ?? row.requested_by,
					status,
					// "undone" keeps the time the change was made: that is the month it belongs to.
					status === 'applied' && at !== undefined ? at : row.at,
					row.id,
				);
				return { created: false, requestId: nextRequest === null ? null : Number(nextRequest) };
			});

			if ('error' in outcome) return void invalid(ctx, 'change.channel', 'is required the first time a change is reported.');
			ctx.json(outcome.created ? 201 : 200, {
				id: change.id,
				status,
				request_id: outcome.requestId,
				...(warnings.length ? { warnings } : {}),
			});
		},
	},
];
