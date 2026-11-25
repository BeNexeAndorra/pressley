import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { validateWpCliArgs, buildSshCommand, shellQuote, OpenSshExecutor, assertSshSettings } from '../dist/wpcli.js';
import { addedUnsafe, assertSafeEdit } from '../dist/wp/html-safety.js';

const ssh = { host: 'web1.example.net', user: 'deploy', wpPath: '/srv/www/el-roure', port: 2222 };

test( 'allowed WP-CLI commands pass', () => {
	const allowed = [
		[ 'cache', 'flush' ],
		[ 'core', 'version' ],
		[ 'core', 'version', '--extra' ],
		[ 'core', 'check-update', '--format=json' ],
		[ 'core', 'update-db' ],
		[ 'plugin', 'list' ],
		[ 'plugin', 'list', '--format=json', '--update=available', '--fields=name,version,update_version' ],
		[ 'plugin', 'update', 'akismet' ],
		[ 'plugin', 'update', 'akismet', 'woocommerce', '--dry-run' ],
		[ 'theme', 'update', 'twentytwentyfive' ],
		[ 'rewrite', 'flush' ],
		[ 'elementor', 'flush-css' ],
		[ 'option', 'get', 'blogname' ],
		[ 'wp', 'option', 'get', 'home', '--format=json' ],
	];
	for ( const argv of allowed ) {
		const { argv: out, rule } = validateWpCliArgs( argv );
		assert.ok( rule, argv.join( ' ' ) );
		assert.notEqual( out[ 0 ], 'wp' );
	}
	assert.equal( validateWpCliArgs( [ 'plugin', 'update', 'akismet' ] ).rule.write, true );
	assert.equal( validateWpCliArgs( [ 'plugin', 'list' ] ).rule.write, false );
} );

test( 'dangerous or unknown WP-CLI commands are refused', () => {
	const refused = [
		[ 'db', 'export' ],
		[ 'db', 'query', 'DROP TABLE wp_users' ],
		[ 'eval', 'phpinfo();' ],
		[ 'eval-file', 'x.php' ],
		[ 'evaluate' ],
		[ 'shell' ],
		[ 'package', 'install', 'x' ],
		[ 'config', 'get', 'DB_PASSWORD' ],
		[ 'user', 'create', 'evil', 'e@x.example', '--role=administrator' ],
		[ 'user', 'list' ],
		[ 'search-replace', 'a', 'b' ],
		[ 'plugin', 'install', 'evil' ],
		[ 'plugin', 'delete', 'akismet' ],
		[ 'plugin', 'update', '--all' ],
		[ 'plugin', 'update' ],
		[ 'plugin', 'list', '--exec=system("id")' ],
		[ 'cache', 'flush', '--require=/tmp/x.php' ],
		[ 'core', 'version', '--ssh=evil.example' ],
		[ 'core', 'version', '--http=https://evil.example' ],
		[ 'core', 'version', '--path=/etc' ],
		[ 'core', 'version', '--url=https://other.example' ],
		[ 'core', 'version', '--user=admin' ],
		[ 'cache', 'flush', 'extra' ],
		[ 'option', 'get', 'admin_email' ],
		[ 'option', 'get', 'secret_key' ],
		[ 'option', 'update', 'blogname', 'x' ],
		[ 'plugin', 'list', '--format=xml' ],
		[ 'plugin', 'list', '--unknown' ],
		[ 'core', 'update' ],
		[],
		'cache flush',
		[ 42 ],
	];
	for ( const argv of refused ) {
		assert.throws( () => validateWpCliArgs( argv ), ( error ) => error.code === 'wpcli_refused', JSON.stringify( argv ) );
	}
} );

test( 'shell injection attempts are refused', () => {
	const attempts = [
		[ 'plugin', 'update', 'akismet;rm', '-rf' ],
		[ 'plugin', 'update', 'akismet; rm -rf /' ],
		[ 'plugin', 'update', 'akismet&&id' ],
		[ 'plugin', 'update', 'a|id' ],
		[ 'plugin', 'update', '$(id)' ],
		[ 'plugin', 'update', '`id`' ],
		[ 'plugin', 'update', "akismet'" ],
		[ 'plugin', 'update', 'akismet"' ],
		[ 'plugin', 'update', 'akismet\nid' ],
		[ 'plugin', 'update', 'akismet>out' ],
		[ 'plugin', 'update', '../../etc' ],
		[ 'option', 'get', 'blogname', '#' ],
		[ 'plugin', 'list', '--fields=$HOME' ],
		[ 'plugin', 'update', 'a\\b' ],
		[ 'plugin', 'update', 'a\u0000b' ],
	];
	for ( const argv of attempts ) {
		assert.throws( () => validateWpCliArgs( argv ), ( error ) => error.code === 'wpcli_refused', JSON.stringify( argv ) );
	}
} );

test( 'the ssh command is built as argv, with each remote word quoted', () => {
	const { args, remote } = buildSshCommand( { ...ssh, identityFile: 'C:\\keys\\id_ed25519', knownHostsFile: 'C:\\keys\\known_hosts' }, [ 'plugin', 'update', 'akismet' ] );
	assert.equal( remote, "'wp' '--path=/srv/www/el-roure' 'plugin' 'update' 'akismet' '--no-color'" );
	assert.deepEqual( args.slice( -6 ), [ '-p', '2222', '-l', 'deploy', '--', 'web1.example.net', remote ].slice( -6 ) );
	assert.ok( args.includes( 'BatchMode=yes' ) );
	assert.ok( args.includes( 'StrictHostKeyChecking=yes' ) );
	assert.ok( args.includes( 'UserKnownHostsFile=C:\\keys\\known_hosts' ) );
	assert.equal( args[ args.indexOf( '-i' ) + 1 ], 'C:\\keys\\id_ed25519' );
	assert.equal( args.at( -2 ), 'web1.example.net' );
	assert.equal( args.at( -3 ), '--' );
	assert.equal( shellQuote( "it's" ), "'it'\\''s'" );
} );

test( 'operator SSH settings are validated', () => {
	assert.throws( () => assertSshSettings( { ...ssh, host: '-oProxyCommand=id' } ) );
	assert.throws( () => assertSshSettings( { ...ssh, user: 'a b' } ) );
	assert.throws( () => assertSshSettings( { ...ssh, wpPath: 'relative/path' } ) );
	assert.throws( () => assertSshSettings( { ...ssh, wpPath: '/srv/../etc' } ) );
	assert.throws( () => assertSshSettings( { ...ssh, wpPath: '/srv/www;id' } ) );
	assert.throws( () => assertSshSettings( { ...ssh, port: 70000 } ) );
	assert.doesNotThrow( () => assertSshSettings( ssh ) );
} );

test( 'the executor spawns ssh without a shell and passes argv unchanged', async () => {
	const dir = await mkdtemp( path.join( tmpdir(), 'pressley-ssh-' ) );
	const fake = path.join( dir, 'fake-ssh.mjs' );
	const out = path.join( dir, 'argv.json' );
	await writeFile( fake, `import { writeFileSync } from 'node:fs'; writeFileSync(${ JSON.stringify( out ) }, JSON.stringify(process.argv.slice(2))); process.stdout.write('Success: Updated 1 of 1 plugins. password=hunter2\\n');` );
	const executor = new OpenSshExecutor( process.execPath, [ fake ] );
	const result = await executor.run( ssh, [ 'plugin', 'update', 'akismet' ] );
	assert.equal( result.exitCode, 0 );
	assert.match( result.stdout, /Updated 1 of 1/ );
	assert.ok( ! result.stdout.includes( 'hunter2' ), 'output is redacted' );
	const argv = JSON.parse( await readFile( out, 'utf8' ) );
	assert.equal( argv.at( -1 ), "'wp' '--path=/srv/www/el-roure' 'plugin' 'update' 'akismet' '--no-color'" );
	assert.equal( argv.at( -2 ), 'web1.example.net' );
} );

// --- Light-mode HTML safety ----------------------------------------------------

test( 'light mode refuses scripts, handlers and script URLs that the model adds', () => {
	const attempts = [
		'<p>Hello</p><script>alert(1)</script>',
		'<p onclick="alert(1)">Hello</p>',
		'<a href="javascript:alert(1)">Click</a>',
		'<a href="java&#115;cript:alert(1)">Click</a>',
		'<a href="&#x6A;avascript:alert(1)">Click</a>',
		'<a href="JaVaScRiPt:alert(1)">x</a>',
		'<img src="x" onerror="alert(1)">',
		'<iframe src="https://evil.example"></iframe>',
		'<p>Unfinished <img src="x" onerror="alert(1)"',
		'<svg/onload=alert(1)>',
		'<object data="x"></object>',
		'<a href="data:text/html;base64,PHNjcmlwdD4=">x</a>',
		'<iframe srcdoc="&lt;script&gt;"></iframe>',
	];
	for ( const html of attempts ) {
		assert.ok( addedUnsafe( '<p>Hello</p>', html ).length > 0, html );
		assert.throws( () => assertSafeEdit( 'content', '<p>Hello</p>', html ), { code: 'pressley_unsafe_html' } );
	}
	// Attribute-context injection through a replacement.
	const before = '<h2 class="wp-block-heading">Menu</h2>';
	assert.throws( () => assertSafeEdit( 'content', before, before.replace( 'class="wp-block-heading"', 'class="x" onmouseover="alert(1)"' ) ), { code: 'pressley_unsafe_html' } );
} );

test( 'existing embeds survive; ordinary text and links are fine', () => {
	const owner = '<p>Family restaurant since 1998.</p><iframe src="https://www.openstreetmap.org/export/embed.html"></iframe>';
	assert.doesNotThrow( () => assertSafeEdit( 'content', owner, owner.replace( 'since 1998', 'by the same family since 1998' ) ) );
	assert.doesNotThrow( () => assertSafeEdit( 'content', '<p>a</p>', '<p>Book on <a href="https://example.com/book">our page</a> — "only" 15 €. Call on=weekdays.</p>' ) );
	assert.throws( () => assertSafeEdit( 'content', owner, owner + '<iframe src="https://evil.example"></iframe>' ), { code: 'pressley_unsafe_html' } );
} );
