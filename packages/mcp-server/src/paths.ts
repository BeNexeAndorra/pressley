import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { spawnSync } from 'node:child_process';

/**
 * Data directory: PRESSLEY_HOME, else %APPDATA%\pressley on Windows, else
 * $XDG_CONFIG_HOME/pressley or ~/.config/pressley.
 */
export function dataDir( env: NodeJS.ProcessEnv = process.env ): string {
	if ( env.PRESSLEY_HOME ) {
		return path.resolve( env.PRESSLEY_HOME );
	}
	if ( process.platform === 'win32' ) {
		return path.join( env.APPDATA || path.join( os.homedir(), 'AppData', 'Roaming' ), 'pressley' );
	}
	return path.join( env.XDG_CONFIG_HOME || path.join( os.homedir(), '.config' ), 'pressley' );
}

export interface DataPaths {
	root: string;
	sites: string;
	tokens: string;
	vault: string;
	/** Key file, kept in its own directory, never inside the vault file. */
	keyFile: string;
	audit: string;
	snapshots: string;
	log: string;
}

export function dataPaths( root: string = dataDir(), env: NodeJS.ProcessEnv = process.env ): DataPaths {
	return {
		root,
		sites: path.join( root, 'sites.json' ),
		tokens: path.join( root, 'tokens.json' ),
		vault: path.join( root, 'vault.enc' ),
		keyFile: env.PRESSLEY_VAULT_KEY_FILE ? path.resolve( env.PRESSLEY_VAULT_KEY_FILE ) : path.join( root, 'keys', 'vault.key' ),
		audit: path.join( root, 'audit.jsonl' ),
		snapshots: path.join( root, 'snapshots' ),
		log: path.join( root, 'server.log' ),
	};
}

export async function ensureDir( dir: string ): Promise<void> {
	await fs.mkdir( dir, { recursive: true, mode: 0o700 } );
}

/** Writes a file atomically (temp file + rename) with owner-only permissions. */
export async function writeFileAtomic( file: string, data: string | Buffer, mode = 0o600 ): Promise<void> {
	await ensureDir( path.dirname( file ) );
	const tmp = `${ file }.${ process.pid }.${ Date.now() }.tmp`;
	await fs.writeFile( tmp, data, { mode } );
	await fs.rename( tmp, file );
	await fs.chmod( file, mode ).catch( () => undefined );
}

/**
 * Best effort: on Windows, chmod does not restrict other accounts, so the
 * key file's ACL is reduced to the current user with icacls (no shell).
 */
export function restrictToCurrentUser( file: string ): void {
	if ( process.platform !== 'win32' ) {
		return;
	}
	const user = process.env.USERNAME;
	if ( ! user ) {
		return;
	}
	spawnSync( 'icacls', [ file, '/inheritance:r', '/grant:r', `${ user }:F` ], { stdio: 'ignore', windowsHide: true, shell: false } );
}

export async function readJsonFile<T>( file: string, fallback: T ): Promise<T> {
	try {
		return JSON.parse( await fs.readFile( file, 'utf8' ) ) as T;
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) {
			return fallback;
		}
		throw error;
	}
}
