// The HTTP application: routing, the per-request context and the checks that
// apply to every route (method allow-list, session, authorisation gate, body
// limits, CSRF, rate limits, response headers). Route modules only contain
// the page logic.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { SESSION_TTL_MS, csrfTokenFor, csrfTokenMatches, loadSession, purgeExpired, randomToken } from './auth.js';
import { LOCALES } from './config.js';
import { HttpError, clientIp, parseCookies, pickLocale, readBody, securityHeaders, serializeCookie } from './http.js';
import { isLocale, translator } from './i18n/index.js';
import { MultipartError, boundaryFrom, parseMultipart } from './multipart.js';
import { DEFAULT_LIMITS, RateLimiter } from './ratelimit.js';
import { apiRoutes } from './routes/api.js';
import { authRoutes } from './routes/auth.js';
import { clientRoutes } from './routes/client.js';
import { licenseApiRoutes, licenseStaffRoutes } from './routes/licenses.js';
import { orderRoutes, orderStaffRoutes } from './routes/orders.js';
import { releaseApiRoutes, releaseStaffRoutes } from './routes/releases.js';
import { staffRoutes } from './routes/staff.js';
import { getUser, linkedSites } from './store.js';
import { MAX_FILES, MAX_FILE_BYTES } from './uploads.js';
import { errorPage } from './views/pages.js';

const PUBLIC_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

export const FORM_BODY_LIMIT = 64 * 1024;
export const API_BODY_LIMIT = 64 * 1024;
/** Whole multipart body: the files plus room for the text and the part headers. */
export const UPLOAD_BODY_LIMIT = MAX_FILES * MAX_FILE_BYTES + 256 * 1024;

const MIME_TYPES = /** @type {Record<string, string>} */ ({
	css: 'text/css; charset=utf-8',
	js: 'text/javascript; charset=utf-8',
	svg: 'image/svg+xml',
	woff2: 'font/woff2',
	txt: 'text/plain; charset=utf-8',
});

/**
 * @typedef {object} Route
 * @property {'GET' | 'POST'} method
 * @property {string | RegExp} path   exact path, or a RegExp whose groups become ctx.params
 * @property {'html' | 'api'} [kind]  html (default): cookies, sessions, CSRF. api: signed JSON, no cookies.
 * @property {'none' | 'user' | 'staff'} [auth]   html routes only (default 'none')
 * @property {'form' | 'multipart'} [body]         html POST routes must declare how the body is read
 * @property {{ rule: keyof typeof DEFAULT_LIMITS, by: 'ip' | 'user' }} [rate]
 * @property {'intakeSecret' | 'eventsSecret'} [secret]  api routes: which config secret signs the request
 * @property {(ctx: Context, payload?: any) => void | Promise<void>} handler
 */

/**
 * @typedef {object} AppDeps
 * @property {import('./config.js').Config} config
 * @property {import('./db.js').Db} db
 * @property {import('./mailer.js').Mailer} mailer
 * @property {() => number} [now]
 * @property {{ info: (message: string) => void, error: (message: string) => void }} [log]
 * @property {Partial<typeof DEFAULT_LIMITS>} [limits]
 */

/** Everything a route handler needs for one request. */
export class Context {
	/**
	 * @param {App} app
	 * @param {import('node:http').IncomingMessage} req
	 * @param {import('node:http').ServerResponse} res
	 * @param {URL} url
	 */
	constructor(app, req, res, url) {
		this.app = app;
		this.config = app.config;
		this.db = app.db;
		this.req = req;
		this.res = res;
		this.url = url;
		this.method = req.method === 'HEAD' ? 'GET' : (req.method ?? 'GET');
		this.now = app.now();
		this.ip = clientIp(req, app.config.trustProxy);
		this.cookies = parseCookies(req.headers.cookie);
		/** @type {import('./auth.js').Session | null} */
		this.session = null;
		/** @type {import('./store.js').User | null} */
		this.user = null;
		this.locale = app.config.defaultLocale;
		this.t = translator(this.locale);
		/** @type {string[]} */
		this.params = [];
		/** @type {Map<string, string>} */
		this.form = new Map();
		/** @type {import('./multipart.js').UploadedFile[]} */
		this.files = [];
		/** @type {string[]} */
		this.setCookies = [];
		/** @type {string | null} */
		this.preCsrfSecret = null;
		/** True once the session and locale have been resolved. */
		this.prepared = false;
	}

	/** @param {string} locale */
	setLocale(locale) {
		this.locale = locale;
		this.t = translator(locale);
	}

	/** The secret CSRF tokens are bound to: the session's, or the pre-session cookie for anonymous forms. */
	csrfSecret() {
		if (this.session) return this.session.csrfSecret;
		if (this.preCsrfSecret) return this.preCsrfSecret;
		const existing = this.cookies.get(this.app.cookieNames.csrf);
		if (existing && /^[A-Za-z0-9_-]{20,128}$/.test(existing)) {
			this.preCsrfSecret = existing;
		} else {
			this.preCsrfSecret = randomToken();
			this.setCookies.push(serializeCookie(this.app.cookieNames.csrf, this.preCsrfSecret, { secure: this.config.secure }));
		}
		return this.preCsrfSecret;
	}

	/**
	 * Context handed to views.
	 * @returns {import('./views/layout.js').ViewContext}
	 */
	view() {
		return {
			t: this.t,
			locale: this.locale,
			config: this.config,
			csrf: csrfTokenFor(this.csrfSecret()),
			user: this.user,
			path: this.url.pathname + this.url.search,
			now: this.now,
			asset: this.app.asset,
		};
	}

	/**
	 * @param {number} status
	 * @param {Record<string, string | string[]>} headers
	 * @param {string | Buffer} [body]
	 */
	send(status, headers, body = '') {
		if (this.res.headersSent) return;
		const all = { ...securityHeaders(this.config), 'Cache-Control': 'no-store', ...headers };
		if (this.setCookies.length) all['Set-Cookie'] = this.setCookies;
		const payload = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
		all['Content-Length'] = String(payload.length);
		this.res.writeHead(status, all);
		this.res.end(this.req.method === 'HEAD' ? undefined : payload);
	}

	/**
	 * @param {number} status
	 * @param {import('./html.js').SafeHtml} page
	 * @param {Record<string, string>} [headers]
	 */
	html(status, page, headers = {}) {
		this.send(status, { 'Content-Type': 'text/html; charset=utf-8', ...headers }, page.toString());
	}

	/**
	 * Redirect to a path on this site. 303 after a POST, 302 otherwise.
	 * @param {string} path Must be a local path (callers pass constants or safeNext output).
	 */
	redirect(path) {
		if (!path.startsWith('/') || path.startsWith('//')) throw new Error('Refusing to redirect off-site');
		this.send(this.req.method === 'POST' ? 303 : 302, { Location: path });
	}

	/**
	 * @param {number} status
	 * @param {unknown} body
	 * @param {Record<string, string>} [headers]
	 */
	json(status, body, headers = {}) {
		this.send(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers }, JSON.stringify(body));
	}

	/**
	 * @param {number} status
	 * @param {string} code
	 * @param {string} message
	 * @param {Record<string, string>} [headers]
	 */
	apiError(status, code, message, headers = {}) {
		this.json(status, { error: { code, message } }, headers);
	}
}

export class App {
	/** @param {AppDeps} deps */
	constructor({ config, db, mailer, now = Date.now, log = console, limits = {} }) {
		this.config = config;
		this.db = db;
		this.mailer = mailer;
		this.now = now;
		this.log = log;
		this.limits = { ...DEFAULT_LIMITS, ...limits };
		this.limiter = new RateLimiter();
		this.cookieNames = {
			// __Host- pins the cookie to this exact host over https (no Domain, Path=/).
			session: config.secure ? '__Host-pressley_sid' : 'pressley_sid',
			csrf: config.secure ? '__Host-pressley_csrf' : 'pressley_csrf',
			locale: 'pressley_lang',
		};

		/** @type {Map<string, { body: Buffer, type: string, version: string }>} */
		this.assets = new Map();
		this.loadAssets(PUBLIC_DIR, '');
		/** @type {(name: string) => string} */
		this.asset = (name) => {
			const entry = this.assets.get(name);
			return entry ? `/static/${name}?v=${entry.version}` : `/static/${name}`;
		};

		/** @type {Route[]} */
		this.routes = [...authRoutes, ...orderRoutes, ...clientRoutes, ...staffRoutes, ...licenseStaffRoutes, ...orderStaffRoutes, ...releaseStaffRoutes, ...apiRoutes, ...licenseApiRoutes, ...releaseApiRoutes];

		this.handler = this.handler.bind(this);
		purgeExpired(db, now());
		this.purgeTimer = setInterval(() => {
			try {
				purgeExpired(this.db, this.now());
			} catch (error) {
				this.log.error(`purge failed: ${error instanceof Error ? error.message : 'unknown error'}`);
			}
		}, 60 * 60_000);
		this.purgeTimer.unref();
	}

	/**
	 * Static files are read once at start; requests can only reach these names.
	 * @param {string} dir
	 * @param {string} prefix
	 */
	loadAssets(dir, prefix) {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.isDirectory()) {
				this.loadAssets(join(dir, entry.name), `${prefix}${entry.name}/`);
				continue;
			}
			const type = MIME_TYPES[entry.name.split('.').pop() ?? ''];
			if (!type) continue;
			const body = readFileSync(join(dir, entry.name));
			this.assets.set(`${prefix}${entry.name}`, {
				body,
				type,
				version: createHash('sha256').update(body).digest('hex').slice(0, 12),
			});
		}
	}

	close() {
		clearInterval(this.purgeTimer);
	}

	/**
	 * Rate-limit helper for handlers.
	 * @param {keyof typeof DEFAULT_LIMITS} rule
	 * @param {string} key
	 */
	hit(rule, key) {
		return this.limiter.hit(`${rule}:${key}`, this.limits[rule], this.now());
	}

	/**
	 * Node request listener.
	 * @param {import('node:http').IncomingMessage} req
	 * @param {import('node:http').ServerResponse} res
	 */
	async handler(req, res) {
		const started = Date.now();
		let path = '(invalid)';
		res.once('finish', () => {
			// Path only: query strings can carry sign-in tokens.
			this.log.info(`${req.method} ${path} ${res.statusCode} ${Date.now() - started}ms`);
		});

		/** @type {Context | undefined} */
		let ctx;
		let isApi = false;
		try {
			const rawUrl = req.url ?? '/';
			if (!rawUrl.startsWith('/') || rawUrl.startsWith('//') || rawUrl.length > 2048) {
				res.writeHead(400, { ...securityHeaders(this.config), 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' });
				res.end('Bad request');
				return;
			}
			const url = new URL(rawUrl, 'http://portal.invalid');
			path = url.pathname;
			ctx = new Context(this, req, res, url);
			isApi = path.startsWith('/api/') || path.startsWith('/download/') || path === '/healthz';

			if (path.startsWith('/static/')) return this.serveStatic(ctx);
			if (path === '/robots.txt') {
				return this.allow(ctx, ['GET']) && ctx.send(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=86400' }, 'User-agent: *\nDisallow: /\n');
			}

			const matches = [];
			for (const route of this.routes) {
				const params = typeof route.path === 'string' ? (route.path === path ? [] : null) : route.path.exec(path)?.slice(1) ?? null;
				if (params) matches.push({ route, params });
			}
			if (!matches.length) throw new HttpError(404, 'not_found');
			const match = matches.find((m) => m.route.method === ctx?.method);
			if (!match) {
				const allowed = [...new Set(matches.flatMap((m) => (m.route.method === 'GET' ? ['GET', 'HEAD'] : [m.route.method])))];
				ctx.res.setHeader('Allow', allowed.join(', '));
				throw new HttpError(405, 'method_not_allowed');
			}
			ctx.params = match.params;

			if ((match.route.kind ?? 'html') === 'api') await this.runApi(ctx, match.route);
			else await this.runHtml(ctx, match.route);
		} catch (error) {
			this.fail(ctx, req, res, error, isApi);
		}
	}

	/**
	 * @param {Context} ctx
	 * @param {string[]} methods
	 */
	allow(ctx, methods) {
		if (methods.includes(ctx.method)) return true;
		ctx.res.setHeader('Allow', methods.flatMap((m) => (m === 'GET' ? ['GET', 'HEAD'] : [m])).join(', '));
		throw new HttpError(405, 'method_not_allowed');
	}

	/** @param {Context} ctx */
	serveStatic(ctx) {
		this.allow(ctx, ['GET']);
		const entry = this.assets.get(ctx.url.pathname.slice('/static/'.length));
		if (!entry) throw new HttpError(404, 'not_found');
		const etag = `"${entry.version}"`;
		const versioned = ctx.url.searchParams.get('v') === entry.version;
		const headers = {
			'Content-Type': entry.type,
			'Cache-Control': versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=3600',
			ETag: etag,
		};
		if (ctx.req.headers['if-none-match'] === etag) return ctx.send(304, headers);
		return ctx.send(200, headers, entry.body);
	}

	/**
	 * Signed JSON endpoints. No cookies are read or written.
	 * @param {Context} ctx
	 * @param {Route} route
	 */
	async runApi(ctx, route) {
		// The health check is exempt: monitors must never be told 429.
		const limited = route.path === '/healthz' ? { ok: true, retryAfter: 0 } : this.hit('apiPerIp', ctx.ip);
		if (!limited.ok) {
			return ctx.apiError(429, 'rate_limited', 'Too many requests. Try again later.', { 'Retry-After': String(limited.retryAfter) });
		}
		await route.handler(ctx);
	}

	/**
	 * Browser routes.
	 * @param {Context} ctx
	 * @param {Route} route
	 */
	async runHtml(ctx, route) {
		const { req } = ctx;
		const isPost = ctx.method === 'POST';

		// Browsers label cross-site requests; refuse state changes that come from elsewhere.
		if (isPost) {
			const site = req.headers['sec-fetch-site'];
			if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'csrf');
		}

		this.loadUser(ctx);
		this.resolveLocale(ctx);
		ctx.prepared = true;

		const auth = route.auth ?? 'none';
		if (auth !== 'none' && !ctx.user) {
			const next = ctx.method === 'GET' ? ctx.url.pathname + ctx.url.search : '/';
			return ctx.redirect(next === '/' ? '/login' : `/login?next=${encodeURIComponent(next)}`);
		}
		// The staff area does not announce itself to clients.
		if (auth === 'staff' && ctx.user?.role !== 'staff') throw new HttpError(404, 'not_found');

		if (route.rate) {
			const key = route.rate.by === 'user' && ctx.user ? `u${ctx.user.id}` : ctx.ip;
			if (!this.hit(route.rate.rule, key).ok) throw new HttpError(429, 'rate_limited');
		}

		if (isPost) {
			if (route.body === 'multipart') {
				const boundary = boundaryFrom(req.headers['content-type']);
				if (!boundary) throw new HttpError(400, 'bad_request');
				const body = await readBody(req, UPLOAD_BODY_LIMIT, UPLOAD_BODY_LIMIT);
				try {
					const parsed = parseMultipart(body, boundary);
					ctx.form = parsed.fields;
					ctx.files = parsed.files;
				} catch (error) {
					if (error instanceof MultipartError) throw new HttpError(400, 'bad_request');
					throw error;
				}
			} else if (route.body === 'form') {
				const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
				if (type !== 'application/x-www-form-urlencoded') throw new HttpError(400, 'bad_request');
				const body = await readBody(req, FORM_BODY_LIMIT);
				for (const [name, value] of new URLSearchParams(body.toString('utf8'))) {
					if (!ctx.form.has(name)) ctx.form.set(name, value);
				}
			} else {
				throw new Error(`POST route ${String(route.path)} must declare its body type`);
			}
			// Every state-changing form carries a token bound to the session (or to the
			// pre-session cookie for the sign-in and language forms).
			const secret = ctx.session?.csrfSecret ?? ctx.cookies.get(this.cookieNames.csrf);
			if (!csrfTokenMatches(secret, ctx.form.get('_csrf'))) throw new HttpError(403, 'csrf');
		}

		await route.handler(ctx);
	}

	/** @param {Context} ctx */
	loadUser(ctx) {
		const id = ctx.cookies.get(this.cookieNames.session);
		const session = loadSession(this.db, id, ctx.now);
		if (!session) return;
		const user = getUser(this.db, session.userId);
		if (!user) return;
		ctx.session = session;
		ctx.user = user;
		if (session.refreshed && id) this.setSessionCookie(ctx, id);
	}

	/**
	 * @param {Context} ctx
	 * @param {string} id raw session id
	 */
	setSessionCookie(ctx, id) {
		ctx.setCookies.push(serializeCookie(this.cookieNames.session, id, { secure: this.config.secure, maxAge: SESSION_TTL_MS / 1000 }));
	}

	/** @param {Context} ctx */
	clearSessionCookie(ctx) {
		ctx.setCookies.push(serializeCookie(this.cookieNames.session, '', { secure: this.config.secure, maxAge: 0 }));
	}

	/**
	 * Locale = user preference → site locale → Accept-Language → DEFAULT_LOCALE.
	 * Visitors who are not signed in can pick a language in the footer (cookie).
	 * @param {Context} ctx
	 */
	resolveLocale(ctx) {
		const { user } = ctx;
		if (user?.locale && isLocale(user.locale)) return ctx.setLocale(user.locale);
		if (user && user.role === 'client') {
			const sites = linkedSites(this.db, user.id);
			const wanted = ctx.url.searchParams.get('site');
			const site = sites.find((s) => s.key === wanted) ?? sites[0];
			if (site && isLocale(site.locale)) return ctx.setLocale(site.locale);
		}
		const cookie = ctx.cookies.get(this.cookieNames.locale);
		if (!user && isLocale(cookie)) return ctx.setLocale(cookie);
		return ctx.setLocale(pickLocale(ctx.req.headers['accept-language'], LOCALES) ?? this.config.defaultLocale);
	}

	/**
	 * Turn an error into a response.
	 * @param {Context | undefined} ctx
	 * @param {import('node:http').IncomingMessage} req
	 * @param {import('node:http').ServerResponse} res
	 * @param {unknown} error
	 * @param {boolean} isApi
	 */
	fail(ctx, req, res, error, isApi) {
		const status = error instanceof HttpError ? error.status : 500;
		if (status >= 500) {
			// Stack only: never headers, cookies or bodies.
			this.log.error(error instanceof Error ? (error.stack ?? error.message) : 'Unknown error');
		}
		if (res.headersSent || !ctx) {
			res.destroy();
			return;
		}
		const closing = Boolean(error && typeof error === 'object' && 'closeConnection' in error);
		const extra = closing ? { Connection: 'close' } : {};
		if (closing) res.once('finish', () => req.destroy());

		try {
			if (isApi) {
				const code = error instanceof HttpError ? error.code : 'internal_error';
				const messages = /** @type {Record<string, string>} */ ({
					not_found: 'No such endpoint.',
					method_not_allowed: 'Method not allowed.',
					too_large: 'The request body is larger than 64 KB.',
					aborted: 'The request body was not received completely.',
					internal_error: 'Something went wrong on our side.',
				});
				// A route with its own limits can name them (`apiMessage`, set by the route itself).
				const own = error && typeof error === 'object' && 'apiMessage' in error ? String(error.apiMessage) : '';
				ctx.apiError(status, code === 'too_large' ? 'payload_too_large' : code, own || messages[code] || 'Request failed.', extra);
			} else {
				if (!ctx.prepared) {
					// Failed before the route ran (unknown path, wrong method): still greet the user properly.
					this.loadUser(ctx);
					this.resolveLocale(ctx);
				}
				ctx.html(status, errorPage(ctx.view(), status), extra);
			}
		} catch (renderError) {
			this.log.error(renderError instanceof Error ? (renderError.stack ?? renderError.message) : 'Unknown error');
			if (!res.headersSent) {
				res.writeHead(500, { ...securityHeaders(this.config), 'Content-Type': 'text/plain; charset=utf-8' });
				res.end('Internal error');
			}
		}
	}
}

/**
 * Build the application. `app.handler` is a Node request listener.
 * @param {AppDeps} deps
 * @returns {App}
 */
export function createApp(deps) {
	return new App(deps);
}
