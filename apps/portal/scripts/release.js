// Publish a BeNexe Pressley Pro release from the command line (for deploy scripts).
//
//   node scripts/release.js path/to/pressley-pro-1.2.0.zip --changelog="- Fixed this" [--not-current] [--json]
//   node scripts/release.js path/to/zip --changelog-file CHANGELOG.txt
//
// Does exactly what the staff upload does: checks the zip, reads the version
// fields from pressley-pro/pressley-pro.php, stores the file in
// DATA_DIR/releases and (unless --not-current) offers it to licensed sites.
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

import { ConfigError, loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db.js';
import { MAX_RELEASE_BYTES, ReleaseError, publishRelease } from '../src/releases.js';

const { values: args, positionals } = parseArgs({
	allowPositionals: true,
	options: {
		changelog: { type: 'string', default: '' },
		'changelog-file': { type: 'string' },
		'not-current': { type: 'boolean', default: false },
		json: { type: 'boolean', default: false },
	},
});

if (positionals.length !== 1) {
	console.error('Usage: node scripts/release.js <pressley-pro-x.y.z.zip> [--changelog "..." | --changelog-file FILE] [--not-current] [--json]');
	process.exit(2);
}

let config;
try {
	config = loadConfig();
} catch (error) {
	if (!(error instanceof ConfigError)) throw error;
	console.error(error.message);
	process.exit(1);
}

let zip;
try {
	zip = readFileSync(positionals[0]);
} catch (error) {
	console.error(`Cannot read ${positionals[0]}: ${error instanceof Error ? error.message : 'unknown error'}`);
	process.exit(1);
}
if (zip.length > MAX_RELEASE_BYTES) {
	console.error('The zip is larger than 25 MB.');
	process.exit(1);
}
const changelog = args['changelog-file'] ? readFileSync(args['changelog-file'], 'utf8') : String(args.changelog);

const db = openDatabase(config.dataDir);
try {
	const release = publishRelease(db, config.dataDir, { zip, changelog, makeCurrent: !args['not-current'] }, { now: Date.now(), actor: 'cli:release' });
	const out = { version: release.version, requires: release.requires, tested: release.tested, requires_php: release.requires_php, current: release.is_current === 1, sha256: release.sha256 };
	console.log(args.json ? JSON.stringify(out) : `Published BeNexe Pressley Pro ${out.version}${out.current ? ' (current)' : ''}. sha256 ${out.sha256}`);
} catch (error) {
	if (error instanceof ReleaseError) {
		console.error(error.message);
		process.exitCode = 1;
	} else throw error;
} finally {
	db.close();
}
