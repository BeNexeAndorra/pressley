import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

import { MultipartError, boundaryFrom, parseMultipart } from '../src/multipart.js';
import { MAX_FILE_BYTES, checkFiles, cleanFileName, sniffType, storedPath } from '../src/uploads.js';
import { PDF, PNG, seedTwoSites, signIn, startApp } from './helpers.js';

/** @type {Awaited<ReturnType<typeof startApp>>} */
let ctx;
/** @type {ReturnType<typeof seedTwoSites>} */
let data;

before(async () => {
	ctx = await startApp();
	data = seedTwoSites(ctx);
	// Assertions below read the English messages.
	ctx.db.run(`UPDATE users SET locale = 'en' WHERE id = ?`, data.anna.id);
});
after(() => ctx.close());

const storedFiles = () => readdirSync(join(ctx.dataDir, 'uploads'), { withFileTypes: true }).filter((e) => e.isFile()).length;
const requests = () => Number(ctx.db.get('SELECT COUNT(*) AS n FROM requests').n);
const uploadsDirReady = () => {
	try {
		return storedFiles();
	} catch {
		return 0;
	}
};

/**
 * @param {import('./helpers.js').Client} client
 * @param {{ name: string, type: string, data: Buffer }[]} files
 */
async function submit(client, files, text = 'Canvia la foto del banner') {
	const form = new FormData();
	form.set('_csrf', await client.csrf('/'));
	form.set('site', 'el-roure');
	form.set('text', text);
	for (const file of files) form.append('files', new Blob([file.data], { type: file.type }), file.name);
	return client.postMultipart('/requests', form);
}

test('sniffType recognises the allowed formats by content only', () => {
	assert.deepEqual(sniffType(PNG), { mime: 'image/png', ext: 'png' });
	assert.deepEqual(sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0])), { mime: 'image/jpeg', ext: 'jpg' });
	assert.deepEqual(sniffType(Buffer.from('GIF89a....')), { mime: 'image/gif', ext: 'gif' });
	assert.deepEqual(sniffType(Buffer.from('GIF87a....')), { mime: 'image/gif', ext: 'gif' });
	assert.deepEqual(sniffType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')])), { mime: 'image/webp', ext: 'webp' });
	assert.deepEqual(sniffType(PDF), { mime: 'application/pdf', ext: 'pdf' });

	assert.equal(sniffType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')), null);
	assert.equal(sniffType(Buffer.from('<!doctype html><script>alert(1)</script>')), null);
	assert.equal(sniffType(Buffer.from('MZ\x90\x00')), null);
	assert.equal(sniffType(Buffer.from('PK\x03\x04')), null, 'zip / docx');
	assert.equal(sniffType(Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVE')])), null);
	assert.equal(sniffType(Buffer.alloc(0)), null);
});

test('checkFiles enforces count, size and type', () => {
	const file = (/** @type {Buffer} */ data, name = 'a.png') => ({ field: 'files', filename: name, contentType: 'image/png', data });
	assert.equal(checkFiles([file(PNG), file(PDF), file(PNG)]).ok, true);
	assert.deepEqual(checkFiles([file(PNG), file(PNG), file(PNG), file(PNG)]), { ok: false, problem: 'too_many_files' });
	assert.deepEqual(checkFiles([file(Buffer.from('plain text'))]), { ok: false, problem: 'file_type' });
	assert.deepEqual(checkFiles([file(Buffer.alloc(0))]), { ok: false, problem: 'file_empty' });
	const big = Buffer.concat([PNG, Buffer.alloc(MAX_FILE_BYTES)]);
	assert.deepEqual(checkFiles([file(big)]), { ok: false, problem: 'file_too_large' });
	const exact = Buffer.concat([PNG, Buffer.alloc(MAX_FILE_BYTES - PNG.length)]);
	assert.equal(checkFiles([file(exact)]).ok, true, 'exactly 10 MB is allowed');
});

test('file names are cleaned and never used as paths', () => {
	assert.equal(cleanFileName('..\\..\\windows\\system32\\evil.png'), 'evil.png');
	assert.equal(cleanFileName('../../etc/passwd'), 'passwd');
	assert.equal(cleanFileName('a"b<c>.pdf'), 'a_b_c_.pdf');
	assert.equal(cleanFileName('\u0000\r\n'), 'file');
	assert.equal(cleanFileName('...hidden'), 'hidden');
	assert.equal(cleanFileName('x'.repeat(500)).length, 120);
	assert.equal(storedPath('/data', '../portal.sqlite'), null);
	assert.equal(storedPath('/data', 'abc.png'), null);
	assert.ok(storedPath('/data', `${'a'.repeat(32)}.png`));
});

test('multipart parser: fields, files, limits and malformed input', () => {
	assert.equal(boundaryFrom('multipart/form-data; boundary=----abc123'), '----abc123');
	assert.equal(boundaryFrom('multipart/form-data; charset=utf-8; boundary="x y z"'), 'x y z');
	assert.equal(boundaryFrom('application/json'), null);
	assert.equal(boundaryFrom('multipart/form-data'), null);
	assert.equal(boundaryFrom(`multipart/form-data; boundary=${'a'.repeat(71)}`), null);
	assert.equal(boundaryFrom(undefined), null);

	const b = 'XBOUNDARY';
	const part = (/** @type {string} */ headers, /** @type {string | Buffer} */ body) => Buffer.concat([Buffer.from(`--${b}\r\n${headers}\r\n\r\n`), Buffer.from(body), Buffer.from('\r\n')]);
	const end = Buffer.from(`--${b}--\r\n`);
	const binary = Buffer.from([0x89, 0x50, 0x0d, 0x0a, 0x2d, 0x2d, 0x00, 0xff]); // contains CRLF and dashes

	const parsed = parseMultipart(
		Buffer.concat([
			part('Content-Disposition: form-data; name="text"', 'Hola, què tal?\r\nsegona línia'),
			part('Content-Disposition: form-data; name="files"; filename="foto \\"1\\".png"\r\nContent-Type: image/png', binary),
			part('Content-Disposition: form-data; name="files"; filename=""\r\nContent-Type: application/octet-stream', ''),
			part('Content-Disposition: form-data; name="text"', 'duplicate ignored'),
			end,
		]),
		b,
	);
	assert.equal(parsed.fields.get('text'), 'Hola, què tal?\r\nsegona línia');
	assert.equal(parsed.files.length, 1, 'the empty file part browsers send is skipped');
	assert.equal(parsed.files[0].filename, 'foto "1".png');
	assert.deepEqual(parsed.files[0].data, binary);

	const bad = (/** @type {Buffer} */ body, /** @type {string} */ code, limits = {}) =>
		assert.throws(() => parseMultipart(body, b, limits), (error) => error instanceof MultipartError && error.code === code, code);
	bad(Buffer.from('no boundary here'), 'malformed');
	bad(Buffer.from(`--${b}\r\nContent-Disposition: form-data; name="a"\r\n\r\nvalue without end`), 'malformed');
	bad(Buffer.concat([part('Content-Disposition: attachment; name="a"', 'x'), end]), 'malformed');
	bad(Buffer.concat([part('X-Nothing: 1', 'x'), end]), 'malformed');
	bad(Buffer.concat([part(`Content-Disposition: form-data; name="a"\r\nX-Pad: ${'p'.repeat(5000)}`, 'x'), end]), 'headers_too_large');
	bad(Buffer.concat([part('Content-Disposition: form-data; name="a"', 'x'.repeat(100)), end]), 'field_too_large', { maxFieldBytes: 50 });
	const many = Array.from({ length: 6 }, (_, i) => part(`Content-Disposition: form-data; name="f${i}"`, 'x'));
	bad(Buffer.concat([...many, end]), 'too_many_parts', { maxParts: 5 });
});

test('a valid image and a PDF are stored under random names and served back as downloads', async () => {
	const anna = await signIn(ctx, data.anna);
	const before = uploadsDirReady();
	const response = await submit(anna, [
		{ name: 'banner nadal.png', type: 'image/png', data: PNG },
		{ name: 'carta.pdf', type: 'application/pdf', data: PDF },
	]);
	assert.equal(response.status, 303);
	assert.equal(storedFiles(), before + 2);

	const rows = ctx.db.all('SELECT * FROM attachments ORDER BY id DESC LIMIT 2').reverse();
	assert.deepEqual(rows.map((r) => [r.original_name, r.mime, r.size]), [['banner nadal.png', 'image/png', PNG.length], ['carta.pdf', 'application/pdf', PDF.length]]);
	for (const row of rows) {
		assert.match(row.stored_name, /^[0-9a-f]{32}\.(png|pdf)$/);
		assert.ok(!row.stored_name.includes('banner') && !row.stored_name.includes('carta'));
	}
	assert.deepEqual(readFileSync(join(ctx.dataDir, 'uploads', rows[0].stored_name)), PNG);

	const page = await (await anna.get('/')).text();
	assert.match(page, new RegExp(`<a href="/attachments/${rows[0].id}">banner nadal.png</a>`));

	const download = await anna.get(`/attachments/${rows[1].id}`);
	assert.equal(download.status, 200);
	assert.equal(download.headers.get('content-type'), 'application/pdf');
	assert.equal(download.headers.get('content-disposition'), `attachment; filename="carta.pdf"; filename*=UTF-8''carta.pdf`);
	assert.equal(download.headers.get('x-content-type-options'), 'nosniff');
	assert.match(download.headers.get('content-security-policy') ?? '', /sandbox/);
	assert.deepEqual(Buffer.from(await download.arrayBuffer()), PDF);
});

test('the type comes from the magic bytes, not from the name or the declared mime type', async () => {
	const anna = await signIn(ctx, data.anna);
	const before = [requests(), uploadsDirReady()];

	// HTML dressed up as a PNG.
	const fake = await submit(anna, [{ name: 'photo.png', type: 'image/png', data: Buffer.from('<html><script>alert(1)</script></html>') }]);
	assert.equal(fake.status, 422);
	const body = await fake.text();
	assert.match(body, /Only images \(PNG, JPG, WebP, GIF\) and PDF files can be attached/);
	assert.match(body, />Canvia la foto del banner<\/textarea>/, 'the text is kept so nothing has to be retyped');

	// SVG and executables are refused too, whatever they claim to be.
	assert.equal((await submit(anna, [{ name: 'logo.svg', type: 'image/svg+xml', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') }])).status, 422);
	assert.equal((await submit(anna, [{ name: 'doc.pdf', type: 'application/pdf', data: Buffer.from('MZ\x90\x00not a pdf') }])).status, 422);
	// One bad file rejects the whole request.
	assert.equal((await submit(anna, [{ name: 'ok.png', type: 'image/png', data: PNG }, { name: 'bad.gif', type: 'image/gif', data: Buffer.from('nope') }])).status, 422);

	assert.deepEqual([requests(), uploadsDirReady()], before, 'nothing was stored');

	// A real PNG is accepted even with a misleading name and mime type, and is stored as what it is.
	const honest = await submit(anna, [{ name: 'notes.txt', type: 'text/plain', data: PNG }]);
	assert.equal(honest.status, 303);
	const row = ctx.db.get('SELECT * FROM attachments ORDER BY id DESC LIMIT 1');
	assert.deepEqual([row.original_name, row.mime], ['notes.txt', 'image/png']);
	assert.match(row.stored_name, /\.png$/);
});

test('oversize and too many files are refused', async () => {
	const anna = await signIn(ctx, data.anna);
	const before = [requests(), uploadsDirReady()];

	const tooBig = Buffer.concat([PNG, Buffer.alloc(MAX_FILE_BYTES - PNG.length + 1)]);
	const big = await submit(anna, [{ name: 'huge.png', type: 'image/png', data: tooBig }]);
	assert.equal(big.status, 413);
	assert.match(await big.text(), /Each file can be up to 10 MB/);

	const four = await submit(anna, Array.from({ length: 4 }, (_, i) => ({ name: `${i}.png`, type: 'image/png', data: PNG })));
	assert.equal(four.status, 422);
	assert.match(await four.text(), /You can attach up to 3 files/);

	// A body beyond the whole-request cap is cut off before it is parsed.
	const whole = await submit(anna, Array.from({ length: 4 }, (_, i) => ({ name: `${i}.png`, type: 'image/png', data: Buffer.concat([PNG, Buffer.alloc(8 * 1024 * 1024)]) })));
	assert.equal(whole.status, 413);

	assert.deepEqual([requests(), uploadsDirReady()], before, 'nothing was stored');
});

test('request text is required, limited and escaped', async () => {
	const anna = await signIn(ctx, data.anna);
	assert.equal((await submit(anna, [], '   ')).status, 422);
	assert.equal((await submit(anna, [], 'x'.repeat(5001))).status, 422);

	const evil = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
	assert.equal((await submit(anna, [], evil)).status, 303);
	const page = await (await anna.get('/')).text();
	assert.ok(!page.includes('<script>alert('), 'markup in a request is never rendered');
	assert.ok(!page.includes('<img src=x'));
	assert.ok(page.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'));
});
