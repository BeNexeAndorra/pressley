// The one HTML helper. Every page and fragment is built with the `html` tagged
// template: interpolated values are escaped unless they are already SafeHtml
// (the result of another `html` call) or were explicitly wrapped with `safe()`.

const ESCAPES = /** @type {Record<string, string>} */ ({
	'&': '&amp;',
	'<': '&lt;',
	'>': '&gt;',
	'"': '&quot;',
	"'": '&#39;',
	'`': '&#96;',
});

/**
 * Escape text for HTML element content and quoted attribute values.
 * @param {unknown} value
 * @returns {string}
 */
export function escapeHtml(value) {
	return String(value).replace(/[&<>"'`]/g, (ch) => ESCAPES[ch]);
}

/** Markup that must not be escaped again. Only `html` and `safe` create it. */
export class SafeHtml {
	/** @param {string} value */
	constructor(value) {
		this.value = value;
		Object.freeze(this);
	}
	toString() {
		return this.value;
	}
}

/**
 * Mark a string as trusted markup. Use only for constants or markup that was
 * produced by `html`; never for user input.
 * @param {string} markup
 * @returns {SafeHtml}
 */
export function safe(markup) {
	return new SafeHtml(String(markup));
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function render(value) {
	if (value === null || value === undefined || value === false || value === true) return '';
	if (value instanceof SafeHtml) return value.value;
	if (Array.isArray(value)) return value.map(render).join('');
	return escapeHtml(value);
}

/**
 * Tagged template that escapes every interpolation.
 * Always write attributes with double quotes: `<a href="${url}">`.
 * @param {TemplateStringsArray} strings
 * @param {...unknown} values
 * @returns {SafeHtml}
 */
export function html(strings, ...values) {
	let out = strings[0];
	for (let i = 0; i < values.length; i += 1) {
		out += render(values[i]) + strings[i + 1];
	}
	return new SafeHtml(out);
}

/**
 * Return the URL only when it is an absolute http(s) URL; otherwise '#'.
 * Guards `href` attributes built from stored data against `javascript:` URLs.
 * @param {unknown} value
 * @returns {string}
 */
export function httpUrl(value) {
	try {
		const url = new URL(String(value));
		return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '#';
	} catch {
		return '#';
	}
}
