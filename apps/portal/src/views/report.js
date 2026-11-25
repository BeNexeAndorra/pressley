// Monthly report: a clean page that prints well (see the print rules in
// app.css). `?download=1` serves the same markup with the styles inlined so the
// saved file stands on its own.
import { addMonths, formatDate, formatDateTime, formatYearMonth, isoDateTime, monthYear } from '../dates.js';
import { html, httpUrl, safe } from '../html.js';
import { duration, usageText } from './dashboard.js';
import { LOGO, layout } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */

/**
 * @typedef {{ id: number, summary: string, object_title: string, area: string, tool: string, client: string,
 *   channel: string, requested_by: string, status: string, at: number, request_id: number | null }} ChangeRow
 */

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {import('../store.js').Site} data.site
 * @param {import('../store.js').Site[]} data.sites
 * @param {{ year: number, month: number, start: number, end: number }} data.period
 * @param {import('../plans.js').Usage} data.usage
 * @param {import('../store.js').RequestRow[]} data.done
 * @param {ChangeRow[]} data.changes
 * @param {boolean} data.hasNext          whether a later month can be opened
 * @param {string} [data.inlineCss]       set for the downloadable file
 */
export function reportPage(v, { site, sites, period, usage, done, changes, hasNext, inlineCss }) {
	const { t } = v;
	const fmt = { locale: t.intl, timeZone: v.config.timeZone };
	const siteQuery = `site=${encodeURIComponent(site.key)}`;
	const ym = formatYearMonth(period.year, period.month);
	const prev = addMonths(period, -1);
	const next = addMonths(period, 1);
	const periodLabel = monthYear(period.year, period.month, t.intl);
	const plan = usage.plan;
	const standalone = Boolean(inlineCss);

	const origin = (/** @type {ChangeRow} */ c) => {
		if (c.channel === 'assistant') return c.client || t('origin.assistant');
		return t(`channel.${c.channel}`);
	};
	const where = (/** @type {ChangeRow} */ c) => [...new Set([c.object_title, c.area].filter(Boolean))].join(' · ');

	const actions = standalone
		? ''
		: html`<div class="report-head no-print">
<a class="back-link" href="/?${siteQuery}">${t('report.back')}</a>
<div class="report-actions">
<a class="back-link" href="/reports/${formatYearMonth(prev.year, prev.month)}?${siteQuery}" rel="prev">${t('report.prev')}</a>
${hasNext ? html`<a class="back-link" href="/reports/${formatYearMonth(next.year, next.month)}?${siteQuery}" rel="next">${t('report.next')}</a>` : ''}
<a class="button button--outline" href="/reports/${ym}?${siteQuery}&amp;download=1">${t('report.download')}</a>
<button class="button js-only" type="button" data-print>${t('report.print')}</button>
</div>
</div>`;

	const main = html`${actions}
<div class="report-brand">${LOGO}<span class="brand__name">Pressley</span></div>
<div class="page-head">
<h1 class="page-title">${t('report.heading', { period: periodLabel })}</h1>
</div>
<section class="card" aria-label="${t('report.summary')}">
<dl class="facts">
<div><dt>${t('report.site')}</dt><dd>${site.name}${site.url ? html`<br><a class="small" href="${httpUrl(site.url)}" rel="noopener noreferrer">${site.url}</a>` : ''}</dd></div>
<div><dt>${t('report.plan')}</dt><dd>${t('plan.title', { plan: t(`plan.name.${plan.id}`) })}</dd></div>
<div><dt>${t('report.period')}</dt><dd>${formatDate(period.start, fmt)} – ${formatDate(period.end - 1, fmt)}</dd></div>
<div><dt>${t('report.usage')}</dt><dd>${usageText(t, usage)}</dd></div>
</dl>
<progress class="meter" max="${usage.quota}" value="${Math.min(usage.used, usage.quota)}" aria-label="${t(plan.kind === 'count' ? 'plan.progress_changes' : 'plan.progress_time')}">${usageText(t, usage)}</progress>
<p class="muted small">${
		plan.kind === 'count'
			? t('report.breakdown_changes', { requests: usage.doneRequests, assistant: usage.assistantChanges })
			: t('report.breakdown_time', { requests: usage.doneRequests, time: duration(t, usage.minutes) })
	}</p>
</section>
<section class="card card--flush" aria-labelledby="report-done">
<div class="request"><h2 class="card__title" id="report-done">${t('report.done_heading')}</h2></div>
${
	done.length
		? html`<ul role="list">
${done.map(
	(r) => html`<li class="request">
<div class="request__body">
<span class="request__text">${r.text}</span>
<span class="request__meta"><time datetime="${isoDateTime(r.done_at ?? r.updated_at)}">${formatDateTime(r.done_at ?? r.updated_at, fmt)}</time> · ${t(`channel.${r.channel}`)}${r.minutes_spent ? html` · ${duration(t, r.minutes_spent)}` : ''}</span>
${r.done_summary ? html`<span class="request__summary">${r.done_summary}</span>` : ''}
</div>
<span class="chip chip--done">${t('status.done')}</span>
</li>`,
)}
</ul>`
		: html`<p class="empty">${t('report.done_empty')}</p>`
}
</section>
<section class="card card--flush" aria-labelledby="report-changes">
<div class="request"><div class="request__body"><h2 class="card__title" id="report-changes">${t('report.changes_heading')}</h2><p class="request__meta">${t('report.changes_note')}</p></div></div>
${
	changes.length
		? html`<ul role="list">
${changes.map(
	(c) => html`<li class="request">
<div class="request__body">
<span class="request__text">${c.summary || c.object_title || c.tool || t('report.change_untitled')}</span>
<span class="request__meta"><time datetime="${isoDateTime(c.at)}">${formatDateTime(c.at, fmt)}</time>${where(c) ? html` · ${where(c)}` : ''} · ${origin(c)}</span>
</div>
<span class="chip chip--${c.status}">${t(`change.${c.status}`)}</span>
</li>`,
)}
</ul>`
		: html`<p class="empty">${t('report.changes_empty')}</p>`
}
</section>
<p class="muted small">${t('report.generated', { date: formatDate(v.now, fmt) })}</p>`;

	return layout(v, {
		title: t('report.title', { period: periodLabel }),
		main,
		area: 'client',
		site,
		sites: standalone ? [] : sites,
		inlineStyles: standalone ? html`<style>${safe(inlineCss ?? '')}</style>` : undefined,
	});
}
