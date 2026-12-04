/**
 * Zips release/<folder> into release/<zip name>, with forward-slash paths as
 * WordPress expects. bsdtar writes those; GNU tar cannot write zips at all, and
 * on Windows Git's GNU tar is often first on the PATH, so name the system one.
 * Where neither is available, `zip` does the same job.
 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export function pack( out, folder, zipName ) {
	const packers = process.platform === 'win32'
		? [ [ path.join( process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe' ), [ '-a', '-c', '-f', zipName, folder ] ] ]
		: [
			[ 'bsdtar', [ '-a', '-c', '-f', zipName, folder ] ],
			[ 'zip', [ '-q', '-r', zipName, folder ] ],
		];
	for ( const [ command, args ] of packers ) {
		try {
			execFileSync( command, args, { cwd: out, stdio: 'inherit' } );
			return;
		} catch ( error ) {
			if ( error.code !== 'ENOENT' ) {
				throw error;
			}
		}
	}
	throw new Error( `No zip tool found. Install bsdtar (${ process.platform === 'darwin' ? 'preinstalled on macOS' : 'apt install libarchive-tools' }) or zip.` );
}
