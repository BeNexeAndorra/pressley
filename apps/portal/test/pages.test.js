import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { zonedTime } from '../src/dates.js';
import { insertRequest } from '../src/store.js';
import { Client, csrfFrom, seedTwoSites, signIn, startApp } from './helpers.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const TZ = 'Europe/Andorra';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;

/** The five requests of the mockup, relative to the test clock (Wednesday 25 November 2026, 12:00). */
function seedMockup() {
	const { db, clock } = ctx;
	const at = (/** @type {number} */ d, /** @type {number} */ h, /** @type {number} */ m) => zonedTime(TZ, 2026, 11, d, h, m);
	const add = (/** @type {string} */ text, /** @type {string} */ channel, /** @type {string} */ status, /** @type {number} */ createdAt) => {
		const id = insertRequest(db, { siteId: data.roure.id, text, channel, status, requestedBy: 'Anna', createdAt }, clock.now);
		if (status === 'done') db.run('UPDATE requests SET done_at = ? WHERE id = ?', createdAt + 60_000, id);
		return id;
	};
	add("Afegir el menú de Cap d'Any a la carta", 'form', 'received', at(25, 11, 5));
	add("Canviar la foto del banner d'inici per una de Nadal", 'whatsapp', 'in_progress', at(25, 9, 2));
	const linked = add('Preu del menú de migdia a 16 €', 'assistant', 'done', at(25, 10, 40));
	add('Horari de Nadal al peu de pàgina', 'email', 'done', at(24, 17, 48));
	add('Revisar el text de Qui som', 'form', 'done', at(23, 16, 30));

	const change = (/** @type {string} */ id, /** @type {Record<string, any>} */ o = {}) => {
		const c = { request: null, channel: 'assistant', status: 'applied', summary: `Change ${id}`, area: 'Pages', title: 'Menu', client: 'Claude Desktop', at: at(20, 10, 0), ...o };
		db.run(
			`INSERT INTO changes (site_id, external_change_id, request_id, tool, area, summary, object_title, client, channel, requested_by, status, at)
			 VALUES (?, ?, ?, 'pages_update', ?, ?, ?, ?, ?, 'Anna', ?, ?)`,
			data.roure.id, id, c.request, c.area, c.summary, c.title, c.client, c.channel, c.status, c.at,
		);
	};
	change('c1');
	change('c2');
	change('c3');
	change('c-linked', { request: linked });
	change('c-undone', { status: 'undone', summary: 'Button colour <script>' });
}

before(async () => {
	ctx = await startApp();
	data = seedTwoSites(ctx);
	seedMockup();
});
after(() => ctx.close());

/** @param {string} markup */
function assertCspClean(markup) {
	assert.doesNotMatch(markup, /\sstyle\s*=/i, 'no inline style attributes');
	assert.doesNotMatch(markup, /<style/i, 'no inline style elements');
	assert.doesNotMatch(markup, /<script(?![^>]*\ssrc=)[^>]*>/i, 'no inline scripts');
	assert.doesNotMatch(markup, /\son[a-z]+\s*=/i, 'no inline event handlers');
	assert.doesNotMatch(markup, /https?:\/\/(fonts\.googleapis|fonts\.gstatic|cdn\.|unpkg|cdnjs)/i, 'nothing from a CDN');
	for (const match of markup.matchAll(/<(?:link|script|img)[^>]+(?:href|src)="([^"]+)"/g)) {
		assert.ok(match[1].startsWith('/static/'), `sub-resource is same-origin static: ${match[1]}`);
	}
}

test('every response carries the security headers', async () => {
	const client = new Client(ctx.base);
	for (const path of ['/login', '/healthz', '/static/app.css', '/nope', '/api/v1/nope']) {
		const response = await client.get(path);
		const csp = response.headers.get('content-security-policy') ?? '';
		for (const directive of ["default-src 'none'", "style-src 'self'", "img-src 'self'", "font-src 'self'", "script-src 'self'", "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'"]) {
			assert.ok(csp.includes(directive), `${path}: ${directive}`);
		}
		assert.ok(!csp.includes('unsafe'), 'no unsafe-inline / unsafe-eval');
		assert.equal(response.headers.get('x-content-type-options'), 'nosniff', path);
		assert.equal(response.headers.get('referrer-policy'), 'same-origin', path);
		assert.equal(response.headers.get('strict-transport-security'), null, 'no HSTS over http');
		await response.arrayBuffer();
	}
	assert.equal((await client.get('/login')).headers.get('cache-control'), 'no-store');
});

test('with an https BASE_URL: HSTS, Secure and __Host- cookies', async () => {
	const secure = await startApp({ env: { BASE_URL: 'https://portal.example.com' } });
	try {
		const { anna } = seedTwoSites(secure);
		const client = new Client(secure.base);
		const login = await client.get('/login');
		assert.equal(login.headers.get('strict-transport-security'), 'max-age=31536000');
		const pre = client.lastSetCookies.find((c) => c.startsWith('__Host-pressley_csrf='));
		assert.ok(pre && /; Secure/.test(pre) && /; HttpOnly/.test(pre) && /; Path=\//.test(pre) && !/Domain=/i.test(pre));

		const signed = await signIn(secure, anna);
		const cookie = signed.lastSetCookies.find((c) => c.startsWith('__Host-pressley_sid='));
		assert.ok(cookie, 'session cookie uses the __Host- prefix');
		assert.match(cookie, /; Secure/);
		assert.match(cookie, /; HttpOnly/);
		assert.match(cookie, /; SameSite=Lax/);
		assert.doesNotMatch(cookie, /Domain=/i);
	} finally {
		await secure.close();
	}
});

test('dashboard: the mockup, rendered from data, in Catalan', async () => {
	const anna = await signIn(ctx, data.anna);
	const response = await anna.get('/');
	assert.equal(response.status, 200);
	const page = await response.text();
	assertCspClean(page);

	assert.match(page, /<html lang="ca">/);
	assert.match(page, /<span class="site-header__site">Restaurant El Roure<\/span>/);
	assert.match(page, /<button class="link-button" type="submit">Surt<\/button>/);
	assert.match(page, /<h1 class="page-title">Les teves peticions<\/h1>/);
	assert.match(page, /href="\/reports\/2026-11\?site=el-roure">Descarrega l&#39;informe de novembre<\/a>/);
	assert.match(page, /<label class="field__label field__label--large" for="request-text">Què vols canviar\?<\/label>/);
	assert.match(page, /Adjunta una imatge o un document/);
	assert.match(page, />Envia la petició<\/button>/);

	// Tabs are real links; Open is selected by default.
	assert.match(page, /<a class="tab" href="\/\?site=el-roure&amp;tab=open" aria-current="page">Obertes \(2\)<\/a>/);
	assert.match(page, /<a class="tab" href="\/\?site=el-roure&amp;tab=done">Fetes \(3\)<\/a>/);

	// Open requests, newest first, with timestamp · channel and the status chip.
	const rows = [...page.matchAll(/<span class="request__text">([^<]+)<\/span>\s*<span class="request__meta"><time datetime="[^"]+">([^<]+)<\/time> · ([^<]+)<\/span>[\s\S]*?<span class="chip chip--(\w+)">([^<]+)<\/span>/g)].map((m) => m.slice(1));
	assert.deepEqual(rows, [
		['Afegir el menú de Cap d&#39;Any a la carta', 'Avui, 11:05', 'Formulari', 'received', 'Rebuda'],
		['Canviar la foto del banner d&#39;inici per una de Nadal', 'Avui, 09:02', 'WhatsApp', 'in_progress', 'En curs'],
	]);

	// Plan card: 3 requests done this month + 3 direct assistant changes = 6 of 10.
	assert.match(page, /<h2 class="card__title" id="plan-title">Pla Pro<\/h2>\s*<span class="muted small">Novembre<\/span>/);
	assert.match(page, /<span class="plan__usage">6 de 10 canvis<\/span>/);
	assert.match(page, /<progress class="meter" max="10" value="6" aria-label="Canvis utilitzats">6 de 10 canvis<\/progress>/);
	assert.match(page, /Resposta en menys de 24 h\. Es renova l&#39;1 de desembre\./);

	// Other channels, from configuration.
	assert.match(page, /També pots demanar-ho per/);
	assert.match(page, /<a class="contact__value" href="https:\/\/wa\.me\/376600000"[^>]*>\+376 600 000<\/a>/);
	assert.match(page, /<a class="contact__value" href="mailto:hola@nexe\.example">hola@nexe\.example<\/a>/);
	assert.match(page, /<span class="contact__label">Claude<\/span><a class="contact__action" href="\/help\/assistant">Connecta&#39;l<\/a>/);

	// Accessibility basics.
	assert.match(page, /<a class="skip-link" href="#main">/);
	assert.match(page, /<main id="main"/);
	assert.match(page, /<meta name="viewport" content="width=device-width, initial-scale=1">/);
	for (const control of page.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
		if (/type="hidden"/.test(control[0])) continue;
		const id = /\sid="([^"]+)"/.exec(control[0])?.[1];
		assert.ok(id && page.includes(`for="${id}"`), `control has a label: ${control[0]}`);
	}
});

test('dashboard: the Done tab, without JavaScript', async () => {
	const anna = await signIn(ctx, data.anna);
	const page = await (await anna.get('/?site=el-roure&tab=done')).text();
	assert.match(page, /tab=done" aria-current="page">Fetes \(3\)<\/a>/);
	const rows = [...page.matchAll(/<span class="request__text">([^<]+)<\/span>\s*<span class="request__meta"><time[^>]*>([^<]+)<\/time> · ([^<]+)<\/span>/g)].map((m) => m.slice(1));
	assert.deepEqual(rows, [
		['Preu del menú de migdia a 16 €', 'Avui, 10:40', 'Claude'],
		['Horari de Nadal al peu de pàgina', 'Ahir, 17:48', 'Email'],
		['Revisar el text de Qui som', 'Dilluns, 16:30', 'Formulari'],
	]);
	assert.equal([...page.matchAll(/chip chip--done">Feta</g)].length, 3);
});

test('dashboard: empty states and the Business plan shown in hours', async () => {
	ctx.db.run(`UPDATE sites SET plan = 'business' WHERE id = ?`, data.pep.id);
	const done = insertRequest(ctx.db, { siteId: data.pep.id, text: 'Timed work', channel: 'email', requestedBy: 'x' }, ctx.clock.now);
	ctx.db.run(`UPDATE requests SET status = 'done', done_at = ?, minutes_spent = 90 WHERE id = ?`, ctx.clock.now, done);
	try {
		const pere = await signIn(ctx, data.pere);
		const open = await (await pere.get('/')).text();
		assert.match(open, /<html lang="es">/);
		assert.match(open, /<p class="empty">No hay peticiones abiertas\.<\/p>/);
		assert.match(open, /Plan Business/);
		assert.match(open, /<span class="plan__usage">1 h 30 min de 4 h<\/span>/);
		assert.match(open, /<progress class="meter" max="240" value="90" aria-label="Horas utilizadas">/);
		assert.match(open, /Respuesta el mismo día\. Se renueva el 1 de diciembre\./);
	} finally {
		ctx.db.run('DELETE FROM requests WHERE id = ?', done);
		ctx.db.run(`UPDATE sites SET plan = 'basic' WHERE id = ?`, data.pep.id);
	}
	const pere = await signIn(ctx, data.pere);
	assert.match(await (await pere.get('/?tab=done')).text(), /<p class="empty">Todavía no hay peticiones hechas\.<\/p>/);
});

test('monthly report: printable page with usage, done requests and changes', async () => {
	const anna = await signIn(ctx, data.anna);
	const response = await anna.get('/reports/2026-11?site=el-roure');
	assert.equal(response.status, 200);
	const page = await response.text();
	assertCspClean(page);
	assert.match(page, /<h1 class="page-title">Informe mensual: novembre del 2026<\/h1>/);
	assert.match(page, /Restaurant El Roure/);
	assert.match(page, /https:\/\/elroure\.example/);
	assert.match(page, /Pla Pro/);
	assert.match(page, /1 de novembre del 2026 – 30 de novembre del 2026/);
	assert.match(page, /<dd>6 de 10 canvis<\/dd>/);
	assert.match(page, /Peticions fetes: 3\. Canvis fets pel teu assistent d&#39;IA: 3\./);
	for (const text of ['Preu del menú de migdia a 16 €', 'Horari de Nadal al peu de pàgina', 'Revisar el text de Qui som']) assert.ok(page.includes(text), text);
	assert.ok(!page.includes("Afegir el menú de Cap d&#39;Any"), 'open requests are not in the report');
	// Changes: date, summary, where, origin, status.
	assert.match(page, /<span class="request__text">Change c1<\/span>\s*<span class="request__meta"><time datetime="2026-11-20T09:00:00.000Z">20 de nov\., 10:00<\/time> · Menu · Pages · Claude Desktop<\/span>\s*<\/div>\s*<span class="chip chip--applied">Aplicat<\/span>/);
	assert.match(page, /Button colour &lt;script&gt;<\/span>[\s\S]*?<span class="chip chip--undone">Desfet<\/span>/);
	assert.match(page, /<button class="button js-only" type="button" data-print>Imprimeix \/ Desa com a PDF<\/button>/);
	assert.match(page, /href="\/reports\/2026-11\?site=el-roure&amp;download=1"/);
	assert.match(page, /href="\/reports\/2026-10\?site=el-roure" rel="prev"/);
	assert.doesNotMatch(page, /rel="next"/, 'no link into the future');

	// The download is the same report as a self-contained file: no forms, tokens, scripts or links to assets.
	const download = await anna.get('/reports/2026-11?site=el-roure&download=1');
	assert.equal(download.status, 200);
	assert.match(download.headers.get('content-disposition') ?? '', /^attachment; filename="pressley-el-roure-2026-11\.html"/);
	const file = await download.text();
	assert.match(file, /<style>[\s\S]*--pressley-navy[\s\S]*@media print[\s\S]*<\/style>/);
	assert.match(file, /Informe mensual: novembre del 2026/);
	assert.match(file, /6 de 10 canvis/);
	assert.doesNotMatch(file, /<form|<script|_csrf|<link/);

	// Other months: empty report for a past month, nothing for the future or for nonsense.
	const october = await (await anna.get('/reports/2026-10')).text();
	assert.match(october, /0 de 10 canvis/);
	assert.match(october, /Aquest mes no s&#39;ha acabat cap petició\./);
	assert.match(october, /rel="next"/);
	for (const path of ['/reports/2026-12', '/reports/2026-13', '/reports/26-11', '/reports/latest', '/reports/2026-11/extra']) {
		assert.equal((await anna.get(path)).status, 404, path);
	}
});

test('language: site language by default, footer switcher, Accept-Language for visitors', async () => {
	const anna = await signIn(ctx, data.anna);
	let page = await (await anna.get('/')).text();
	assert.match(page, /<html lang="ca">/);
	for (const [code, name] of [['en', 'English'], ['ca', 'Català'], ['es', 'Español'], ['fr', 'Français']]) {
		assert.match(page, new RegExp(`<button class="languages__button" type="submit" name="locale" value="${code}" lang="${code}"[^>]*>${name}</button>`));
	}
	assert.match(page, /value="ca" lang="ca" aria-current="true"/);

	const switched = await anna.post('/locale', { _csrf: csrfFrom(page), locale: 'fr', next: '/?tab=done' });
	assert.equal(switched.status, 303);
	assert.equal(switched.headers.get('location'), '/?tab=done');
	assert.equal(ctx.db.get('SELECT locale FROM users WHERE id = ?', data.anna.id).locale, 'fr', 'the choice is stored on the user');
	page = await (await anna.get('/')).text();
	assert.match(page, /<html lang="fr">/);
	assert.match(page, /Vos demandes/);
	assert.match(page, /Télécharger le rapport de novembre/);
	assert.match(page, /6 modifications sur 10/);
	assert.match(page, /Renouvellement le 1er décembre\./);

	assert.equal((await anna.post('/locale', { _csrf: csrfFrom(page), locale: 'de', next: '/' })).status, 400);
	const offsite = await anna.post('/locale', { _csrf: csrfFrom(page), locale: 'ca', next: 'https://evil.example/' });
	assert.equal(offsite.headers.get('location'), '/');
	ctx.db.run('UPDATE users SET locale = NULL WHERE id = ?', data.anna.id);

	// Visitors: Accept-Language, then DEFAULT_LOCALE (en in tests), and a cookie once they choose.
	const visitor = new Client(ctx.base);
	assert.match(await (await visitor.request('/login', { headers: { 'accept-language': 'es-ES,es;q=0.9' } })).text(), /<html lang="es">/);
	assert.match(await (await visitor.request('/login', { headers: { 'accept-language': 'de' } })).text(), /<html lang="en">/);
	const login = await (await visitor.get('/login')).text();
	const choose = await visitor.post('/locale', { _csrf: csrfFrom(login), locale: 'ca', next: '/login' });
	assert.equal(choose.headers.get('location'), '/login');
	assert.match(await (await visitor.request('/login', { headers: { 'accept-language': 'de' } })).text(), /<html lang="ca">[\s\S]*Entra a Pressley/);
});

test('public pages, help page and error pages are clean and translated', async () => {
	const visitor = new Client(ctx.base);
	const login = await visitor.request('/login', { headers: { 'accept-language': 'ca' } });
	const loginPage = await login.text();
	assertCspClean(loginPage);
	assert.match(loginPage, /<label class="field__label" for="email">Adreça electrònica<\/label>/);
	assert.match(loginPage, /<input class="input" id="email" name="email" type="email"/);

	const help = await (await visitor.request('/help/assistant', { headers: { 'accept-language': 'ca' } })).text();
	assertCspClean(help);
	assert.match(help, /Connecta el teu assistent d&#39;IA/);
	assert.match(help, /mailto:hola@nexe\.example/);

	const missing = await visitor.request('/no/such/page', { headers: { 'accept-language': 'es' } });
	assert.equal(missing.status, 404);
	const missingPage = await missing.text();
	assertCspClean(missingPage);
	assert.match(missingPage, /No encontramos la página/);

	const wrongMethod = await visitor.request('/login/sent', { method: 'POST' });
	assert.equal(wrongMethod.status, 405);
	assert.equal(wrongMethod.headers.get('allow'), 'GET, HEAD');
	assert.equal((await visitor.request('/', { method: 'DELETE' })).status, 405);
	assert.equal((await visitor.request('/login', { method: 'OPTIONS' })).headers.get('access-control-allow-origin'), null, 'no CORS');

	const head = await visitor.request('/login', { method: 'HEAD' });
	assert.equal(head.status, 200);
	assert.equal(await head.text(), '');
});

test('staff pages are clean too', async () => {
	const staff = await signIn(ctx, data.staff);
	const id = ctx.db.get('SELECT id FROM requests ORDER BY id LIMIT 1').id;
	for (const path of ['/staff', '/staff?status=all', `/staff/requests/${id}`, '/staff/sites', `/staff/sites/${data.roure.id}`]) {
		const response = await staff.get(path);
		assert.equal(response.status, 200, path);
		const page = await response.text();
		assertCspClean(page);
		for (const control of page.matchAll(/<(?:input|select|textarea)\b[^>]*>/g)) {
			if (/type="hidden"/.test(control[0])) continue;
			const id = /\sid="([^"]+)"/.exec(control[0])?.[1];
			const labelled = (id && page.includes(`for="${id}"`)) || /type="checkbox"/.test(control[0]);
			assert.ok(labelled, `${path}: control has a label: ${control[0]}`);
		}
	}
});

test('static files: only the bundled assets, with caching, and nothing above the folder', async () => {
	const client = new Client(ctx.base);
	const css = await client.get('/static/app.css');
	assert.equal(css.status, 200);
	assert.equal(css.headers.get('content-type'), 'text/css; charset=utf-8');
	const etag = css.headers.get('etag');
	assert.ok(etag);
	assert.equal((await client.request('/static/app.css', { headers: { 'if-none-match': etag } })).status, 304);

	const login = await (await client.get('/login')).text();
	const versioned = /href="(\/static\/app\.css\?v=[0-9a-f]+)"/.exec(login)?.[1];
	assert.ok(versioned);
	assert.equal((await client.get(versioned)).headers.get('cache-control'), 'public, max-age=31536000, immutable');

	const types = /** @type {const} */ ([
		['/static/tokens.css', 'text/css; charset=utf-8'],
		['/static/app.js', 'text/javascript; charset=utf-8'],
		['/static/logo.svg', 'image/svg+xml'],
		['/static/fonts/inter-latin-400-normal.woff2', 'font/woff2'],
		['/static/fonts/fraunces-latin-ext-600-normal.woff2', 'font/woff2'],
		['/static/fonts/OFL.txt', 'text/plain; charset=utf-8'],
	]);
	for (const [path, type] of types) {
		const response = await client.get(path);
		assert.deepEqual([response.status, response.headers.get('content-type')], [200, type], path);
		await response.arrayBuffer();
	}
	for (const path of ['/static/', '/static/../package.json', '/static/%2e%2e/package.json', '/static/..%2f..%2fpackage.json', '/static/fonts/', '/static/nope.css']) {
		assert.equal((await client.get(path)).status, 404, path);
	}
	assert.equal((await client.request('/static/app.css', { method: 'POST' })).status, 405);
});

test('the stylesheet and the bundled assets follow the brand and the CSP', () => {
	const css = readFileSync(join(ROOT, 'public', 'app.css'), 'utf8');
	assert.doesNotMatch(css, /@import|https?:\/\//, 'the stylesheet loads nothing from elsewhere');
	const fonts = [...css.matchAll(/url\("([^"]+)"\)/g)].map((m) => m[1]);
	assert.equal(fonts.length, 16);
	for (const font of fonts) assert.ok(existsSync(join(ROOT, 'public', font)), font);
	assert.ok(readFileSync(join(ROOT, 'public', 'fonts', 'OFL.txt'), 'utf8').includes('SIL OPEN FONT LICENSE Version 1.1'));

	// The copies in public/ must not drift from the brand folder (skipped when the portal is checked out alone).
	for (const name of ['tokens.css', 'logo.svg']) {
		const brand = join(ROOT, '..', '..', 'brand', name);
		if (existsSync(brand)) assert.equal(readFileSync(join(ROOT, 'public', name), 'utf8'), readFileSync(brand, 'utf8'), `${name} matches brand/`);
	}

	const js = readFileSync(join(ROOT, 'public', 'app.js'), 'utf8');
	assert.ok(js.split('\n').filter((line) => line.trim() && !line.trim().startsWith('//')).length <= 15, 'app.js stays a few lines');
	assert.doesNotMatch(js, /innerHTML|eval\(|document\.write/);
	assert.doesNotMatch(readFileSync(join(ROOT, 'public', 'buy.js'), 'utf8'), /innerHTML|eval\(|document\.write/);
});
