import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { LOCALES } from '../src/config.js';
import { firstOfMonth, formatWhen, monthInSentence, monthName, monthRange, zonedTime } from '../src/dates.js';
import { CHANNELS, STATUSES } from '../src/db.js';
import { pickLocale } from '../src/http.js';
import { DICTIONARIES, LOCALE_NAMES, translator } from '../src/i18n/index.js';
import { PLAN_IDS } from '../src/plans.js';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const placeholders = (/** @type {string} */ text) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('en, ca, es and fr exist and carry exactly the same keys', () => {
	assert.deepEqual(Object.keys(DICTIONARIES).sort(), [...LOCALES].sort());
	assert.deepEqual(Object.keys(LOCALE_NAMES).sort(), [...LOCALES].sort());
	const source = Object.keys(DICTIONARIES.en).sort();
	for (const locale of ['ca', 'es', 'fr']) {
		assert.deepEqual(Object.keys(DICTIONARIES[locale]).sort(), source, `${locale} keys`);
	}
});

test('every translation is filled in and keeps the placeholders of the source', () => {
	for (const [locale, dictionary] of Object.entries(DICTIONARIES)) {
		for (const [key, value] of Object.entries(dictionary)) {
			assert.ok(typeof value === 'string' && value.trim().length > 0, `${locale} ${key} is empty`);
			assert.deepEqual(placeholders(value), placeholders(DICTIONARIES.en[key]), `${locale} ${key} placeholders`);
		}
	}
});

test('translations are real translations, not copies of the English text', () => {
	// Words that are legitimately the same in several languages.
	const shared = /^(plan\.name\.|duration\.|channel\.(portal|email|whatsapp|assistant)|contact\.email|plan\.usage_time|role\.client|nav\.sites|staff\.sites\.title|staff\.filter\.site|staff\.request\.site|report\.site|report\.plan|staff\.request\.plan|staff\.site\.plan|staff\.request\.channel|staff\.filter\.channel|nav\.licenses|license\.status\.active|staff\.licenses\.count\.|staff\.license\.versions|nav\.releases|staff\.releases\.version|order\.method\.paypal|buy\.summary_(plan|sites|term)|order\.pay\.iban|staff\.orders\.pending_count\.)/;
	for (const locale of ['ca', 'es', 'fr']) {
		const same = Object.keys(DICTIONARIES.en).filter((key) => !shared.test(key) && DICTIONARIES[locale][key] === DICTIONARIES.en[key]);
		assert.deepEqual(same, [], `${locale} strings identical to English`);
	}
});

test('every key used in the source exists, including the dynamic families', () => {
	const files = [];
	const walk = (/** @type {string} */ dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.isDirectory()) {
				if (entry.name !== 'i18n') walk(join(dir, entry.name));
			} else if (entry.name.endsWith('.js')) files.push(join(dir, entry.name));
		}
	};
	walk(SRC);

	const used = new Set();
	for (const file of files) {
		const code = readFileSync(file, 'utf8');
		for (const match of code.matchAll(/\bt(?:\.n)?\(\s*'([a-z0-9_.]+)'/g)) used.add(match[1]);
		// Keys chosen at run time are still written as literals somewhere: 'form.error.empty', 'staff.notice.saved', ...
		for (const match of code.matchAll(/'((?:form\.error|staff\.error|staff\.notice|plan\.progress|plan\.response|requests\.empty|nav)\.[a-z0-9_]+)'/g)) used.add(match[1]);
	}
	assert.ok(used.size > 100, 'the scan found the keys');
	for (const key of used) {
		const exists = Object.hasOwn(DICTIONARIES.en, key) || Object.hasOwn(DICTIONARIES.en, `${key}.other`);
		assert.ok(exists, `missing key: ${key}`);
	}

	const dynamic = [
		...STATUSES.map((s) => `status.${s}`),
		...CHANNELS.map((c) => `channel.${c}`),
		...PLAN_IDS.map((p) => `plan.name.${p}`),
		...['applied', 'undone'].map((s) => `change.${s}`),
		...['client', 'staff'].map((r) => `role.${r}`),
		...[400, 403, 404, 405, 413, 429, 500].flatMap((s) => [`error.${s}.title`, `error.${s}.body`]),
		...['too_many_files', 'file_too_large', 'file_type', 'file_empty'].map((p) => `form.error.${p}`),
	];
	for (const key of dynamic) assert.ok(Object.hasOwn(DICTIONARIES.en, key), `missing key: ${key}`);
});

test('translator interpolates, pluralises and falls back to English', () => {
	const ca = translator('ca');
	assert.equal(ca('plan.usage_changes', { used: 6, quota: 10 }), '6 de 10 canvis');
	assert.equal(ca('plan.title', { plan: ca('plan.name.pro') }), 'Pla Pro');
	assert.equal(ca.n('staff.queue.count', 1), '1 petició');
	assert.equal(ca.n('staff.queue.count', 5), '5 peticions');
	assert.equal(translator('fr').n('staff.queue.count', 0), '0 demande', 'French treats zero as singular');
	assert.equal(translator('en').n('staff.queue.count', 0), '0 requests');
	assert.equal(translator('xx')('status.done'), 'Done');
	assert.equal(ca('no.such.key'), 'no.such.key');
	assert.equal(ca('plan.usage_changes', { used: '<b>' }), '<b> de {quota} canvis', 'plain text out; the HTML helper escapes it');
});

test('the mockup copy is reproduced in Catalan', () => {
	const t = translator('ca');
	assert.equal(t('dashboard.title'), 'Les teves peticions');
	assert.equal(t('dashboard.report_button', { month: monthInSentence(2026, 11, t.intl) }), "Descarrega l'informe de novembre");
	assert.equal(t('form.label'), 'Què vols canviar?');
	assert.equal(t('form.placeholder'), 'Per exemple: canvia el preu del menú de migdia a 16 € a la carta');
	assert.equal(t('form.attach'), 'Adjunta una imatge o un document');
	assert.equal(t('form.submit'), 'Envia la petició');
	assert.equal(t('requests.tab_open', { count: 2 }), 'Obertes (2)');
	assert.equal(t('requests.tab_done', { count: 3 }), 'Fetes (3)');
	assert.equal(t('requests.empty_open'), 'No hi ha peticions obertes.');
	assert.deepEqual(STATUSES.map((s) => t(`status.${s}`)), ['Rebuda', 'En curs', 'Feta']);
	assert.equal(t('channel.form'), 'Formulari');
	assert.equal(t('contact.title'), 'També pots demanar-ho per');
	assert.equal(t('contact.connect'), "Connecta'l");
	assert.equal(t('nav.sign_out'), 'Surt');
	assert.equal(`${t('plan.response_hours', { hours: 24 })} ${t('plan.renews', { date: firstOfMonth(2026, 12, t.intl) })}`, "Resposta en menys de 24 h. Es renova l'1 de desembre.");
	assert.equal(monthName(2026, 11, t.intl), 'Novembre');
});

test('dates read like the mockup in every language', () => {
	const timeZone = 'Europe/Andorra';
	const now = zonedTime(timeZone, 2026, 11, 25, 12, 0); // a Wednesday
	const at = (/** @type {number} */ d, /** @type {number} */ h, /** @type {number} */ m, year = 2026) => zonedTime(timeZone, year, 11, d, h, m);
	const expected = /** @type {Record<string, string[]>} */ ({
		en: ['Today, 11:05', 'Yesterday, 17:48', 'Monday, 16:30', '3 Nov, 09:05', '3 Nov 2025, 09:05'],
		ca: ['Avui, 11:05', 'Ahir, 17:48', 'Dilluns, 16:30', '3 de nov., 09:05', '3 de nov. del 2025, 09:05'],
		es: ['Hoy, 11:05', 'Ayer, 17:48', 'Lunes, 16:30', '3 nov, 09:05', '3 nov 2025, 09:05'],
		fr: ['Aujourd’hui, 11:05', 'Hier, 17:48', 'Lundi, 16:30', '3 nov., 09:05', '3 nov. 2025, 09:05'],
	});
	for (const [locale, strings] of Object.entries(expected)) {
		const options = { locale: translator(locale).intl, timeZone, now };
		const actual = [at(25, 11, 5), at(24, 17, 48), at(23, 16, 30), at(3, 9, 5), at(3, 9, 5, 2025)].map((ms) => formatWhen(ms, options));
		assert.deepEqual(actual, strings, locale);
	}

	// "Today" follows the portal time zone, not UTC: 00:30 local on the 25th is still the 24th in UTC.
	assert.equal(formatWhen(at(25, 0, 30), { locale: 'en-GB', timeZone, now }), 'Today, 00:30');
	assert.equal(formatWhen(at(24, 23, 59), { locale: 'en-GB', timeZone, now }), 'Yesterday, 23:59');

	assert.deepEqual(['en', 'ca', 'es', 'fr'].map((l) => monthInSentence(2026, 10, translator(l).intl)), ['October', "d'octubre", 'de octubre', "d'octobre"]);
	assert.deepEqual(['en', 'ca', 'es', 'fr'].map((l) => firstOfMonth(2027, 1, translator(l).intl)), ['1 January', '1 de gener', '1 de enero', '1er janvier']);

	// Month boundaries, including the daylight-saving months.
	const iso = (/** @type {number} */ ms) => new Date(ms).toISOString();
	assert.deepEqual([iso(monthRange(2026, 11, timeZone).start), iso(monthRange(2026, 11, timeZone).end)], ['2026-10-31T23:00:00.000Z', '2026-11-30T23:00:00.000Z']);
	assert.deepEqual([iso(monthRange(2026, 3, timeZone).start), iso(monthRange(2026, 3, timeZone).end)], ['2026-02-28T23:00:00.000Z', '2026-03-31T22:00:00.000Z']);
	assert.deepEqual([iso(monthRange(2026, 10, timeZone).start), iso(monthRange(2026, 10, timeZone).end)], ['2026-09-30T22:00:00.000Z', '2026-10-31T23:00:00.000Z']);
	assert.equal(iso(monthRange(2026, 12, timeZone).end), '2026-12-31T23:00:00.000Z');
});

test('Accept-Language picks the best supported language', () => {
	assert.equal(pickLocale('es-ES,es;q=0.9,en;q=0.8', LOCALES), 'es');
	assert.equal(pickLocale('de-DE,de;q=0.9,fr;q=0.5,en;q=0.7', LOCALES), 'en');
	assert.equal(pickLocale('ca;q=0.2, fr;q=0.9', LOCALES), 'fr');
	assert.equal(pickLocale('de, it', LOCALES), null);
	assert.equal(pickLocale('en;q=0, ca', LOCALES), 'ca');
	assert.equal(pickLocale(undefined, LOCALES), null);
	assert.equal(pickLocale(';;;,,,q=', LOCALES), null);
});
