// Buying BeNexe Pressley Pro: the public order form and order page, and the staff
// screens that mark an order paid (which issues and emails the licence) or
// cancel it.
import { normaliseEmail } from '../auth.js';
import { HttpError, serializeCookie } from '../http.js';
import { isLocale } from '../i18n/index.js';
import { ORDER_STATUSES, cancelOrder, createOrder, currentOffers, findOffer, getOrder, getOrderByToken, markOrderPaid, paymentMethods, sendOrderEmails } from '../orders.js';
import { buyPage, orderPage, orderStaffPage, ordersStaffPage } from '../views/orders.js';
import { stashKey } from './licenses.js';

/** @typedef {import('../app.js').Context} Context */

const ID = '([1-9]\\d{0,14})';
const PAGE_SIZE = 50;

/** @param {Context} ctx */
function staffUser(ctx) {
	return /** @type {import('../store.js').User} */ (ctx.user);
}

/**
 * @param {Context} ctx
 * @returns {import('../views/orders.js').BuyForm}
 */
function emptyForm(ctx) {
	const plan = ctx.url.searchParams.get('plan') ?? '';
	const term = ctx.url.searchParams.get('term') === 'lifetime' ? 'lifetime' : 'year';
	const offers = currentOffers(ctx.db, ctx.config);
	const offer = findOffer(offers, plan, term) ?? findOffer(offers, plan, 'year') ?? findOffer(offers, 'solo', 'year');
	const methods = paymentMethods(ctx.config);
	return {
		offer: offer ? `${offer.plan}:${offer.term}` : '',
		method: methods[0] ?? 'transfer',
		customer_name: '',
		company: '',
		customer_email: '',
		country: '',
		tax_id: '',
		note: '',
		accept_terms: false,
		accept_delivery: false,
	};
}

/**
 * @param {Context} ctx
 * @param {import('../views/orders.js').BuyForm} form
 * @param {{ status?: number, error?: string }} [state]
 */
function renderBuy(ctx, form, { status = 200, error = '' } = {}) {
	ctx.html(status, buyPage(ctx.view(), { form, offers: currentOffers(ctx.db, ctx.config), methods: paymentMethods(ctx.config), error }));
}

/** @type {import('../app.js').Route[]} */
export const orderRoutes = [
	{
		method: 'GET',
		path: '/buy',
		handler(ctx) {
			// Links from the website carry the visitor's language; remember it for the form post.
			const lang = ctx.url.searchParams.get('lang');
			if (!ctx.user && isLocale(lang) && lang !== ctx.locale) {
				ctx.setLocale(lang);
				ctx.setCookies.push(serializeCookie(ctx.app.cookieNames.locale, lang, { secure: ctx.config.secure, maxAge: 365 * 24 * 60 * 60 }));
			}
			renderBuy(ctx, emptyForm(ctx));
		},
	},
	{
		method: 'POST',
		path: '/buy',
		body: 'form',
		rate: { rule: 'ordersPerIp', by: 'ip' },
		handler(ctx) {
			const text = (/** @type {string} */ name, /** @type {number} */ max) => (ctx.form.get(name) ?? '').replace(/\r\n/g, '\n').trim().slice(0, max + 1);
			const form = {
				offer: ctx.form.get('offer') ?? '',
				method: ctx.form.get('method') ?? '',
				customer_name: text('customer_name', 120),
				company: text('company', 120),
				customer_email: text('customer_email', 254),
				country: text('country', 60),
				tax_id: text('tax_id', 40),
				note: text('note', 1000),
				accept_terms: ctx.form.get('accept_terms') === '1',
				accept_delivery: ctx.form.get('accept_delivery') === '1',
			};
			// Bots fill the hidden field; they get the form back and nothing is stored.
			if ((ctx.form.get('website') ?? '') !== '') return renderBuy(ctx, emptyForm(ctx));

			const methods = paymentMethods(ctx.config);
			const [plan, term] = form.offer.split(':');
			const offer = findOffer(currentOffers(ctx.db, ctx.config), plan, term);
			const email = normaliseEmail(form.customer_email);
			const method = methods.find((m) => m === form.method);
			if (!methods.length) return renderBuy(ctx, form, { status: 503, error: ctx.t('buy.error.closed') });
			if (!offer) return renderBuy(ctx, form, { status: 422, error: ctx.t('buy.error.offer') });
			if (!method) return renderBuy(ctx, form, { status: 422, error: ctx.t('buy.error.method') });
			if (!form.customer_name || form.customer_name.length > 120) return renderBuy(ctx, form, { status: 422, error: ctx.t('buy.error.name') });
			if (!email) return renderBuy(ctx, form, { status: 422, error: ctx.t('login.invalid_email') });
			if (form.country.length < 2 || form.country.length > 60) return renderBuy(ctx, form, { status: 422, error: ctx.t('buy.error.country') });
			if (form.company.length > 120 || form.tax_id.length > 40 || form.note.length > 1000) {
				return renderBuy(ctx, form, { status: 422, error: ctx.t('buy.error.too_long') });
			}
			if (!form.accept_terms || !form.accept_delivery) {
				return renderBuy(ctx, form, { status: 422, error: ctx.t('buy.error.consent') });
			}
			if (!ctx.app.hit('ordersPerEmail', email).ok) return renderBuy(ctx, form, { status: 429, error: ctx.t('buy.error.too_many') });

			const { order, token } = createOrder(
				ctx.db,
				{
					offer,
					method,
					customerName: form.customer_name,
					company: form.company,
					customerEmail: email,
					country: form.country,
					taxId: form.tax_id,
					note: form.note,
					locale: ctx.locale,
					termsVersion: ctx.config.termsVersion,
				},
				ctx.now,
			);
			sendOrderEmails(ctx.app, order, token);
			ctx.redirect(`/buy/order/${token}`);
		},
	},
	{
		// The page behind the link in the order email. It shows the reference and
		// how to pay, never the customer's details.
		method: 'GET',
		path: /^\/buy\/order\/([A-Za-z0-9_-]{32})$/,
		handler(ctx) {
			const order = getOrderByToken(ctx.db, ctx.params[0]);
			if (!order) throw new HttpError(404, 'not_found');
			if (!ctx.user && isLocale(order.locale)) ctx.setLocale(order.locale);
			ctx.html(200, orderPage(ctx.view(), { order }));
		},
	},
];

const NOTICES = /** @type {Record<string, string>} */ ({
	cancelled: 'staff.notice.order_cancelled',
	already: 'staff.notice.order_already',
});

/**
 * @param {Context} ctx
 * @returns {import('../orders.js').Order}
 */
function loadOrder(ctx) {
	const order = getOrder(ctx.db, Number(ctx.params[0]));
	if (!order) throw new HttpError(404, 'not_found');
	return order;
}

/** @type {import('../app.js').Route[]} */
export const orderStaffRoutes = [
	{
		method: 'GET',
		path: '/staff/orders',
		auth: 'staff',
		handler(ctx) {
			const query = ctx.url.searchParams;
			const wanted = query.get('status');
			const status = wanted === 'all' ? '' : ORDER_STATUSES.includes(/** @type {any} */ (wanted)) ? String(wanted) : 'pending';
			const page = Math.min(Math.max(Number.parseInt(query.get('page') ?? '1', 10) || 1, 1), 10_000);
			const rows = ctx.db.all(
				`SELECT * FROM orders WHERE (? = '' OR status = ?) ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
				status,
				status,
				PAGE_SIZE + 1,
				(page - 1) * PAGE_SIZE,
			);
			const pending = Number(ctx.db.get("SELECT COUNT(*) AS n FROM orders WHERE status = 'pending'").n);
			ctx.html(200, ordersStaffPage(ctx.view(), { orders: rows.slice(0, PAGE_SIZE), status: status || 'all', pending, paging: { page, hasNext: rows.length > PAGE_SIZE } }));
		},
	},
	{
		method: 'GET',
		path: new RegExp(`^/staff/orders/${ID}$`),
		auth: 'staff',
		handler(ctx) {
			const order = loadOrder(ctx);
			const notice = NOTICES[ctx.url.searchParams.get('saved') ?? ''];
			ctx.html(200, orderStaffPage(ctx.view(), { order, saved: notice ? ctx.t(notice) : '' }));
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/orders/${ID}/paid$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const order = loadOrder(ctx);
			const user = staffUser(ctx);
			const issued = markOrderPaid(ctx.app, order, { now: ctx.now, actor: user.email, userId: user.id });
			if (!issued) return ctx.redirect(`/staff/orders/${order.id}?saved=already`);
			ctx.redirect(`/staff/licenses/${issued.license.id}?saved=emailed&reveal=${stashKey(ctx, issued.license.id, issued.key)}`);
		},
	},
	{
		method: 'POST',
		path: new RegExp(`^/staff/orders/${ID}/cancel$`),
		auth: 'staff',
		body: 'form',
		handler(ctx) {
			const order = loadOrder(ctx);
			const user = staffUser(ctx);
			const done = cancelOrder(ctx.db, order, { now: ctx.now, actor: user.email, userId: user.id });
			ctx.redirect(`/staff/orders/${order.id}?saved=${done ? 'cancelled' : 'already'}`);
		},
	},
];
