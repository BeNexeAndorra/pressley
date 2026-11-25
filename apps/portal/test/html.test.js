import assert from 'node:assert/strict';
import { test } from 'node:test';

import { SafeHtml, escapeHtml, html, httpUrl, safe } from '../src/html.js';

test('escapeHtml escapes the characters that matter in text and attributes', () => {
	assert.equal(escapeHtml(`<script>alert("x")</script> & 'y' \``), '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &#39;y&#39; &#96;');
	assert.equal(escapeHtml(42), '42');
});

test('html escapes every interpolation by default', () => {
	const evil = '"><img src=x onerror=alert(1)>';
	const out = html`<a href="${evil}">${evil}</a>`;
	assert.ok(out instanceof SafeHtml);
	assert.equal(out.toString(), '<a href="&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">&quot;&gt;&lt;img src=x onerror=alert(1)&gt;</a>');
	assert.ok(!out.toString().includes('<img'));
});

test('html keeps nested templates and explicitly marked markup, and nothing else', () => {
	const inner = html`<b>${'<i>'}</b>`;
	assert.equal(html`<p>${inner}</p>`.toString(), '<p><b>&lt;i&gt;</b></p>');
	assert.equal(html`<p>${safe('<hr>')}</p>`.toString(), '<p><hr></p>');
	// An object that merely looks like SafeHtml is still escaped.
	assert.equal(html`${{ value: '<x>', toString: () => '<x>' }}`.toString(), '&lt;x&gt;');
});

test('html renders arrays item by item and drops empty values', () => {
	const items = ['<a>', html`<li>ok</li>`, null, undefined, false, 0];
	assert.equal(html`${items}`.toString(), '&lt;a&gt;<li>ok</li>0');
	assert.equal(html`[${null}${undefined}${false}${true}${''}]`.toString(), '[]');
});

test('httpUrl only lets http(s) URLs through', () => {
	assert.equal(httpUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
	assert.equal(httpUrl('javascript:alert(1)'), '#');
	assert.equal(httpUrl('data:text/html,<script>1</script>'), '#');
	assert.equal(httpUrl('not a url'), '#');
});
