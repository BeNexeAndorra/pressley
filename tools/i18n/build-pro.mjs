#!/usr/bin/env node
/**
 * Translations of the Pro add-on (text domain "pressley-pro").
 *
 *   node tools/i18n/build-pro.mjs           (or: npm run i18n:pro)
 *   node tools/i18n/build-pro.mjs --check   (validate only, write nothing)
 *
 * The add-on is not on WordPress.org, so language packs never reach it: it
 * ships its own .mo files under plugin/pressley-pro/languages/.
 *
 * Inputs
 *   plugin/pressley-pro/**\/*.php                      (__(), _e(), esc_html__(), esc_attr__(), esc_html_e(), esc_attr_e())
 *   tools/i18n/translations-pro/{locale}.json          ({ "English source": "translation" })
 *
 * Outputs (plugin/pressley-pro/languages/)
 *   pressley-pro.pot, pressley-pro-{locale}.po / .mo
 *
 * Exits with code 1 when a string is untranslated, when a translation loses a
 * printf placeholder, or when a call uses something other than a plain
 * single-quoted string (the extractor would miss it).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import gettextParser from 'gettext-parser';

const HERE = dirname( fileURLToPath( import.meta.url ) );
const ROOT = resolve( HERE, '..', '..' );
const PLUGIN = join( ROOT, 'plugin', 'pressley-pro' );
const LANG_DIR = join( PLUGIN, 'languages' );
const DOMAIN = 'pressley-pro';
const CHECK_ONLY = process.argv.includes( '--check' );
const LOCALES = {
	ca: 'nplurals=2; plural=(n != 1);',
	es_ES: 'nplurals=2; plural=(n != 1);',
	fr_FR: 'nplurals=2; plural=(n > 1);',
};

const errors = [];

function phpFiles( dir ) {
	const out = [];
	for ( const name of readdirSync( dir ) ) {
		const full = join( dir, name );
		if ( [ 'vendor', 'node_modules', 'languages' ].includes( name ) ) {
			continue;
		}
		if ( statSync( full ).isDirectory() ) {
			out.push( ...phpFiles( full ) );
		} else if ( name.endsWith( '.php' ) ) {
			out.push( full );
		}
	}
	return out;
}

// Plain calls: function( 'string', 'pressley-pro' ).
const CALL = /\b(?:__|_e|esc_html__|esc_attr__|esc_html_e|esc_attr_e)\(\s*'((?:[^'\\]|\\.)*)'\s*,\s*'pressley-pro'\s*\)/g;
// The text domain is always a later argument: `, 'pressley-pro' )`.
const ANY = /,\s*'pressley-pro'\s*\)/g;

const strings = new Map(); // msgid => [ references ]
for ( const file of phpFiles( PLUGIN ) ) {
	const source = readFileSync( file, 'utf8' );
	const rel = relative( PLUGIN, file ).replaceAll( '\\', '/' );
	let found = 0;
	for ( const match of source.matchAll( CALL ) ) {
		found++;
		const msgid = match[ 1 ].replace( /\\'/g, "'" ).replace( /\\\\/g, '\\' );
		const line = source.slice( 0, match.index ).split( '\n' ).length;
		if ( ! strings.has( msgid ) ) {
			strings.set( msgid, [] );
		}
		strings.get( msgid ).push( `${ rel }:${ line }` );
	}
	// Any other gettext call (context, plurals, variables) would be missed: refuse it.
	const total = [ ...source.matchAll( ANY ) ].length;
	if ( total !== found ) {
		errors.push( `${ rel }: ${ total - found } gettext call(s) the extractor cannot read; use a plain single-quoted string.` );
	}
}

const placeholders = ( text ) => ( text.match( /%(\d+\$)?[sd]/g ) || [] ).sort().join( ',' );

function table( translations ) {
	const entries = { '': { '': { msgid: '', msgstr: [ '' ] } } };
	for ( const [ msgid, refs ] of strings ) {
		entries[ '' ][ msgid ] = {
			msgid,
			msgstr: [ translations ? translations[ msgid ] ?? '' : '' ],
			comments: { reference: refs.join( ' ' ) },
		};
	}
	return entries;
}

const header = ( extra = {} ) => ( {
	'Project-Id-Version': 'BeNexe Pressley Pro',
	'Report-Msgid-Bugs-To': 'https://github.com/BeNexeAndorra/pressley',
	'MIME-Version': '1.0',
	'Content-Type': 'text/plain; charset=UTF-8',
	'Content-Transfer-Encoding': '8bit',
	'X-Domain': DOMAIN,
	...extra,
} );

if ( ! CHECK_ONLY ) {
	mkdirSync( LANG_DIR, { recursive: true } );
	writeFileSync( join( LANG_DIR, `${ DOMAIN }.pot` ), gettextParser.po.compile( { charset: 'utf-8', headers: header(), translations: table( null ) } ) );
}

for ( const [ locale, plural ] of Object.entries( LOCALES ) ) {
	const file = join( HERE, 'translations-pro', `${ locale }.json` );
	const translations = existsSync( file ) ? JSON.parse( readFileSync( file, 'utf8' ) ) : {};
	for ( const msgid of strings.keys() ) {
		const msgstr = translations[ msgid ];
		if ( ! msgstr ) {
			errors.push( `${ locale }: untranslated: ${ msgid }` );
		} else if ( placeholders( msgid ) !== placeholders( msgstr ) ) {
			errors.push( `${ locale }: placeholders differ: ${ msgid }` );
		}
	}
	for ( const msgid of Object.keys( translations ) ) {
		if ( ! strings.has( msgid ) ) {
			console.warn( `${ locale }: unused translation: ${ msgid }` );
		}
	}
	if ( CHECK_ONLY ) {
		continue;
	}
	const data = { charset: 'utf-8', headers: header( { Language: locale, 'Plural-Forms': plural } ), translations: table( translations ) };
	writeFileSync( join( LANG_DIR, `${ DOMAIN }-${ locale }.po` ), gettextParser.po.compile( data ) );
	writeFileSync( join( LANG_DIR, `${ DOMAIN }-${ locale }.mo` ), gettextParser.mo.compile( data ) );
}

if ( errors.length ) {
	console.error( errors.join( '\n' ) );
	process.exit( 1 );
}
console.log( `${ strings.size } strings, ${ Object.keys( LOCALES ).length } locales${ CHECK_ONLY ? ' (checked)' : ' written to plugin/pressley-pro/languages' }.` );
