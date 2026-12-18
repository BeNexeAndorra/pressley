#!/usr/bin/env node
/**
 * pressley-mcp — command line.
 *
 *   PRESSLEY_CONNECTION=pressley1.… pressley-mcp     single-site stdio server
 *   pressley-mcp serve [--http …]                    multi-site server from the registry
 *   pressley-mcp sites|tokens|vault …                operator commands
 */
import { text } from 'node:stream/consumers';
import { parseArgs } from 'node:util';

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';

import { AuditLog } from './audit.js';
import { parseConnectionCode } from './connection.js';
import { ToolError } from './errors.js';
import { startHttpServer } from './http.js';
import { isLoopbackHost, normalizeSiteUrl } from './net.js';
import { dataPaths } from './paths.js';
import { redactText } from './redact.js';
import { Registry, assertSiteId, type Environment, type SiteRecord, type SshSettings } from './registry.js';
import { PressleyServer, SERVER_VERSION } from './server.js';
import { RegistrySiteProvider, SingleSiteProvider, siteIdFromUrl, type SiteModeSetting } from './sites.js';
import type { PortalTarget } from './portal.js';
import { TokenStore } from './tokens.js';
import { Vault } from './vault.js';
import { CHANNELS, type Channel } from './wp/client.js';
import { assertSshSettings } from './wpcli.js';

const HELP = `pressley-mcp ${ SERVER_VERSION } — connect AI assistants to WordPress safely.

Single site (what the BeNexe Pressley plugin's wizard sets up):
  PRESSLEY_CONNECTION=<connection code> pressley-mcp

Operator, many sites (registry in ${ dataPaths().root }):
  pressley-mcp serve                          stdio, every registered site
  pressley-mcp serve --http [--host 127.0.0.1] [--port 8765] [--rate-limit 120] [--allow-origin <url>]

  pressley-mcp sites add <id> --code <connection code> [--env staging] [--mode light] [--label …] [--plan …]
  pressley-mcp sites add <id> --url <https://…> --user <name> --password-stdin [--env …] [--mode light]
        portal events: --portal-url <https://…> [--portal-site <key>] --portal-secret-stdin
        WP-CLI over SSH: --ssh-host <host> --ssh-user <user> --wp-path </srv/www/site> [--ssh-port 22]
                         [--ssh-key <file>] [--ssh-known-hosts <file>] [--wp-binary wp]
  pressley-mcp sites list [--json]
  pressley-mcp sites remove <id>
  pressley-mcp sites test <id>
  pressley-mcp tokens create --sites a,b [--label "Nexe laptop"]
  pressley-mcp tokens list
  pressley-mcp tokens revoke <token id>
  pressley-mcp vault rotate

Secrets read with --…-stdin are read from standard input, one per line, in the
order: password, connection code (--code-stdin), portal secret.

Environment: PRESSLEY_HOME, PRESSLEY_VAULT_KEY, PRESSLEY_VAULT_KEY_FILE, PRESSLEY_MODE,
PRESSLEY_ENVIRONMENT, PRESSLEY_CHANNEL, PRESSLEY_REQUESTED_BY, PRESSLEY_PORTAL_URL,
PRESSLEY_PORTAL_SITE, PRESSLEY_PORTAL_SECRET, PRESSLEY_AUDIT=off.`;

function log( message: string ): void {
	process.stderr.write( `pressley-mcp: ${ redactText( message ) }\n` );
}

function fail( message: string, code = 1 ): never {
	process.stderr.write( `pressley-mcp: ${ redactText( message ) }\n` );
	process.exit( code );
}

function paths() {
	return dataPaths();
}

function vault(): Vault {
	const p = paths();
	return new Vault( { vaultFile: p.vault, keyFile: p.keyFile, envKey: process.env.PRESSLEY_VAULT_KEY } );
}

function audit(): AuditLog {
	return new AuditLog( /^(0|off|false|no)$/i.test( process.env.PRESSLEY_AUDIT ?? '' ) ? null : paths().audit );
}

function defaults(): { channel?: Channel; requestedBy?: string } {
	const out: { channel?: Channel; requestedBy?: string } = {};
	const channel = process.env.PRESSLEY_CHANNEL as Channel | undefined;
	if ( channel && CHANNELS.includes( channel ) ) {
		out.channel = channel;
	}
	if ( process.env.PRESSLEY_REQUESTED_BY ) {
		out.requestedBy = process.env.PRESSLEY_REQUESTED_BY;
	}
	return out;
}

function clientOptions(): { timeoutMs?: number } {
	const timeout = Number( process.env.PRESSLEY_TIMEOUT_MS ?? '' );
	return Number.isFinite( timeout ) && timeout > 0 ? { timeoutMs: timeout } : {};
}

async function serveStdio( pressley: PressleyServer ): Promise<void> {
	const transport = new StdioServerTransport();
	await pressley.server.connect( transport );
	const stop = async () => {
		await pressley.server.close().catch( () => undefined );
		process.exit( 0 );
	};
	process.on( 'SIGINT', stop );
	process.on( 'SIGTERM', stop );
	process.stdin.on( 'end', stop );
}

async function singleSite(): Promise<void> {
	const connection = parseConnectionCode( process.env.PRESSLEY_CONNECTION ?? '' );
	const mode = ( process.env.PRESSLEY_MODE ?? 'auto' ) as SiteModeSetting;
	if ( ! [ 'auto', 'plugin', 'light' ].includes( mode ) ) {
		fail( 'PRESSLEY_MODE must be auto, plugin or light.' );
	}
	const environment = process.env.PRESSLEY_ENVIRONMENT as Environment | undefined;
	let portal: PortalTarget | undefined;
	if ( process.env.PRESSLEY_PORTAL_URL && process.env.PRESSLEY_PORTAL_SECRET ) {
		portal = { url: normalizeSiteUrl( process.env.PRESSLEY_PORTAL_URL ), siteKey: process.env.PRESSLEY_PORTAL_SITE || siteIdFromUrl( connection.url ), secret: process.env.PRESSLEY_PORTAL_SECRET };
	}
	const provider = new SingleSiteProvider( connection, {
		mode,
		...( environment === 'production' || environment === 'staging' ? { environment } : {} ),
		snapshotsDir: paths().snapshots,
		clientOptions: clientOptions(),
		...( portal ? { portal } : {} ),
	} );
	const pressley = new PressleyServer( { provider, principal: { label: 'stdio', sites: null }, audit: audit(), log, defaults: defaults() } );
	await serveStdio( pressley );
	log( `serving ${ new URL( connection.url ).host } over stdio` );
}

async function serve( argv: string[] ): Promise<void> {
	const { values } = parseArgs( {
		args: argv,
		options: {
			http: { type: 'boolean', default: false },
			host: { type: 'string', default: '127.0.0.1' },
			port: { type: 'string', default: '8765' },
			'rate-limit': { type: 'string', default: '120' },
			'max-body': { type: 'string', default: String( 1024 * 1024 ) },
			'allow-origin': { type: 'string', multiple: true, default: [] },
		},
		strict: true,
	} );
	const p = paths();
	const provider = new RegistrySiteProvider( new Registry( p.sites ), vault(), p.snapshots, clientOptions() );
	if ( ! values.http ) {
		const pressley = new PressleyServer( { provider, principal: { label: 'stdio', sites: null }, audit: audit(), log, defaults: defaults() } );
		await serveStdio( pressley );
		log( 'serving the site registry over stdio' );
		return;
	}
	const port = Number( values.port );
	if ( ! Number.isInteger( port ) || port < 0 || port > 65535 ) {
		fail( '--port must be a number between 0 and 65535.' );
	}
	const host = values.host as string;
	if ( ! isLoopbackHost( host ) ) {
		log( `WARNING: listening on ${ host }, not loopback. This server speaks plain HTTP: put it behind a TLS reverse proxy and never expose it directly.` );
	}
	const tokens = new TokenStore( p.tokens );
	const started = await startHttpServer( {
		host,
		port,
		provider,
		loadTokens: () => tokens.list(),
		audit: audit(),
		log,
		rateLimit: Math.max( 1, Number( values[ 'rate-limit' ] ) || 120 ),
		maxBodyBytes: Math.max( 1024, Number( values[ 'max-body' ] ) || 1024 * 1024 ),
		allowedOrigins: values[ 'allow-origin' ] as string[],
	} );
	log( `listening on ${ started.url } (bearer token required)` );
	const stop = async () => {
		await started.close();
		process.exit( 0 );
	};
	process.on( 'SIGINT', stop );
	process.on( 'SIGTERM', stop );
}

async function readSecrets( count: number ): Promise<string[]> {
	if ( count === 0 ) {
		return [];
	}
	if ( process.stdin.isTTY ) {
		process.stderr.write( `Type ${ count === 1 ? 'the secret' : `${ count } secrets, one per line,` } and press Ctrl+D (Ctrl+Z then Enter on Windows):\n` );
	}
	const lines = ( await text( process.stdin ) ).split( /\r?\n/ ).map( ( line ) => line.trim() ).filter( Boolean );
	if ( lines.length < count ) {
		fail( `Expected ${ count } secret line(s) on standard input.` );
	}
	return lines.slice( 0, count );
}

async function sitesCommand( argv: string[] ): Promise<void> {
	const [ sub, ...rest ] = argv;
	const p = paths();
	const registry = new Registry( p.sites );
	const store = vault();

	if ( sub === 'list' ) {
		const { values } = parseArgs( { args: rest, options: { json: { type: 'boolean', default: false } }, strict: true } );
		const sites = await registry.list();
		if ( values.json ) {
			process.stdout.write( JSON.stringify( sites.map( ( { credential: _c, ...site } ) => ( { ...site, portal: site.portal ? { url: site.portal.url, siteKey: site.portal.siteKey } : undefined } ) ), null, 2 ) + '\n' );
			return;
		}
		if ( ! sites.length ) {
			process.stdout.write( 'No sites registered. Add one with: pressley-mcp sites add <id> --code <connection code>\n' );
			return;
		}
		for ( const site of sites ) {
			process.stdout.write( `${ site.id.padEnd( 24 ) } ${ site.mode.padEnd( 7 ) } ${ site.environment.padEnd( 11 ) } ${ site.url }${ site.ssh ? '  [wp-cli]' : '' }${ site.portal ? '  [portal]' : '' }\n` );
		}
		return;
	}

	if ( sub === 'remove' ) {
		const id = rest[ 0 ] ?? '';
		const removed = await registry.remove( id );
		if ( ! removed ) {
			fail( `No site "${ id }".` );
		}
		await store.delete( removed.credential );
		if ( removed.portal ) {
			await store.delete( removed.portal.secretRef );
		}
		process.stdout.write( `Removed ${ id } and its credentials. Local change copies (snapshots) were kept in ${ p.snapshots }.\n` );
		return;
	}

	if ( sub === 'test' ) {
		const id = rest[ 0 ] ?? '';
		const provider = new RegistrySiteProvider( registry, store, p.snapshots, clientOptions() );
		const handle = await provider.open( id );
		process.stdout.write( `Site ${ id } (${ handle.summary.url }), mode ${ handle.summary.mode }\n` );
		if ( handle.summary.mode === 'plugin' ) {
			const abilities = await handle.abilities.list( true );
			const own = abilities.filter( ( ability ) => ability.name.startsWith( 'pressley/' ) );
			process.stdout.write( `  Abilities API: ${ abilities.length } abilities (${ own.length } from Pressley)\n` );
			if ( ! own.length ) {
				process.stdout.write( '  Warning: no pressley/* abilities. Is the plugin active and the connection still valid? Consider --mode light.\n' );
			}
			const detect = await handle.abilities.run( 'pressley/site-detect', {}, { client: 'pressley-mcp sites test', channel: 'assistant' } );
			const info = detect.result as Record<string, unknown>;
			process.stdout.write( `  Site: ${ String( info.name ?? '' ) } · builder ${ String( info.builder ?? '?' ) } · environment ${ String( info.environment ?? '?' ) }\n` );
		} else {
			const info = await handle.light.detect( { client: 'pressley-mcp sites test', channel: 'assistant' } );
			const user = info.user as Record<string, unknown> | null;
			process.stdout.write( `  Site: ${ String( info.name ?? '' ) } · user ${ user ? String( user.name ) + ' (' + String( ( user.roles as string[] ).join( ', ' ) ) + ')' : 'unknown' }\n` );
			for ( const note of info.notes as string[] ) {
				process.stdout.write( `  ${ note }\n` );
			}
		}
		process.stdout.write( 'OK\n' );
		return;
	}

	if ( sub !== 'add' ) {
		fail( 'Usage: pressley-mcp sites add|list|remove|test …' );
	}
	const { values, positionals } = parseArgs( {
		args: rest,
		allowPositionals: true,
		options: {
			url: { type: 'string' },
			code: { type: 'string' },
			'code-stdin': { type: 'boolean', default: false },
			user: { type: 'string' },
			'password-stdin': { type: 'boolean', default: false },
			label: { type: 'string' },
			env: { type: 'string', default: 'production' },
			mode: { type: 'string', default: 'plugin' },
			plan: { type: 'string' },
			'portal-url': { type: 'string' },
			'portal-site': { type: 'string' },
			'portal-secret-stdin': { type: 'boolean', default: false },
			'ssh-host': { type: 'string' },
			'ssh-user': { type: 'string' },
			'ssh-port': { type: 'string' },
			'ssh-key': { type: 'string' },
			'ssh-known-hosts': { type: 'string' },
			'wp-path': { type: 'string' },
			'wp-binary': { type: 'string' },
		},
		strict: true,
	} );
	const id = positionals[ 0 ] ?? '';
	assertSiteId( id );
	if ( values.env !== 'production' && values.env !== 'staging' ) {
		fail( '--env must be production or staging.' );
	}
	if ( values.mode !== 'plugin' && values.mode !== 'light' ) {
		fail( '--mode must be plugin or light.' );
	}
	const secrets = await readSecrets( Number( values[ 'password-stdin' ] ) + Number( values[ 'code-stdin' ] ) + Number( values[ 'portal-secret-stdin' ] ) );
	const password = values[ 'password-stdin' ] ? secrets.shift() : undefined;
	const codeText = values[ 'code-stdin' ] ? secrets.shift() : values.code;
	const portalSecret = values[ 'portal-secret-stdin' ] ? secrets.shift() : process.env.PRESSLEY_PORTAL_SECRET;

	let url: string;
	let username: string;
	let secret: string;
	if ( codeText ) {
		const connection = parseConnectionCode( codeText );
		url = connection.url;
		if ( values.url && normalizeSiteUrl( values.url ) !== connection.url ) {
			fail( `--url does not match the site in the connection code (${ connection.url }).` );
		}
		username = connection.username;
		secret = connection.password;
	} else {
		if ( ! values.url || ! values.user || ! password ) {
			fail( 'Give either --code <connection code>, or --url, --user and --password-stdin.' );
		}
		url = normalizeSiteUrl( values.url );
		username = values.user;
		secret = password;
	}

	let ssh: SshSettings | undefined;
	if ( values[ 'ssh-host' ] ) {
		ssh = {
			host: values[ 'ssh-host' ],
			user: values[ 'ssh-user' ] ?? '',
			wpPath: values[ 'wp-path' ] ?? '',
			...( values[ 'ssh-port' ] ? { port: Number( values[ 'ssh-port' ] ) } : {} ),
			...( values[ 'ssh-key' ] ? { identityFile: values[ 'ssh-key' ] } : {} ),
			...( values[ 'ssh-known-hosts' ] ? { knownHostsFile: values[ 'ssh-known-hosts' ] } : {} ),
			...( values[ 'wp-binary' ] ? { wpBinary: values[ 'wp-binary' ] } : {} ),
		};
		assertSshSettings( ssh );
	}

	const record: SiteRecord = {
		id,
		label: values.label ?? id,
		url,
		environment: values.env,
		mode: values.mode,
		...( values.plan ? { plan: values.plan } : {} ),
		credential: `site:${ id }`,
		...( ssh ? { ssh } : {} ),
		added: new Date().toISOString(),
	};
	if ( values[ 'portal-url' ] ) {
		if ( ! portalSecret ) {
			fail( 'Portal events need the events secret: add --portal-secret-stdin (or set PRESSLEY_PORTAL_SECRET).' );
		}
		record.portal = { url: normalizeSiteUrl( values[ 'portal-url' ] ), siteKey: values[ 'portal-site' ] ?? id, secretRef: `portal:${ id }` };
		await store.set( record.portal.secretRef, { secret: portalSecret } );
	}
	await store.set( record.credential, { username, password: secret } );
	await registry.upsert( record );
	process.stdout.write( `Added ${ id } (${ url }, ${ record.mode }, ${ record.environment }). Credentials are in the encrypted vault. Check it with: pressley-mcp sites test ${ id }\n` );
}

async function tokensCommand( argv: string[] ): Promise<void> {
	const [ sub, ...rest ] = argv;
	const p = paths();
	const tokens = new TokenStore( p.tokens );
	if ( sub === 'create' ) {
		const { values } = parseArgs( { args: rest, options: { sites: { type: 'string' }, label: { type: 'string', default: '' } }, strict: true } );
		const ids = ( values.sites ?? '' ).split( ',' ).map( ( item ) => item.trim() ).filter( Boolean );
		if ( ! ids.length ) {
			fail( 'Name the sites this token may use: --sites a,b' );
		}
		const registry = new Registry( p.sites );
		for ( const id of ids ) {
			if ( ! ( await registry.get( id ) ) ) {
				fail( `No registered site "${ id }".` );
			}
		}
		const { token, record } = await tokens.create( ids, values.label ?? '' );
		process.stderr.write( `Token ${ record.id } (${ record.label }) for: ${ ids.join( ', ' ) }\nIt is shown only now; only its hash is stored.\n` );
		process.stdout.write( token + '\n' );
		return;
	}
	if ( sub === 'list' ) {
		for ( const token of await tokens.list() ) {
			process.stdout.write( `${ token.id }  ${ token.label.padEnd( 20 ) } ${ token.sites.join( ',' ).padEnd( 30 ) } created ${ token.created }${ token.revoked ? `  REVOKED ${ token.revoked }` : '' }\n` );
		}
		return;
	}
	if ( sub === 'revoke' ) {
		if ( ! ( await tokens.revoke( rest[ 0 ] ?? '' ) ) ) {
			fail( `No active token "${ rest[ 0 ] ?? '' }".` );
		}
		process.stdout.write( `Revoked ${ rest[ 0 ] }. Running HTTP sessions using it are refused from their next request.\n` );
		return;
	}
	fail( 'Usage: pressley-mcp tokens create|list|revoke …' );
}

async function vaultCommand( argv: string[] ): Promise<void> {
	if ( argv[ 0 ] !== 'rotate' ) {
		fail( 'Usage: pressley-mcp vault rotate' );
	}
	const { newKey, wroteKeyFile } = await vault().rotate();
	if ( wroteKeyFile ) {
		process.stdout.write( `Vault re-encrypted with a new key; the key file ${ paths().keyFile } was replaced.\n` );
	} else {
		process.stderr.write( 'Vault re-encrypted with a new key. Set PRESSLEY_VAULT_KEY to this value now (the old key no longer opens the vault):\n' );
		process.stdout.write( newKey.toString( 'base64' ) + '\n' );
	}
}

async function main(): Promise<void> {
	const [ command, ...rest ] = process.argv.slice( 2 );
	switch ( command ) {
		case undefined:
			if ( ! process.env.PRESSLEY_CONNECTION ) {
				fail( `PRESSLEY_CONNECTION is not set.\n\n${ HELP }` );
			}
			return singleSite();
		case 'serve':
			return serve( rest );
		case 'sites':
			return sitesCommand( rest );
		case 'tokens':
			return tokensCommand( rest );
		case 'vault':
			return vaultCommand( rest );
		case '--version':
		case '-v':
			process.stdout.write( SERVER_VERSION + '\n' );
			return;
		case '--help':
		case '-h':
		case 'help':
			process.stdout.write( HELP + '\n' );
			return;
		default:
			fail( `Unknown command "${ command }".\n\n${ HELP }` );
	}
}

main().catch( ( error: unknown ) => {
	fail( error instanceof Error && error.message ? error.message : 'unexpected error' );
} );
