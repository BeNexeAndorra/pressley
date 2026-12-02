#!/usr/bin/env node
/**
 * Builds release/pressley-<version>.zip: the plugin as WordPress installs it
 * (built dashboard, translations, fonts, the Claude Desktop extension), without
 * sources, dev tools or node_modules.
 *
 *   npm run build --prefix plugin/pressley && node extension/build.mjs
 *   npm run release
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..', '..' );
const source = path.join( root, 'plugin', 'pressley' );
const out = path.join( root, 'release' );
const stage = path.join( out, 'pressley' );

const version = /Version:\s*([0-9.]+)/.exec( readFileSync( path.join( source, 'pressley.php' ), 'utf8' ) )[ 1 ];
const skip = new Set( [ 'node_modules', 'src', 'scripts', 'package.json', 'package-lock.json', '.gitignore' ] );

if ( ! existsSync( path.join( source, 'build', 'index.js' ) ) ) {
	throw new Error( 'Build the dashboard first: npm run build --prefix plugin/pressley' );
}

rmSync( stage, { recursive: true, force: true } );
mkdirSync( stage, { recursive: true } );
cpSync( source, stage, {
	recursive: true,
	filter: ( from ) => ! skip.has( path.relative( source, from ).split( path.sep )[ 0 ] ),
} );

const bundle = path.join( root, 'extension', 'dist', 'pressley.mcpb' );
if ( existsSync( bundle ) ) {
	cpSync( bundle, path.join( stage, 'assets', 'pressley.mcpb' ) );
} else {
	console.warn( 'extension/dist/pressley.mcpb not found: the zip will not offer the Claude Desktop extension (run node extension/build.mjs).' );
}

const zip = path.join( out, `pressley-${ version }.zip` );
rmSync( zip, { force: true } );
// The zip needs forward-slash paths, as WordPress expects. bsdtar writes those; GNU tar
// cannot write zips at all, and on Windows Git's GNU tar is often first on the PATH, so
// name the system one. Where neither is available, `zip` does the same job.
const packers = process.platform === 'win32'
	? [ [ path.join( process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe' ), [ '-a', '-c', '-f', path.basename( zip ), 'pressley' ] ] ]
	: [
		[ 'bsdtar', [ '-a', '-c', '-f', path.basename( zip ), 'pressley' ] ],
		[ 'zip', [ '-q', '-r', path.basename( zip ), 'pressley' ] ],
	];
let packed = false;
for ( const [ command, args ] of packers ) {
	try {
		execFileSync( command, args, { cwd: out, stdio: 'inherit' } );
		packed = true;
		break;
	} catch ( error ) {
		if ( error.code !== 'ENOENT' ) {
			throw error;
		}
	}
}
if ( ! packed ) {
	throw new Error( `No zip tool found. Install bsdtar (${ process.platform === 'darwin' ? 'preinstalled on macOS' : 'apt install libarchive-tools' }) or zip.` );
}
rmSync( stage, { recursive: true, force: true } );
console.log( `Release written to ${ path.relative( root, zip ) }` );
