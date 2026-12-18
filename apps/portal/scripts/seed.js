// Seed data and first accounts.
//
//   npm run seed -- --demo                 demo from the approved mockup + one-time sign-in URLs
//   npm run seed -- --demo --json          same, machine-readable (for the screenshot script)
//   npm run seed -- --staff you@ne-xe.com --name "Your name"
//                                          create (or promote) a staff user and print a sign-in URL
//
// The URLs are single use and valid for 15 minutes, like every sign-in link.
import { parseArgs } from 'node:util';

import { createLoginToken, normaliseEmail } from '../src/auth.js';
import { ConfigError, loadConfig } from '../src/config.js';
import { monthRange, zonedParts, zonedTime } from '../src/dates.js';
import { openDatabase } from '../src/db.js';
import { createSite, ensureUser, getSiteByKey, insertRequest, linkUserToSite } from '../src/store.js';

const { values: args } = parseArgs({
	options: {
		demo: { type: 'boolean', default: false },
		staff: { type: 'string' },
		name: { type: 'string' },
		json: { type: 'boolean', default: false },
		force: { type: 'boolean', default: false },
	},
});

if (!args.demo && !args.staff) {
	console.error('Nothing to do. Use --demo and/or --staff <email> [--name <name>]. Add --json for machine-readable output.');
	process.exit(2);
}

let config;
try {
	config = loadConfig();
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	console.error(error.message);
	process.exit(1);
}
if (args.demo && config.isProduction && !args.force) {
	console.error('Refusing to load demo data with NODE_ENV=production. Pass --force if you really mean it.');
	process.exit(1);
}

const db = openDatabase(config.dataDir);
const now = Date.now();
const tz = config.timeZone;

/**
 * @param {number} userId
 * @returns {string} one-time sign-in URL
 */
function signInUrl(userId) {
	const url = new URL('/auth/verify', config.baseUrl);
	url.searchParams.set('token', createLoginToken(db, userId, now));
	return url.href;
}

/** @type {{ role: string, email: string, url: string }[]} */
const links = [];

if (args.demo) {
	db.transaction(() => {
		let site = getSiteByKey(db, 'el-roure');
		if (!site) {
			createSite(db, { key: 'el-roure', name: 'Restaurant El Roure', url: 'https://www.restaurantelroure.example', plan: 'pro', locale: 'ca' }, now);
			site = getSiteByKey(db, 'el-roure');
		} else {
			// Re-seeding resets the demo site to the mockup state.
			db.run(`UPDATE sites SET name = 'Restaurant El Roure', plan = 'pro', locale = 'ca' WHERE id = ?`, site.id);
			db.run('DELETE FROM changes WHERE site_id = ?', site.id);
			db.run('DELETE FROM requests WHERE site_id = ?', site.id);
		}
		if (!site) throw new Error('Could not create the demo site');
		const siteId = site.id;

		const anna = ensureUser(db, { email: 'anna@example.com', name: 'Anna', role: 'client' }, now).user;
		const staff = ensureUser(db, { email: 'staff@example.com', name: 'Equip Nexe', role: 'staff' }, now).user;
		linkUserToSite(db, siteId, anna.id);

		// Wall-clock times from the mockup: today, yesterday and the last Monday before that.
		const today = zonedParts(now, tz);
		const at = (/** @type {number} */ daysAgo, /** @type {number} */ hour, /** @type {number} */ minute) =>
			zonedTime(tz, today.year, today.month, today.day - daysAgo, hour, minute);
		const weekday = new Date(Date.UTC(today.year, today.month - 1, today.day)).getUTCDay(); // 0 = Sunday
		let mondayAgo = (weekday + 6) % 7; // days since Monday
		if (mondayAgo < 2) mondayAgo += 7;

		/**
		 * @param {{ text: string, channel: string, status: string, createdAt: number, by: string,
		 *   doneAt?: number, summary?: string, minutes?: number }} r
		 */
		const addRequest = (r) => {
			const id = insertRequest(db, { siteId, text: r.text, channel: r.channel, status: r.status, requestedBy: r.by, createdAt: r.createdAt }, now);
			if (r.status === 'done') {
				db.run('UPDATE requests SET done_at = ?, updated_at = ?, done_summary = ?, minutes_spent = ? WHERE id = ?', r.doneAt ?? r.createdAt, r.doneAt ?? r.createdAt, r.summary ?? null, r.minutes ?? null, id);
			}
			return id;
		};

		addRequest({ text: "Afegir el menú de Cap d'Any a la carta", channel: 'form', status: 'received', createdAt: at(0, 11, 5), by: 'anna@example.com' });
		addRequest({ text: "Canviar la foto del banner d'inici per una de Nadal", channel: 'whatsapp', status: 'in_progress', createdAt: at(0, 9, 2), by: '+376 600 000' });
		const price = addRequest({
			text: 'Preu del menú de migdia a 16 €',
			channel: 'assistant',
			status: 'done',
			createdAt: at(0, 10, 40),
			by: 'Anna',
			doneAt: at(0, 10, 41),
			summary: 'Preu actualitzat a la carta: de 15 € a 16 €.',
			minutes: 2,
		});
		const hours = addRequest({
			text: 'Horari de Nadal al peu de pàgina',
			channel: 'email',
			status: 'done',
			createdAt: at(1, 17, 48),
			by: 'anna@example.com',
			doneAt: at(1, 18, 20),
			summary: "Horari de Nadal afegit al peu de pàgina, visible fins al 7 de gener.",
			minutes: 10,
		});
		const about = addRequest({
			text: 'Revisar el text de Qui som',
			channel: 'form',
			status: 'done',
			createdAt: at(mondayAgo, 16, 30),
			by: 'anna@example.com',
			doneAt: at(mondayAgo, 17, 10),
			summary: 'Text revisat i corregit. Hem escurçat el segon paràgraf.',
			minutes: 15,
		});

		/**
		 * @param {{ id: string, request?: number, tool: string, area: string, summary: string, title: string,
		 *   client?: string, channel: string, by: string, status?: string, at: number }} c
		 */
		const addChange = (c) =>
			db.run(
				`INSERT INTO changes (site_id, external_change_id, request_id, tool, area, summary, object_title, client, channel, requested_by, status, at)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
				siteId,
				c.id,
				c.request ?? null,
				c.tool,
				c.area,
				c.summary,
				c.title,
				c.client ?? '',
				c.channel,
				c.by,
				c.status ?? 'applied',
				c.at,
			);

		addChange({ id: 'demo-0001', request: about, tool: 'pages_update', area: 'Pàgines', summary: 'Text de Qui som revisat', title: 'Qui som', channel: 'form', by: 'anna@example.com', at: at(mondayAgo, 17, 5) });
		addChange({ id: 'demo-0002', request: hours, tool: 'options_update', area: 'Peu de pàgina', summary: 'Horari de Nadal afegit', title: 'Peu de pàgina', channel: 'email', by: 'anna@example.com', at: at(1, 18, 15) });
		addChange({ id: 'demo-0003', request: price, tool: 'pages_update', area: 'Pàgines', summary: 'Preu del menú de migdia: de 15 € a 16 €', title: 'Carta', client: 'Claude Desktop', channel: 'assistant', by: 'Anna', at: at(0, 10, 41) });

		// The mockup shows "6 de 10 canvis": requests done this month plus direct assistant changes.
		const month = monthRange(today.year, today.month, tz);
		const doneThisMonth = Number(
			db.get(`SELECT COUNT(*) AS n FROM requests WHERE site_id = ? AND status = 'done' AND done_at >= ? AND done_at < ?`, siteId, month.start, month.end).n,
		);
		const direct = [
			{ summary: 'Nou plat a la carta: canelons de Nadal', title: 'Carta', area: 'Pàgines', tool: 'pages_update' },
			{ summary: 'Telèfon de reserves actualitzat', title: 'Contacte', area: 'Pàgines', tool: 'pages_update' },
			{ summary: 'Foto nova a la galeria del menjador', title: 'Galeria', area: 'Mitjans', tool: 'media_upload' },
			{ summary: "Text del banner d'inici", title: 'Inici', area: 'Pàgines', tool: 'pages_update' },
			{ summary: 'Menú de grups actualitzat', title: 'Grups', area: 'Pàgines', tool: 'pages_update' },
		];
		for (let i = 0; i < Math.max(0, 6 - doneThisMonth) && i < direct.length; i += 1) {
			const when = Math.max(month.start, at(0, 8, 10 + i * 7));
			addChange({ id: `demo-01${String(i).padStart(2, '0')}`, ...direct[i], client: 'Claude Desktop', channel: 'assistant', by: 'Anna', at: when });
		}
		addChange({ id: 'demo-0200', tool: 'theme_update', area: 'Aparença', summary: 'Color del botó de reserves', title: 'Capçalera', client: 'Claude Desktop', channel: 'assistant', by: 'Anna', status: 'undone', at: Math.max(month.start, at(0, 8, 5)) });

		db.audit(now, 'seed', 'seed.demo', { site: 'el-roure' });
		links.push({ role: 'client', email: anna.email, url: signInUrl(anna.id) }, { role: 'staff', email: staff.email, url: signInUrl(staff.id) });
	});
}

if (args.staff) {
	const email = normaliseEmail(args.staff);
	if (!email) {
		console.error('--staff needs a valid email address.');
		process.exit(2);
	}
	db.transaction(() => {
		const { user, created } = ensureUser(db, { email, name: args.name ?? '', role: 'staff' }, now);
		if (!created) db.run(`UPDATE users SET role = 'staff', name = CASE WHEN ? <> '' THEN ? ELSE name END WHERE id = ?`, args.name ?? '', args.name ?? '', user.id);
		db.audit(now, 'seed', 'seed.staff', { user: email, created });
		links.push({ role: 'staff', email, url: signInUrl(user.id) });
	});
}

db.close();

if (args.json) {
	console.log(JSON.stringify({ baseUrl: config.baseUrl, links }, null, 2));
} else {
	if (args.demo) console.log('Demo data ready: Restaurant El Roure (key el-roure), plan Pro.');
	console.log('One-time sign-in URLs (single use, valid for 15 minutes; open the link and press the button):');
	for (const link of links) console.log(`${link.role.padEnd(7)} ${link.email.padEnd(20)} ${link.url}`);
}
