// Staff screens for BeNexe Pressley Pro licences: list, new licence, licence detail.
import { LOCALES } from '../config.js';
import { formatDate } from '../dates.js';
import { html, safe } from '../html.js';
import { LOCALE_NAMES } from '../i18n/index.js';
import { LICENSE_PLANS, LICENSE_PLAN_IDS, LICENSE_STATUSES, addYears, formatIsoDate, licenseStatus, planName, sitesLimit } from '../licenses.js';
import { when } from './dashboard.js';
import { csrfField, layout, notice } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */
/** @typedef {import('../licenses.js').License} License */

/**
 * @param {string} value
 * @param {string} current
 * @param {string} label
 */
function option(value, current, label) {
	return html`<option value="${value}"${value === current ? safe(' selected') : ''}>${label}</option>`;
}

/**
 * "Studio (15 sites)"
 * @param {ViewContext} v
 * @param {import('../licenses.js').LicensePlanId} id
 */
function planOption(v, id) {
	const plan = LICENSE_PLANS[id];
	if (!plan) return id;
	const eur = (/** @type {number} */ amount) =>
		new Intl.NumberFormat(v.t.intl, { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);
	return v.t('staff.license.plan_option', { plan: plan.name, sites: plan.sites, month: eur(plan.price_month_eur), year: eur(plan.price_year_eur) });
}

/**
 * @param {ViewContext} v
 * @param {string | null} expiresAt
 */
function expiryText(v, expiresAt) {
	return expiresAt ? formatIsoDate(expiresAt, v.t.intl) : v.t('staff.license.no_expiry');
}

/**
 * @param {ViewContext} v
 * @param {'active' | 'expired' | 'revoked'} status
 */
function statusChip(v, status) {
	return html`<span class="chip chip--license-${status}">${v.t(`license.status.${status}`)}</span>`;
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {(License & { sites_used: number })[]} data.licenses
 * @param {{ q: string, plan: string, status: string }} data.filters
 * @param {number} data.total
 * @param {string} data.today
 * @param {{ page: number, hasNext: boolean }} data.paging
 */
export function licensesPage(v, { licenses, filters, total, paging }) {
	const { t } = v;
	const query = (/** @type {number} */ page) => `/staff/licenses?${new URLSearchParams({ q: filters.q, plan: filters.plan, status: filters.status, page: String(page) })}`;

	const main = html`<div class="page-head">
<h1 class="page-title">${t('staff.licenses.title')}</h1>
<span class="muted">${t.n('staff.licenses.count', total)}</span>
<a class="button" href="/staff/licenses/new">${t('staff.licenses.new')}</a>
</div>
<form class="card toolbar" method="get" action="/staff/licenses">
<div class="field">
<label class="field__label" for="l-q">${t('staff.licenses.search')}</label>
<input class="input" id="l-q" name="q" type="search" maxlength="120" value="${filters.q}">
</div>
<div class="field">
<label class="field__label" for="l-plan">${t('staff.site.plan')}</label>
<select class="select" id="l-plan" name="plan">
${option('', filters.plan, t('staff.licenses.any_plan'))}
${LICENSE_PLAN_IDS.map((id) => option(id, filters.plan, LICENSE_PLANS[id].name))}
</select>
</div>
<div class="field">
<label class="field__label" for="l-status">${t('staff.filter.status')}</label>
<select class="select" id="l-status" name="status">
${option('', filters.status, t('staff.filter.all'))}
${LICENSE_STATUSES.map((s) => option(s, filters.status, t(`license.status.${s}`)))}
</select>
</div>
<button class="button" type="submit">${t('staff.filter.apply')}</button>
</form>
<section class="card card--flush" aria-label="${t('staff.licenses.title')}">
${
	licenses.length
		? html`<div class="table-wrap"><table class="table">
<thead><tr><th scope="col">${t('staff.license.customer')}</th><th scope="col">${t('staff.site.plan')}</th><th scope="col">${t('staff.license.sites')}</th><th scope="col">${t('staff.license.expires')}</th><th scope="col">${t('staff.filter.status')}</th><th scope="col">${t('staff.license.key')}</th></tr></thead>
<tbody>
${licenses.map(
	(l) => html`<tr>
<td><a href="/staff/licenses/${l.id}">${l.customer_name || l.customer_email}</a>${l.customer_name ? html`<br><span class="muted small">${l.customer_email}</span>` : ''}</td>
<td>${planName(l.plan)}</td>
<td>${t('staff.license.sites_count', { used: l.sites_used, limit: sitesLimit(l.plan) })}</td>
<td>${expiryText(v, l.expires_at)}</td>
<td>${statusChip(v, licenseStatus(l, v.now, v.config.timeZone))}</td>
<td><span class="license-last4">…${l.key_last4}</span></td>
</tr>`,
)}
</tbody>
</table></div>`
		: html`<p class="empty">${t('staff.licenses.empty')}</p>`
}
${
	paging.page > 1 || paging.hasNext
		? html`<nav class="pager" aria-label="${t('staff.licenses.title')}">
${paging.page > 1 ? html`<a href="${query(paging.page - 1)}" rel="prev">${t('staff.pager.prev')}</a>` : html`<span></span>`}
${paging.hasNext ? html`<a href="${query(paging.page + 1)}" rel="next">${t('staff.pager.next')}</a>` : ''}
</nav>`
		: ''
}
</section>`;

	return layout(v, { title: t('staff.licenses.title'), main, area: 'staff', current: 'licenses' });
}

/**
 * Name, email, language and note: shared by "new licence" and "customer details".
 * @param {ViewContext} v
 * @param {{ customer_name: string, customer_email: string, locale: string, note: string }} values
 */
function customerFields(v, values) {
	const { t } = v;
	return html`<div class="field">
<label class="field__label" for="l-name">${t('staff.license.customer_name')}</label>
<input class="input" id="l-name" name="customer_name" type="text" maxlength="120" value="${values.customer_name}">
</div>
<div class="field">
<label class="field__label" for="l-email">${t('login.email')}</label>
<input class="input" id="l-email" name="customer_email" type="email" maxlength="254" required autocapitalize="none" spellcheck="false" value="${values.customer_email}">
</div>
<div class="field">
<label class="field__label" for="l-locale">${t('staff.license.locale')}</label>
<select class="select" id="l-locale" name="locale">
${LOCALES.map((code) => option(code, values.locale, LOCALE_NAMES[code]))}
</select>
</div>
<div class="field">
<label class="field__label" for="l-note">${t('staff.license.note')}</label>
<textarea class="textarea" id="l-note" name="note" rows="2" maxlength="2000" aria-describedby="l-note-hint">${values.note}</textarea>
<span class="field__hint" id="l-note-hint">${t('staff.license.note_hint')}</span>
</div>`;
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {{ plan: string, customer_name: string, customer_email: string, note: string, locale: string, expires_at: string, send_email: boolean }} data.form
 * @param {string} [data.error]
 */
export function newLicensePage(v, { form, error = '' }) {
	const { t } = v;
	const main = html`<p><a class="back-link" href="/staff/licenses">${t('staff.license.back')}</a></p>
<div class="page-head">
<h1 class="page-title">${t('staff.licenses.new')}</h1>
</div>
<form class="card" method="post" action="/staff/licenses">
${csrfField(v)}
${notice('error', error)}
<div class="form-grid">
<div class="field">
<label class="field__label" for="l-plan">${t('staff.site.plan')}</label>
<select class="select" id="l-plan" name="plan">
${LICENSE_PLAN_IDS.map((id) => option(id, form.plan, planOption(v, id)))}
</select>
</div>
<div class="field">
<label class="field__label" for="l-expiry">${t('staff.license.expires')}</label>
<input class="input" id="l-expiry" name="expires_at" type="date" value="${form.expires_at}" aria-describedby="l-expiry-hint">
<span class="field__hint" id="l-expiry-hint">${t('staff.license.expires_hint')}</span>
</div>
${customerFields(v, form)}
</div>
<label class="checkbox"><input type="checkbox" name="no_expiry" value="1"> <span>${t('staff.license.no_expiry_box')}</span></label>
<label class="checkbox"><input type="checkbox" name="send_email" value="1"${form.send_email ? safe(' checked') : ''}> <span>${t('staff.license.send_email')}</span></label>
<div class="form-row"><button class="button" type="submit">${t('staff.licenses.create')}</button></div>
</form>`;
	return layout(v, { title: t('staff.licenses.new'), main, area: 'staff', current: 'licenses' });
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {License} data.license
 * @param {import('../licenses.js').LicenseSummary} data.summary
 * @param {import('../licenses.js').Activation[]} data.activations
 * @param {string} data.today
 * @param {import('../releases.js').Release | null} data.release  the current release
 * @param {{ version: string, url: string } | null} data.download  a freshly signed link, when asked for
 * @param {string} [data.key]   the new key, shown once
 * @param {string} [data.saved]
 * @param {string} [data.error]
 */
export function licensePage(v, { license, summary, activations, today, release, download, key = '', saved = '', error = '' }) {
	const { t } = v;
	const action = `/staff/licenses/${license.id}`;
	const fmt = { locale: t.intl, timeZone: v.config.timeZone };
	const base = license.expires_at && license.expires_at > today ? license.expires_at : today;
	const title = license.customer_name || license.customer_email;
	const active = activations.filter((a) => a.deactivated_at === null);
	const inactive = activations.filter((a) => a.deactivated_at !== null);

	const main = html`<p><a class="back-link" href="/staff/licenses">${t('staff.license.back')}</a></p>
<div class="page-head">
<h1 class="page-title">${title}</h1>
${statusChip(v, summary.status)}
</div>
${notice('success', saved)}
${notice('error', error)}
${
	key
		? html`<section class="card license-reveal" aria-labelledby="new-key">
<h2 class="card__title" id="new-key">${t('staff.license.new_key')}</h2>
<p class="license-key">${key}</p>
<p class="field__hint">${t('staff.license.new_key_hint')}</p>
</section>`
		: ''
}
<div class="columns">
<div class="columns__main">
<section class="card" aria-label="${t('staff.license.details')}">
<dl class="facts">
<div><dt>${t('staff.license.customer_name')}</dt><dd>${license.customer_name || '—'}</dd></div>
<div><dt>${t('login.email')}</dt><dd><a href="mailto:${license.customer_email}">${license.customer_email}</a></dd></div>
<div><dt>${t('staff.site.plan')}</dt><dd>${planOption(v, /** @type {any} */ (license.plan))}</dd></div>
<div><dt>${t('staff.license.sites')}</dt><dd>${t('staff.license.sites_count', { used: summary.sites_used, limit: summary.sites_limit })}</dd></div>
<div><dt>${t('staff.license.expires')}</dt><dd>${expiryText(v, license.expires_at)}</dd></div>
<div><dt>${t('staff.license.key')}</dt><dd><span class="license-last4">PRSLY-…-${license.key_last4}</span></dd></div>
<div><dt>${t('staff.license.locale')}</dt><dd>${LOCALE_NAMES[license.locale] ?? license.locale}</dd></div>
<div><dt>${t('staff.license.created')}</dt><dd>${formatDate(license.created_at, fmt)}</dd></div>
</dl>
${license.note ? html`<p class="request-text">${license.note}</p>` : ''}
</section>
<section class="card card--flush" aria-labelledby="activations">
<div class="request"><h2 class="card__title" id="activations">${t('staff.license.activations')}</h2></div>
${
	active.length
		? html`<ul role="list">
${active.map(
	(a) => html`<li class="request">
<div class="request__body">
<span class="request__text">${a.site_name || a.site_url}</span>
<span class="request__meta">${a.site_url} · ${t('staff.license.versions', { wp: a.wp_version || '?', plugin: a.plugin_version || '?' })} · ${t('staff.license.last_seen', { when: when(v, a.last_seen_at) })}</span>
</div>
<form class="inline-form" method="post" action="${action}/activations/${a.id}/deactivate">
${csrfField(v)}
<button class="button button--outline" type="submit">${t('staff.license.deactivate')}</button>
</form>
</li>`,
)}
</ul>`
		: html`<p class="empty">${t('staff.license.no_activations')}</p>`
}
${
	inactive.length
		? html`<details class="request"><summary>${t.n('staff.license.inactive', inactive.length)}</summary>
<ul role="list">
${inactive.map((a) => html`<li class="request__meta">${a.site_url} · ${t('staff.license.deactivated_on', { when: when(v, /** @type {number} */ (a.deactivated_at)) })}</li>`)}
</ul>
</details>`
		: ''
}
</section>
</div>
<div class="columns__side">
<form class="card" method="post" action="${action}/expiry">
${csrfField(v)}
<h2 class="card__title">${t('staff.license.renew_heading')}</h2>
<div class="field">
<label class="field__label" for="l-new-expiry">${t('staff.license.expires')}</label>
<input class="input" id="l-new-expiry" name="expires_at" type="date" value="${addYears(base, 1)}">
</div>
<label class="checkbox"><input type="checkbox" name="no_expiry" value="1"> <span>${t('staff.license.no_expiry_box')}</span></label>
<button class="button" type="submit">${t('staff.license.renew_save')}</button>
</form>
<form class="card" method="post" action="${action}/plan">
${csrfField(v)}
<h2 class="card__title">${t('staff.license.plan_heading')}</h2>
<div class="field">
<label class="visually-hidden" for="l-change-plan">${t('staff.site.plan')}</label>
<select class="select" id="l-change-plan" name="plan">
${LICENSE_PLAN_IDS.map((id) => option(id, license.plan, planOption(v, id)))}
</select>
<span class="field__hint">${t('staff.license.plan_hint')}</span>
</div>
<button class="button button--outline" type="submit">${t('staff.license.plan_save')}</button>
</form>
<form class="card" method="post" action="${action}/status">
${csrfField(v)}
<h2 class="card__title">${license.status === 'revoked' ? t('staff.license.reactivate_heading') : t('staff.license.revoke_heading')}</h2>
<p class="field__hint">${license.status === 'revoked' ? t('staff.license.reactivate_hint') : t('staff.license.revoke_hint')}</p>
<input type="hidden" name="status" value="${license.status === 'revoked' ? 'active' : 'revoked'}">
<button class="button button--outline" type="submit">${license.status === 'revoked' ? t('staff.license.reactivate') : t('staff.license.revoke')}</button>
</form>
<section class="card" aria-labelledby="download-heading">
<h2 class="card__title" id="download-heading">${t('staff.license.download_heading')}</h2>
${
	download
		? html`<div class="field">
<label class="field__label" for="download-link">${t('staff.license.download_link', { version: download.version })}</label>
<input class="input" id="download-link" type="text" readonly value="${download.url}">
<span class="field__hint">${t('staff.license.download_hint')}</span>
</div>
<button class="button button--outline js-only" type="button" data-copy="download-link">${t('staff.license.copy')}</button>`
		: release
			? html`<form method="get" action="${action}"><input type="hidden" name="download" value="1"><button class="button button--outline" type="submit">${t('staff.license.download_get')}</button></form>`
			: html`<p class="field__hint">${t('staff.license.download_none')}</p>`
}
</section>
<form class="card" method="post" action="${action}/regenerate">
${csrfField(v)}
<h2 class="card__title">${t('staff.license.regenerate_heading')}</h2>
<p class="field__hint">${t('staff.license.regenerate_hint')}</p>
<label class="checkbox"><input type="checkbox" name="send_email" value="1" checked> <span>${t('staff.license.send_email')}</span></label>
<button class="button button--outline" type="submit">${t('staff.license.regenerate')}</button>
</form>
<form class="card" method="post" action="${action}/customer">
${csrfField(v)}
<h2 class="card__title">${t('staff.license.customer_heading')}</h2>
${customerFields(v, license)}
<button class="button button--outline" type="submit">${t('staff.site.save')}</button>
</form>
</div>
</div>`;

	return layout(v, { title, main, area: 'staff', current: 'licenses' });
}
