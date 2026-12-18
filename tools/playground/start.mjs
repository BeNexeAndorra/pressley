#!/usr/bin/env node
/**
 * Starts a local WordPress (WordPress Playground: PHP compiled to WebAssembly,
 * SQLite) with the BeNexe Pressley plugin mounted from this repository as
 * wp-content/plugins/benexe-pressley (its WordPress.org slug). No PHP, Docker or
 * database needed.
 *
 *   node tools/playground/start.mjs [--port 9400] [--wp latest] [--blueprint file.json] [--with-pro]
 *
 * --with-pro also mounts plugin/pressley-pro (use it with blueprint-pro.json,
 * which activates the add-on with a Studio licence from wp-config.php).
 *
 * The site is rebuilt from the blueprint on every start, so it is always in a
 * known state.
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const root = path.resolve( here, '..', '..' );

/** Reads `--name value` from the command line. */
function option( name, fallback ) {
	const index = process.argv.indexOf( `--${ name }` );
	return index > -1 && process.argv[ index + 1 ] ? process.argv[ index + 1 ] : fallback;
}

const port = option( 'port', '9400' );
const blueprint = path.resolve( option( 'blueprint', path.join( here, 'blueprint.json' ) ) );
const cli = path.join( root, 'node_modules', '@wp-playground', 'cli', 'wp-playground.js' );

const args = [
	cli,
	'server',
	`--port=${ port }`,
	`--wp=${ option( 'wp', 'latest' ) }`,
	`--blueprint=${ blueprint }`,
	'--mount-dir',
	path.join( root, 'plugin', 'pressley' ),
	'/wordpress/wp-content/plugins/benexe-pressley',
	'--mount-dir',
	here,
	'/pressley-tools',
];
if ( process.argv.includes( '--with-pro' ) ) {
	args.push( '--mount-dir', path.join( root, 'plugin', 'pressley-pro' ), '/wordpress/wp-content/plugins/pressley-pro' );
}

const child = spawn( process.execPath, args, { cwd: root, stdio: 'inherit' } );
child.on( 'exit', ( code ) => process.exit( code ?? 0 ) );
for ( const signal of [ 'SIGINT', 'SIGTERM' ] ) {
	process.on( signal, () => child.kill( signal ) );
}
