#!/usr/bin/env node
/**
 * Builds release/benexe-pressley-<version>.zip: the free plugin (BeNexe Pressley, slug
 * benexe-pressley) exactly as it goes to WordPress.org, in a benexe-pressley/
 * folder: the built dashboard together with its human-readable sources
 * and build configuration (src/, scripts/, package.json, package-lock.json),
 * fonts and the translation template, without node_modules. Translations
 * (.po, .mo, .json, .l10n.php) stay in the repository: WordPress.org serves
 * them from translate.wordpress.org. The same folder is what the
 * WordPress.org deploy publishes (see .github/workflows/wporg-deploy.yml).
 *
 *   npm run build --prefix plugin/pressley
 *   npm run release
 *
 * Checks that it would be accepted: no Update URI header (WordPress.org would
 * stop updating the plugin), no bundled binaries or archives, and the same
 * version in benexe-pressley.php, PRESSLEY_VERSION and the readme's Stable tag.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pack } from './pack.mjs';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const source = path.join( root, 'plugin', 'pressley' );
const out = path.join( root, 'release' );
const slug = 'benexe-pressley';
const stage = path.join( out, slug );

const main = readFileSync( path.join( source, `${ slug }.php` ), 'utf8' );
const readme = readFileSync( path.join( source, 'readme.txt' ), 'utf8' );
const version = /^\s*\*\s*Version:\s*([0-9.]+)/m.exec( main )[ 1 ];
const constant = /define\(\s*'PRESSLEY_VERSION',\s*'([0-9.]+)'/.exec( main )[ 1 ];
const stable = /^Stable tag:\s*([0-9.]+)/m.exec( readme )[ 1 ];

const problems = [];
if ( version !== constant || version !== stable ) {
	problems.push( `Versions differ: header ${ version }, PRESSLEY_VERSION ${ constant }, readme Stable tag ${ stable }.` );
}
if ( /^\s*\*\s*Update URI:/m.test( main ) ) {
	problems.push( `${ slug }.php has an Update URI header; WordPress.org would stop updating the plugin.` );
}
if ( ! existsSync( path.join( source, 'build', 'index.js' ) ) ) {
	problems.push( 'Build the dashboard first: npm run build --prefix plugin/pressley' );
}
if ( problems.length ) {
	throw new Error( problems.join( '\n' ) );
}

const skip = new Set( [ 'node_modules', '.gitignore' ] );
// Translation files other than the template are left to translate.wordpress.org.
const translation = /^languages[\\/].+\.(po|mo|json|l10n\.php|php)$/i;
rmSync( stage, { recursive: true, force: true } );
mkdirSync( stage, { recursive: true } );
cpSync( source, stage, {
	recursive: true,
	filter: ( from ) => {
		const relative = path.relative( source, from );
		return ! skip.has( relative.split( path.sep )[ 0 ] ) && ! translation.test( relative );
	},
} );
for ( const required of [ 'src/index.js', 'package.json' ] ) {
	if ( ! existsSync( path.join( stage, required ) ) ) {
		throw new Error( `The zip must include the dashboard sources (${ required }) next to the build.` );
	}
}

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

const zip = `${ slug }-${ version }.zip`;
rmSync( path.join( out, zip ), { force: true } );
pack( out, slug, zip );
if ( ! process.argv.includes( '--keep-folder' ) ) {
	rmSync( stage, { recursive: true, force: true } );
}
console.log( `Release written to release/${ zip }` );
