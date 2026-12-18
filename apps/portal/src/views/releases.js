// Staff screen for BeNexe Pressley Pro releases: the list and the upload form.
import { html } from '../html.js';
import { when } from './dashboard.js';
import { csrfField, layout, notice } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */

/**
 * @param {number} bytes
 * @param {string} locale
 */
function megabytes(bytes, locale) {
	return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024))} MB`;
}

/**
 * @param {ViewContext} v
 * @param {object} data
 * @param {import('../releases.js').Release[]} data.releases
 * @param {string} [data.error]
 * @param {string} [data.saved]
 * @param {string} [data.changelog]
 */
export function releasesPage(v, { releases, error = '', saved = '', changelog = '' }) {
	const { t } = v;
	const main = html`<div class="page-head">
<h1 class="page-title">${t('staff.releases.title')}</h1>
</div>
${notice('success', saved)}
<section class="card card--flush" aria-label="${t('staff.releases.title')}">
${
	releases.length
		? html`<div class="table-wrap"><table class="table">
<thead><tr><th scope="col">${t('staff.releases.version')}</th><th scope="col">${t('staff.releases.requires')}</th><th scope="col">${t('staff.releases.tested')}</th><th scope="col">${t('staff.releases.requires_php')}</th><th scope="col">${t('staff.releases.size')}</th><th scope="col">${t('staff.releases.published')}</th><th scope="col"><span class="visually-hidden">${t('staff.filter.status')}</span></th></tr></thead>
<tbody>
${releases.map(
	(r) => html`<tr>
<td><strong>${r.version}</strong></td>
<td>${r.requires || '—'}</td>
<td>${r.tested || '—'}</td>
<td>${r.requires_php || '—'}</td>
<td>${megabytes(r.size, t.intl)}</td>
<td>${when(v, r.created_at)}</td>
<td>${
		r.is_current
			? html`<span class="chip chip--license-active">${t('staff.releases.current')}</span>`
			: html`<form class="inline-form" method="post" action="/staff/releases/${r.id}/current">${csrfField(v)}<button class="link-button" type="submit">${t('staff.releases.make_current')}</button></form>`
	}</td>
</tr>`,
)}
</tbody>
</table></div>`
		: html`<p class="empty">${t('staff.releases.empty')}</p>`
}
</section>
<form class="card" method="post" action="/staff/releases" enctype="multipart/form-data">
${csrfField(v)}
<h2 class="card__title">${t('staff.releases.upload_heading')}</h2>
${notice('error', error)}
<div class="field">
<label class="field__label" for="r-zip">${t('staff.releases.file')}</label>
<input class="input" id="r-zip" name="zip" type="file" accept=".zip,application/zip" required aria-describedby="r-zip-hint">
<span class="field__hint" id="r-zip-hint">${t('staff.releases.file_hint')}</span>
</div>
<div class="field">
<label class="field__label" for="r-changelog">${t('staff.releases.changelog')}</label>
<textarea class="textarea" id="r-changelog" name="changelog" rows="6" maxlength="20000" aria-describedby="r-changelog-hint">${changelog}</textarea>
<span class="field__hint" id="r-changelog-hint">${t('staff.releases.changelog_hint')}</span>
</div>
<label class="checkbox"><input type="checkbox" name="make_current" value="1" checked> <span>${t('staff.releases.make_current_box')}</span></label>
<div class="form-row"><button class="button" type="submit">${t('staff.releases.publish')}</button></div>
</form>`;

	return layout(v, { title: t('staff.releases.title'), main, area: 'staff', current: 'releases' });
}
