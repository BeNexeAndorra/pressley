/**
 * Encrypted credential vault: one file, AES-256-GCM, a fresh random 96-bit IV
 * on every write, authenticated with a fixed associated-data label. The key is
 * never stored in the vault file: it comes from PRESSLEY_VAULT_KEY (32 bytes,
 * base64) or from a key file created with owner-only permissions.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';

import { ensureDir, restrictToCurrentUser, writeFileAtomic } from './paths.js';

const ALG = 'aes-256-gcm';
const AAD = Buffer.from( 'pressley-vault-v1' );

export type VaultEntry = Record<string, string>;

interface VaultFile {
	v: 1;
	alg: typeof ALG;
	kid: string;
	iv: string;
	tag: string;
	data: string;
}

export class VaultError extends Error {
	constructor( message: string ) {
		super( message );
		this.name = 'VaultError';
	}
}

/** Short, non-secret identifier of a key (to tell keys apart in messages). */
export function keyId( key: Buffer ): string {
	return createHash( 'sha256' ).update( key ).digest( 'hex' ).slice( 0, 12 );
}

export function decodeKey( base64: string ): Buffer {
	const key = Buffer.from( base64.trim(), 'base64' );
	if ( key.length !== 32 ) {
		throw new VaultError( 'PRESSLEY_VAULT_KEY must be 32 bytes encoded in base64 (for example the output of `openssl rand -base64 32`).' );
	}
	return key;
}

export function encrypt( key: Buffer, entries: Record<string, VaultEntry> ): VaultFile {
	const iv = randomBytes( 12 );
	const cipher = createCipheriv( ALG, key, iv );
	cipher.setAAD( AAD );
	const data = Buffer.concat( [ cipher.update( JSON.stringify( { entries } ), 'utf8' ), cipher.final() ] );
	return { v: 1, alg: ALG, kid: keyId( key ), iv: iv.toString( 'base64' ), tag: cipher.getAuthTag().toString( 'base64' ), data: data.toString( 'base64' ) };
}

export function decrypt( key: Buffer, file: VaultFile ): Record<string, VaultEntry> {
	if ( file?.v !== 1 || file.alg !== ALG ) {
		throw new VaultError( 'The vault file has an unknown format.' );
	}
	try {
		const decipher = createDecipheriv( ALG, key, Buffer.from( file.iv, 'base64' ) );
		decipher.setAAD( AAD );
		decipher.setAuthTag( Buffer.from( file.tag, 'base64' ) );
		const plain = Buffer.concat( [ decipher.update( Buffer.from( file.data, 'base64' ) ), decipher.final() ] ).toString( 'utf8' );
		const parsed = JSON.parse( plain ) as { entries?: Record<string, VaultEntry> };
		return parsed.entries ?? {};
	} catch {
		throw new VaultError( file.kid && file.kid !== keyId( key )
			? 'The vault cannot be opened with this key (it was written with a different key).'
			: 'The vault cannot be opened: the file was modified or damaged, or the key is wrong.' );
	}
}

export interface VaultOptions {
	vaultFile: string;
	keyFile: string;
	/** Base64 key from the environment; takes precedence over the key file. */
	envKey?: string | undefined;
}

export class Vault {
	private key: Buffer | null = null;

	constructor( private readonly options: VaultOptions ) {}

	/** Loads the key, creating a key file on first use when no env key is set. */
	async loadKey( create = false ): Promise<Buffer> {
		if ( this.key ) {
			return this.key;
		}
		if ( this.options.envKey ) {
			this.key = decodeKey( this.options.envKey );
			return this.key;
		}
		if ( path.resolve( this.options.keyFile ) === path.resolve( this.options.vaultFile ) ) {
			throw new VaultError( 'The vault key file must not be the vault file itself.' );
		}
		try {
			this.key = decodeKey( await fs.readFile( this.options.keyFile, 'utf8' ) );
			return this.key;
		} catch ( error ) {
			if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
				throw error;
			}
		}
		if ( ! create ) {
			throw new VaultError( `No vault key: set PRESSLEY_VAULT_KEY or add a site first so a key file is created (${ this.options.keyFile }).` );
		}
		const key = randomBytes( 32 );
		await ensureDir( path.dirname( this.options.keyFile ) );
		await fs.writeFile( this.options.keyFile, key.toString( 'base64' ) + '\n', { mode: 0o600, flag: 'wx' } );
		restrictToCurrentUser( this.options.keyFile );
		this.key = key;
		return key;
	}

	async readAll(): Promise<Record<string, VaultEntry>> {
		let raw: string;
		try {
			raw = await fs.readFile( this.options.vaultFile, 'utf8' );
		} catch ( error ) {
			if ( ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) {
				return {};
			}
			throw error;
		}
		let file: VaultFile;
		try {
			file = JSON.parse( raw ) as VaultFile;
		} catch {
			throw new VaultError( 'The vault file is damaged (not valid JSON).' );
		}
		return decrypt( await this.loadKey(), file );
	}

	async get( ref: string ): Promise<VaultEntry | undefined> {
		return ( await this.readAll() )[ ref ];
	}

	async set( ref: string, entry: VaultEntry ): Promise<void> {
		const key = await this.loadKey( true );
		const entries = await this.readAll();
		entries[ ref ] = entry;
		await writeFileAtomic( this.options.vaultFile, JSON.stringify( encrypt( key, entries ) ) );
	}

	async delete( ref: string ): Promise<void> {
		const entries = await this.readAll();
		if ( ! ( ref in entries ) ) {
			return;
		}
		delete entries[ ref ];
		await writeFileAtomic( this.options.vaultFile, JSON.stringify( encrypt( await this.loadKey(), entries ) ) );
	}

	/**
	 * Re-encrypts the vault with a new random key. With a key file, the new key
	 * replaces it; with PRESSLEY_VAULT_KEY, the new key is returned so the
	 * operator can update the environment (it is not written anywhere).
	 */
	async rotate(): Promise<{ newKey: Buffer; wroteKeyFile: boolean }> {
		const entries = await this.readAll();
		const newKey = randomBytes( 32 );
		const sealed = JSON.stringify( encrypt( newKey, entries ) );
		if ( this.options.envKey ) {
			await writeFileAtomic( this.options.vaultFile, sealed );
			this.key = newKey;
			return { newKey, wroteKeyFile: false };
		}
		await writeFileAtomic( this.options.keyFile, newKey.toString( 'base64' ) + '\n' );
		restrictToCurrentUser( this.options.keyFile );
		await writeFileAtomic( this.options.vaultFile, sealed );
		this.key = newKey;
		return { newKey, wroteKeyFile: true };
	}
}
