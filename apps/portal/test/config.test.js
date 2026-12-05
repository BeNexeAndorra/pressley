import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';

import { ConfigError, loadConfig } from '../src/config.js';
import { createMailer } from '../src/mailer.js';

const SECRET_A = 'a'.repeat(32);
const SECRET_B = 'b'.repeat(32);
const SECRET_C = 'c'.repeat(32);
const PRODUCTION = {
	NODE_ENV: 'production',
	BASE_URL: 'https://portal.example.com',
	SMTP_URL: 'smtps://user:pass@smtp.example.com:465',
	MAIL_FROM: 'Pressley <no-reply@example.com>',
	PORTAL_INTAKE_SECRET: SECRET_A,
	PORTAL_EVENTS_SECRET: SECRET_B,
	PORTAL_DOWNLOAD_SECRET: SECRET_C,
};

/** @param {Record<string, string>} env */
function problems(env) {
	try {
		loadConfig(env);
		return [];
	} catch (error) {
		assert.ok(error instanceof ConfigError);
		return error.problems;
	}
}

test('defaults for local development', () => {
	const config = loadConfig({});
	assert.equal(config.port, 8787);
	assert.equal(config.host, '127.0.0.1');
	assert.equal(config.baseUrl, 'http://127.0.0.1:8787');
	assert.equal(config.secure, false);
	assert.equal(config.dataDir, resolve('./data'));
	assert.equal(config.isProduction, false);
	assert.equal(config.trustProxy, false);
	assert.equal(config.defaultLocale, 'ca');
	assert.equal(config.timeZone, 'Europe/Andorra');
	assert.equal(config.warnings.length, 3, 'missing secrets are only a warning outside production');
});

test('production starts with a complete configuration', () => {
	const config = loadConfig({ ...PRODUCTION, TRUST_PROXY: '1', PORT: '3000', HOST: '0.0.0.0', DEFAULT_LOCALE: 'es' });
	assert.equal(config.isProduction, true);
	assert.equal(config.secure, true);
	assert.equal(config.baseUrl, 'https://portal.example.com');
	assert.equal(config.trustProxy, true);
	assert.deepEqual([config.port, config.host, config.defaultLocale], [3000, '0.0.0.0', 'es']);
	assert.deepEqual(config.warnings, []);
});

test('production refuses to start when a secret is missing or shorter than 32 characters', () => {
	for (const name of ['PORTAL_INTAKE_SECRET', 'PORTAL_EVENTS_SECRET', 'PORTAL_DOWNLOAD_SECRET']) {
		assert.deepEqual(problems({ ...PRODUCTION, [name]: '' }), [`${name} is required in production`]);
		assert.deepEqual(problems({ ...PRODUCTION, [name]: 'x'.repeat(31) }), [`${name} must be at least 32 characters`]);
		assert.deepEqual(problems({ ...PRODUCTION, [name]: `  ${'x'.repeat(31)}  ` }), [`${name} must be at least 32 characters`], 'padding does not count');
	}
	assert.deepEqual(problems({ ...PRODUCTION, PORTAL_EVENTS_SECRET: SECRET_A }), ['PORTAL_INTAKE_SECRET and PORTAL_EVENTS_SECRET must be different']);
	for (const other of [SECRET_A, SECRET_B]) {
		assert.deepEqual(problems({ ...PRODUCTION, PORTAL_DOWNLOAD_SECRET: other }), ['PORTAL_DOWNLOAD_SECRET must be different from PORTAL_INTAKE_SECRET and PORTAL_EVENTS_SECRET']);
	}
	assert.equal(problems({ NODE_ENV: 'production' }).length, 6, 'every problem is reported at once');
});

test('production needs a public URL and a way to send mail', () => {
	assert.match(problems({ ...PRODUCTION, BASE_URL: '' })[0], /BASE_URL is required/);
	assert.match(problems({ ...PRODUCTION, SMTP_URL: '' })[0], /SMTP_URL is required/);
	assert.match(problems({ ...PRODUCTION, MAIL_FROM: '' })[0], /MAIL_FROM is required/);
});

test('malformed values are refused everywhere', () => {
	assert.match(problems({ PORT: 'abc' })[0], /PORT/);
	assert.match(problems({ PORT: '70000' })[0], /PORT/);
	assert.match(problems({ BASE_URL: 'ftp://example.com' })[0], /BASE_URL/);
	assert.match(problems({ BASE_URL: 'https://example.com/portal' })[0], /BASE_URL must be an origin only/);
	assert.match(problems({ DEFAULT_LOCALE: 'de' })[0], /DEFAULT_LOCALE/);
	assert.match(problems({ TRUST_PROXY: 'yes' })[0], /TRUST_PROXY/);
	assert.match(problems({ TIME_ZONE: 'Mars/Olympus' })[0], /TIME_ZONE/);
	assert.match(problems({ SMTP_URL: 'http://smtp.example.com' })[0], /SMTP_URL/);
});

test('without SMTP the sign-in mail is printed, but never in production', async () => {
	/** @type {string[]} */
	const printed = [];
	const mailer = createMailer(loadConfig({}), { info: (message) => printed.push(message) });
	await mailer.send({ to: 'anna@example.com', subject: 'Your link', text: 'http://127.0.0.1:8787/auth/verify?token=abc' });
	assert.equal(printed.length, 1);
	assert.match(printed[0], /To: anna@example\.com/);
	assert.match(printed[0], /auth\/verify\?token=abc/);

	const production = { ...loadConfig(PRODUCTION), smtpUrl: '' };
	assert.throws(() => createMailer(production), /SMTP_URL is required in production/);
});

test('with SMTP_URL the mail goes out through nodemailer', async () => {
	// A throwaway SMTP server on loopback that accepts one message.
	const { createServer } = await import('node:net');
	/** @type {string[]} */
	const received = [];
	const server = createServer((socket) => {
		let inData = false;
		let buffer = '';
		socket.write('220 localhost ESMTP test\r\n');
		socket.on('data', (chunk) => {
			buffer += chunk.toString('utf8');
			for (;;) {
				if (inData) {
					const end = buffer.indexOf('\r\n.\r\n');
					if (end === -1) return;
					received.push(buffer.slice(0, end));
					buffer = buffer.slice(end + 5);
					inData = false;
					socket.write('250 OK queued\r\n');
					continue;
				}
				const eol = buffer.indexOf('\r\n');
				if (eol === -1) return;
				const line = buffer.slice(0, eol);
				buffer = buffer.slice(eol + 2);
				received.push(line);
				if (/^(EHLO|HELO)/i.test(line)) socket.write('250 localhost\r\n');
				else if (/^DATA/i.test(line)) {
					inData = true;
					socket.write('354 go ahead\r\n');
				} else if (/^QUIT/i.test(line)) socket.end('221 bye\r\n');
				else socket.write('250 OK\r\n');
			}
		});
		socket.on('error', () => {});
	});
	await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
	const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
	try {
		const config = loadConfig({ SMTP_URL: `smtp://127.0.0.1:${port}`, MAIL_FROM: 'Pressley <no-reply@example.com>' });
		const mailer = createMailer(config);
		await mailer.send({ to: 'anna@example.com', subject: 'El teu enllaç', text: 'Hola Anna\nhttp://portal.test/auth/verify?token=abc', html: '<p>Hola Anna</p>' });
		const log = received.join('\n');
		assert.match(log, /MAIL FROM:<no-reply@example\.com>/i);
		assert.match(log, /RCPT TO:<anna@example\.com>/i);
		assert.match(log, /From: Pressley <no-reply@example\.com>/);
		assert.match(log, /To: anna@example\.com/);
		assert.match(log, /Content-Type: multipart\/alternative/);
	} finally {
		await new Promise((done) => server.close(() => done(undefined)));
	}
});
