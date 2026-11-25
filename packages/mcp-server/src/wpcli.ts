/**
 * WP-CLI over SSH, for operator-registered sites only. The model supplies an
 * argv array; it is checked against a small allow-list, then each argument is
 * single-quoted for the remote POSIX shell (SSH always hands the command to a
 * shell on the server) and the local ssh client is spawned without a shell.
 */
import { spawn } from 'node:child_process';

import { ToolError } from './errors.js';
import { redactText } from './redact.js';
import type { SshSettings } from './registry.js';

export interface CommandRule {
	/** Leading words, e.g. ["plugin", "update"]. */
	words: string[];
	/** Positional arguments after the words. */
	positional: 'none' | 'slugs' | 'option-name';
	/** Allowed flags (name → allowed values; empty array = boolean flag, null = any safe value). */
	flags: Record<string, string[] | null>;
	/** Changes the site (logged with pressley/changelog-write). */
	write: boolean;
	describe: string;
}

const FORMAT = [ 'table', 'json', 'csv', 'yaml', 'count' ];

export const ALLOWED_OPTIONS = [
	'blogname', 'blogdescription', 'siteurl', 'home', 'timezone_string', 'gmt_offset', 'date_format', 'time_format',
	'permalink_structure', 'WPLANG', 'blog_public', 'template', 'stylesheet', 'show_on_front', 'page_on_front', 'page_for_posts', 'posts_per_page',
];

export const RULES: CommandRule[] = [
	{ words: [ 'cache', 'flush' ], positional: 'none', flags: {}, write: true, describe: 'Clear the object cache' },
	{ words: [ 'core', 'version' ], positional: 'none', flags: { '--extra': [] }, write: false, describe: 'WordPress version' },
	{ words: [ 'core', 'check-update' ], positional: 'none', flags: { '--format': FORMAT, '--minor': [], '--major': [] }, write: false, describe: 'Available core updates' },
	{ words: [ 'core', 'update-db' ], positional: 'none', flags: { '--dry-run': [] }, write: true, describe: 'Run database upgrades after a core update' },
	{ words: [ 'plugin', 'list' ], positional: 'none', flags: { '--format': FORMAT, '--status': [ 'active', 'inactive', 'active-network', 'must-use', 'dropin' ], '--update': [ 'available', 'none' ], '--fields': null }, write: false, describe: 'Installed plugins' },
	{ words: [ 'plugin', 'update' ], positional: 'slugs', flags: { '--dry-run': [], '--minor': [], '--patch': [], '--format': FORMAT }, write: true, describe: 'Update named plugins (no --all)' },
	{ words: [ 'theme', 'list' ], positional: 'none', flags: { '--format': FORMAT, '--status': [ 'active', 'inactive', 'parent' ], '--update': [ 'available', 'none' ], '--fields': null }, write: false, describe: 'Installed themes' },
	{ words: [ 'theme', 'update' ], positional: 'slugs', flags: { '--dry-run': [], '--minor': [], '--patch': [], '--format': FORMAT }, write: true, describe: 'Update named themes (no --all)' },
	{ words: [ 'rewrite', 'flush' ], positional: 'none', flags: {}, write: true, describe: 'Regenerate permalinks' },
	{ words: [ 'elementor', 'flush-css' ], positional: 'none', flags: {}, write: true, describe: 'Regenerate Elementor CSS' },
	{ words: [ 'option', 'get' ], positional: 'option-name', flags: { '--format': [ 'json', 'var_export', 'yaml' ] }, write: false, describe: `Read one of: ${ ALLOWED_OPTIONS.join( ', ' ) }` },
];

/** Flags and command families refused with an explicit reason. */
const FORBIDDEN_FLAGS = [ '--exec', '--require', '--ssh', '--http', '--path', '--url', '--user', '--skip-plugins', '--skip-themes', '--skip-packages', '--context', '--prompt', '--all', '--allow-root', '--debug' ];
const FORBIDDEN_COMMANDS = [ 'db', 'eval', 'eval-file', 'shell', 'package', 'config', 'user', 'server', 'cli', 'search-replace', 'import', 'export', 'site', 'super-admin', 'role', 'cap', 'media', 'post', 'comment', 'term', 'menu', 'widget', 'scaffold', 'dist-archive', 'i18n', 'maintenance-mode' ];

const SAFE_ARG = /^[A-Za-z0-9][A-Za-z0-9._,=:@\/+-]*$/;
const SLUG = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const SHELL_META = /[;&|`$<>(){}\[\]*?!~#'"\\\s\x00-\x1f\x7f%^]/;

export interface ValidatedCommand {
	argv: string[];
	rule: CommandRule;
}

/** Validates a WP-CLI argv (without the leading "wp"). Throws a ToolError explaining the refusal. */
export function validateWpCliArgs( input: unknown ): ValidatedCommand {
	if ( ! Array.isArray( input ) || input.length === 0 || input.length > 20 ) {
		throw new ToolError( 'wpcli_refused', 'Pass the WP-CLI command as an array of words without "wp", e.g. ["plugin", "update", "akismet"].', 400 );
	}
	const argv = input.map( ( item ) => ( typeof item === 'string' ? item : '' ) );
	for ( const arg of argv ) {
		if ( ! arg || arg.length > 200 ) {
			throw new ToolError( 'wpcli_refused', 'Every argument must be a non-empty string of at most 200 characters.', 400 );
		}
		if ( SHELL_META.test( arg ) ) {
			throw new ToolError( 'wpcli_refused', `Refused: "${ arg.slice( 0, 40 ) }" contains characters that are not allowed (spaces, quotes or shell metacharacters). Pass one word per array item.`, 400 );
		}
	}
	if ( argv[ 0 ] === 'wp' ) {
		argv.shift();
	}
	const first = ( argv[ 0 ] ?? '' ).toLowerCase();
	if ( FORBIDDEN_COMMANDS.includes( first ) || first.startsWith( 'eval' ) ) {
		throw new ToolError( 'wpcli_refused', `Refused: "wp ${ first }" is not allowed from the assistant (database, code execution, configuration and user management stay with the operator).`, 403 );
	}
	for ( const arg of argv ) {
		const flag = arg.split( '=' )[ 0 ]?.toLowerCase() ?? '';
		if ( FORBIDDEN_FLAGS.includes( flag ) ) {
			throw new ToolError( 'wpcli_refused', `Refused: the flag ${ flag } is not allowed.`, 403 );
		}
	}
	const rule = RULES.find( ( candidate ) => candidate.words.every( ( word, index ) => argv[ index ] === word ) );
	if ( ! rule ) {
		throw new ToolError( 'wpcli_refused', `Refused: "wp ${ argv.slice( 0, 2 ).join( ' ' ) }" is not on the allow-list. Allowed: ${ RULES.map( ( item ) => 'wp ' + item.words.join( ' ' ) ).join( '; ' ) }.`, 403 );
	}
	const rest = argv.slice( rule.words.length );
	const positional: string[] = [];
	for ( const arg of rest ) {
		if ( arg.startsWith( '-' ) ) {
			const [ name = '', ...valueParts ] = arg.split( '=' );
			const value = valueParts.join( '=' );
			const allowed = rule.flags[ name ];
			if ( allowed === undefined || ! name.startsWith( '--' ) ) {
				throw new ToolError( 'wpcli_refused', `Refused: ${ name } is not allowed with "wp ${ rule.words.join( ' ' ) }".`, 403 );
			}
			if ( Array.isArray( allowed ) && allowed.length === 0 && valueParts.length ) {
				throw new ToolError( 'wpcli_refused', `Refused: ${ name } takes no value.`, 400 );
			}
			if ( Array.isArray( allowed ) && allowed.length && ! allowed.includes( value ) ) {
				throw new ToolError( 'wpcli_refused', `Refused: ${ name } must be one of ${ allowed.join( ', ' ) }.`, 400 );
			}
			if ( allowed === null && ( ! value || ! SAFE_ARG.test( value ) ) ) {
				throw new ToolError( 'wpcli_refused', `Refused: ${ name } needs a simple value.`, 400 );
			}
			continue;
		}
		positional.push( arg );
	}
	if ( rule.positional === 'none' && positional.length ) {
		throw new ToolError( 'wpcli_refused', `Refused: "wp ${ rule.words.join( ' ' ) }" takes no further arguments.`, 400 );
	}
	if ( rule.positional === 'slugs' ) {
		if ( ! positional.length || positional.length > 10 ) {
			throw new ToolError( 'wpcli_refused', `Name the ${ rule.words[ 0 ] }(s) to update by slug (1–10), e.g. ["${ rule.words.join( '", "' ) }", "akismet"]. Updating everything at once (--all) is not allowed.`, 400 );
		}
		for ( const slug of positional ) {
			if ( ! SLUG.test( slug ) ) {
				throw new ToolError( 'wpcli_refused', `Refused: "${ slug.slice( 0, 40 ) }" is not a ${ rule.words[ 0 ] } slug.`, 400 );
			}
		}
	}
	if ( rule.positional === 'option-name' ) {
		if ( positional.length !== 1 || ! ALLOWED_OPTIONS.includes( positional[ 0 ] as string ) ) {
			throw new ToolError( 'wpcli_refused', `Refused: only these options can be read: ${ ALLOWED_OPTIONS.join( ', ' ) }.`, 403 );
		}
	}
	return { argv, rule };
}

/** Quotes one argument for a POSIX shell. */
export function shellQuote( arg: string ): string {
	return `'${ arg.replace( /'/g, `'\\''` ) }'`;
}

const HOST = /^[A-Za-z0-9][A-Za-z0-9.-]{0,252}$|^\[[0-9a-fA-F:]+\]$/;
const USER = /^[a-z_][a-z0-9_.-]{0,31}$/i;
const REMOTE_PATH = /^\/[A-Za-z0-9._\/-]{0,250}$/;

export function assertSshSettings( ssh: SshSettings ): void {
	if ( ! HOST.test( ssh.host ) ) {
		throw new Error( 'SSH host must be a host name or IP address.' );
	}
	if ( ! USER.test( ssh.user ) ) {
		throw new Error( 'SSH user must be a plain user name.' );
	}
	if ( ! REMOTE_PATH.test( ssh.wpPath ) || ssh.wpPath.includes( '..' ) ) {
		throw new Error( 'The WordPress path on the server must be an absolute path without "..".' );
	}
	if ( ssh.wpBinary && ! REMOTE_PATH.test( ssh.wpBinary ) && ssh.wpBinary !== 'wp' ) {
		throw new Error( 'The WP-CLI binary must be "wp" or an absolute path.' );
	}
	if ( ssh.port !== undefined && ( ! Number.isInteger( ssh.port ) || ssh.port < 1 || ssh.port > 65535 ) ) {
		throw new Error( 'SSH port must be 1–65535.' );
	}
}

/** Builds the ssh argv (for spawn, no local shell) and the remote command string. */
export function buildSshCommand( ssh: SshSettings, argv: string[] ): { args: string[]; remote: string } {
	assertSshSettings( ssh );
	const remote = [ ssh.wpBinary ?? 'wp', `--path=${ ssh.wpPath }`, ...argv, '--no-color' ].map( shellQuote ).join( ' ' );
	const args = [ '-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes', '-o', 'ConnectTimeout=15' ];
	if ( ssh.knownHostsFile ) {
		args.push( '-o', `UserKnownHostsFile=${ ssh.knownHostsFile }` );
	}
	if ( ssh.identityFile ) {
		args.push( '-i', ssh.identityFile, '-o', 'IdentitiesOnly=yes' );
	}
	args.push( '-p', String( ssh.port ?? 22 ), '-l', ssh.user, '--', ssh.host, remote );
	return { args, remote };
}

export interface ExecResult {
	exitCode: number | null;
	stdout: string;
	stderr: string;
	timedOut: boolean;
}

export interface WpCliExecutor {
	run( ssh: SshSettings, argv: string[] ): Promise<ExecResult>;
}

const MAX_OUTPUT = 256 * 1024;

/** Runs commands with the local OpenSSH client (`ssh`, or PRESSLEY_SSH_BIN). */
export class OpenSshExecutor implements WpCliExecutor {
	constructor( private readonly binary: string = process.env.PRESSLEY_SSH_BIN || 'ssh', private readonly prefixArgs: string[] = [], private readonly timeoutMs = 180_000 ) {}

	run( ssh: SshSettings, argv: string[] ): Promise<ExecResult> {
		const { args } = buildSshCommand( ssh, argv );
		return new Promise( ( resolve ) => {
			const child = spawn( this.binary, [ ...this.prefixArgs, ...args ], { shell: false, windowsHide: true, stdio: [ 'ignore', 'pipe', 'pipe' ] } );
			let stdout = '';
			let stderr = '';
			let timedOut = false;
			const timer = setTimeout( () => {
				timedOut = true;
				child.kill();
			}, this.timeoutMs );
			child.stdout.on( 'data', ( chunk: Buffer ) => {
				if ( stdout.length < MAX_OUTPUT ) {
					stdout += chunk.toString( 'utf8' );
				}
			} );
			child.stderr.on( 'data', ( chunk: Buffer ) => {
				if ( stderr.length < MAX_OUTPUT ) {
					stderr += chunk.toString( 'utf8' );
				}
			} );
			child.on( 'error', ( error: NodeJS.ErrnoException ) => {
				clearTimeout( timer );
				resolve( { exitCode: null, stdout: '', stderr: error.code === 'ENOENT' ? 'The ssh client was not found on the operator machine.' : 'ssh could not be started.', timedOut: false } );
			} );
			child.on( 'close', ( code ) => {
				clearTimeout( timer );
				resolve( { exitCode: code, stdout: redactText( stdout.slice( 0, MAX_OUTPUT ) ), stderr: redactText( stderr.slice( 0, MAX_OUTPUT ) ), timedOut } );
			} );
		} );
	}
}
