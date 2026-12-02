#!/usr/bin/env node
/**
 * Prints the guide sources in docs/guide to PDFs with the installed Chrome.
 * Run after `npm run screenshots` when the screens change.
 *
 *   npm run guide          # every language
 *   npm run guide -- ca    # one language (en, ca, es, fr)
 */
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const dir = path.join( root, 'docs', 'guide' );

/** One entry per language: the source file, the PDF name and the footer wording. */
const EDITIONS = {
	en: { source: 'guide.html', target: 'Pressley-User-Guide.pdf', footer: 'Pressley · User Guide' },
	ca: { source: 'guide-ca.html', target: 'Pressley-Guia-usuari-ca.pdf', footer: "Pressley · Guia d'usuari" },
	es: { source: 'guide-es.html', target: 'Pressley-Guia-usuario-es.pdf', footer: 'Pressley · Guía de usuario' },
	fr: { source: 'guide-fr.html', target: 'Pressley-Guide-utilisateur-fr.pdf', footer: "Pressley · Guide de l'utilisateur" },
};

const footerTemplate = ( label ) => `
<div style="width:100%;font-family:Inter,Segoe UI,sans-serif;font-size:7.5pt;color:#5e574a;padding:0 18mm;display:flex;justify-content:space-between;">
	<span>${ label }</span>
	<span><span class="pageNumber"></span> / <span class="totalPages"></span></span>
</div>`;

const wanted = process.argv.slice( 2 ).filter( ( value ) => ! value.startsWith( '-' ) );
const languages = wanted.length ? wanted : Object.keys( EDITIONS );

for ( const language of languages ) {
	if ( ! EDITIONS[ language ] ) {
		console.error( `Unknown language "${ language }". Use one of: ${ Object.keys( EDITIONS ).join( ', ' ) }.` );
		process.exit( 1 );
	}
}

const browser = await chromium.launch( { channel: process.env.PRESSLEY_BROWSER || 'chrome', headless: true } );
try {
	for ( const language of languages ) {
		const edition = EDITIONS[ language ];
		const source = path.join( dir, edition.source );
		const target = path.join( dir, edition.target );
		const page = await browser.newPage();
		try {
			await page.goto( pathToFileURL( source ).toString(), { waitUntil: 'networkidle' } );
			await page.evaluate( () => document.fonts.ready );
			await page.pdf( {
				path: target,
				format: 'A4',
				printBackground: true,
				preferCSSPageSize: true,
				displayHeaderFooter: true,
				headerTemplate: '<span></span>',
				footerTemplate: footerTemplate( edition.footer ),
				outline: true,
				tagged: true,
			} );
		} finally {
			await page.close();
		}
		console.log( `Guide written to ${ path.relative( root, target ) }` );
	}
} finally {
	await browser.close();
}
