#!/usr/bin/env node
/**
 * Prints docs/guide/guide.html to docs/guide/Pressley-User-Guide.pdf with the
 * installed Chrome. Run after `npm run screenshots` when the screens change.
 *
 *   npm run guide
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const source = path.join( root, 'docs', 'guide', 'guide.html' );
const target = path.join( root, 'docs', 'guide', 'Pressley-User-Guide.pdf' );

const footer = `
<div style="width:100%;font-family:Inter,Segoe UI,sans-serif;font-size:7.5pt;color:#5e574a;padding:0 18mm;display:flex;justify-content:space-between;">
	<span>Pressley · User Guide</span>
	<span><span class="pageNumber"></span> / <span class="totalPages"></span></span>
</div>`;

const browser = await chromium.launch( { channel: process.env.PRESSLEY_BROWSER || 'chrome', headless: true } );
try {
	const page = await browser.newPage();
	await page.goto( pathToFileURL( source ).toString(), { waitUntil: 'networkidle' } );
	await page.evaluate( () => document.fonts.ready );
	await page.pdf( {
		path: target,
		format: 'A4',
		printBackground: true,
		preferCSSPageSize: true,
		displayHeaderFooter: true,
		headerTemplate: '<span></span>',
		footerTemplate: footer,
		outline: true,
		tagged: true,
	} );
	console.log( `Guide written to ${ path.relative( root, target ) }` );
} finally {
	await browser.close();
}
