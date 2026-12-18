#!/usr/bin/env node
/**
 * Builds release/pressley-pro-<version>.zip: the Pro add-on, sold and updated
 * outside WordPress.org (Freemius). It needs the free plugin installed.
 *
 *   npm run i18n:pro
 *   npm run release:pro
 *
 * Checks the headers that make the two plugins work together: Requires
 * Plugins: benexe-pressley, an Update URI of our own, and the same MAJOR.MINOR as
 * the free plugin. vendor/ (the Freemius SDK) and config/freemius.php are
 * included when present.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack } from './pack.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const source = path.join( root, 'plugin', 'pressley-pro' );
const out = path.join( root, 'release' );
const stage = path.join( out, 'pressley-pro' );

const main = readFileSync( path.join( source, 'pressley-pro.php' ), 'utf8' );
const free = readFileSync( path.join( root, 'plugin', 'pressley', 'benexe-pressley.php' ), 'utf8' );
const version = /^\s*\*\s*Version:\s*([0-9.]+)/m.exec( main )[ 1 ];
const constant = /define\(\s*'PRESSLEY_PRO_VERSION',\s*'([0-9.]+)'/.exec( main )[ 1 ];
const freeVersion = /^\s*\*\s*Version:\s*([0-9.]+)/m.exec( free )[ 1 ];

const problems = [];
const minor = ( v ) => v.split( '.' ).slice( 0, 2 ).join( '.' );
if ( version !== constant ) {
	problems.push( `Versions differ: header ${ version }, PRESSLEY_PRO_VERSION ${ constant }.` );
}
if ( minor( version ) !== minor( freeVersion ) ) {
	problems.push( `Pro ${ version } and BeNexe Pressley ${ freeVersion } must share MAJOR.MINOR.` );
}
if ( ! /^\s*\*\s*Requires Plugins:\s*benexe-pressley\s*$/m.test( main ) ) {
	problems.push( 'pressley-pro.php must declare "Requires Plugins: benexe-pressley".' );
}
if ( ! /^\s*\*\s*Update URI:\s*https:\/\/updates\.ne-xe\.com\/pressley-pro\s*$/m.test( main ) ) {
	problems.push( 'pressley-pro.php must declare its own Update URI, so WordPress.org never updates it.' );
}
for ( const locale of [ 'ca', 'es_ES', 'fr_FR' ] ) {
	if ( ! existsSync( path.join( source, 'languages', `pressley-pro-${ locale }.mo` ) ) ) {
		problems.push( `Missing languages/pressley-pro-${ locale }.mo: run npm run i18n:pro.` );
	}
}
if ( problems.length ) {
	throw new Error( problems.join( '\n' ) );
}

rmSync( stage, { recursive: true, force: true } );
mkdirSync( stage, { recursive: true } );
cpSync( source, stage, {
	recursive: true,
	filter: ( from ) => ! [ 'node_modules', '.gitignore' ].includes( path.relative( source, from ).split( path.sep )[ 0 ] ),
} );
if ( ! existsSync( path.join( source, 'vendor', 'freemius', 'start.php' ) ) ) {
	console.warn( 'No Freemius SDK in vendor/freemius: this zip uses Nexe licence keys (portal) or wp-config.php (PRESSLEY_PRO_PLAN).' );
}

const zip = `pressley-pro-${ version }.zip`;
rmSync( path.join( out, zip ), { force: true } );
pack( out, 'pressley-pro', zip );
rmSync( stage, { recursive: true, force: true } );
console.log( `Release written to release/${ zip }` );
