// Small pages: sign-in, link confirmation, help and errors.
import { html } from '../html.js';
import { csrfField, layout, notice } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */

/**
 * @param {ViewContext} v
 * @param {{ next: string, email?: string, error?: string }} data
 */
export function loginPage(v, { next, email = '', error = '' }) {
	const { t } = v;
	return layout(v, {
		title: t('login.title'),
		width: 'narrow',
		main: html`<h1 class="page-title">${t('login.heading')}</h1>
<form class="card" method="post" action="/login" novalidate>
${csrfField(v)}
<input type="hidden" name="next" value="${next}">
${notice('error', error)}
<p class="muted">${t('login.intro')}</p>
<div class="field">
<label class="field__label" for="email">${t('login.email')}</label>
<input class="input" id="email" name="email" type="email" value="${email}" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" required>
</div>
<div class="form-row">
<button class="button" type="submit">${t('login.submit')}</button>
</div>
</form>`,
	});
}

/**
 * Same page whether or not the address exists: no user enumeration.
 * @param {ViewContext} v
 */
export function loginSentPage(v) {
	const { t } = v;
	return layout(v, {
		title: t('login.sent_heading'),
		width: 'narrow',
		main: html`<h1 class="page-title">${t('login.sent_heading')}</h1>
<div class="card">
<p role="status">${t('login.sent')}</p>
<p class="muted">${t('login.sent_hint')}</p>
<p><a class="back-link" href="/login">${t('login.back')}</a></p>
</div>`,
	});
}

/**
 * Shown when a sign-in link is opened. Signing in takes a deliberate POST so
 * that mail scanners that pre-fetch links cannot use the link up.
 * @param {ViewContext} v
 * @param {{ token: string, next: string }} data
 */
export function verifyPage(v, { token, next }) {
	const { t } = v;
	return layout(v, {
		title: t('verify.title'),
		width: 'narrow',
		main: html`<h1 class="page-title">${t('verify.heading')}</h1>
<form class="card" method="post" action="/auth/verify">
${csrfField(v)}
<input type="hidden" name="token" value="${token}">
<input type="hidden" name="next" value="${next}">
<p>${t('verify.intro')}</p>
<div class="form-row">
<button class="button" type="submit" id="confirm-sign-in">${t('verify.submit')}</button>
</div>
</form>`,
	});
}

/** @param {ViewContext} v */
export function verifyInvalidPage(v) {
	const { t } = v;
	return layout(v, {
		title: t('verify.invalid_heading'),
		width: 'narrow',
		main: html`<h1 class="page-title">${t('verify.invalid_heading')}</h1>
<div class="card">
<p>${t('verify.invalid')}</p>
<div class="form-row">
<a class="button" href="/login">${t('verify.new_link')}</a>
</div>
</div>`,
	});
}

/**
 * @param {ViewContext} v
 * @param {{ contactEmail: string }} data
 */
export function helpAssistantPage(v, { contactEmail }) {
	const { t } = v;
	return layout(v, {
		title: t('help.title'),
		width: 'text',
		area: v.user ? 'client' : 'public',
		main: html`<h1 class="page-title">${t('help.title')}</h1>
<div class="card prose">
<p>${t('help.intro')}</p>
<ol class="steps" role="list">
<li><span>${t('help.step1')}</span></li>
<li><span>${t('help.step2')}</span></li>
<li><span>${t('help.step3')}</span></li>
</ol>
<p>${t('help.quota')}</p>
<p class="muted">${t('help.contact')}${contactEmail ? html` <a href="mailto:${contactEmail}">${contactEmail}</a>` : ''}</p>
</div>
<p><a class="back-link" href="/">${t('help.back')}</a></p>`,
	});
}

/** Statuses that have their own copy; anything else uses the 500 text. */
const ERROR_COPY = new Set([400, 403, 404, 405, 413, 429, 500]);

/**
 * @param {ViewContext} v
 * @param {number} status
 */
export function errorPage(v, status) {
	const { t } = v;
	const key = ERROR_COPY.has(status) ? status : 500;
	return layout(v, {
		title: t(`error.${key}.title`),
		width: 'narrow',
		area: v.user ? 'client' : 'public',
		main: html`<h1 class="page-title">${t(`error.${key}.title`)}</h1>
<div class="card">
<p>${t(`error.${key}.body`)}</p>
<div class="form-row">
<a class="button button--outline" href="/">${t('error.home')}</a>
</div>
</div>`,
	});
}
