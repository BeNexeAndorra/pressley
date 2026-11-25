// Sign-in by magic link, sign-out and the language switcher.
import { consumeLoginToken, createLoginToken, createSession, destroySession, isLoginTokenValid, normaliseEmail, safeNext } from '../auth.js';
import { HttpError, serializeCookie } from '../http.js';
import { html } from '../html.js';
import { isLocale, translator } from '../i18n/index.js';
import { getUser, getUserByEmail, linkedSites } from '../store.js';
import { helpAssistantPage, loginPage, loginSentPage, verifyInvalidPage, verifyPage } from '../views/pages.js';

/** @typedef {import('../app.js').Context} Context */

/**
 * Where to land after signing in: never back on the sign-in pages.
 * @param {string} next already passed through safeNext
 * @param {import('../store.js').User} user
 */
function landing(next, user) {
	if (next === '/login' || next.startsWith('/login?') || next.startsWith('/login/') || next.startsWith('/auth/') || next === '/logout') next = '/';
	if (next === '/' && user.role === 'staff') return '/staff';
	return next;
}

/**
 * Language for an email to a user: their preference, else their site's, else the fallback.
 * @param {Context} ctx
 * @param {import('../store.js').User} user
 * @param {string} fallback
 */
export function mailLocale(ctx, user, fallback) {
	if (isLocale(user.locale)) return user.locale;
	const site = linkedSites(ctx.db, user.id)[0];
	return site && isLocale(site.locale) ? site.locale : fallback;
}

/**
 * Create a one-time link and email it. Returns immediately: the mail is sent in
 * the background so the response time does not reveal whether the address exists.
 * @param {Context} ctx
 * @param {import('../store.js').User} user
 * @param {{ next?: string, invitedTo?: string }} [options]
 */
export function sendSignInLink(ctx, user, { next = '/', invitedTo } = {}) {
	const token = createLoginToken(ctx.db, user.id, ctx.now);
	const link = new URL('/auth/verify', ctx.config.baseUrl);
	link.searchParams.set('token', token);
	if (next !== '/') link.searchParams.set('next', next);

	const t = translator(mailLocale(ctx, user, ctx.locale));
	const hello = user.name ? t('mail.hello_name', { name: user.name }) : t('mail.hello');
	const intro = invitedTo ? t('mail.invite.body', { site: invitedTo }) : t('mail.login.body');
	const subject = invitedTo ? t('mail.invite.subject', { site: invitedTo }) : t('mail.login.subject');
	const lines = [hello, '', intro, '', link.href, '', t('mail.login.expiry'), t('mail.login.ignore'), '', 'Pressley'];

	const body = html`<!doctype html>
<html lang="${t.locale}">
<body>
<p>${hello}</p>
<p>${intro}</p>
<p><a href="${link.href}">${t('mail.login.button')}</a></p>
<p>${t('mail.login.expiry')} ${t('mail.login.ignore')}</p>
<p>Pressley</p>
</body>
</html>`;

	ctx.app.mailer.send({ to: user.email, subject, text: lines.join('\n'), html: body.toString() }).catch((error) => {
		// The message (and the link in it) is never logged.
		ctx.app.log.error(`sign-in email could not be sent: ${error instanceof Error ? error.message : 'unknown error'}`);
	});
}

/** @type {import('../app.js').Route[]} */
export const authRoutes = [
	{
		method: 'GET',
		path: '/login',
		handler(ctx) {
			const next = safeNext(ctx.url.searchParams.get('next'));
			if (ctx.user) return ctx.redirect(landing(next, ctx.user));
			ctx.html(200, loginPage(ctx.view(), { next }));
		},
	},
	{
		method: 'POST',
		path: '/login',
		body: 'form',
		rate: { rule: 'loginPerIp', by: 'ip' },
		handler(ctx) {
			const next = safeNext(ctx.form.get('next'));
			const email = normaliseEmail(ctx.form.get('email'));
			if (!email) {
				return ctx.html(422, loginPage(ctx.view(), { next, email: String(ctx.form.get('email') ?? '').slice(0, 254), error: ctx.t('login.invalid_email') }));
			}
			// Per-address limit is silent, and the answer never depends on whether the address exists.
			if (ctx.app.hit('loginPerEmail', email).ok) {
				const user = getUserByEmail(ctx.db, email);
				if (user) sendSignInLink(ctx, user, { next });
			}
			ctx.redirect('/login/sent');
		},
	},
	{
		method: 'GET',
		path: '/login/sent',
		handler(ctx) {
			ctx.html(200, loginSentPage(ctx.view()));
		},
	},
	{
		// Opening the link does not sign in by itself: mail scanners and link
		// previews fetch URLs, and the link must still work for the person.
		method: 'GET',
		path: '/auth/verify',
		rate: { rule: 'verifyPerIp', by: 'ip' },
		handler(ctx) {
			const token = ctx.url.searchParams.get('token') ?? '';
			if (!isLoginTokenValid(ctx.db, token, ctx.now)) return ctx.html(400, verifyInvalidPage(ctx.view()));
			ctx.html(200, verifyPage(ctx.view(), { token, next: safeNext(ctx.url.searchParams.get('next')) }));
		},
	},
	{
		method: 'POST',
		path: '/auth/verify',
		body: 'form',
		rate: { rule: 'verifyPerIp', by: 'ip' },
		handler(ctx) {
			const userId = consumeLoginToken(ctx.db, ctx.form.get('token') ?? '', ctx.now);
			const user = userId === null ? undefined : getUser(ctx.db, userId);
			if (!user) return ctx.html(400, verifyInvalidPage(ctx.view()));

			// Rotate: whatever session the browser had is gone, the new one has a new id.
			if (ctx.session) destroySession(ctx.db, ctx.session.idHash);
			const { id } = createSession(ctx.db, user.id, ctx.now);
			ctx.app.setSessionCookie(ctx, id);
			ctx.db.audit(ctx.now, user.email, 'auth.login', {});
			ctx.redirect(landing(safeNext(ctx.form.get('next')), user));
		},
	},
	{
		method: 'POST',
		path: '/logout',
		body: 'form',
		handler(ctx) {
			if (ctx.session) destroySession(ctx.db, ctx.session.idHash);
			ctx.app.clearSessionCookie(ctx);
			ctx.redirect('/login');
		},
	},
	{
		method: 'POST',
		path: '/locale',
		body: 'form',
		handler(ctx) {
			const locale = ctx.form.get('locale');
			if (!isLocale(locale)) throw new HttpError(400, 'bad_request');
			if (ctx.user) {
				ctx.db.run('UPDATE users SET locale = ? WHERE id = ?', locale, ctx.user.id);
			} else {
				ctx.setCookies.push(serializeCookie(ctx.app.cookieNames.locale, locale, { secure: ctx.config.secure, maxAge: 365 * 24 * 60 * 60 }));
			}
			ctx.redirect(safeNext(ctx.form.get('next')));
		},
	},
	{
		method: 'GET',
		path: '/help/assistant',
		handler(ctx) {
			ctx.html(200, helpAssistantPage(ctx.view(), { contactEmail: ctx.config.contactEmail }));
		},
	},
];
