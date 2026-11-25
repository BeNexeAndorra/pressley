// Staff area: queue, request detail and the minimal site/user admin. Plain but
// in the same visual language as the client screen.
import { LOCALES } from '../config.js';
import { CHANNELS, STATUSES } from '../db.js';
import { formatDate } from '../dates.js';
import { html, httpUrl, safe } from '../html.js';
import { LOCALE_NAMES } from '../i18n/index.js';
import { PLANS, PLAN_IDS } from '../plans.js';
import { attachmentLinks, duration, when } from './dashboard.js';
import { csrfField, layout, notice } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */

/**
 * @param {string} value
 * @param {string} current
 * @param {string} label
 */
function option(value, current, label) {
	return html`<option value="${value}"${value === current ? safe(' selected') : ''}>${label}</option>`;
}

/**
 * One line per plan, built from the plan table.
 * @param {import('../i18n/index.js').Translator} t
 * @param {import('../plans.js').PlanId} id
 */
function planLabel(t, id) {
	const plan = PLANS[id];
	const name = t(`plan.name.${id}`);
	return plan.kind === 'count'
		? t('plan.option_count', { plan: name, quota: plan.quota, hours: plan.responseHours ?? 0 })
		: t('plan.option_time', { plan: name, hours: plan.quota / 60 });
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {(import('../store.js').RequestRow & { site_name: string })[]} data.requests
 * @param {{ status: string, site: string, channel: string }} data.filters
 * @param {import('../store.js').Site[]} data.sites
 * @param {number} data.total
 * @param {{ page: number, hasNext: boolean }} data.paging
 */
export function queuePage(v, { requests, filters, sites, total, paging }) {
	const { t } = v;
	const query = (/** @type {number} */ page) =>
		`/staff?${new URLSearchParams({ status: filters.status, site: filters.site, channel: filters.channel, page: String(page) })}`;

	const main = html`<div class="page-head">
<h1 class="page-title">${t('staff.queue.title')}</h1>
<span class="muted">${t.n('staff.queue.count', total)}</span>
</div>
<form class="card toolbar" method="get" action="/staff">
<div class="field">
<label class="field__label" for="f-status">${t('staff.filter.status')}</label>
<select class="select" id="f-status" name="status">
${option('open', filters.status, t('staff.filter.open'))}
${STATUSES.map((s) => option(s, filters.status, t(`status.${s}`)))}
${option('all', filters.status, t('staff.filter.all'))}
</select>
</div>
<div class="field">
<label class="field__label" for="f-site">${t('staff.filter.site')}</label>
<select class="select" id="f-site" name="site">
${option('', filters.site, t('staff.filter.any_site'))}
${sites.map((s) => option(s.key, filters.site, s.name))}
</select>
</div>
<div class="field">
<label class="field__label" for="f-channel">${t('staff.filter.channel')}</label>
<select class="select" id="f-channel" name="channel">
${option('', filters.channel, t('staff.filter.any_channel'))}
${CHANNELS.map((c) => option(c, filters.channel, t(`channel.${c}`)))}
</select>
</div>
<button class="button" type="submit">${t('staff.filter.apply')}</button>
</form>
<section class="card card--flush" aria-label="${t('requests.section')}">
${
	requests.length
		? html`<ul role="list">
${requests.map(
	(r) => html`<li class="request">
<div class="request__body">
<a class="request__text request__text--clamp" href="/staff/requests/${r.id}">${r.text}</a>
<span class="request__meta">#${r.id} · ${r.site_name} · ${when(v, r.created_at)} · ${t(`channel.${r.channel}`)}${r.requested_by ? html` · ${r.requested_by}` : ''}</span>
</div>
<span class="chip chip--${r.status}">${t(`status.${r.status}`)}</span>
</li>`,
)}
</ul>`
		: html`<p class="empty">${t('staff.queue.empty')}</p>`
}
${
	paging.page > 1 || paging.hasNext
		? html`<nav class="pager" aria-label="${t('requests.pager')}">
${paging.page > 1 ? html`<a href="${query(paging.page - 1)}" rel="prev">${t('staff.pager.prev')}</a>` : html`<span></span>`}
${paging.hasNext ? html`<a href="${query(paging.page + 1)}" rel="next">${t('staff.pager.next')}</a>` : ''}
</nav>`
		: ''
}
</section>`;

	return layout(v, { title: t('staff.queue.title'), main, area: 'staff', current: 'queue' });
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {import('../store.js').RequestRow} data.request
 * @param {import('../store.js').Site} data.site
 * @param {import('../store.js').Site[]} data.sites
 * @param {import('../store.js').Attachment[]} data.attachments
 * @param {string} [data.saved]
 * @param {string} [data.error]
 */
export function requestPage(v, { request, site, sites, attachments, saved = '', error = '' }) {
	const { t } = v;
	const action = `/staff/requests/${request.id}`;
	const fmt = { locale: t.intl, timeZone: v.config.timeZone };

	const main = html`<p><a class="back-link" href="/staff">${t('staff.request.back')}</a></p>
<div class="page-head">
<h1 class="page-title">${t('staff.request.title', { id: request.id })}</h1>
<span class="chip chip--${request.status}">${t(`status.${request.status}`)}</span>
</div>
${notice('success', saved)}
${notice('error', error)}
<div class="columns">
<div class="columns__main">
<section class="card" aria-label="${t('staff.request.details')}">
<p class="request-text">${request.text}</p>
<dl class="facts">
<div><dt>${t('staff.request.site')}</dt><dd><a href="/staff/sites/${site.id}">${site.name}</a></dd></div>
<div><dt>${t('staff.request.plan')}</dt><dd>${t(`plan.name.${site.plan}`)}</dd></div>
<div><dt>${t('staff.request.channel')}</dt><dd>${t(`channel.${request.channel}`)}</dd></div>
<div><dt>${t('staff.request.from')}</dt><dd>${request.requested_by || '—'}</dd></div>
<div><dt>${t('staff.request.received')}</dt><dd>${when(v, request.created_at)}</dd></div>
${request.done_at ? html`<div><dt>${t('staff.request.done_at')}</dt><dd>${when(v, request.done_at)}</dd></div>` : ''}
${request.minutes_spent !== null ? html`<div><dt>${t('staff.request.time')}</dt><dd>${duration(t, request.minutes_spent)}</dd></div>` : ''}
${request.external_id ? html`<div><dt>${t('staff.request.external_id')}</dt><dd>${request.external_id}</dd></div>` : ''}
</dl>
<h2 class="card__title">${t('staff.request.attachments')}</h2>
${attachments.length ? attachmentLinks(v, attachments) : html`<p class="muted">${t('staff.request.no_attachments')}</p>`}
</section>
</div>
<div class="columns__side">
<form class="card" method="post" action="${action}/status">
${csrfField(v)}
<h2 class="card__title">${t('staff.request.status_heading')}</h2>
<div class="field">
<label class="visually-hidden" for="status">${t('staff.filter.status')}</label>
<select class="select" id="status" name="status">
${STATUSES.map((s) => option(s, request.status, t(`status.${s}`)))}
</select>
</div>
<button class="button button--outline" type="submit">${t('staff.request.status_save')}</button>
</form>
<form class="card" method="post" action="${action}/done">
${csrfField(v)}
<h2 class="card__title">${t('staff.request.done_heading')}</h2>
<div class="field">
<label class="field__label" for="done_summary">${t('staff.request.done_summary')}</label>
<textarea class="textarea" id="done_summary" name="done_summary" rows="3" maxlength="2000" aria-describedby="done_summary-hint">${request.done_summary ?? ''}</textarea>
<span class="field__hint" id="done_summary-hint">${t('staff.request.done_summary_hint')}</span>
</div>
<div class="field">
<label class="field__label" for="minutes_spent">${t('staff.request.minutes')}</label>
<input class="input" id="minutes_spent" name="minutes_spent" type="number" inputmode="numeric" min="0" max="6000" step="1" value="${request.minutes_spent ?? ''}">
</div>
<button class="button" type="submit">${t('staff.request.done_save')}</button>
</form>
<form class="card" method="post" action="${action}/site">
${csrfField(v)}
<h2 class="card__title">${t('staff.request.reassign_heading')}</h2>
<div class="field">
<label class="field__label" for="site">${t('staff.request.site')}</label>
<select class="select" id="site" name="site">
${sites.map((s) => option(s.key, site.key, s.name))}
</select>
</div>
<button class="button button--outline" type="submit">${t('staff.request.reassign_save')}</button>
</form>
<p class="muted small">${t('staff.request.created_on', { date: formatDate(request.created_at, fmt) })}</p>
</div>
</div>`;

	return layout(v, { title: t('staff.request.title', { id: request.id }), main, area: 'staff', current: 'queue' });
}

/**
 * Fields shared by "new site" and "edit site".
 * @param {ViewContext} v
 * @param {{ name: string, key: string, url: string, plan: string, locale: string }} values
 * @param {{ keyEditable: boolean }} options
 */
function siteFields(v, values, { keyEditable }) {
	const { t } = v;
	return html`<div class="form-grid">
<div class="field">
<label class="field__label" for="site-name">${t('staff.site.name')}</label>
<input class="input" id="site-name" name="name" type="text" maxlength="120" required value="${values.name}">
</div>
${
	keyEditable
		? html`<div class="field">
<label class="field__label" for="site-key">${t('staff.site.key')}</label>
<input class="input" id="site-key" name="key" type="text" maxlength="64" required pattern="[a-z0-9][a-z0-9\\-]*[a-z0-9]" autocapitalize="none" spellcheck="false" value="${values.key}" aria-describedby="site-key-hint">
<span class="field__hint" id="site-key-hint">${t('staff.site.key_hint')}</span>
</div>`
		: ''
}
<div class="field">
<label class="field__label" for="site-url">${t('staff.site.url')}</label>
<input class="input" id="site-url" name="url" type="url" maxlength="300" placeholder="https://" value="${values.url}">
</div>
<div class="field">
<label class="field__label" for="site-plan">${t('staff.site.plan')}</label>
<select class="select" id="site-plan" name="plan">
${PLAN_IDS.map((id) => option(id, values.plan, planLabel(t, id)))}
</select>
</div>
<div class="field">
<label class="field__label" for="site-locale">${t('staff.site.locale')}</label>
<select class="select" id="site-locale" name="locale">
${LOCALES.map((code) => option(code, values.locale, LOCALE_NAMES[code]))}
</select>
</div>
</div>`;
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {(import('../store.js').Site & { users: number, open: number })[]} data.sites
 * @param {{ name: string, key: string, url: string, plan: string, locale: string }} data.form
 * @param {string} [data.error]
 */
export function sitesPage(v, { sites, form, error = '' }) {
	const { t } = v;
	const main = html`<div class="page-head">
<h1 class="page-title">${t('staff.sites.title')}</h1>
</div>
<section class="card card--flush" aria-label="${t('staff.sites.title')}">
${
	sites.length
		? html`<div class="table-wrap"><table class="table">
<thead><tr><th scope="col">${t('staff.site.name')}</th><th scope="col">${t('staff.site.key')}</th><th scope="col">${t('staff.site.plan')}</th><th scope="col">${t('staff.sites.open')}</th><th scope="col">${t('staff.sites.users')}</th></tr></thead>
<tbody>
${sites.map(
	(s) => html`<tr><td><a href="/staff/sites/${s.id}">${s.name}</a></td><td>${s.key}</td><td>${t(`plan.name.${s.plan}`)}</td><td>${s.open}</td><td>${s.users}</td></tr>`,
)}
</tbody>
</table></div>`
		: html`<p class="empty">${t('staff.sites.empty')}</p>`
}
</section>
<form class="card" method="post" action="/staff/sites">
${csrfField(v)}
<h2 class="card__title">${t('staff.sites.new')}</h2>
${notice('error', error)}
${siteFields(v, form, { keyEditable: true })}
<div class="form-row"><button class="button" type="submit">${t('staff.sites.create')}</button></div>
</form>`;

	return layout(v, { title: t('staff.sites.title'), main, area: 'staff', current: 'sites' });
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {import('../store.js').Site} data.site
 * @param {import('../store.js').User[]} data.users
 * @param {{ name: string, key: string, url: string, plan: string, locale: string }} data.form
 * @param {{ email: string, name: string, locale: string }} data.userForm
 * @param {string} [data.saved]
 * @param {string} [data.error]
 * @param {string} [data.userError]
 */
export function sitePage(v, { site, users, form, userForm, saved = '', error = '', userError = '' }) {
	const { t } = v;
	const main = html`<p><a class="back-link" href="/staff/sites">${t('staff.site.back')}</a></p>
<div class="page-head">
<h1 class="page-title">${site.name}</h1>
<a class="button button--outline" href="/?site=${site.key}">${t('staff.site.view_client')}</a>
</div>
${notice('success', saved)}
<form class="card" method="post" action="/staff/sites/${site.id}">
${csrfField(v)}
<div class="card__head">
<h2 class="card__title">${t('staff.site.details')}</h2>
<span class="muted small">${t('staff.site.key')}: ${site.key}</span>
</div>
${notice('error', error)}
${siteFields(v, form, { keyEditable: false })}
${site.url ? html`<p class="small"><a href="${httpUrl(site.url)}" rel="noopener noreferrer">${site.url}</a></p>` : ''}
<div class="form-row"><button class="button button--outline" type="submit">${t('staff.site.save')}</button></div>
</form>
<section class="card card--flush" aria-labelledby="site-users">
<div class="request"><h2 class="card__title" id="site-users">${t('staff.site.users_heading')}</h2></div>
${
	users.length
		? html`<ul role="list">
${users.map(
	(u) => html`<li class="request">
<div class="request__body"><span class="request__text">${u.name || u.email}</span><span class="request__meta">${u.email}${u.locale ? html` · ${LOCALE_NAMES[u.locale] ?? u.locale}` : ''}</span></div>
<span class="chip">${t(`role.${u.role}`)}</span>
</li>`,
)}
</ul>`
		: html`<p class="empty">${t('staff.site.no_users')}</p>`
}
</section>
<form class="card" method="post" action="/staff/sites/${site.id}/users">
${csrfField(v)}
<h2 class="card__title">${t('staff.site.add_heading')}</h2>
${notice('error', userError)}
<div class="form-grid">
<div class="field">
<label class="field__label" for="user-email">${t('login.email')}</label>
<input class="input" id="user-email" name="email" type="email" maxlength="254" required autocapitalize="none" spellcheck="false" value="${userForm.email}">
</div>
<div class="field">
<label class="field__label" for="user-name">${t('staff.site.user_name')}</label>
<input class="input" id="user-name" name="name" type="text" maxlength="120" value="${userForm.name}">
</div>
<div class="field">
<label class="field__label" for="user-locale">${t('staff.site.locale')}</label>
<select class="select" id="user-locale" name="locale">
${option('', userForm.locale, t('staff.site.locale_default'))}
${LOCALES.map((code) => option(code, userForm.locale, LOCALE_NAMES[code]))}
</select>
</div>
</div>
<label class="checkbox"><input type="checkbox" name="send_link" value="1" checked> <span>${t('staff.site.send_link')}</span></label>
<div class="form-row"><button class="button" type="submit">${t('staff.site.add')}</button></div>
</form>`;

	return layout(v, { title: site.name, main, area: 'staff', current: 'sites' });
}
