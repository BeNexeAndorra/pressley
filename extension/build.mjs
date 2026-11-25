#!/usr/bin/env node
/**
 * Builds the Claude Desktop extension: extension/dist/pressley.mcpb
 *
 *   npm install --workspaces=false     # once, in extension/ (installs @anthropic-ai/mcpb)
 *   node build.mjs
 *
 * 1. builds packages/mcp-server (tsc),
 * 2. copies its dist/, package.json and LICENSE into extension/server/,
 * 3. installs the production dependencies there (npm install --omit=dev),
 * 4. checks the manifest version matches the server, packs and validates.
 *
 * The plugin serves plugin/pressley/assets/pressley.mcpb; copying the result
 * there is a separate, deliberate release step (see README.md).
 */
import { spawnSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const serverSource = path.resolve( here, '..', 'packages', 'mcp-server' );
const serverTarget = path.join( here, 'server' );
const output = path.join( here, 'dist', 'pressley.mcpb' );
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

function run( command, args, cwd ) {
	console.log( `> ${ command } ${ args.join( ' ' ) }   (${ path.relative( here, cwd ) || '.' })` );
	const result = spawnSync( command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && command.endsWith( '.cmd' ) } );
	if ( result.status !== 0 ) {
		throw new Error( `${ command } ${ args.join( ' ' ) } failed (exit ${ result.status })` );
	}
}

// 1. Build the server.
run( npm, [ 'run', 'build' ], serverSource );

// 2. Copy it.
await rm( serverTarget, { recursive: true, force: true } );
await mkdir( serverTarget, { recursive: true } );
await cp( path.join( serverSource, 'dist' ), path.join( serverTarget, 'dist' ), { recursive: true } );
await cp( path.join( serverSource, 'LICENSE' ), path.join( serverTarget, 'LICENSE' ) );
await cp( path.join( serverSource, 'package-lock.json' ), path.join( serverTarget, 'package-lock.json' ) );
const pkg = JSON.parse( await readFile( path.join( serverSource, 'package.json' ), 'utf8' ) );
delete pkg.devDependencies;
delete pkg.scripts;
await writeFile( path.join( serverTarget, 'package.json' ), JSON.stringify( pkg, null, '\t' ) + '\n' );

// 3. Production dependencies only.
run( npm, [ 'ci', '--omit=dev', '--workspaces=false', '--no-audit', '--no-fund', '--ignore-scripts' ], serverTarget );

// 4. Version check, pack, validate.
const manifest = JSON.parse( await readFile( path.join( here, 'manifest.json' ), 'utf8' ) );
if ( manifest.version !== pkg.version ) {
	throw new Error( `manifest.json version ${ manifest.version } does not match pressley-mcp ${ pkg.version }` );
}
await cp( path.join( serverSource, 'LICENSE' ), path.join( here, 'LICENSE' ) );
await mkdir( path.dirname( output ), { recursive: true } );
await rm( output, { force: true } );
const { packExtension } = await import( '@anthropic-ai/mcpb' );
const ok = await packExtension( { extensionPath: here, outputPath: output, silent: false } );
if ( ! ok ) {
	throw new Error( 'mcpb pack failed' );
}
run( process.execPath, [ path.join( here, 'node_modules', '@anthropic-ai', 'mcpb', 'dist', 'cli', 'cli.js' ), 'validate', 'manifest.json' ], here );
console.log( `\nBuilt ${ path.relative( path.resolve( here, '..' ), output ) } (${ ( ( await stat( output ) ).size / 1024 ).toFixed( 0 ) } KB)` );
