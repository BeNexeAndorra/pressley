#!/usr/bin/env node
/**
 * Renders the WordPress.org directory assets into .wordpress-org/:
 *
 *   icon-128x128.png, icon-256x256.png       (icon.svg is brand/logo.svg)
 *   banner-772x250.png, banner-1544x500.png
 *
 * Screenshots (screenshot-N.png) are copies of docs/guide/screenshots; their
 * captions are the "== Screenshots ==" list in plugin/pressley/readme.txt.
 *
 *   node tools/wporg/make-assets.mjs
 *
 * Needs Chrome or Edge (playwright-core from the repository root). Set
 * PRESSLEY_BROWSER=msedge to use Edge, or CHROME_PATH to a browser binary.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const out = path.join( root, '.wordpress-org' );
const fonts = pathToFileURL( path.join( root, 'plugin', 'pressley', 'assets', 'fonts' ) ).toString();
const logo = readFileSync( path.join( root, 'brand', 'logo.svg' ), 'utf8' );

const face = `
@font-face { font-family: Fraunces; font-weight: 600; src: url(${ fonts }/fraunces-latin-600-normal.woff2) format("woff2"); }
@font-face { font-family: Inter; font-weight: 400; src: url(${ fonts }/inter-latin-400-normal.woff2) format("woff2"); }
@font-face { font-family: Inter; font-weight: 600; src: url(${ fonts }/inter-latin-600-normal.woff2) format("woff2"); }
* { margin: 0; box-sizing: border-box; }
html, body { width: 100%; height: 100%; }
`;

const banner = ( scale ) => `<!DOCTYPE html><html><head><style>${ face }
body { background: #fbf8f2; display: flex; align-items: center; gap: ${ 34 * scale }px; padding: 0 ${ 56 * scale }px; font-family: Inter, sans-serif; color: #0e1a2b; }
.mark svg { width: ${ 120 * scale }px; height: ${ 120 * scale }px; display: block; }
h1 { font-family: Fraunces, Georgia, serif; font-weight: 600; font-size: ${ 54 * scale }px; line-height: 1; letter-spacing: -0.01em; }
p { font-size: ${ 19 * scale }px; line-height: 1.35; color: #5e574a; margin-top: ${ 12 * scale }px; max-width: ${ 520 * scale }px; }
p b { color: #0e1a2b; font-weight: 600; }
</style></head><body>
<div class="mark">${ logo }</div>
<div><h1>Pressley</h1><p><b>The butler for your website.</b> Let Claude or ChatGPT edit WordPress — every change copied, logged and undoable.</p></div>
</body></html>`;

const icon = `<!DOCTYPE html><html><head><style>${ face } body { background: transparent; } svg { width: 100%; height: 100%; display: block; }</style></head><body>${ logo }</body></html>`;

const browser = await chromium.launch( {
	headless: true,
	...( process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: process.env.PRESSLEY_BROWSER || 'chrome' } ),
} );
try {
	const shots = [
		[ banner( 1 ), 772, 250, 'banner-772x250.png', false ],
		[ banner( 2 ), 1544, 500, 'banner-1544x500.png', false ],
		[ icon, 128, 128, 'icon-128x128.png', true ],
		[ icon, 256, 256, 'icon-256x256.png', true ],
	];
	for ( const [ html, width, height, file, transparent ] of shots ) {
		const page = await browser.newPage( { viewport: { width, height } } );
		await page.setContent( html, { waitUntil: 'load' } );
		await page.evaluate( () => document.fonts.ready );
		await page.screenshot( { path: path.join( out, file ), omitBackground: transparent } );
		await page.close();
		console.log( `.wordpress-org/${ file }` );
	}
} finally {
	await browser.close();
}
