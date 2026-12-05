// The one layout for transactional email: logo, message, button, signature.
// Table-based with inline styles so it holds up in Gmail, Outlook and Apple Mail.
// The logo travels inside the message (cid:) instead of being loaded from the
// portal, so it shows even when the mail client blocks remote images.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { html } from './html.js';

const LOGO_CID = 'pressley-logo@portal';
const LOGO = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'logo-mail.png'));

const C = {
	bg: '#fbf8f2',
	surface: '#ffffff',
	ink: '#1d2327',
	navy: '#0e1a2b',
	gold: '#c9a24a',
	border: '#e7e1d4',
	muted: '#5e574a',
};
const FONT_BODY = "Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const FONT_MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace";
const FONT_DISPLAY = "Fraunces, Georgia, 'Times New Roman', serif";

/**
 * @typedef {object} MailContent
 * @property {(key: string, vars?: Record<string, string | number>) => string} t  translator (with `.locale`)
 * @property {import('./config.js').Config} config
 * @property {string} subject
 * @property {string} greeting
 * @property {string[]} paragraphs        before the button
 * @property {string} [code]              shown in a monospace box after the paragraphs (a licence key)
 * @property {string[]} [followUp]        after the code box, before the button
 * @property {{ href: string, label: string }} [button]
 * @property {string[]} [notes]           small print after the button
 *
 * @typedef {{ subject: string, text: string, html: string, attachments: object[] }} RenderedMail
 */

/**
 * @param {MailContent} mail
 * @returns {RenderedMail}
 */
export function renderMail({ t, config, subject, greeting, paragraphs, code, followUp = [], button, notes = [] }) {
	const contact = [
		config.contactEmail && { label: t('contact.email'), value: config.contactEmail, href: `mailto:${config.contactEmail}` },
		config.contactWhatsapp && { label: 'WhatsApp', value: config.contactWhatsapp, href: `https://wa.me/${config.contactWhatsapp.replace(/[^\d]/g, '')}` },
	].filter(Boolean);
	const portalHost = new URL(config.baseUrl).host;

	const p = `margin:0 0 16px;font-family:${FONT_BODY};font-size:15px;line-height:1.6;color:${C.ink};`;
	const small = `margin:0 0 8px;font-family:${FONT_BODY};font-size:13px;line-height:1.5;color:${C.muted};`;

	const markup = html`<!doctype html>
<html lang="${t.locale}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>${subject}</title>
</head>
<body style="margin:0;padding:0;background:${C.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${paragraphs[0] ?? ''}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.bg};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
<tr><td style="padding:0 0 20px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="vertical-align:middle;"><img src="cid:${LOGO_CID}" width="40" height="40" alt="" style="display:block;border:0;border-radius:9px;"></td>
<td style="vertical-align:middle;padding-left:12px;font-family:${FONT_DISPLAY};font-size:22px;font-weight:600;color:${C.navy};">Pressley</td>
</tr></table>
</td></tr>
<tr><td style="background:${C.surface};border:1px solid ${C.border};border-radius:8px;padding:32px;">
<p style="${p}">${greeting}</p>
${paragraphs.map((text) => html`<p style="${p}">${text}</p>`)}
${code
	? html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 16px;"><tr>
<td style="background:${C.bg};border:1px solid ${C.border};border-radius:6px;padding:14px 16px;font-family:${FONT_MONO};font-size:17px;font-weight:600;letter-spacing:0.04em;color:${C.navy};word-break:break-all;">${code}</td>
</tr></table>`
	: ''}
${followUp.map((text) => html`<p style="${p}">${text}</p>`)}
${button
	? html`<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 24px;"><tr>
<td style="background:${C.navy};border-radius:6px;"><a href="${button.href}" style="display:inline-block;padding:13px 24px;font-family:${FONT_BODY};font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:6px;">${button.label}</a></td>
</tr></table>
<p style="${small}">${t('mail.button_fallback')}</p>
<p style="${small}word-break:break-all;"><a href="${button.href}" style="color:${C.navy};">${button.href}</a></p>`
	: ''}
${notes.length ? html`<div style="height:8px;line-height:8px;">&nbsp;</div>${notes.map((text) => html`<p style="${small}">${text}</p>`)}` : ''}
</td></tr>
<tr><td style="padding:24px 4px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:2px solid ${C.gold};"><tr><td style="padding-top:16px;">
<p style="margin:0 0 2px;font-family:${FONT_DISPLAY};font-size:16px;font-weight:600;color:${C.navy};">${t('mail.signature.team')}</p>
<p style="margin:0 0 10px;font-family:${FONT_BODY};font-size:13px;line-height:1.5;color:${C.muted};">${t('mail.signature.tagline')}</p>
<p style="margin:0;font-family:${FONT_BODY};font-size:13px;line-height:1.7;color:${C.muted};">
<a href="${config.baseUrl}" style="color:${C.navy};text-decoration:none;">${portalHost}</a>
${contact.map((c) => html` &nbsp;·&nbsp; ${c.label}: <a href="${c.href}" style="color:${C.navy};text-decoration:none;">${c.value}</a>`)}
<br><a href="https://www.ne-xe.com" style="color:${C.muted};text-decoration:none;">Nexe Disseny Digital</a> · Andorra
</p>
</td></tr></table>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;

	const text = [
		greeting,
		'',
		...paragraphs.flatMap((line) => [line, '']),
		...(code ? [code, ''] : []),
		...followUp.flatMap((line) => [line, '']),
		...(button ? [button.href, ''] : []),
		...notes,
		'',
		'--',
		t('mail.signature.team'),
		t('mail.signature.tagline'),
		config.baseUrl,
		...contact.map((c) => `${c.label}: ${c.value}`),
		'Nexe Disseny Digital · Andorra · https://www.ne-xe.com',
	].join('\n');

	return {
		subject,
		text,
		html: markup.toString(),
		attachments: [{ filename: 'pressley.png', content: LOGO, contentType: 'image/png', cid: LOGO_CID }],
	};
}
