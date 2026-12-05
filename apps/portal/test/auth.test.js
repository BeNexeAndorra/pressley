import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { LOGIN_TOKEN_TTL_MS, SESSION_REFRESH_MS, SESSION_TTL_MS, createLoginToken, safeNext, sha256 } from '../src/auth.js';
import { Client, csrfFrom, seedTwoSites, signIn, startApp } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;

before(async () => {
	ctx = await startApp();
	data = seedTwoSites(ctx);
});
after(() => ctx.close());

/** @param {Client} client @param {string} email */
async function requestLink(client, email, next = '/') {
	const csrf = await client.csrf(`/login${next === '/' ? '' : `?next=${encodeURIComponent(next)}`}`);
	return client.post('/login', { _csrf: csrf, email, next });
}

/** The sign-in URL from the last captured email, as a path. */
function linkFromLastMail() {
	const mail = ctx.mails.at(-1);
	assert.ok(mail, 'an email was sent');
	const match = /http:\/\/portal\.test(\/auth\/verify\?\S+)/.exec(mail.text);
	assert.ok(match, 'the email contains a sign-in link under BASE_URL');
	return match[1];
}

test('protected pages send anonymous visitors to the sign-in form', async () => {
	const client = new Client(ctx.base);
	const home = await client.get('/');
	assert.equal(home.status, 302);
	assert.equal(home.headers.get('location'), '/login');
	const report = await client.get('/reports/2026-11?site=el-roure');
	assert.equal(report.headers.get('location'), `/login?next=${encodeURIComponent('/reports/2026-11?site=el-roure')}`);
	const staff = await client.get('/staff');
	assert.equal(staff.status, 302);
});

test('magic link: same answer for known and unknown addresses, mail only to the known one', async () => {
	ctx.mails.length = 0;
	const known = await requestLink(new Client(ctx.base), ' Anna@Example.com ');
	const unknown = await requestLink(new Client(ctx.base), 'nobody@example.com');
	for (const response of [known, unknown]) {
		assert.equal(response.status, 303);
		assert.equal(response.headers.get('location'), '/login/sent');
	}
	assert.equal(ctx.mails.length, 1);
	assert.equal(ctx.mails[0].to, 'anna@example.com');

	const sent = await new Client(ctx.base).get('/login/sent');
	assert.match(await sent.text(), /If that address is registered, we&#39;ve sent a link/);

	// Only the hash of the token is stored.
	const token = new URL(linkFromLastMail(), ctx.base).searchParams.get('token');
	assert.ok(token && Buffer.from(token, 'base64url').length === 32, 'token is 32 random bytes');
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM login_tokens WHERE token_hash = ?', token).n, 0);
	const row = ctx.db.get('SELECT * FROM login_tokens WHERE token_hash = ?', sha256(token));
	assert.equal(row.expires_at - row.created_at, LOGIN_TOKEN_TTL_MS);
	assert.equal(LOGIN_TOKEN_TTL_MS, 15 * 60_000);
});

test('magic link: opening it shows a confirmation, confirming signs in, and it works only once', async () => {
	ctx.mails.length = 0;
	const client = new Client(ctx.base);
	await requestLink(client, 'anna@example.com');
	const link = linkFromLastMail();
	const token = /** @type {string} */ (new URL(link, ctx.base).searchParams.get('token'));

	// A GET (mail scanner, link preview) does not use the link up.
	const scanner = await fetch(ctx.base + link);
	assert.equal(scanner.status, 200);
	assert.equal(ctx.db.get('SELECT used_at FROM login_tokens WHERE token_hash = ?', sha256(token)).used_at, null);

	const page = await client.get(link);
	assert.equal(page.status, 200);
	const response = await client.post('/auth/verify', { _csrf: csrfFrom(await page.text()), token, next: '/' });
	assert.equal(response.status, 303);
	assert.equal(response.headers.get('location'), '/');

	const cookie = client.lastSetCookies.find((c) => c.startsWith('pressley_sid='));
	assert.ok(cookie, 'session cookie set');
	assert.match(cookie, /; HttpOnly/);
	assert.match(cookie, /; SameSite=Lax/);
	assert.match(cookie, /; Path=\//);
	assert.match(cookie, new RegExp(`; Max-Age=${SESSION_TTL_MS / 1000}`));
	assert.doesNotMatch(cookie, /Secure/, 'http BASE_URL: no Secure flag');
	// The database holds the hash of the session id, never the id.
	const sid = /** @type {string} */ (client.cookies.get('pressley_sid'));
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?', sid).n, 0);
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?', sha256(sid)).n, 1);

	const dashboard = await client.get('/');
	assert.equal(dashboard.status, 200);
	assert.match(await dashboard.text(), /Restaurant El Roure/);

	// Second use of the same link, from another browser: refused.
	const thief = new Client(ctx.base);
	const again = await thief.get(link);
	assert.equal(again.status, 400);
	const csrf = await thief.csrf('/login');
	const replay = await thief.post('/auth/verify', { _csrf: csrf, token, next: '/' });
	assert.equal(replay.status, 400);
	assert.equal(thief.cookies.has('pressley_sid'), false);
	assert.equal((await thief.get('/')).status, 302);
});

test('magic link: expires after 15 minutes', async () => {
	const token = createLoginToken(ctx.db, data.anna.id, ctx.clock.now);
	const client = new Client(ctx.base);
	const start = ctx.clock.now;
	try {
		ctx.clock.now = start + LOGIN_TOKEN_TTL_MS - 1000;
		const page = await client.get(`/auth/verify?token=${token}`);
		assert.equal(page.status, 200, 'still valid just before the deadline');
		const csrf = csrfFrom(await page.text());

		ctx.clock.now = start + LOGIN_TOKEN_TTL_MS + 1000;
		assert.equal((await client.get(`/auth/verify?token=${token}`)).status, 400);
		const late = await client.post('/auth/verify', { _csrf: csrf, token, next: '/' });
		assert.equal(late.status, 400);
		assert.equal(client.cookies.has('pressley_sid'), false);
	} finally {
		ctx.clock.now = start;
	}
});

test('sign-in rotates the session and sign-out ends it', async () => {
	const client = await signIn(ctx, data.anna);
	const first = client.cookies.get('pressley_sid');
	assert.ok(first);

	// Signing in again in the same browser replaces the session.
	const token = createLoginToken(ctx.db, data.anna.id, ctx.clock.now);
	const page = await client.get(`/auth/verify?token=${token}`);
	await client.post('/auth/verify', { _csrf: csrfFrom(await page.text()), token, next: '/' });
	const second = client.cookies.get('pressley_sid');
	assert.ok(second && second !== first);
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?', sha256(first)).n, 0, 'old session is gone');

	const csrf = await client.csrf('/');
	const out = await client.post('/logout', { _csrf: csrf });
	assert.equal(out.status, 303);
	assert.equal(out.headers.get('location'), '/login');
	assert.equal(client.cookies.has('pressley_sid'), false);
	assert.equal(ctx.db.get('SELECT COUNT(*) AS n FROM sessions WHERE id_hash = ?', sha256(second)).n, 0);

	// The old cookie value is worthless afterwards.
	client.cookies.set('pressley_sid', second);
	assert.equal((await client.get('/')).status, 302);

	const get = await client.get('/logout');
	assert.equal(get.status, 405, 'sign-out is POST only');
	assert.equal(get.headers.get('allow'), 'POST');
});

test('sessions slide for 30 days and then expire', async () => {
	const start = ctx.clock.now;
	const client = await signIn(ctx, data.anna);
	const sid = /** @type {string} */ (client.cookies.get('pressley_sid'));
	const expiry = () => ctx.db.get('SELECT expires_at FROM sessions WHERE id_hash = ?', sha256(sid))?.expires_at;
	try {
		assert.equal(expiry(), start + SESSION_TTL_MS);

		ctx.clock.now = start + SESSION_REFRESH_MS + 1000;
		const active = await client.get('/');
		assert.equal(active.status, 200);
		assert.equal(expiry(), ctx.clock.now + SESSION_TTL_MS, 'expiry moved forward');
		assert.ok(client.lastSetCookies.some((c) => c.startsWith('pressley_sid=')), 'cookie lifetime refreshed too');

		ctx.clock.now += SESSION_TTL_MS + 1000;
		assert.equal((await client.get('/')).status, 302, 'expired after 30 idle days');
		assert.equal(expiry(), undefined);
	} finally {
		ctx.clock.now = start;
	}
});

test('CSRF: state-changing forms need the token of this session', async () => {
	const anna = await signIn(ctx, data.anna);
	const pere = await signIn(ctx, data.pere);
	const count = () => Number(ctx.db.get('SELECT COUNT(*) AS n FROM requests').n);
	const before = count();

	const form = (/** @type {string | null} */ token) => {
		const body = new FormData();
		if (token !== null) body.set('_csrf', token);
		body.set('site', 'el-roure');
		body.set('text', 'Canvia el telèfon de contacte');
		return body;
	};

	const missing = await anna.postMultipart('/requests', form(null));
	assert.equal(missing.status, 403);
	const wrong = await anna.postMultipart('/requests', form('not-the-token'));
	assert.equal(wrong.status, 403);
	// A valid token from another session does not work either.
	const foreign = await anna.postMultipart('/requests', form(await pere.csrf('/')));
	assert.equal(foreign.status, 403);
	assert.equal(count(), before, 'nothing was created');

	const good = await anna.postMultipart('/requests', form(await anna.csrf('/')));
	assert.equal(good.status, 303);
	assert.equal(good.headers.get('location'), '/?site=el-roure&sent=1');
	assert.equal(count(), before + 1);

	// Urlencoded forms are checked the same way.
	assert.equal((await anna.post('/logout', {})).status, 403);
	assert.equal((await anna.post('/locale', { locale: 'fr', next: '/' })).status, 403);
	assert.equal((await anna.get('/')).status, 200, 'still signed in');

	// Browsers flag cross-site requests; those are refused even with a valid token.
	const crossSite = await anna.request('/logout', {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded', 'sec-fetch-site': 'cross-site' },
		body: new URLSearchParams({ _csrf: await anna.csrf('/') }).toString(),
	});
	assert.equal(crossSite.status, 403);
});

test('CSRF: the anonymous sign-in form is bound to the pre-session cookie', async () => {
	const client = new Client(ctx.base);
	const csrf = await client.csrf('/login');
	assert.ok(client.cookies.has('pressley_csrf'));

	const noCookie = await new Client(ctx.base).post('/login', { _csrf: csrf, email: 'anna@example.com', next: '/' });
	assert.equal(noCookie.status, 403);
	const noToken = await client.post('/login', { email: 'anna@example.com', next: '/' });
	assert.equal(noToken.status, 403);
	const ok = await client.post('/login', { _csrf: csrf, email: 'anna@example.com', next: '/' });
	assert.equal(ok.status, 303);
});

test('the next parameter cannot redirect off-site', async () => {
	for (const bad of ['https://evil.example/', '//evil.example', '/\\evil.example', 'javascript:alert(1)', '/%0d%0aSet-Cookie:x=1', 'reports', '', undefined, '/\tfoo', `/${'a'.repeat(600)}`]) {
		const result = safeNext(bad === '/%0d%0aSet-Cookie:x=1' ? decodeURIComponent(bad) : bad);
		assert.equal(result, '/', String(bad));
	}
	assert.equal(safeNext('/reports/2026-11?site=el-roure'), '/reports/2026-11?site=el-roure');
	assert.equal(safeNext('/staff/requests/3'), '/staff/requests/3');

	// End to end: a hostile next in the link is ignored, a local one is honoured.
	const client = new Client(ctx.base);
	let token = createLoginToken(ctx.db, data.anna.id, ctx.clock.now);
	let page = await client.get(`/auth/verify?token=${token}&next=${encodeURIComponent('https://evil.example/')}`);
	let response = await client.post('/auth/verify', { _csrf: csrfFrom(await page.text()), token, next: 'https://evil.example/' });
	assert.equal(response.headers.get('location'), '/');

	token = createLoginToken(ctx.db, data.anna.id, ctx.clock.now);
	page = await client.get(`/auth/verify?token=${token}&next=${encodeURIComponent('/reports/2026-11')}`);
	const body = await page.text();
	assert.match(body, /name="next" value="\/reports\/2026-11"/);
	response = await client.post('/auth/verify', { _csrf: csrfFrom(body), token, next: '/reports/2026-11' });
	assert.equal(response.headers.get('location'), '/reports/2026-11');
});

test('sign-in requests are rate limited per address and, silently, per email', async () => {
	const limited = await startApp({ limits: { loginPerIp: { limit: 4, windowMs: 60_000 }, loginPerEmail: { limit: 2, windowMs: 60_000 } } });
	try {
		seedTwoSites(limited);
		const client = new Client(limited.base);
		const csrf = await client.csrf('/login');
		const ask = () => client.post('/login', { _csrf: csrf, email: 'anna@example.com', next: '/' });

		assert.equal((await ask()).status, 303);
		assert.equal((await ask()).status, 303);
		assert.equal(limited.mails.length, 2);
		// Third request for the same address: same answer, no email.
		assert.equal((await ask()).status, 303);
		assert.equal(limited.mails.length, 2);
		assert.equal((await ask()).status, 303);
		// Fifth request from the same address in the window: refused.
		assert.equal((await ask()).status, 429);
	} finally {
		await limited.close();
	}
});

test('X-Forwarded-For is ignored unless TRUST_PROXY=1', async () => {
	const limits = { loginPerIp: { limit: 1, windowMs: 60_000 } };
	for (const [trust, expected] of /** @type {const} */ ([['0', 429], ['1', 303]])) {
		const app = await startApp({ limits, env: { TRUST_PROXY: trust } });
		try {
			const client = new Client(app.base);
			const csrf = await client.csrf('/login');
			const ask = (/** @type {string} */ ip) =>
				client.request('/login', {
					method: 'POST',
					headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-forwarded-for': ip },
					body: new URLSearchParams({ _csrf: csrf, email: 'x@example.com', next: '/' }).toString(),
				});
			assert.equal((await ask('203.0.113.1')).status, 303);
			// A different forwarded address only counts as a different client when the proxy is trusted.
			assert.equal((await ask('203.0.113.2')).status, expected, `TRUST_PROXY=${trust}`);
		} finally {
			await app.close();
		}
	}
});

test('nothing secret reaches the log', async () => {
	ctx.logs.length = 0;
	const client = new Client(ctx.base);
	await requestLink(client, 'anna@example.com');
	const link = linkFromLastMail();
	const token = /** @type {string} */ (new URL(link, ctx.base).searchParams.get('token'));
	const page = await client.get(link);
	const csrf = csrfFrom(await page.text());
	await client.post('/auth/verify', { _csrf: csrf, token, next: '/' });
	const sid = /** @type {string} */ (client.cookies.get('pressley_sid'));
	await new Promise((resolve) => setTimeout(resolve, 20));

	const log = ctx.logs.join('\n');
	assert.match(log, /GET \/auth\/verify 200/);
	for (const secret of [token, sid, csrf]) assert.ok(!log.includes(secret), 'secret value found in log');
	assert.ok(!log.includes('token='), 'query strings are not logged');
});

test('sign-in email: branded HTML with inline logo, button, fallback link and signature', async () => {
	const fresh = await startApp();
	seedTwoSites(fresh);
	try {
		await requestLink(new Client(fresh.base), 'anna@example.com');
	} finally {
		await fresh.close();
	}
	const mail = fresh.mails.at(-1);
	assert.ok(mail?.html, 'an HTML part is sent');
	const link = /href="(http:\/\/portal\.test\/auth\/verify\?[^"]+)"/.exec(mail.html);
	assert.ok(link, 'the button links to the sign-in URL');
	assert.ok(mail.html.includes('src="cid:pressley-logo@portal"'), 'the logo is referenced inline');
	assert.equal(mail.attachments?.length, 1);
	assert.equal(mail.attachments[0].cid, 'pressley-logo@portal');
	assert.ok(Buffer.isBuffer(mail.attachments[0].content) && mail.attachments[0].content.length > 0);
	assert.ok(mail.html.includes('hola@nexe.example'), 'the signature carries the contact email');
	assert.ok(mail.text.includes('--\n'), 'the text part ends with a signature');
});
