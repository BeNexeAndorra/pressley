#!/usr/bin/env node
/**
 * Renders brand/logo.svg to icon.png (512×512) with a headless browser
 * (playwright-core from the repository root; uses installed Chrome or Edge).
 *
 *   node extension/make-icon.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const root = path.resolve( here, '..' );
const require = createRequire( path.join( root, 'package.json' ) );
const { chromium } = require( 'playwright-core' );

const svg = await readFile( path.join( root, 'brand', 'logo.svg' ), 'utf8' );
let browser;
for ( const channel of [ 'chrome', 'msedge', undefined ] ) {
	try {
		browser = await chromium.launch( channel ? { channel } : {} );
		break;
	} catch {
		// Try the next browser.
	}
}
if ( ! browser ) {
	throw new Error( 'No Chromium-based browser found for playwright-core (install Chrome or Edge).' );
}
const page = await browser.newPage( { viewport: { width: 512, height: 512 }, deviceScaleFactor: 1 } );
const sized = svg.replace( /width="36" height="36"/, 'width="512" height="512"' );
await page.setContent( `<!doctype html><html><body style="margin:0;background:transparent">${ sized }</body></html>` );
const png = await page.locator( 'svg' ).screenshot( { omitBackground: true } );
await browser.close();
await writeFile( path.join( here, 'icon.png' ), png );
console.log( `icon.png written (${ png.length } bytes)` );
