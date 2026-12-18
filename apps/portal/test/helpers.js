// Test helpers: an app on an ephemeral loopback port with an in-memory
// database, a controllable clock, captured mail and a tiny cookie-keeping
// client. No test touches the network beyond 127.0.0.1.
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

import { createApp } from '../src/app.js';
import { createLoginToken } from '../src/auth.js';
import { loadConfig } from '../src/config.js';
import { Db } from '../src/db.js';
import { createSite, ensureUser, getSiteByKey, linkUserToSite } from '../src/store.js';

export const INTAKE_SECRET = 'intake-secret-for-tests-0123456789abcdef';
export const EVENTS_SECRET = 'events-secret-for-tests-0123456789abcdef';
export const DOWNLOAD_SECRET = 'download-secret-for-tests-0123456789abcdef';

/** 2026-11-25 12:00 in Andorra (UTC+1). */
export const NOON = Date.UTC(2026, 10, 25, 11, 0, 0);

/**
 * @param {{ env?: Record<string, string>, limits?: object, now?: number }} [options]
 */
export async function startApp({ env = {}, limits = {}, now = NOON } = {}) {
	const dataDir = mkdtempSync(join(tmpdir(), 'pressley-portal-test-'));
	const config = loadConfig({
		NODE_ENV: 'test',
		BASE_URL: 'http://portal.test',
		DATA_DIR: dataDir,
		PORTAL_INTAKE_SECRET: INTAKE_SECRET,
		PORTAL_EVENTS_SECRET: EVENTS_SECRET,
		PORTAL_DOWNLOAD_SECRET: DOWNLOAD_SECRET,
		CONTACT_WHATSAPP: '+376 600 000',
		CONTACT_EMAIL: 'hola@nexe.example',
		DEFAULT_LOCALE: 'en',
		...env,
	});
	const db = new Db(':memory:');
	const clock = { now };
	/** @type {import('../src/mailer.js').Mail[]} */
	const mails = [];
	/** @type {string[]} */
	const logs = [];
	const app = createApp({
		config,
		db,
		mailer: { send: async (mail) => void mails.push(mail) },
		now: () => clock.now,
		log: { info: (m) => logs.push(m), error: (m) => logs.push(m) },
		limits,
	});
	const server = createServer(app.handler);
	await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
	const address = /** @type {import('node:net').AddressInfo} */ (server.address());
	const base = `http://127.0.0.1:${address.port}`;

	return {
		app,
		db,
		config,
		clock,
		mails,
		logs,
		dataDir,
		base,
		async close() {
			app.close();
			server.closeAllConnections();
			await new Promise((resolve) => server.close(() => resolve(undefined)));
			db.close();
			rmSync(dataDir, { recursive: true, force: true });
		},
	};
}

/**
 * Two sites with one client each, plus a staff user.
 * @param {Awaited<ReturnType<typeof startApp>>} ctx
 */
export function seedTwoSites(ctx) {
	const { db, clock } = ctx;
	createSite(db, { key: 'el-roure', name: 'Restaurant El Roure', url: 'https://elroure.example', plan: 'pro', locale: 'ca' }, clock.now);
	createSite(db, { key: 'cal-pep', name: 'Cal Pep', url: 'https://calpep.example', plan: 'basic', locale: 'es' }, clock.now);
	const roure = /** @type {import('../src/store.js').Site} */ (getSiteByKey(db, 'el-roure'));
	const pep = /** @type {import('../src/store.js').Site} */ (getSiteByKey(db, 'cal-pep'));
	const anna = ensureUser(db, { email: 'anna@example.com', name: 'Anna', role: 'client' }, clock.now).user;
	const pere = ensureUser(db, { email: 'pere@example.com', name: 'Pere', role: 'client' }, clock.now).user;
	const staff = ensureUser(db, { email: 'staff@example.com', name: 'Staff', role: 'staff', locale: 'en' }, clock.now).user;
	linkUserToSite(db, roure.id, anna.id);
	linkUserToSite(db, pep.id, pere.id);
	return { roure, pep, anna, pere, staff };
}

/** A browser-like client: keeps cookies, never follows redirects on its own. */
export class Client {
	/** @param {string} base */
	constructor(base) {
		this.base = base;
		/** @type {Map<string, string>} */
		this.cookies = new Map();
		/** @type {string[]} */
		this.lastSetCookies = [];
	}

	/**
	 * @param {string} path
	 * @param {RequestInit} [init]
	 */
	async request(path, init = {}) {
		const headers = new Headers(init.headers);
		if (this.cookies.size) headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
		const response = await fetch(this.base + path, { ...init, headers, redirect: 'manual' });
		this.lastSetCookies = response.headers.getSetCookie();
		for (const line of this.lastSetCookies) {
			const [pair, ...attributes] = line.split(';');
			const eq = pair.indexOf('=');
			const name = pair.slice(0, eq).trim();
			const value = pair.slice(eq + 1).trim();
			const deleted = attributes.some((a) => /^\s*max-age=0\s*$/i.test(a));
			if (deleted || value === '') this.cookies.delete(name);
			else this.cookies.set(name, value);
		}
		return response;
	}

	/** @param {string} path */
	get(path) {
		return this.request(path);
	}

	/**
	 * POST a urlencoded form.
	 * @param {string} path
	 * @param {Record<string, string>} fields
	 */
	post(path, fields) {
		return this.request(path, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams(fields).toString(),
		});
	}

	/**
	 * POST multipart/form-data.
	 * @param {string} path
	 * @param {FormData} form
	 */
	postMultipart(path, form) {
		return this.request(path, { method: 'POST', body: form });
	}

	/**
	 * GET a page and return its CSRF token.
	 * @param {string} path
	 */
	async csrf(path) {
		const response = await this.get(path);
		return csrfFrom(await response.text());
	}
}

/** @param {string} html */
export function csrfFrom(html) {
	const match = /name="_csrf" value="([^"]+)"/.exec(html);
	if (!match) throw new Error('No CSRF field in page');
	return match[1];
}

/**
 * Sign a client in through the real magic-link flow.
 * @param {Awaited<ReturnType<typeof startApp>>} ctx
 * @param {{ id: number }} user
 * @returns {Promise<Client>}
 */
export async function signIn(ctx, user) {
	const client = new Client(ctx.base);
	const token = createLoginToken(ctx.db, user.id, ctx.clock.now);
	const page = await client.get(`/auth/verify?token=${token}`);
	if (page.status !== 200) throw new Error(`verify page answered ${page.status}`);
	const response = await client.post('/auth/verify', { _csrf: csrfFrom(await page.text()), token, next: '/' });
	if (response.status !== 303) throw new Error(`sign-in answered ${response.status}`);
	return client;
}

/** Smallest valid-looking files for upload tests (only the magic bytes matter). */
export const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('fake png body')]);
export const PDF = Buffer.from('%PDF-1.7\n%fake pdf body\n');

/**
 * Build a zip in memory (deflated entries) for release tests.
 * @param {Record<string, string | Buffer>} files name → content
 * @returns {Buffer}
 */
export function makeZip(files) {
	/** @type {Buffer[]} */
	const locals = [];
	/** @type {Buffer[]} */
	const centrals = [];
	let offset = 0;
	for (const [name, content] of Object.entries(files)) {
		const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
		const packed = deflateRawSync(data);
		const nameBytes = Buffer.from(name, 'utf8');
		const crc = crc32(data) >>> 0;
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0x800, 6);
		local.writeUInt16LE(8, 8);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(packed.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(nameBytes.length, 26);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0x800, 8);
		central.writeUInt16LE(8, 10);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(packed.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(nameBytes.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, nameBytes, packed);
		centrals.push(central, nameBytes);
		offset += local.length + nameBytes.length + packed.length;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(Object.keys(files).length, 8);
	end.writeUInt16LE(Object.keys(files).length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
}

/**
 * A BeNexe Pressley Pro plugin zip with the usual header.
 * @param {string} version
 * @param {Record<string, string>} [extra]
 */
export function proZip(version, extra = {}) {
	const main = `<?php\n/**\n * Plugin Name: BeNexe Pressley Pro\n * Version: ${version}\n * Requires at least: 6.4\n * Tested up to: 6.7\n * Requires PHP: 8.1\n */\n`;
	return makeZip({ 'pressley-pro/pressley-pro.php': main, 'pressley-pro/readme.txt': 'BeNexe Pressley Pro', ...extra });
}
