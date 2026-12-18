// Configuration comes from environment variables only (see .env.example).
import { resolve } from 'node:path';

export const LOCALES = /** @type {const} */ (['en', 'ca', 'es', 'fr']);
export const MIN_SECRET_LENGTH = 32;

export class ConfigError extends Error {
	/** @param {string[]} problems */
	constructor(problems) {
		super(`Invalid configuration:\n- ${problems.join('\n- ')}`);
		this.name = 'ConfigError';
		this.problems = problems;
	}
}

/**
 * @typedef {object} Config
 * @property {number} port
 * @property {string} host
 * @property {string} baseUrl       Public origin without a trailing slash.
 * @property {boolean} secure       True when baseUrl is https.
 * @property {string} dataDir
 * @property {string} nodeEnv
 * @property {boolean} isProduction
 * @property {boolean} trustProxy
 * @property {string} smtpUrl
 * @property {string} mailFrom
 * @property {string} intakeSecret
 * @property {string} eventsSecret
 * @property {string} downloadSecret  signs BeNexe Pressley Pro download links
 * @property {string} contactWhatsapp
 * @property {string} contactEmail
 * @property {string} defaultLocale
 * @property {string} timeZone
 * @property {string} paymentIban     shown on order instructions; '' turns bank transfer off
 * @property {string} paymentHolder   account holder shown next to the IBAN
 * @property {string} paymentPaypal   PayPal address or https://paypal.me/... link; '' turns PayPal off
 * @property {string} ordersEmail     where new orders are announced ('' = CONTACT_EMAIL)
 * @property {number} lifetimeLimit   founder (lifetime) licences on sale; 0 hides them
 * @property {{ name: string, taxId: string, address: string }} seller  who sells Pro (order form, emails)
 * @property {Record<string, string>} termsUrl    conditions of sale, per locale ('' = not set)
 * @property {Record<string, string>} privacyUrl  privacy policy, per locale ('' = not set)
 * @property {string} termsVersion  stored with each order the customer accepts
 * @property {string[]} warnings
 */

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {Config}
 */
export function loadConfig(env = process.env) {
	const problems = [];
	const warnings = [];
	const get = (/** @type {string} */ name) => (env[name] ?? '').trim();

	const nodeEnv = get('NODE_ENV') || 'development';
	const isProduction = nodeEnv === 'production';

	const port = get('PORT') === '' ? 8787 : Number(get('PORT'));
	if (!Number.isInteger(port) || port < 0 || port > 65535) problems.push('PORT must be an integer between 0 and 65535');
	const host = get('HOST') || '127.0.0.1';

	let baseUrl = get('BASE_URL');
	if (!baseUrl) {
		if (isProduction) problems.push('BASE_URL is required in production (for example https://portal.example.com)');
		baseUrl = `http://${host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host}:${port}`;
	}
	let secure = false;
	try {
		const parsed = new URL(baseUrl);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('scheme');
		if (parsed.pathname !== '/' || parsed.search || parsed.hash || parsed.username || parsed.password) {
			problems.push('BASE_URL must be an origin only (scheme, host and optional port; no path, query or credentials)');
		}
		secure = parsed.protocol === 'https:';
		baseUrl = parsed.origin;
	} catch {
		problems.push('BASE_URL must be a valid http(s) URL');
	}
	if (isProduction && !secure) warnings.push('BASE_URL is not https: session cookies will not be marked Secure');

	const secret = (/** @type {string} */ name) => {
		const value = get(name);
		if (!value) {
			if (isProduction) problems.push(`${name} is required in production`);
			else warnings.push(`${name} is not set: the endpoint that uses it answers 503`);
		} else if (value.length < MIN_SECRET_LENGTH) {
			if (isProduction) problems.push(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
			else warnings.push(`${name} is shorter than ${MIN_SECRET_LENGTH} characters (refused in production)`);
		}
		return value;
	};
	const intakeSecret = secret('PORTAL_INTAKE_SECRET');
	const eventsSecret = secret('PORTAL_EVENTS_SECRET');
	if (isProduction && intakeSecret && intakeSecret === eventsSecret) {
		problems.push('PORTAL_INTAKE_SECRET and PORTAL_EVENTS_SECRET must be different');
	}
	const downloadSecret = secret('PORTAL_DOWNLOAD_SECRET');
	if (isProduction && downloadSecret && (downloadSecret === intakeSecret || downloadSecret === eventsSecret)) {
		problems.push('PORTAL_DOWNLOAD_SECRET must be different from PORTAL_INTAKE_SECRET and PORTAL_EVENTS_SECRET');
	}

	const smtpUrl = get('SMTP_URL');
	const mailFrom = get('MAIL_FROM') || 'Pressley <no-reply@localhost>';
	if (smtpUrl && !/^smtps?:\/\//i.test(smtpUrl)) problems.push('SMTP_URL must start with smtp:// or smtps://');
	if (isProduction && !smtpUrl) problems.push('SMTP_URL is required in production (sign-in links are never logged there)');
	if (isProduction && !get('MAIL_FROM')) problems.push('MAIL_FROM is required in production');

	const defaultLocale = get('DEFAULT_LOCALE') || 'ca';
	if (!LOCALES.includes(/** @type {any} */ (defaultLocale))) {
		problems.push(`DEFAULT_LOCALE must be one of ${LOCALES.join(', ')}`);
	}

	const timeZone = get('TIME_ZONE') || 'Europe/Andorra';
	try {
		new Intl.DateTimeFormat('en', { timeZone });
	} catch {
		problems.push('TIME_ZONE must be an IANA time zone such as Europe/Andorra');
	}

	const trustProxyRaw = get('TRUST_PROXY');
	if (trustProxyRaw && !['0', '1'].includes(trustProxyRaw)) problems.push('TRUST_PROXY must be 0 or 1');

	const paymentIban = get('PAYMENT_IBAN').replace(/\s+/g, '').toUpperCase();
	if (paymentIban && !/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(paymentIban)) problems.push('PAYMENT_IBAN must be an IBAN such as AD1200012030200359100100');
	const paymentPaypal = get('PAYMENT_PAYPAL');
	if (paymentPaypal && !/^https:\/\/(www\.)?paypal\.(me|com)\/\S+$/i.test(paymentPaypal) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(paymentPaypal)) {
		problems.push('PAYMENT_PAYPAL must be a PayPal email address or an https://paypal.me/... link');
	}
	const ordersEmail = get('ORDERS_EMAIL');
	if (ordersEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ordersEmail)) problems.push('ORDERS_EMAIL must be an email address');
	const lifetimeLimit = get('LIFETIME_LIMIT') === '' ? 100 : Number(get('LIFETIME_LIMIT'));
	if (!Number.isInteger(lifetimeLimit) || lifetimeLimit < 0) problems.push('LIFETIME_LIMIT must be a whole number (0 hides lifetime licences)');

	const termsUrl = localizedUrls(get('TERMS_URL'), 'TERMS_URL', problems);
	const privacyUrl = localizedUrls(get('PRIVACY_URL'), 'PRIVACY_URL', problems);

	if (problems.length) throw new ConfigError(problems);

	return Object.freeze({
		port,
		host,
		baseUrl,
		secure,
		dataDir: resolve(get('DATA_DIR') || './data'),
		nodeEnv,
		isProduction,
		trustProxy: trustProxyRaw === '1',
		smtpUrl,
		mailFrom,
		intakeSecret,
		eventsSecret,
		downloadSecret,
		contactWhatsapp: get('CONTACT_WHATSAPP'),
		contactEmail: get('CONTACT_EMAIL'),
		defaultLocale,
		timeZone,
		paymentIban,
		paymentHolder: get('PAYMENT_HOLDER'),
		paymentPaypal,
		ordersEmail: ordersEmail || get('CONTACT_EMAIL'),
		lifetimeLimit,
		seller: Object.freeze({ name: get('SELLER_NAME'), taxId: get('SELLER_TAX_ID'), address: get('SELLER_ADDRESS') }),
		termsUrl,
		privacyUrl,
		termsVersion: get('TERMS_VERSION') || '2026-12-05',
		warnings,
	});
}

/**
 * One https URL for every language, or one per language: "ca=https://…,es=https://…".
 * Missing languages fall back to the first one given.
 * @param {string} value
 * @param {string} name
 * @param {string[]} problems
 * @returns {Record<string, string>}
 */
function localizedUrls(value, name, problems) {
	/** @type {Record<string, string>} */
	const out = Object.fromEntries(LOCALES.map((l) => [l, '']));
	if (!value) return Object.freeze(out);
	const parts = value.includes('=') ? value.split(',').map((p) => p.trim().split(/=(.*)/s).slice(0, 2)) : LOCALES.map((l) => [l, value]);
	let first = '';
	for (const [locale, url] of parts) {
		if (!LOCALES.includes(/** @type {any} */ (locale)) || !/^https:\/\/\S+$/.test(url ?? '')) {
			problems.push(`${name} must be an https URL, or "ca=https://…,es=https://…" with the languages ${LOCALES.join(', ')}`);
			return Object.freeze(out);
		}
		out[locale] = url;
		first ||= url;
	}
	for (const l of LOCALES) out[l] ||= first;
	return Object.freeze(out);
}
