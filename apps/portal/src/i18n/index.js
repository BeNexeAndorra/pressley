// Translations. English is the source; ca, es and fr must carry the same keys
// and placeholders (test/i18n.test.js checks this).
import ca from './ca.js';
import en from './en.js';
import es from './es.js';
import fr from './fr.js';

/** @type {Record<string, Record<string, string>>} */
export const DICTIONARIES = { en, ca, es, fr };

/** How each language names itself (never translated). */
export const LOCALE_NAMES = /** @type {Record<string, string>} */ ({
	en: 'English',
	ca: 'Català',
	es: 'Español',
	fr: 'Français',
});

/** Locale passed to Intl for dates and plural rules (day-month order for English). */
const INTL_LOCALES = /** @type {Record<string, string>} */ ({ en: 'en-GB', ca: 'ca', es: 'es', fr: 'fr' });

/** @param {string} locale */
export function intlLocale(locale) {
	return INTL_LOCALES[locale] ?? 'en-GB';
}

/** @param {unknown} locale @returns {locale is string} */
export function isLocale(locale) {
	return typeof locale === 'string' && Object.hasOwn(DICTIONARIES, locale);
}

/**
 * @typedef {((key: string, params?: Record<string, string | number>) => string) & {
 *   locale: string,
 *   intl: string,
 *   n: (key: string, count: number, params?: Record<string, string | number>) => string,
 * }} Translator
 */

/**
 * @param {string} template
 * @param {Record<string, string | number>} [params]
 */
function fill(template, params) {
	if (!params) return template;
	return template.replace(/\{(\w+)\}/g, (whole, name) => (Object.hasOwn(params, name) ? String(params[name]) : whole));
}

/**
 * Build the translate function for a locale. It returns plain text; the HTML
 * helper escapes it when it is interpolated into a page.
 * @param {string} locale
 * @returns {Translator}
 */
export function translator(locale) {
	const dictionary = DICTIONARIES[locale] ?? en;
	const plural = new Intl.PluralRules(intlLocale(locale));
	const lookup = (/** @type {string} */ key) => dictionary[key] ?? en[key];

	const t = /** @type {Translator} */ ((key, params) => fill(lookup(key) ?? key, params));
	t.locale = Object.hasOwn(DICTIONARIES, locale) ? locale : 'en';
	t.intl = intlLocale(t.locale);
	t.n = (key, count, params) => {
		const template = lookup(`${key}.${plural.select(count)}`) ?? lookup(`${key}.other`) ?? key;
		return fill(template, { count, ...params });
	};
	return t;
}
