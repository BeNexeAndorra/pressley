// Time-zone aware date helpers. Timestamps are stored as epoch milliseconds;
// "this month", "today" and every formatted date use the configured TIME_ZONE.

const DAY_MS = 86_400_000;

/** @type {Map<string, Intl.DateTimeFormat>} */
const formatters = new Map();

/**
 * @param {string} locale
 * @param {Intl.DateTimeFormatOptions} options
 */
function formatter(locale, options) {
	const key = `${locale}|${JSON.stringify(options)}`;
	let fmt = formatters.get(key);
	if (!fmt) {
		fmt = new Intl.DateTimeFormat(locale, options);
		formatters.set(key, fmt);
	}
	return fmt;
}

/**
 * Calendar fields of an instant in a time zone.
 * @param {number} ms
 * @param {string} timeZone
 * @returns {{ year: number, month: number, day: number, hour: number, minute: number, second: number }}
 */
export function zonedParts(ms, timeZone) {
	const parts = formatter('en-u-ca-gregory', {
		timeZone,
		hourCycle: 'h23',
		year: 'numeric',
		month: 'numeric',
		day: 'numeric',
		hour: 'numeric',
		minute: 'numeric',
		second: 'numeric',
	}).formatToParts(new Date(ms));
	/** @type {Record<string, number>} */
	const out = {};
	for (const part of parts) if (part.type !== 'literal') out[part.type] = Number(part.value);
	return { year: out.year, month: out.month, day: out.day, hour: out.hour, minute: out.minute, second: out.second };
}

/**
 * Epoch milliseconds of a wall-clock time in a time zone.
 * @param {string} timeZone
 * @param {number} year
 * @param {number} month 1-12 (values outside the range roll over)
 * @param {number} [day]
 * @param {number} [hour]
 * @param {number} [minute]
 * @returns {number}
 */
export function zonedTime(timeZone, year, month, day = 1, hour = 0, minute = 0) {
	const wall = Date.UTC(year, month - 1, day, hour, minute);
	const offsetAt = (/** @type {number} */ ms) => {
		const p = zonedParts(ms, timeZone);
		return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
	};
	let result = wall - offsetAt(wall);
	// Second pass settles the offset around daylight-saving changes.
	result = wall - offsetAt(result);
	return result;
}

/**
 * The calendar month containing `ms`.
 * @param {number} ms
 * @param {string} timeZone
 * @returns {{ year: number, month: number }}
 */
export function monthOf(ms, timeZone) {
	const { year, month } = zonedParts(ms, timeZone);
	return { year, month };
}

/**
 * Half-open range [start, end) of a calendar month in a time zone.
 * @param {number} year
 * @param {number} month 1-12
 * @param {string} timeZone
 * @returns {{ year: number, month: number, start: number, end: number }}
 */
export function monthRange(year, month, timeZone) {
	return { year, month, start: zonedTime(timeZone, year, month, 1), end: zonedTime(timeZone, year, month + 1, 1) };
}

/**
 * Parse "YYYY-MM".
 * @param {string} value
 * @returns {{ year: number, month: number } | null}
 */
export function parseYearMonth(value) {
	const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(value);
	if (!match) return null;
	const year = Number(match[1]);
	if (year < 2020 || year > 2100) return null;
	return { year, month: Number(match[2]) };
}

/**
 * @param {number} year
 * @param {number} month
 */
export function formatYearMonth(year, month) {
	return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/**
 * Shift a year/month pair by a number of months.
 * @param {{ year: number, month: number }} ym
 * @param {number} delta
 */
export function addMonths(ym, delta) {
	const index = ym.year * 12 + (ym.month - 1) + delta;
	return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** @param {string} text */
function capitalise(text) {
	return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}

/**
 * Friendly timestamp: "Today, 11:05", "Yesterday, 17:48", "Monday, 16:30",
 * then "12 Nov, 16:30" and, for other years, "12 Nov 2025, 16:30".
 * @param {number} ms
 * @param {{ locale: string, timeZone: string, now: number }} options
 * @returns {string}
 */
export function formatWhen(ms, { locale, timeZone, now }) {
	const then = zonedParts(ms, timeZone);
	const today = zonedParts(now, timeZone);
	const days = Math.round((Date.UTC(today.year, today.month - 1, today.day) - Date.UTC(then.year, then.month - 1, then.day)) / DAY_MS);
	const date = new Date(ms);
	const time = formatter(locale, { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(date);

	let day;
	if (days === 0 || days === 1) {
		day = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-days, 'day');
	} else if (days > 1 && days < 7) {
		day = formatter(locale, { timeZone, weekday: 'long' }).format(date);
	} else if (then.year === today.year) {
		day = formatter(locale, { timeZone, day: 'numeric', month: 'short' }).format(date);
	} else {
		day = formatter(locale, { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(date);
	}
	return `${capitalise(day)}, ${time}`;
}

/**
 * Machine-readable timestamp for <time datetime>.
 * @param {number} ms
 */
export function isoDateTime(ms) {
	return new Date(ms).toISOString();
}

/**
 * "25 November 2026" style date.
 * @param {number} ms
 * @param {{ locale: string, timeZone: string }} options
 */
export function formatDate(ms, { locale, timeZone }) {
	return formatter(locale, { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(ms));
}

/**
 * "25 Nov, 10:40" style date and time.
 * @param {number} ms
 * @param {{ locale: string, timeZone: string }} options
 */
export function formatDateTime(ms, { locale, timeZone }) {
	return formatter(locale, { timeZone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));
}

/**
 * Standalone month name, capitalised: "November", "Novembre".
 * @param {number} year
 * @param {number} month
 * @param {string} locale
 */
export function monthName(year, month, locale) {
	return capitalise(formatter(locale, { timeZone: 'UTC', month: 'long' }).format(new Date(Date.UTC(year, month - 1, 15))));
}

/**
 * "November 2026" / "novembre del 2026", as the locale writes it inside a sentence.
 * @param {number} year
 * @param {number} month
 * @param {string} locale
 */
export function monthYear(year, month, locale) {
	return formatter(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(Date.UTC(year, month - 1, 15)));
}

/**
 * The month as it reads inside a sentence such as "the report {month}":
 * en "November", ca "de novembre" / "d'octubre", es "de noviembre",
 * fr "de novembre" / "d'octobre". Apostrophes are straight, like the dictionaries.
 * @param {number} year
 * @param {number} month
 * @param {string} locale
 */
export function monthInSentence(year, month, locale) {
	const date = new Date(Date.UTC(year, month - 1, 1));
	const name = formatter(locale, { timeZone: 'UTC', month: 'long' }).format(date);
	const language = locale.slice(0, 2);
	if (language === 'ca') {
		// Intl knows the Catalan elision rules: "1 de novembre", "1 d’octubre".
		return formatter(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(date).replace(/^\d+\s+/, '').replace('’', "'");
	}
	if (language === 'es') return `de ${name}`;
	if (language === 'fr') return /^[aeiouhâàéèêîôû]/i.test(name) ? `d'${name}` : `de ${name}`;
	return capitalise(name);
}

/**
 * The first day of a month as it reads after "renews on": en "1 December",
 * ca "1 de desembre", es "1 de diciembre", fr "1er décembre".
 * @param {number} year
 * @param {number} month
 * @param {string} locale
 */
export function firstOfMonth(year, month, locale) {
	const date = new Date(Date.UTC(year, month - 1, 1));
	if (locale.slice(0, 2) === 'fr') {
		return `1er ${formatter(locale, { timeZone: 'UTC', month: 'long' }).format(date)}`;
	}
	return formatter(locale, { timeZone: 'UTC', day: 'numeric', month: 'long' }).format(date);
}

/**
 * Split minutes into hours and minutes.
 * @param {number} minutes
 */
export function splitMinutes(minutes) {
	return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
}
