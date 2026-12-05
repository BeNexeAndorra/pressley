// Copies the latin + latin-ext woff2 files the portal uses from the
// @fontsource dev dependencies into public/fonts/, and writes OFL.txt from the
// licence files shipped with those packages. The copied files are committed,
// so this only needs to run when the fonts are upgraded: `npm run fonts`.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const outDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'fonts');

/** @type {{ pkg: string, family: string, weights: number[] }[]} */
const FONTS = [
	{ pkg: '@fontsource/fraunces', family: 'fraunces', weights: [600] },
	{ pkg: '@fontsource/inter', family: 'inter', weights: [400, 600, 700] },
	// The ne-xe.com typefaces, for the public order pages.
	{ pkg: '@fontsource/familjen-grotesk', family: 'familjen-grotesk', weights: [500, 600] },
	{ pkg: '@fontsource/instrument-sans', family: 'instrument-sans', weights: [400, 600] },
];
const SUBSETS = ['latin', 'latin-ext'];

mkdirSync(outDir, { recursive: true });
const notices = [];
let copied = 0;

for (const font of FONTS) {
	const pkgDir = dirname(require.resolve(`${font.pkg}/package.json`));
	const { version } = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
	for (const weight of font.weights) {
		for (const subset of SUBSETS) {
			const file = `${font.family}-${subset}-${weight}-normal.woff2`;
			copyFileSync(join(pkgDir, 'files', file), join(outDir, file));
			copied += 1;
		}
	}
	const licence = readFileSync(join(pkgDir, 'LICENSE'), 'utf8').trim();
	notices.push(`${'='.repeat(72)}\n${font.pkg} ${version}\n${'='.repeat(72)}\n\n${licence}\n`);
}

writeFileSync(
	join(outDir, 'OFL.txt'),
	`The font files in this folder are redistributed unmodified under the SIL Open\nFont License, Version 1.1. They were copied from the npm packages named below\n(scripts/copy-fonts.js). Each package's licence text follows.\n\n${notices.join('\n')}`,
);

console.log(`Copied ${copied} font files and OFL.txt to ${outDir}`);
