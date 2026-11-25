// The client screen from the approved mockup (docs/design/mockups/portal.html).
import { firstOfMonth, formatWhen, formatYearMonth, isoDateTime, monthInSentence, monthName, splitMinutes } from '../dates.js';
import { html, safe } from '../html.js';
import { ACCEPT } from '../uploads.js';
import { csrfField, layout, notice } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */

/**
 * "1 h 30 min" style duration.
 * @param {import('../i18n/index.js').Translator} t
 * @param {number} totalMinutes
 */
export function duration(t, totalMinutes) {
	const { hours, minutes } = splitMinutes(totalMinutes);
	if (hours && minutes) return t('duration.hm', { h: hours, m: minutes });
	if (hours) return t('duration.h', { h: hours });
	return t('duration.m', { m: minutes });
}

/**
 * "6 of 10 changes" or "1 h 30 min of 4 h".
 * @param {import('../i18n/index.js').Translator} t
 * @param {import('../plans.js').Usage} usage
 */
export function usageText(t, usage) {
	return usage.plan.kind === 'count'
		? t('plan.usage_changes', { used: usage.used, quota: usage.quota })
		: t('plan.usage_time', { used: duration(t, usage.used), quota: duration(t, usage.quota) });
}

/**
 * Timestamp for a request row.
 * @param {ViewContext} v
 * @param {number} ms
 */
export function when(v, ms) {
	const label =
		v.now - ms >= 0 && v.now - ms < 60_000
			? v.t('time.just_now')
			: formatWhen(ms, { locale: v.t.intl, timeZone: v.config.timeZone, now: v.now });
	return html`<time datetime="${isoDateTime(ms)}">${label}</time>`;
}

/**
 * Links to a request's attachments.
 * @param {ViewContext} v
 * @param {import('../store.js').Attachment[] | undefined} attachments
 */
export function attachmentLinks(v, attachments) {
	if (!attachments?.length) return '';
	return html`<ul class="files" role="list" aria-label="${v.t('requests.attachments')}">
${attachments.map((a) => html`<li><a href="/attachments/${a.id}">${a.original_name}</a></li>`)}
</ul>`;
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {import('../store.js').Site} data.site
 * @param {import('../store.js').Site[]} data.sites
 * @param {'open' | 'done'} data.tab
 * @param {{ open: number, done: number }} data.counts
 * @param {import('../store.js').RequestRow[]} data.requests
 * @param {Map<number, import('../store.js').Attachment[]>} data.attachments
 * @param {import('../plans.js').Usage} data.usage
 * @param {{ year: number, month: number }} data.period
 * @param {{ page: number, hasNext: boolean }} data.paging
 * @param {string} [data.draft]
 * @param {string} [data.error]
 * @param {string} [data.sent]
 */
export function dashboardPage(v, { site, sites, tab, counts, requests, attachments, usage, period, paging, draft = '', error = '', sent = '' }) {
	const { t } = v;
	const siteQuery = `site=${encodeURIComponent(site.key)}`;
	const tabLink = (/** @type {'open' | 'done'} */ id, /** @type {string} */ label) =>
		html`<a class="tab" href="/?${siteQuery}&amp;tab=${id}"${tab === id ? safe(' aria-current="page"') : ''}>${label}</a>`;
	const pageLink = (/** @type {number} */ page) => `/?${siteQuery}&tab=${tab}&page=${page}`;
	const next = { year: period.month === 12 ? period.year + 1 : period.year, month: period.month === 12 ? 1 : period.month + 1 };

	const plan = usage.plan;
	const response = plan.responseHours === null ? t('plan.response_same_day') : t('plan.response_hours', { hours: plan.responseHours });
	const renews = t('plan.renews', { date: firstOfMonth(next.year, next.month, t.intl) });

	const hasWhatsapp = Boolean(v.config.contactWhatsapp);
	const hasEmail = Boolean(v.config.contactEmail);

	const main = html`<div class="page-head">
<h1 class="page-title">${t('dashboard.title')}</h1>
<a class="button button--outline" href="/reports/${formatYearMonth(period.year, period.month)}?${siteQuery}">${t('dashboard.report_button', { month: monthInSentence(period.year, period.month, t.intl) })}</a>
</div>
<div class="columns">
<div class="columns__main">
<form class="card" method="post" action="/requests" enctype="multipart/form-data">
${csrfField(v)}
<input type="hidden" name="site" value="${site.key}">
${notice('success', sent)}
${notice('error', error)}
<label class="field__label field__label--large" for="request-text">${t('form.label')}</label>
<textarea class="textarea" id="request-text" name="text" rows="3" maxlength="5000" required placeholder="${t('form.placeholder')}" aria-describedby="attach-hint">${draft}</textarea>
<div class="form-row">
<div class="attach">
<label class="attach__label" for="request-files">${t('form.attach')}</label>
<input class="attach__input" id="request-files" name="files" type="file" multiple accept="${ACCEPT}" aria-describedby="attach-hint" data-file-input="request-files-chosen">
<span class="attach__files" id="request-files-chosen" aria-live="polite"></span>
</div>
<button class="button" type="submit">${t('form.submit')}</button>
</div>
<p class="field__hint" id="attach-hint">${t('form.attach_hint')}</p>
</form>
<section class="card card--flush" aria-label="${t('requests.section')}">
<nav class="tabs" aria-label="${t('requests.tabs_label')}">
${tabLink('open', t('requests.tab_open', { count: counts.open }))}
${tabLink('done', t('requests.tab_done', { count: counts.done }))}
</nav>
${
	requests.length
		? html`<ul role="list">
${requests.map(
	(r) => html`<li class="request">
<div class="request__body">
<span class="request__text">${r.text}</span>
<span class="request__meta">${when(v, r.created_at)} · ${t(`channel.${r.channel}`)}</span>
${r.status === 'done' && r.done_summary ? html`<span class="request__summary"><span class="muted">${t('requests.summary_label')}</span> ${r.done_summary}</span>` : ''}
${attachmentLinks(v, attachments.get(r.id))}
</div>
<span class="chip chip--${r.status}">${t(`status.${r.status}`)}</span>
</li>`,
)}
</ul>`
		: html`<p class="empty">${t(tab === 'open' ? 'requests.empty_open' : 'requests.empty_done')}</p>`
}
${
	paging.page > 1 || paging.hasNext
		? html`<nav class="pager" aria-label="${t('requests.pager')}">
${paging.page > 1 ? html`<a href="${pageLink(paging.page - 1)}" rel="prev">${t('requests.newer')}</a>` : html`<span></span>`}
${paging.hasNext ? html`<a href="${pageLink(paging.page + 1)}" rel="next">${t('requests.older')}</a>` : ''}
</nav>`
		: ''
}
</section>
</div>
<aside class="columns__side" aria-label="${t('dashboard.aside')}">
<section class="card" aria-labelledby="plan-title">
<div class="card__head">
<h2 class="card__title" id="plan-title">${t('plan.title', { plan: t(`plan.name.${plan.id}`) })}</h2>
<span class="muted small">${monthName(period.year, period.month, t.intl)}</span>
</div>
<span class="plan__usage">${usageText(t, usage)}</span>
<progress class="meter" max="${usage.quota}" value="${Math.min(usage.used, usage.quota)}" aria-label="${t(plan.kind === 'count' ? 'plan.progress_changes' : 'plan.progress_time')}">${usageText(t, usage)}</progress>
<span class="muted small">${response} ${renews}</span>
${usage.used >= usage.quota ? html`<span class="small">${t('plan.used_up')}</span>` : ''}
</section>
<section class="card" aria-labelledby="contact-title">
<h2 class="card__title" id="contact-title">${t('contact.title')}</h2>
<div class="contact">
${hasWhatsapp ? html`<div class="contact__row"><span class="contact__label">WhatsApp</span><a class="contact__value" href="https://wa.me/${v.config.contactWhatsapp.replace(/\D/g, '')}" rel="noopener noreferrer">${v.config.contactWhatsapp}</a></div>` : ''}
${hasEmail ? html`<div class="contact__row"><span class="contact__label">${t('contact.email')}</span><a class="contact__value" href="mailto:${v.config.contactEmail}">${v.config.contactEmail}</a></div>` : ''}
<div class="contact__row"><span class="contact__label">Claude</span><a class="contact__action" href="/help/assistant">${t('contact.connect')}</a></div>
</div>
</section>
</aside>
</div>`;

	return layout(v, { title: t('dashboard.title'), main, area: 'client', site, sites });
}

/**
 * Shown to a signed-in client who is not linked to any site yet.
 * @param {ViewContext} v
 */
export function noSitePage(v) {
	const { t } = v;
	return layout(v, {
		title: t('dashboard.title'),
		width: 'narrow',
		area: 'client',
		main: html`<h1 class="page-title">${t('dashboard.title')}</h1>
<div class="card"><p>${t('dashboard.no_site')}</p></div>`,
	});
}
