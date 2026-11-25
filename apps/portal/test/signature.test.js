import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';

import { sign, verify } from '../src/signature.js';

const SECRET = 'a-shared-secret-of-at-least-32-characters';
const BODY = '{"site":"el-roure","channel":"email","from":"anna@example.com","text":"Hola"}';
const T = 1_795_000_000;

test('sign produces t=<seconds>,v1=<hex hmac of "t.body">', () => {
	const expected = createHmac('sha256', SECRET).update(`${T}.${BODY}`).digest('hex');
	assert.equal(sign(SECRET, BODY, T), `t=${T},v1=${expected}`);
	assert.equal(sign(SECRET, Buffer.from(BODY), T), `t=${T},v1=${expected}`);
	assert.match(sign(SECRET, BODY), /^t=\d{10},v1=[0-9a-f]{64}$/);
});

test('sign matches a vector computed with openssl', () => {
	// printf '%s' '1795000000.{"ping":true}' | openssl dgst -sha256 -hmac 'pressley-test-secret-0123456789abcdef'
	assert.equal(
		sign('pressley-test-secret-0123456789abcdef', '{"ping":true}', 1795000000),
		't=1795000000,v1=21f41aefeb2ce5659507d04b762630aed28d8376580457bbe7a75481eb35087e',
	);
});

test('verify accepts a good signature within the tolerance, for strings and buffers', () => {
	const header = sign(SECRET, BODY, T);
	assert.deepEqual(verify(SECRET, header, BODY, T), { ok: true });
	assert.deepEqual(verify(SECRET, header, Buffer.from(BODY), T + 300), { ok: true });
	assert.deepEqual(verify(SECRET, header, BODY, T - 300), { ok: true });
});

test('verify rejects a wrong secret, a changed body and a changed timestamp', () => {
	const header = sign(SECRET, BODY, T);
	assert.deepEqual(verify('another-secret-of-at-least-32-characters', header, BODY, T), { ok: false, reason: 'mismatch' });
	assert.deepEqual(verify(SECRET, header, `${BODY} `, T), { ok: false, reason: 'mismatch' });
	assert.deepEqual(verify(SECRET, header.replace(`t=${T}`, `t=${T + 1}`), BODY, T), { ok: false, reason: 'mismatch' });
});

test('verify rejects stale and future timestamps beyond 300 seconds', () => {
	const header = sign(SECRET, BODY, T);
	assert.deepEqual(verify(SECRET, header, BODY, T + 301), { ok: false, reason: 'stale' });
	assert.deepEqual(verify(SECRET, header, BODY, T - 301), { ok: false, reason: 'stale' });
});

test('verify rejects missing and malformed headers', () => {
	assert.deepEqual(verify(SECRET, undefined, BODY, T), { ok: false, reason: 'missing' });
	assert.deepEqual(verify(SECRET, '', BODY, T), { ok: false, reason: 'missing' });
	const malformed = ['v1=abc', `t=${T}`, `t=${T},v1=zz`, `t=abc,v1=${'0'.repeat(64)}`, `t=${T},v1=${'0'.repeat(63)}`, `t=${T},v1=${'A'.repeat(64)}`];
	for (const header of malformed) {
		assert.deepEqual(verify(SECRET, header, BODY, T), { ok: false, reason: 'malformed' }, header);
	}
});
