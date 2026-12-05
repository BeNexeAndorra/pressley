// Page shell shared by every screen: header, main landmark, footer with the
// language switcher.
import { html, safe } from '../html.js';
import { LOCALE_NAMES } from '../i18n/index.js';

/**
 * What every view receives.
 * @typedef {object} ViewContext
 * @property {import('../i18n/index.js').Translator} t
 * @property {string} locale
 * @property {import('../config.js').Config} config
 * @property {string} csrf            CSRF token for forms on this page
 * @property {import('../store.js').User | null} user
 * @property {string} path            current path and query, for "next" fields
 * @property {number} now
 * @property {(name: string) => string} asset  versioned URL of a static file
 */

/** The logo from brand/logo.svg, sized as in the mockup header. Decorative next to the word mark. */
export const LOGO = safe(
	'<svg width="32" height="32" viewBox="0 0 36 36" aria-hidden="true" focusable="false"><rect width="36" height="36" rx="9" fill="#0E1A2B"/><path d="M7 12 L16 16.5 L16 19.5 L7 24 Z" fill="#E3C47E"/><path d="M29 12 L20 16.5 L20 19.5 L29 24 Z" fill="#E3C47E"/><rect x="15.5" y="15" width="5" height="6" rx="1.5" fill="#C9A24A"/></svg>',
);

/**
 * Hidden CSRF field for a POST form.
 * @param {ViewContext} v
 */
export function csrfField(v) {
	return html`<input type="hidden" name="_csrf" value="${v.csrf}">`;
}

/**
 * @param {ViewContext} v
 * @param {object} page
 * @param {string} page.title
 * @param {import('../html.js').SafeHtml} page.main
 * @param {'client' | 'staff' | 'public'} [page.area]
 * @param {string} [page.current]  key of the active staff nav item
 * @param {'narrow' | 'text' | 'shop' | ''} [page.width]  shop: full-bleed public order pages in the ne-xe.com style
 * @param {import('../store.js').Site | null} [page.site]   the site being viewed
 * @param {import('../store.js').Site[]} [page.sites]       sites the user can switch between
 * @param {import('../html.js').SafeHtml} [page.inlineStyles]  only for the downloadable report: a
 *   self-contained file with no navigation, forms, scripts or tokens
 * @returns {import('../html.js').SafeHtml}
 */
export function layout(v, { title, main, area = 'public', current = '', width = '', site = null, sites = [], inlineStyles }) {
	const { t } = v;
	const home = v.user?.role === 'staff' && area === 'staff' ? '/staff' : '/';

	const head = inlineStyles
		? inlineStyles
		: html`<link rel="stylesheet" href="${v.asset('tokens.css')}">
<link rel="stylesheet" href="${v.asset('app.css')}">
<link rel="icon" href="${v.asset('logo.svg')}" type="image/svg+xml">
<script src="${v.asset('app.js')}" defer></script>${width === 'shop' ? html`\n<script src="${v.asset('buy.js')}" defer></script>` : ''}`;

	return html`<!doctype html>
<html lang="${v.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${title} · Pressley</title>
${head}
</head>
<body${width === 'shop' ? safe(' class="shop"') : ''}>
${
	inlineStyles
		? html`<header class="site-header">
<div class="site-header__inner">
<span class="brand">${LOGO}<span class="brand__name">Pressley</span></span>
${site ? html`<span class="site-header__site">${site.name}</span>` : ''}
</div>
</header>`
		: html`<a class="skip-link" href="#main">${t('nav.skip')}</a>
<header class="site-header">
<div class="site-header__inner">
<a class="brand" href="${home}">${LOGO}<span class="brand__name">Pressley</span></a>
${headerNav(v, { area, current, site, sites })}
</div>
</header>`
}
<main id="main" class="page${width ? ` page--${width}` : ''}" tabindex="-1">
${main}
</main>
${inlineStyles ? '' : footer(v)}
</body>
</html>
`;
}

/**
 * @param {ViewContext} v
 * @param {{ area: string, current: string, site: import('../store.js').Site | null, sites: import('../store.js').Site[] }} options
 */
function headerNav(v, { area, current, site, sites }) {
	const { t, user } = v;
	if (!user) return '';

	const signOut = html`<form class="inline-form" method="post" action="/logout">${csrfField(v)}<button class="link-button" type="submit">${t('nav.sign_out')}</button></form>`;

	if (area === 'staff') {
		const link = (/** @type {string} */ href, /** @type {string} */ key, /** @type {string} */ id) =>
			html`<a class="nav-link" href="${href}"${current === id ? safe(' aria-current="page"') : ''}>${t(key)}</a>`;
		return html`<nav class="site-header__nav" aria-label="${t('nav.main')}">
${link('/staff', 'nav.queue', 'queue')}
${link('/staff/sites', 'nav.sites', 'sites')}
${link('/staff/orders', 'nav.orders', 'orders')}
${link('/staff/licenses', 'nav.licenses', 'licenses')}
${link('/staff/releases', 'nav.releases', 'releases')}
${signOut}
</nav>`;
	}

	const siteLabel =
		sites.length > 1 && site
			? html`<form class="site-switch" method="get" action="/">
<label class="visually-hidden" for="site-switch">${t('nav.site_switcher')}</label>
<select class="select select--auto" id="site-switch" name="site">
${sites.map((s) => html`<option value="${s.key}"${s.id === site.id ? safe(' selected') : ''}>${s.name}</option>`)}
</select>
<button class="button button--outline" type="submit">${t('nav.switch')}</button>
</form>`
			: site
				? html`<span class="site-header__site">${site.name}</span>`
				: '';

	return html`<div class="site-header__nav">
${siteLabel}
${user.role === 'staff' ? html`<a class="nav-link" href="/staff">${t('nav.queue')}</a>` : ''}
${signOut}
</div>`;
}

/** @param {ViewContext} v */
function footer(v) {
	const { t } = v;
	return html`<footer class="site-footer">
<p>${t('footer.about')}</p>
<form class="languages" method="post" action="/locale" aria-label="${t('footer.language')}">
${csrfField(v)}
<input type="hidden" name="next" value="${v.path}">
${Object.entries(LOCALE_NAMES).map(
	([code, name]) =>
		html`<button class="languages__button" type="submit" name="locale" value="${code}" lang="${code}"${code === v.locale ? safe(' aria-current="true"') : ''}>${name}</button>`,
)}
</form>
</footer>`;
}

/**
 * A notice banner. `kind` picks the colour and the live-region role.
 * @param {'success' | 'error' | 'info'} kind
 * @param {string} message
 */
export function notice(kind, message) {
	if (!message) return '';
	if (kind === 'error') return html`<p class="notice notice--error" role="alert">${message}</p>`;
	return html`<p class="notice${kind === 'info' ? ' notice--info' : ''}" role="status">${message}</p>`;
}
