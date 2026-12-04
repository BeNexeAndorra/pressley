#!/usr/bin/env node
/**
 * Builds release/pressley-<version>.zip: the free plugin exactly as it goes to
 * WordPress.org (built dashboard, translations, fonts), without sources, dev
 * tools or node_modules. The same folder is what the WordPress.org deploy
 * publishes (see .github/workflows/wporg-deploy.yml).
 *
 *   npm run build --prefix plugin/pressley
 *   npm run release
 *
 * Checks that it would be accepted: no Update URI header (WordPress.org would
 * stop updating the plugin), no bundled binaries or archives, and the same
 * version in pressley.php, PRESSLEY_VERSION and the readme's Stable tag.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack } from './pack.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const source = path.join( root, 'plugin', 'pressley' );
const out = path.join( root, 'release' );
const stage = path.join( out, 'pressley' );

const main = readFileSync( path.join( source, 'pressley.php' ), 'utf8' );
const readme = readFileSync( path.join( source, 'readme.txt' ), 'utf8' );
const version = /^\s*\*\s*Version:\s*([0-9.]+)/m.exec( main )[ 1 ];
const constant = /define\(\s*'PRESSLEY_VERSION',\s*'([0-9.]+)'/.exec( main )[ 1 ];
const stable = /^Stable tag:\s*([0-9.]+)/m.exec( readme )[ 1 ];

const problems = [];
if ( version !== constant || version !== stable ) {
	problems.push( `Versions differ: header ${ version }, PRESSLEY_VERSION ${ constant }, readme Stable tag ${ stable }.` );
}
if ( /^\s*\*\s*Update URI:/m.test( main ) ) {
	problems.push( 'pressley.php has an Update URI header; WordPress.org would stop updating the plugin.' );
}
if ( ! existsSync( path.join( source, 'build', 'index.js' ) ) ) {
	problems.push( 'Build the dashboard first: npm run build --prefix plugin/pressley' );
}
if ( problems.length ) {
	throw new Error( problems.join( '\n' ) );
}

const skip = new Set( [ 'node_modules', 'src', 'scripts', 'package.json', 'package-lock.json', '.gitignore' ] );
rmSync( stage, { recursive: true, force: true } );
mkdirSync( stage, { recursive: true } );
cpSync( source, stage, {
	recursive: true,
	filter: ( from ) => ! skip.has( path.relative( source, from ).split( path.sep )[ 0 ] ),
} );

// No archives or executables in a WordPress.org plugin (the old .mcpb included).
const banned = /\.(mcpb|zip|phar|exe|dll|so|dylib|sh|bat)$/i;
const walk = ( dir ) => readdirSync( dir ).flatMap( ( name ) => {
	const full = path.join( dir, name );
	return statSync( full ).isDirectory() ? walk( full ) : [ full ];
} );
for ( const file of walk( stage ) ) {
	if ( banned.test( file ) ) {
		rmSync( file );
		console.warn( `Left out ${ path.relative( stage, file ) }` );
	}
}

const zip = `pressley-${ version }.zip`;
rmSync( path.join( out, zip ), { force: true } );
pack( out, 'pressley', zip );
if ( ! process.argv.includes( '--keep-folder' ) ) {
	rmSync( stage, { recursive: true, force: true } );
}
console.log( `Release written to release/${ zip }` );
