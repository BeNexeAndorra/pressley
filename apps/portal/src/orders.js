// BeNexe Pressley Pro orders. A visitor picks a plan on /buy and gets a reference
// (PRS-XXXXXX) with payment instructions: bank transfer or PayPal. When the
// money arrives, staff mark the order paid; that issues the licence through
// `issueLicense` and emails the key. Nothing here talks to a bank or to PayPal.
import { createHash, randomBytes, randomInt } from 'node:crypto';

import { translator } from './i18n/index.js';
import { LICENSE_PLANS, addYears, isLicensePlan, issueLicense, planName, sendLicenseEmail, sitesLimit, todayIn } from './licenses.js';
import { renderMail } from './mail-template.js';

/**
 * @typedef {'year' | 'lifetime'} OrderTerm
 * @typedef {'transfer' | 'paypal'} PaymentMethod
 * @typedef {{ plan: import('./licenses.js').LicensePlanId, term: OrderTerm, amount: number }} Offer
 *
 * @typedef {object} Order
 * @property {number} id
 * @property {string} reference
 * @property {string} plan
 * @property {OrderTerm} term
 * @property {number} amount_eur
 * @property {PaymentMethod} method
 * @property {string} customer_name
 * @property {string} company
 * @property {string} customer_email
 * @property {string} country
 * @property {string} tax_id
 * @property {string} note
 * @property {string} locale
 * @property {'pending' | 'paid' | 'cancelled'} status
 * @property {number | null} license_id
 * @property {number} created_at
 * @property {number} updated_at
 * @property {number | null} paid_at
 * @property {number | null} terms_accepted_at
 * @property {string} terms_version
 * @property {0 | 1} delivery_consent
 */

export const ORDER_STATUSES = /** @type {const} */ (['pending', 'paid', 'cancelled']);
export const PAYMENT_METHODS = /** @type {const} */ (['transfer', 'paypal']);

/**
 * One-time price of the founder (lifetime) licences, in euros. Only the plans
 * listed here are sold for life; the yearly prices come from LICENSE_PLANS.
 * @type {Readonly<Partial<Record<import('./licenses.js').LicensePlanId, number>>>}
 */
export const LIFETIME_PRICES_EUR = Object.freeze({ solo: 149, studio: 349 });

/**
 * What can be bought right now. Lifetime licences disappear once
 * `config.lifetimeLimit` of them have been paid.
 * @param {import('./db.js').Db} db
 * @param {import('./config.js').Config} config
 * @returns {Offer[]}
 */
export function currentOffers(db, config) {
	/** @type {Offer[]} */
	const offers = Object.values(LICENSE_PLANS).map((plan) => ({ plan: plan.id, term: 'year', amount: plan.price_year_eur }));
	if (lifetimeLeft(db, config) > 0) {
		for (const [plan, amount] of Object.entries(LIFETIME_PRICES_EUR)) {
			offers.push({ plan: /** @type {import('./licenses.js').LicensePlanId} */ (plan), term: 'lifetime', amount: Number(amount) });
		}
	}
	return offers;
}

/**
 * @param {import('./db.js').Db} db
 * @param {import('./config.js').Config} config
 */
export function lifetimeLeft(db, config) {
	const row = db.get("SELECT COUNT(*) AS n FROM orders WHERE term = 'lifetime' AND status = 'paid'");
	return Math.max(0, config.lifetimeLimit - Number(row.n));
}

/**
 * @param {Offer[]} offers
 * @param {unknown} plan
 * @param {unknown} term
 */
export function findOffer(offers, plan, term) {
	return offers.find((o) => o.plan === plan && o.term === term);
}

/** Payment methods the configuration turns on. @param {import('./config.js').Config} config @returns {PaymentMethod[]} */
export function paymentMethods(config) {
	return PAYMENT_METHODS.filter((m) => (m === 'transfer' ? Boolean(config.paymentIban) : Boolean(config.paymentPaypal)));
}

/** Crockford base32 without the letters that read like digits. */
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

/** @returns {string} PRS-XXXXXX */
export function generateReference() {
	let body = '';
	for (let i = 0; i < 6; i += 1) body += ALPHABET[randomInt(ALPHABET.length)];
	return `PRS-${body}`;
}

/** @param {string} token */
export function hashOrderToken(token) {
	return createHash('sha256').update(token).digest('hex');
}

/** "IBAN AD71 0003 1101 1037 9211 0102" grouping, for reading aloud and copying. @param {string} iban */
export function formatIban(iban) {
	return iban.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * Euros for display: "49 €", "5,90 €".
 * @param {number} amount
 * @param {string} intl
 */
export function formatEur(amount, intl) {
	return new Intl.NumberFormat(intl, { style: 'currency', currency: 'EUR', minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 }).format(amount);
}

/**
 * Where to pay by PayPal: a paypal.me link (with the amount) or the address.
 * @param {import('./config.js').Config} config
 * @param {number} amount
 * @returns {{ href: string, label: string }}
 */
export function paypalTarget(config, amount) {
	const value = config.paymentPaypal;
	if (/^https:\/\//i.test(value)) {
		const url = new URL(value);
		const href = /paypal\.me$/i.test(url.hostname) ? `${url.origin}${url.pathname.replace(/\/+$/, '')}/${amount}EUR` : url.href;
		return { href, label: `${url.hostname}${url.pathname.replace(/\/+$/, '')}` };
	}
	return { href: 'https://www.paypal.com/myaccount/transfer/homepage/pay', label: value };
}

/**
 * @typedef {object} NewOrder
 * @property {Offer} offer
 * @property {PaymentMethod} method
 * @property {string} customerName
 * @property {string} company
 * @property {string} customerEmail  already normalised
 * @property {string} country
 * @property {string} taxId
 * @property {string} note
 * @property {string} locale
 * @property {string} termsVersion  version of the conditions of sale the customer accepted
 */

/**
 * Store a new order. The token for its public page is only in the return value.
 * @param {import('./db.js').Db} db
 * @param {NewOrder} input
 * @param {number} now
 * @returns {{ order: Order, token: string }}
 */
export function createOrder(db, input, now) {
	const token = randomBytes(24).toString('base64url');
	return db.transaction(() => {
		let reference = generateReference();
		for (let tries = 0; db.get('SELECT 1 FROM orders WHERE reference = ?', reference); tries += 1) {
			if (tries > 20) throw new Error('Could not find a free order reference');
			reference = generateReference();
		}
		const id = db.run(
			`INSERT INTO orders (reference, token_hash, plan, term, amount_eur, method, customer_name, company, customer_email, country, tax_id, note,
			                     locale, status, created_at, updated_at, terms_accepted_at, terms_version, delivery_consent)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, 1)`,
			reference,
			hashOrderToken(token),
			input.offer.plan,
			input.offer.term,
			input.offer.amount,
			input.method,
			input.customerName,
			input.company,
			input.customerEmail,
			input.country,
			input.taxId,
			input.note,
			input.locale,
			now,
			now,
			now,
			input.termsVersion,
		).lastInsertRowid;
		db.audit(now, input.customerEmail, 'order.create', { order: id, reference, plan: input.offer.plan, term: input.offer.term, amount: input.offer.amount, method: input.method, terms: input.termsVersion, delivery_consent: true });
		return { order: /** @type {Order} */ (getOrder(db, id)), token };
	});
}

/** @param {import('./db.js').Db} db @param {number} id @returns {Order | undefined} */
export function getOrder(db, id) {
	return db.get('SELECT * FROM orders WHERE id = ?', id);
}

/** @param {import('./db.js').Db} db @param {string} token @returns {Order | undefined} */
export function getOrderByToken(db, token) {
	if (!/^[A-Za-z0-9_-]{32}$/.test(token)) return undefined;
	return db.get('SELECT * FROM orders WHERE token_hash = ?', hashOrderToken(token));
}

/**
 * Mark a pending order paid, issue its licence and email the key. Returns
 * undefined when the order was no longer pending (a second click, say).
 * @param {{ db: import('./db.js').Db, config: import('./config.js').Config, mailer: import('./mailer.js').Mailer,
 *   now: () => number, log: { error: (m: string) => void } }} app
 * @param {Order} order
 * @param {{ now: number, actor: string, userId: number | null }} by
 * @returns {{ license: import('./licenses.js').License, key: string } | undefined}
 */
export function markOrderPaid(app, order, { now, actor, userId }) {
	const { db } = app;
	// Claim the order first so two clicks can never issue two licences.
	const claimed = db.run("UPDATE orders SET status = 'paid', paid_at = ?, updated_at = ?, handled_by = ? WHERE id = ? AND status = 'pending'", now, now, userId, order.id).changes;
	if (claimed !== 1) return undefined;
	try {
		if (!isLicensePlan(order.plan)) throw new Error('Invalid licence plan');
		const expiresAt = order.term === 'lifetime' ? null : addYears(todayIn(now, app.config.timeZone), 1);
		const note = [`${order.reference}`, order.company, order.country, order.tax_id].filter(Boolean).join(' · ');
		const issued = issueLicense(
			db,
			{ plan: order.plan, customerName: order.customer_name, customerEmail: order.customer_email, note, locale: order.locale, expiresAt, createdBy: userId },
			{ now, actor },
		);
		db.transaction(() => {
			db.run('UPDATE orders SET license_id = ? WHERE id = ?', issued.license.id, order.id);
			db.audit(now, actor, 'order.paid', { order: order.id, reference: order.reference, license: issued.license.id });
		});
		sendLicenseEmail(app, issued.license, issued.key);
		db.audit(now, actor, 'license.email', { license: issued.license.id, to: issued.license.customer_email });
		return issued;
	} catch (error) {
		db.run("UPDATE orders SET status = 'pending', paid_at = NULL, updated_at = ?, handled_by = NULL WHERE id = ?", now, order.id);
		throw error;
	}
}

/**
 * @param {import('./db.js').Db} db
 * @param {Order} order
 * @param {{ now: number, actor: string, userId: number | null }} by
 * @returns {boolean} false when the order was not pending
 */
export function cancelOrder(db, order, { now, actor, userId }) {
	return db.transaction(() => {
		const changed = db.run("UPDATE orders SET status = 'cancelled', updated_at = ?, handled_by = ? WHERE id = ? AND status = 'pending'", now, userId, order.id).changes;
		if (changed === 1) db.audit(now, actor, 'order.cancel', { order: order.id, reference: order.reference });
		return changed === 1;
	});
}

/**
 * "Studio · 25 websites · 1 year"
 * @param {import('./i18n/index.js').Translator} t
 * @param {{ plan: string, term: string }} order
 */
export function orderTitle(t, order) {
	return t('order.title_line', { plan: planName(order.plan), sites: sitesLimit(order.plan), term: t(order.term === 'lifetime' ? 'order.term_lifetime' : 'order.term_year') });
}

/** @param {import('./config.js').Config} config @param {string} token */
export function orderUrl(config, token) {
	return new URL(`/buy/order/${token}`, config.baseUrl).href;
}

/**
 * Payment instructions as plain lines, shared by the email and the page.
 * @param {import('./i18n/index.js').Translator} t
 * @param {import('./config.js').Config} config
 * @param {Order} order
 * @returns {string[]}
 */
export function paymentLines(t, config, order) {
	const amount = formatEur(order.amount_eur, t.intl);
	if (order.method === 'paypal') {
		const target = paypalTarget(config, order.amount_eur);
		return [t('order.pay.paypal', { amount, target: target.label }), t('order.pay.reference_note', { reference: order.reference })];
	}
	return [
		t('order.pay.transfer', { amount }),
		t('order.pay.iban', { iban: formatIban(config.paymentIban) }),
		...(config.paymentHolder ? [t('order.pay.holder', { holder: config.paymentHolder })] : []),
		t('order.pay.reference_note', { reference: order.reference }),
	];
}

/**
 * "Sold by BeNexe S.L. · NRT … · address", or '' when the seller is not configured.
 * @param {import('./i18n/index.js').Translator} t
 * @param {import('./config.js').Config} config
 */
export function sellerLine(t, config) {
	const { name, taxId, address } = config.seller;
	if (!name) return '';
	return t('legal.seller', { seller: [name, taxId && t('legal.tax_id', { id: taxId }), address].filter(Boolean).join(' · ') });
}

/**
 * Email to the customer with the reference and how to pay.
 * @param {{ config: import('./config.js').Config, order: Order, token: string }} input
 */
export function orderMail({ config, order, token }) {
	const t = translator(order.locale);
	return renderMail({
		t,
		config,
		subject: t('mail.order.subject', { reference: order.reference }),
		greeting: t('mail.hello_name', { name: order.customer_name }),
		paragraphs: [t('mail.order.body', { order: orderTitle(t, order), amount: formatEur(order.amount_eur, t.intl) }), ...paymentLines(t, config, order)],
		code: order.reference,
		followUp: [t('mail.order.next')],
		button: { href: orderUrl(config, token), label: t('mail.order.button') },
		notes: [
			t('mail.order.ignore'),
			t('mail.order.accepted', { version: order.terms_version }),
			...(config.termsUrl[order.locale] ? [t('legal.terms_at', { url: config.termsUrl[order.locale] })] : []),
			...(sellerLine(t, config) ? [sellerLine(t, config)] : []),
		],
	});
}

/**
 * Email to the shop owner: who ordered what, with a button to the order in the staff area.
 * @param {{ config: import('./config.js').Config, order: Order }} input
 */
export function orderStaffMail({ config, order }) {
	const t = translator(config.defaultLocale);
	const who = [order.customer_name, order.company, order.customer_email, order.country, order.tax_id].filter(Boolean).join(' · ');
	return renderMail({
		t,
		config,
		subject: t('mail.order_staff.subject', { reference: order.reference, amount: formatEur(order.amount_eur, t.intl) }),
		greeting: t('mail.hello'),
		paragraphs: [
			t('mail.order_staff.body', { order: orderTitle(t, order), amount: formatEur(order.amount_eur, t.intl), method: t(`order.method.${order.method}`) }),
			who,
			...(order.note ? [order.note] : []),
		],
		code: order.reference,
		followUp: [t('mail.order_staff.next')],
		button: { href: new URL(`/staff/orders/${order.id}`, config.baseUrl).href, label: t('mail.order_staff.button') },
	});
}

/**
 * Send both emails in the background. Failures are logged without the content.
 * @param {{ mailer: import('./mailer.js').Mailer, config: import('./config.js').Config, log: { error: (m: string) => void } }} app
 * @param {Order} order
 * @param {string} token
 */
export function sendOrderEmails(app, order, token) {
	const fail = (/** @type {string} */ what) => (/** @type {unknown} */ error) => {
		app.log.error(`${what} email could not be sent: ${error instanceof Error ? error.message : 'unknown error'}`);
	};
	app.mailer.send({ to: order.customer_email, ...orderMail({ config: app.config, order, token }) }).catch(fail('order'));
	if (app.config.ordersEmail) {
		app.mailer.send({ to: app.config.ordersEmail, ...orderStaffMail({ config: app.config, order }) }).catch(fail('order notification'));
	}
}

