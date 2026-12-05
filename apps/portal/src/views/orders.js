// Buying Pressley Pro: the public order form and order page, and the staff
// list and detail of orders.
import { formatDateTime as formatDate } from '../dates.js';
import { html, safe } from '../html.js';
import { LOCALE_NAMES } from '../i18n/index.js';
import { planName, sitesLimit } from '../licenses.js';
import { formatEur, formatIban, orderTitle, paypalTarget } from '../orders.js';
import { csrfField, layout, notice } from './layout.js';

/** @typedef {import('./layout.js').ViewContext} ViewContext */
/** @typedef {import('../orders.js').Order} Order */

/**
 * @typedef {object} BuyForm
 * @property {string} offer   "plan:term"
 * @property {string} method
 * @property {string} customer_name
 * @property {string} company
 * @property {string} customer_email
 * @property {string} country
 * @property {string} tax_id
 * @property {string} note
 */

/**
 * @param {ViewContext} v
 * @param {{ form: BuyForm, offers: import('../orders.js').Offer[], methods: import('../orders.js').PaymentMethod[], error?: string }} data
 */
export function buyPage(v, { form, offers, methods, error = '' }) {
	const { t } = v;
	const eur = (/** @type {number} */ amount) => formatEur(amount, t.intl);
	const yearly = offers.filter((o) => o.term === 'year');
	const lifetime = offers.filter((o) => o.term === 'lifetime');
	const radio = (/** @type {import('../orders.js').Offer} */ o) => {
		const value = `${o.plan}:${o.term}`;
		return html`<label class="checkbox"><input type="radio" name="offer" value="${value}"${value === form.offer ? safe(' checked') : ''} required> <span><strong>${planName(o.plan)}</strong> · ${t('buy.sites', { sites: sitesLimit(o.plan) })} · <strong>${eur(o.amount)}</strong> ${t(o.term === 'lifetime' ? 'buy.once' : 'buy.per_year')}</span></label>`;
	};

	const main = methods.length
		? html`<h1 class="page-title">${t('buy.heading')}</h1>
<form class="card" method="post" action="/buy" novalidate>
${csrfField(v)}
${notice('error', error)}
<p class="muted">${t('buy.intro')}</p>
<fieldset class="field">
<legend class="field__label">${t('buy.yearly')}</legend>
${yearly.map(radio)}
<p class="field__hint">${t('buy.yearly_hint')}</p>
</fieldset>
${
	lifetime.length
		? html`<fieldset class="field">
<legend class="field__label">${t('buy.lifetime')}</legend>
${lifetime.map(radio)}
<p class="field__hint">${t('buy.lifetime_hint')}</p>
</fieldset>`
		: ''
}
<fieldset class="field">
<legend class="field__label">${t('buy.method')}</legend>
${methods.map(
	(m) => html`<label class="checkbox"><input type="radio" name="method" value="${m}"${m === form.method ? safe(' checked') : ''} required> <span>${t(`order.method.${m}`)}</span></label>`,
)}
</fieldset>
<div class="field">
<label class="field__label" for="b-name">${t('buy.name')}</label>
<input class="input" id="b-name" name="customer_name" type="text" maxlength="120" autocomplete="name" required value="${form.customer_name}">
</div>
<div class="field">
<label class="field__label" for="b-email">${t('login.email')}</label>
<input class="input" id="b-email" name="customer_email" type="email" maxlength="254" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" required value="${form.customer_email}">
<p class="field__hint">${t('buy.email_hint')}</p>
</div>
<div class="field">
<label class="field__label" for="b-country">${t('buy.country')}</label>
<input class="input" id="b-country" name="country" type="text" maxlength="60" autocomplete="country-name" required value="${form.country}">
</div>
<div class="field">
<label class="field__label" for="b-company">${t('buy.company')}</label>
<input class="input" id="b-company" name="company" type="text" maxlength="120" autocomplete="organization" value="${form.company}">
</div>
<div class="field">
<label class="field__label" for="b-tax">${t('buy.tax_id')}</label>
<input class="input" id="b-tax" name="tax_id" type="text" maxlength="40" value="${form.tax_id}">
<p class="field__hint">${t('buy.invoice_hint')}</p>
</div>
<div class="field">
<label class="field__label" for="b-note">${t('buy.note')}</label>
<textarea class="textarea" id="b-note" name="note" rows="3" maxlength="1000">${form.note}</textarea>
</div>
<div class="visually-hidden" aria-hidden="true">
<label for="b-website">Website</label>
<input id="b-website" name="website" type="text" tabindex="-1" autocomplete="off">
</div>
<p class="muted small">${t('buy.how')}</p>
<div class="form-row">
<button class="button" type="submit">${t('buy.submit')}</button>
</div>
</form>`
		: html`<h1 class="page-title">${t('buy.heading')}</h1>
<div class="card"><p>${t('buy.error.closed')}</p>${v.config.contactEmail ? html`<p><a href="mailto:${v.config.contactEmail}">${v.config.contactEmail}</a></p>` : ''}</div>`;

	return layout(v, { title: t('buy.title'), width: 'text', main });
}

/**
 * Payment instructions as page markup.
 * @param {ViewContext} v
 * @param {Order} order
 */
function instructions(v, order) {
	const { t, config } = v;
	const amount = formatEur(order.amount_eur, t.intl);
	if (order.method === 'paypal') {
		const target = paypalTarget(config, order.amount_eur);
		return html`<p>${t('order.pay.paypal', { amount, target: target.label })}</p>
<p>${t('order.pay.reference_note', { reference: order.reference })}</p>
<div class="form-row"><a class="button" href="${target.href}" rel="noopener noreferrer" target="_blank">${t('order.pay.paypal_button')}</a></div>`;
	}
	return html`<p>${t('order.pay.transfer', { amount })}</p>
<dl class="facts">
<div><dt>IBAN</dt><dd>${formatIban(config.paymentIban)}</dd></div>
${config.paymentHolder ? html`<div><dt>${t('order.holder')}</dt><dd>${config.paymentHolder}</dd></div>` : ''}
<div><dt>${t('order.amount')}</dt><dd>${amount}</dd></div>
<div><dt>${t('order.reference')}</dt><dd>${order.reference}</dd></div>
</dl>
<p>${t('order.pay.reference_note', { reference: order.reference })}</p>`;
}

/**
 * The customer's order page: reference and how to pay, or that it is done.
 * @param {ViewContext} v
 * @param {{ order: Order }} data
 */
export function orderPage(v, { order }) {
	const { t } = v;
	const body =
		order.status === 'paid'
			? html`<p role="status">${t('order.paid')}</p>`
			: order.status === 'cancelled'
				? html`<p>${t('order.cancelled')}</p>`
				: html`<p class="muted">${t('order.thanks')}</p>
<p class="license-key">${order.reference}</p>
${instructions(v, order)}
<p class="muted">${t('mail.order.next')}</p>`;
	return layout(v, {
		title: t('order.title', { reference: order.reference }),
		width: 'text',
		main: html`<h1 class="page-title">${t('order.title', { reference: order.reference })}</h1>
<div class="card">
<p><strong>${orderTitle(t, order)}</strong> · ${formatEur(order.amount_eur, t.intl)}</p>
${body}
${v.config.contactEmail ? html`<p class="muted small">${t('order.questions')} <a href="mailto:${v.config.contactEmail}">${v.config.contactEmail}</a></p>` : ''}
</div>`,
	});
}

/**
 * @param {ViewContext} v
 * @param {Order['status']} status
 */
function statusChip(v, status) {
	const kind = status === 'paid' ? 'license-active' : status === 'cancelled' ? 'license-revoked' : 'license-expired';
	return html`<span class="chip chip--${kind}">${v.t(`order.status.${status}`)}</span>`;
}

/**
 * @param {ViewContext} v
 * @param {{ orders: Order[], status: string, pending: number, paging: { page: number, hasNext: boolean } }} data
 */
export function ordersStaffPage(v, { orders, status, pending, paging }) {
	const { t } = v;
	const fmt = { locale: t.intl, timeZone: v.config.timeZone };
	const query = (/** @type {number} */ page) => `/staff/orders?${new URLSearchParams({ status, page: String(page) })}`;
	const tab = (/** @type {string} */ value, /** @type {string} */ label) =>
		html`<a class="nav-link" href="/staff/orders?status=${value}"${value === status ? safe(' aria-current="page"') : ''}>${label}</a>`;

	const main = html`<div class="page-head">
<h1 class="page-title">${t('staff.orders.title')}</h1>
<span class="muted">${t.n('staff.orders.pending_count', pending)}</span>
</div>
<nav class="card toolbar" aria-label="${t('staff.filter.status')}">
${tab('pending', t('order.status.pending'))}
${tab('paid', t('order.status.paid'))}
${tab('cancelled', t('order.status.cancelled'))}
${tab('all', t('staff.filter.all'))}
</nav>
<section class="card card--flush" aria-label="${t('staff.orders.title')}">
${
	orders.length
		? html`<div class="table-wrap"><table class="table">
<thead><tr><th scope="col">${t('order.reference')}</th><th scope="col">${t('staff.license.customer')}</th><th scope="col">${t('staff.site.plan')}</th><th scope="col">${t('order.amount')}</th><th scope="col">${t('buy.method')}</th><th scope="col">${t('staff.orders.date')}</th><th scope="col">${t('staff.filter.status')}</th></tr></thead>
<tbody>
${orders.map(
	(o) => html`<tr>
<td><a href="/staff/orders/${o.id}">${o.reference}</a></td>
<td>${o.customer_name}<br><span class="muted small">${o.customer_email}</span></td>
<td>${orderTitle(t, o)}</td>
<td>${formatEur(o.amount_eur, t.intl)}</td>
<td>${t(`order.method.${o.method}`)}</td>
<td>${formatDate(o.created_at, fmt)}</td>
<td>${statusChip(v, o.status)}</td>
</tr>`,
)}
</tbody>
</table></div>`
		: html`<p class="empty">${t('staff.orders.empty')}</p>`
}
${
	paging.page > 1 || paging.hasNext
		? html`<nav class="pager" aria-label="${t('staff.orders.title')}">
${paging.page > 1 ? html`<a href="${query(paging.page - 1)}" rel="prev">${t('staff.pager.prev')}</a>` : html`<span></span>`}
${paging.hasNext ? html`<a href="${query(paging.page + 1)}" rel="next">${t('staff.pager.next')}</a>` : ''}
</nav>`
		: ''
}
</section>`;

	return layout(v, { title: t('staff.orders.title'), main, area: 'staff', current: 'orders' });
}

/**
 * @param {ViewContext} v
 * @param {{ order: Order, saved?: string }} data
 */
export function orderStaffPage(v, { order, saved = '' }) {
	const { t } = v;
	const fmt = { locale: t.intl, timeZone: v.config.timeZone };
	const action = `/staff/orders/${order.id}`;
	const main = html`<p><a class="back-link" href="/staff/orders">${t('staff.orders.back')}</a></p>
<div class="page-head">
<h1 class="page-title">${order.reference}</h1>
${statusChip(v, order.status)}
</div>
${notice('success', saved)}
<section class="card" aria-label="${t('staff.license.details')}">
<dl class="facts">
<div><dt>${t('staff.site.plan')}</dt><dd>${orderTitle(t, order)}</dd></div>
<div><dt>${t('order.amount')}</dt><dd>${formatEur(order.amount_eur, t.intl)}</dd></div>
<div><dt>${t('buy.method')}</dt><dd>${t(`order.method.${order.method}`)}</dd></div>
<div><dt>${t('staff.orders.date')}</dt><dd>${formatDate(order.created_at, fmt)}</dd></div>
<div><dt>${t('buy.name')}</dt><dd>${order.customer_name}</dd></div>
<div><dt>${t('login.email')}</dt><dd><a href="mailto:${order.customer_email}">${order.customer_email}</a></dd></div>
<div><dt>${t('buy.company')}</dt><dd>${order.company || '—'}</dd></div>
<div><dt>${t('buy.country')}</dt><dd>${order.country || '—'}</dd></div>
<div><dt>${t('buy.tax_id')}</dt><dd>${order.tax_id || '—'}</dd></div>
<div><dt>${t('staff.license.locale')}</dt><dd>${LOCALE_NAMES[order.locale] ?? order.locale}</dd></div>
${order.paid_at ? html`<div><dt>${t('staff.orders.paid_at')}</dt><dd>${formatDate(order.paid_at, fmt)}</dd></div>` : ''}
</dl>
${order.note ? html`<p class="request-text">${order.note}</p>` : ''}
</section>
${
	order.status === 'pending'
		? html`<section class="card" aria-labelledby="order-actions">
<h2 class="card__title" id="order-actions">${t('staff.orders.actions')}</h2>
<p class="muted">${t('staff.orders.paid_hint')}</p>
<div class="form-row">
<form class="inline-form" method="post" action="${action}/paid">
${csrfField(v)}
<button class="button" type="submit">${t('staff.orders.mark_paid')}</button>
</form>
<form class="inline-form" method="post" action="${action}/cancel">
${csrfField(v)}
<button class="button button--outline" type="submit">${t('staff.orders.cancel')}</button>
</form>
</div>
</section>`
		: ''
}
${order.license_id ? html`<p><a class="button button--outline" href="/staff/licenses/${order.license_id}">${t('staff.orders.open_license')}</a></p>` : ''}`;

	return layout(v, { title: order.reference, main, area: 'staff', current: 'orders' });
}
