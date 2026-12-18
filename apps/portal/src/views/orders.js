// Buying BeNexe Pressley Pro: the public order form and order page (in the ne-xe.com
// look: dark hero band, selectable plan cards, summary beside the form), and
// the staff list and detail of orders.
import { formatDateTime as formatDate } from '../dates.js';
import { html, safe } from '../html.js';
import { LOCALE_NAMES } from '../i18n/index.js';
import { planName, sitesLimit } from '../licenses.js';
import { formatEur, formatIban, orderTitle, paypalTarget, sellerLine } from '../orders.js';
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
 * @property {boolean} accept_terms
 * @property {boolean} accept_delivery
 */

/** What each plan includes, as i18n keys (shown on the plan cards). */
const PLAN_FEATURES = /** @type {Record<string, string[]>} */ ({
	solo: ['buy.feat.solo.1', 'buy.feat.solo.2', 'buy.feat.solo.3', 'buy.feat.solo.4'],
	studio: ['buy.feat.studio.1', 'buy.feat.studio.2', 'buy.feat.studio.3', 'buy.feat.studio.4'],
	agency: ['buy.feat.agency.1', 'buy.feat.agency.2', 'buy.feat.agency.3'],
	agency200: ['buy.feat.agency200.1', 'buy.feat.agency200.2'],
});

/** The plan most visitors should pick; it gets the "Most popular" badge. */
const POPULAR = 'studio:year';

const ICON = {
	check: safe('<svg class="buy-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 10.5l4 4 8-9" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
	bank: safe('<svg class="buy-icon buy-icon--lg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M3 9.5L12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
	wallet: safe('<svg class="buy-icon buy-icon--lg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7.5A2.5 2.5 0 016.5 5H18v3M4 7.5V17a2 2 0 002 2h14v-5M4 7.5A2.5 2.5 0 006.5 10H20v4m0 0h-4a2 2 0 010-4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
	key: safe('<svg class="buy-icon buy-icon--lg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="8" cy="15" r="4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M11 12l8-8m-3 3l2 2m-4 0l2 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'),
	doc: safe('<svg class="buy-icon buy-icon--lg" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M7 3h7l5 5v13H7zM14 3v5h5M10 13h6M10 17h6" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"/></svg>'),
	arrow: safe('<svg class="buy-icon" viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M4 10h11m-4-4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'),
};

/**
 * One selectable plan card. The radio stays in the page (screen readers and
 * keyboards use it); the card is its label.
 * @param {ViewContext} v
 * @param {import('../orders.js').Offer} o
 * @param {string} selected
 */
function planCard(v, o, selected) {
	const { t } = v;
	const value = `${o.plan}:${o.term}`;
	const id = `offer-${o.plan}-${o.term}`;
	const price = formatEur(o.amount, t.intl);
	const lifetime = o.term === 'lifetime';
	const features = lifetime ? [t('buy.feat.lifetime', { sites: sitesLimit(o.plan) }), t('buy.feat.updates_forever')] : (PLAN_FEATURES[o.plan] ?? []).map((k) => t(k));
	return html`<div class="buy-choice${lifetime ? ' buy-choice--founder' : ''}">
<input class="buy-choice__input" type="radio" name="offer" id="${id}" data-name="${planName(o.plan)}" data-sites="${t('buy.sites', { sites: sitesLimit(o.plan) })}" data-term="${t(lifetime ? 'order.term_lifetime' : 'order.term_year')}" data-price="${price}" value="${value}"${value === selected ? safe(' checked') : ''} required>
<label class="buy-choice__card" for="${id}">
${value === POPULAR ? html`<span class="buy-badge">${t('buy.popular')}</span>` : lifetime ? html`<span class="buy-badge buy-badge--founder">${t('buy.founder_badge')}</span>` : ''}
<span class="buy-choice__name">${planName(o.plan)}</span>
<span class="buy-choice__price">${price}<span class="buy-choice__per">${t(lifetime ? 'buy.once' : 'buy.per_year')}</span></span>
<span class="buy-choice__sites">${t('buy.sites', { sites: sitesLimit(o.plan) })}</span>
<span class="buy-choice__list">${features.map((f) => html`<span class="buy-choice__item">${ICON.check}<span>${f}</span></span>`)}</span>
<span class="buy-choice__pick" aria-hidden="true"><span class="buy-choice__pick-off">${t('buy.choose')}</span><span class="buy-choice__pick-on">${ICON.check} ${t('buy.chosen')}</span></span>
</label>
</div>`;
}

/**
 * Section heading with its step number.
 * @param {string} n
 * @param {string} title
 * @param {string} [hint]
 */
function stepHead(n, title, hint = '') {
	return html`<div class="buy-step"><span class="buy-step__num" aria-hidden="true">${n}</span><div><h2 class="buy-step__title">${title}</h2>${hint ? html`<p class="buy-step__hint">${hint}</p>` : ''}</div></div>`;
}

/**
 * @param {ViewContext} v
 * @param {{ form: BuyForm, offers: import('../orders.js').Offer[], methods: import('../orders.js').PaymentMethod[], error?: string }} data
 */
export function buyPage(v, { form, offers, methods, error = '' }) {
	const { t } = v;
	const yearly = offers.filter((o) => o.term === 'year');
	const lifetime = offers.filter((o) => o.term === 'lifetime');
	const chosen = offers.find((o) => `${o.plan}:${o.term}` === form.offer);

	const hero = html`<section class="buy-hero">
<div class="buy-wrap">
<p class="buy-kicker">BeNexe Pressley Pro</p>
<h1 class="buy-hero__title">${t('buy.heading')}</h1>
<p class="buy-hero__lead">${t('buy.intro')}</p>
<ul class="buy-trust" role="list">
<li>${ICON.check}<span>${t('buy.trust_pay')}</span></li>
<li>${ICON.check}<span>${t('buy.trust_key')}</span></li>
<li>${ICON.check}<span>${t('buy.trust_invoice')}</span></li>
</ul>
</div>
</section>`;

	if (!methods.length) {
		return layout(v, {
			title: t('buy.title'),
			width: 'shop',
			main: html`${hero}<section class="buy-section"><div class="buy-wrap"><div class="buy-panel"><p>${t('buy.error.closed')}</p>${v.config.contactEmail ? html`<p><a href="mailto:${v.config.contactEmail}">${v.config.contactEmail}</a></p>` : ''}</div></div></section>`,
		});
	}

	const methodCard = (/** @type {string} */ m) => html`<div class="buy-choice buy-choice--method">
<input class="buy-choice__input" type="radio" name="method" id="method-${m}" data-label="${t(`order.method.${m}`)}" value="${m}"${m === form.method ? safe(' checked') : ''} required>
<label class="buy-choice__card buy-method" for="method-${m}">
<span class="buy-method__icon">${m === 'paypal' ? ICON.wallet : ICON.bank}</span>
<span class="buy-method__text"><span class="buy-choice__name">${t(`order.method.${m}`)}</span><span class="buy-method__hint">${t(`buy.method_hint.${m}`)}</span></span>
<span class="buy-method__tick" aria-hidden="true">${ICON.check}</span>
</label>
</div>`;

	const main = html`${hero}
<form class="buy-form" method="post" action="/buy" novalidate>
${csrfField(v)}
<section class="buy-section" aria-labelledby="step-plan">
<div class="buy-wrap">
${error ? html`<div class="buy-error">${notice('error', error)}</div>` : ''}
<div class="buy-step"><span class="buy-step__num" aria-hidden="true">1</span><div><h2 class="buy-step__title" id="step-plan">${t('buy.step_plan')}</h2><p class="buy-step__hint">${t('buy.yearly_hint')}</p></div></div>
<fieldset class="buy-fieldset">
<legend class="visually-hidden">${t('buy.yearly')}</legend>
<div class="buy-grid buy-grid--plans">
${yearly.map((o) => planCard(v, o, form.offer))}
</div>
</fieldset>
${
	lifetime.length
		? html`<fieldset class="buy-fieldset buy-founder">
<legend class="buy-founder__head"><span class="buy-founder__title">${t('buy.lifetime')}</span><span class="buy-founder__hint">${t('buy.lifetime_hint')}</span></legend>
<div class="buy-grid buy-grid--founder">
${lifetime.map((o) => planCard(v, o, form.offer))}
</div>
</fieldset>`
		: ''
}
</div>
</section>
<section class="buy-section buy-section--fog" aria-labelledby="step-pay">
<div class="buy-wrap">
<div class="buy-columns">
<div class="buy-columns__main">
<div class="buy-step"><span class="buy-step__num" aria-hidden="true">2</span><div><h2 class="buy-step__title" id="step-pay">${t('buy.step_pay')}</h2></div></div>
<fieldset class="buy-fieldset">
<legend class="visually-hidden">${t('buy.method')}</legend>
<div class="buy-grid buy-grid--methods">${methods.map(methodCard)}</div>
</fieldset>
${stepHead('3', t('buy.step_details'), t('buy.email_hint'))}
<div class="buy-panel buy-fields">
<div class="buy-field">
<label class="buy-label" for="b-name">${t('buy.name')}</label>
<input class="buy-input" id="b-name" name="customer_name" type="text" maxlength="120" autocomplete="name" required value="${form.customer_name}">
</div>
<div class="buy-field">
<label class="buy-label" for="b-email">${t('login.email')}</label>
<input class="buy-input" id="b-email" name="customer_email" type="email" maxlength="254" autocomplete="email" inputmode="email" autocapitalize="none" spellcheck="false" required value="${form.customer_email}">
</div>
<div class="buy-field">
<label class="buy-label" for="b-country">${t('buy.country')}</label>
<input class="buy-input" id="b-country" name="country" type="text" maxlength="60" autocomplete="country-name" required value="${form.country}">
</div>
<div class="buy-field">
<label class="buy-label" for="b-company">${t('buy.company')}</label>
<input class="buy-input" id="b-company" name="company" type="text" maxlength="120" autocomplete="organization" value="${form.company}">
</div>
<div class="buy-field buy-field--wide">
<label class="buy-label" for="b-tax">${t('buy.tax_id')}</label>
<input class="buy-input" id="b-tax" name="tax_id" type="text" maxlength="40" aria-describedby="b-tax-hint" value="${form.tax_id}">
<p class="buy-help" id="b-tax-hint">${t('buy.invoice_hint')}</p>
</div>
<div class="buy-field buy-field--wide">
<label class="buy-label" for="b-note">${t('buy.note')}</label>
<textarea class="buy-input buy-input--area" id="b-note" name="note" rows="3" maxlength="1000">${form.note}</textarea>
</div>
<div class="visually-hidden" aria-hidden="true">
<label for="b-website">Website</label>
<input id="b-website" name="website" type="text" tabindex="-1" autocomplete="off">
</div>
</div>
${privacyNotice(v)}
</div>
<aside class="buy-columns__side" aria-labelledby="summary-title">
<div class="buy-summary">
<h2 class="buy-summary__title" id="summary-title">${t('buy.summary_title')}</h2>
<dl class="buy-summary__rows">
<div><dt>${t('buy.summary_plan')}</dt><dd><span data-summary="name">${chosen ? planName(chosen.plan) : '—'}</span></dd></div>
<div><dt>${t('buy.summary_sites')}</dt><dd><span data-summary="sites">${chosen ? t('buy.sites', { sites: sitesLimit(chosen.plan) }) : '—'}</span></dd></div>
<div><dt>${t('buy.summary_term')}</dt><dd><span data-summary="term">${chosen ? t(chosen.term === 'lifetime' ? 'order.term_lifetime' : 'order.term_year') : '—'}</span></dd></div>
<div><dt>${t('buy.method')}</dt><dd><span data-summary="method">${methods.includes(/** @type {any} */ (form.method)) ? t(`order.method.${form.method}`) : '—'}</span></dd></div>
</dl>
<div class="buy-summary__total"><span>${t('buy.summary_total')}</span><strong data-summary="price">${chosen ? formatEur(chosen.amount, t.intl) : '—'}</strong></div>
${consents(v, form)}
<button class="buy-button buy-button--block" type="submit">${t('buy.submit')} ${ICON.arrow}</button>
<p class="buy-summary__note">${t('buy.how')}</p>
</div>
</aside>
</div>
</div>
</section>
</form>
<section class="buy-section buy-how" aria-labelledby="how-title">
<div class="buy-wrap">
<h2 class="buy-how__title" id="how-title">${t('buy.how_title')}</h2>
<ol class="buy-how__steps" role="list">
<li><span class="buy-how__icon">${ICON.doc}</span><h3>${t('buy.how1_title')}</h3><p>${t('buy.how1')}</p></li>
<li><span class="buy-how__icon">${ICON.bank}</span><h3>${t('buy.how2_title')}</h3><p>${t('buy.how2')}</p></li>
<li><span class="buy-how__icon">${ICON.key}</span><h3>${t('buy.how3_title')}</h3><p>${t('buy.how3')}</p></li>
</ol>
${v.config.contactEmail ? html`<p class="buy-how__contact">${t('order.questions')} <a href="mailto:${v.config.contactEmail}">${v.config.contactEmail}</a></p>` : ''}
${legalFooter(v)}
</div>
</section>`;

	return layout(v, { title: t('buy.title'), width: 'shop', main });
}

/**
 * A value with a copy button (IBAN, reference, amount).
 * @param {ViewContext} v
 * @param {string} label
 * @param {string} value   shown
 * @param {string} [copy]  copied (defaults to the shown value)
 */
/**
 * A link to a legal page in the visitor's language, or the bare words when the URL is not configured.
 * @param {string} url
 * @param {string} label
 */
function legalLink(url, label) {
	return url ? html`<a href="${url}" target="_blank" rel="noopener">${label}</a>` : label;
}

/**
 * The two boxes the customer must tick before ordering. Never pre-ticked.
 * @param {ViewContext} v
 * @param {BuyForm} form
 */
function consents(v, form) {
	const { t, config, locale } = v;
	return html`<div class="buy-consents">
<label class="buy-consent"><input type="checkbox" name="accept_terms" value="1" required${form.accept_terms ? safe(' checked') : ''}>
<span>${t('buy.accept_terms_before')} ${legalLink(config.termsUrl[locale] ?? '', t('buy.terms_link'))} ${t('buy.accept_terms_and')} ${legalLink(config.privacyUrl[locale] ?? '', t('buy.privacy_link'))}.</span></label>
<label class="buy-consent"><input type="checkbox" name="accept_delivery" value="1" required${form.accept_delivery ? safe(' checked') : ''}>
<span>${t('buy.accept_delivery')}</span></label>
</div>`;
}

/**
 * First layer of data protection information, next to the form that collects the data.
 * @param {ViewContext} v
 */
function privacyNotice(v) {
	const { t, config, locale } = v;
	const who = config.seller.name || 'Nexe';
	const contact = config.contactEmail;
	return html`<div class="buy-privacy">
<p class="buy-privacy__title">${t('buy.privacy_title')}</p>
<dl class="buy-privacy__rows">
<div><dt>${t('buy.privacy_who')}</dt><dd>${who}</dd></div>
<div><dt>${t('buy.privacy_why')}</dt><dd>${t('buy.privacy_why_text')}</dd></div>
<div><dt>${t('buy.privacy_basis')}</dt><dd>${t('buy.privacy_basis_text')}</dd></div>
<div><dt>${t('buy.privacy_share')}</dt><dd>${t('buy.privacy_share_text')}</dd></div>
<div><dt>${t('buy.privacy_rights')}</dt><dd>${t('buy.privacy_rights_text')}${contact ? html` <a href="mailto:${contact}">${contact}</a>` : ''}. ${legalLink(config.privacyUrl[locale] ?? '', t('buy.privacy_more'))}</dd></div>
</dl>
</div>`;
}

/**
 * Who sells, with links to the conditions and the privacy policy.
 * @param {ViewContext} v
 */
function legalFooter(v) {
	const { t, config, locale } = v;
	const line = sellerLine(t, config);
	const terms = config.termsUrl[locale];
	const privacy = config.privacyUrl[locale];
	if (!line && !terms && !privacy) return '';
	return html`<p class="buy-legal">${line}${terms ? html`${line ? ' · ' : ''}<a href="${terms}" target="_blank" rel="noopener">${t('buy.terms_title')}</a>` : ''}${privacy ? html` · <a href="${privacy}" target="_blank" rel="noopener">${t('buy.privacy_link_title')}</a>` : ''}</p>`;
}

function copyRow(v, label, value, copy = value) {
	return html`<div class="buy-copy">
<dt class="buy-copy__label">${label}</dt>
<dd class="buy-copy__value"><span class="buy-copy__text">${value}</span><button class="buy-copy__button" type="button" data-copy-text="${copy}" data-copied="${v.t('order.copied')}">${v.t('order.copy')}</button></dd>
</div>`;
}

/**
 * The customer's order page: reference and how to pay, or that it is done.
 * @param {ViewContext} v
 * @param {{ order: Order }} data
 */
export function orderPage(v, { order }) {
	const { t, config } = v;
	const amount = formatEur(order.amount_eur, t.intl);
	const status = order.status;

	let body;
	if (status === 'paid' || status === 'cancelled') {
		body = html`<section class="buy-section"><div class="buy-wrap buy-wrap--narrow">
<div class="buy-panel buy-state buy-state--${status}" role="status">
<span class="buy-state__icon" aria-hidden="true">${status === 'paid' ? ICON.check : ICON.doc}</span>
<p>${t(status === 'paid' ? 'order.paid' : 'order.cancelled')}</p>
</div>
</div></section>`;
	} else {
		const paypal = order.method === 'paypal' ? paypalTarget(config, order.amount_eur) : null;
		body = html`<section class="buy-section"><div class="buy-wrap">
<div class="buy-columns">
<div class="buy-columns__main">
<div class="buy-panel">
<h2 class="buy-panel__title">${t('order.pay_title')}</h2>
<p class="buy-panel__lead">${paypal ? t('order.pay.paypal', { amount, target: paypal.label }) : t('order.pay.transfer', { amount })}</p>
<dl class="buy-copies">
${paypal ? copyRow(v, 'PayPal', paypal.label) : html`${copyRow(v, 'IBAN', formatIban(config.paymentIban), config.paymentIban)}${config.paymentHolder ? copyRow(v, t('order.holder'), config.paymentHolder) : ''}`}
${copyRow(v, t('order.amount'), amount, String(order.amount_eur))}
${copyRow(v, t('order.reference'), order.reference)}
</dl>
<p class="buy-callout">${t('order.pay.reference_note', { reference: order.reference })}</p>
${paypal ? html`<a class="buy-button" href="${paypal.href}" rel="noopener noreferrer" target="_blank">${t('order.pay.paypal_button')} ${ICON.arrow}</a>` : ''}
</div>
</div>
<aside class="buy-columns__side">
<div class="buy-summary">
<h2 class="buy-summary__title">${t('order.next_title')}</h2>
<ol class="buy-next" role="list">
<li><span class="buy-next__num" aria-hidden="true">1</span><span>${t('order.next1')}</span></li>
<li><span class="buy-next__num" aria-hidden="true">2</span><span>${t('order.next2')}</span></li>
<li><span class="buy-next__num" aria-hidden="true">3</span><span>${t('order.next3')}</span></li>
</ol>
${config.contactEmail ? html`<p class="buy-summary__note">${t('order.questions')} <a href="mailto:${config.contactEmail}">${config.contactEmail}</a></p>` : ''}
</div>
</aside>
</div>
${legalFooter(v)}
</div></section>`;
	}

	return layout(v, {
		title: t('order.title', { reference: order.reference }),
		width: 'shop',
		main: html`<section class="buy-hero buy-hero--order">
<div class="buy-wrap">
<p class="buy-kicker">${t(`order.status.${status}`)}</p>
<h1 class="buy-hero__title">${status === 'pending' ? t('order.thanks_title') : t('order.title', { reference: order.reference })}</h1>
<p class="buy-hero__lead">${orderTitle(t, order)} · ${amount}</p>
${
	status === 'pending'
		? html`<div class="buy-ref-box">
<span class="buy-ref-box__label">${t('order.thanks')}</span>
<p class="buy-ref" id="order-ref">${order.reference}</p>
<button class="buy-copy__button buy-copy__button--light" type="button" data-copy-text="${order.reference}" data-copied="${t('order.copied')}">${t('order.copy')}</button>
</div>`
		: ''
}
</div>
</section>
${body}`,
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
<div><dt>${t('staff.orders.consent')}</dt><dd>${order.terms_accepted_at ? t('staff.orders.consent_text', { when: formatDate(order.terms_accepted_at, fmt), version: order.terms_version }) : '—'}</dd></div>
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
