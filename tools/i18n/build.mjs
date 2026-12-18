#!/usr/bin/env node
/**
 * Pressley i18n build: extracts the translatable strings of the WordPress
 * plugin into a POT file and compiles the bundled translations.
 *
 *   node tools/i18n/build.mjs            (or: npm run i18n)
 *   node tools/i18n/build.mjs --check    (validate only, write nothing)
 *   node tools/i18n/build.mjs --report-missing
 *        (write nothing; print the untranslated strings per locale as JSON on
 *         stdout and exit 0, so new strings can be translated in one go)
 *
 * Inputs
 *   plugin/pressley/benexe-pressley.php, uninstall.php, includes/**\/*.php (PHP gettext calls)
 *   plugin/pressley/src/**\/*.js                                      (@wordpress/i18n calls)
 *   tools/i18n/translations/{locale}.json                            (human translations)
 *
 * Outputs (plugin/pressley/languages/)
 *   benexe-pressley.pot
 *   benexe-pressley-{locale}.po / .mo
 *   benexe-pressley-{locale}-{md5("build/index.js")}.json   (JED 1.x, script translations)
 *
 * Exits with code 1 when a string is untranslated, when a translation drops
 * or alters a printf placeholder or an inline tag, or when the sources
 * contain a call the extractor cannot read. See tools/i18n/README.md.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import gettextParser from 'gettext-parser';

const HERE = dirname( fileURLToPath( import.meta.url ) );
const ROOT = resolve( HERE, '..', '..' );
const PLUGIN = join( ROOT, 'plugin', 'pressley' );
const LANG_DIR = join( PLUGIN, 'languages' );
const TRANSLATIONS_DIR = join( HERE, 'translations' );
const DOMAIN = 'benexe-pressley';
const MAIN_FILE = 'benexe-pressley.php';
const SCRIPT_PATH = 'build/index.js'; // Relative to the plugin root, as load_script_textdomain() hashes it.
const REPORT_MISSING = process.argv.includes( '--report-missing' );
const CHECK_ONLY = process.argv.includes( '--check' ) || REPORT_MISSING;
// In --report-missing mode stdout carries only the JSON report.
const log = REPORT_MISSING ? ( ...a ) => console.error( ...a ) : ( ...a ) => console.log( ...a );

const LOCALES = {
	ca: { lang: 'ca', team: 'Catalan', plural: 'nplurals=2; plural=(n != 1);' },
	es_ES: { lang: 'es_ES', team: 'Spanish (Spain)', plural: 'nplurals=2; plural=(n != 1);' },
	fr_FR: { lang: 'fr_FR', team: 'French (France)', plural: 'nplurals=2; plural=(n > 1);' },
};

const CTX = '\u0004';
const errors = [];
const missingReport = {}; // locale => [ { key, msgid, ... } ]
const warnings = [];

/* ------------------------------------------------------------------------ */
/* Gettext function signatures (same set as `wp i18n make-pot`).            */
/* ------------------------------------------------------------------------ */

const PHP_FUNCTIONS = {
	__: [ 'text', 'domain' ],
	esc_attr__: [ 'text', 'domain' ],
	esc_html__: [ 'text', 'domain' ],
	esc_xml__: [ 'text', 'domain' ],
	_e: [ 'text', 'domain' ],
	esc_attr_e: [ 'text', 'domain' ],
	esc_html_e: [ 'text', 'domain' ],
	esc_xml_e: [ 'text', 'domain' ],
	_x: [ 'text', 'context', 'domain' ],
	_ex: [ 'text', 'context', 'domain' ],
	esc_attr_x: [ 'text', 'context', 'domain' ],
	esc_html_x: [ 'text', 'context', 'domain' ],
	esc_xml_x: [ 'text', 'context', 'domain' ],
	_n: [ 'single', 'plural', 'number', 'domain' ],
	_nx: [ 'single', 'plural', 'number', 'context', 'domain' ],
	_n_noop: [ 'single', 'plural', 'domain' ],
	_nx_noop: [ 'single', 'plural', 'context', 'domain' ],
};

const JS_FUNCTIONS = {
	__: [ 'text', 'domain' ],
	_x: [ 'text', 'context', 'domain' ],
	_n: [ 'single', 'plural', 'number', 'domain' ],
	_nx: [ 'single', 'plural', 'number', 'context', 'domain' ],
};

/* ------------------------------------------------------------------------ */
/* Files                                                                     */
/* ------------------------------------------------------------------------ */

function walk( dir, ext ) {
	if ( ! existsSync( dir ) ) {
		return [];
	}
	const out = [];
	for ( const name of readdirSync( dir ).sort() ) {
		const full = join( dir, name );
		if ( statSync( full ).isDirectory() ) {
			out.push( ...walk( full, ext ) );
		} else if ( name.endsWith( ext ) ) {
			out.push( full );
		}
	}
	return out;
}

const rel = ( file ) => relative( PLUGIN, file ).split( sep ).join( '/' );

const PHP_FILES = [
	join( PLUGIN, MAIN_FILE ),
	join( PLUGIN, 'uninstall.php' ),
	...walk( join( PLUGIN, 'includes' ), '.php' ),
].filter( existsSync );
const JS_FILES = walk( join( PLUGIN, 'src' ), '.js' );

/* ------------------------------------------------------------------------ */
/* Catalogue                                                                 */
/* ------------------------------------------------------------------------ */

/** key => { context, msgid, plural, refs:Set, comments:Set, php, js, order } */
const entries = new Map();
let order = 0;

function addEntry( { context = '', msgid, plural = null, ref, comment = '', kind } ) {
	if ( msgid === '' ) {
		errors.push( `${ ref }: empty msgid.` );
		return;
	}
	const key = context ? context + CTX + msgid : msgid;
	let entry = entries.get( key );
	if ( ! entry ) {
		entry = { context, msgid, plural, refs: [], comments: [], php: false, js: false, order: order++ };
		entries.set( key, entry );
	} else if ( ( entry.plural || null ) !== ( plural || null ) ) {
		if ( entry.plural && plural && entry.plural !== plural ) {
			errors.push( `${ ref }: "${ msgid }" is used with two different plurals ("${ entry.plural }" / "${ plural }").` );
		} else if ( ! entry.plural && plural ) {
			warnings.push( `${ ref }: "${ msgid }" is used both as a plural and a singular string; keeping the plural.` );
			entry.plural = plural;
		}
	}
	if ( ! entry.refs.includes( ref ) ) {
		entry.refs.push( ref );
	}
	if ( comment && ! entry.comments.includes( comment ) ) {
		entry.comments.push( comment );
	}
	entry[ kind ] = true;
}

function cleanComment( raw ) {
	let text = raw.replace( /^\/\*+|\*+\/$/g, '' ).replace( /^\/\/|^#/, '' );
	text = text
		.split( /\r?\n/ )
		.map( ( line ) => line.replace( /^\s*\*?\s?/, '' ).trim() )
		.filter( Boolean )
		.join( ' ' );
	const at = text.search( /translators:/i );
	return at >= 0 ? text.slice( at ).trim() : '';
}

/**
 * Turns parsed call arguments into a catalogue entry.
 *
 * @param {string[]}     spec   Argument roles.
 * @param {Array}        args   Literal value (string) or null per argument.
 * @param {string}       ref    file:line.
 * @param {string}       comment Translators comment or ''.
 * @param {'php'|'js'}   kind   Source kind.
 * @param {string}       fn     Function name.
 */
function handleCall( spec, args, ref, comment, kind, fn ) {
	const get = ( role ) => {
		const i = spec.indexOf( role );
		return i < 0 ? undefined : args[ i ];
	};
	const domain = get( 'domain' );
	if ( domain === undefined || args.length <= spec.indexOf( 'domain' ) ) {
		warnings.push( `${ ref }: ${ fn }() without a text domain; ignored.` );
		return;
	}
	if ( domain === null ) {
		errors.push( `${ ref }: ${ fn }() with a non-literal text domain.` );
		return;
	}
	if ( domain !== DOMAIN ) {
		warnings.push( `${ ref }: ${ fn }() uses the "${ domain }" domain; ignored.` );
		return;
	}
	const textRole = spec.includes( 'text' ) ? 'text' : 'single';
	const msgid = get( textRole );
	const plural = spec.includes( 'plural' ) ? get( 'plural' ) : null;
	const context = spec.includes( 'context' ) ? get( 'context' ) : '';
	if ( typeof msgid !== 'string' || ( spec.includes( 'plural' ) && typeof plural !== 'string' ) || ( spec.includes( 'context' ) && typeof context !== 'string' ) ) {
		errors.push( `${ ref }: ${ fn }() with a non-literal string; the extractor cannot read it.` );
		return;
	}
	addEntry( { context, msgid, plural, ref, comment, kind } );
}

/* ------------------------------------------------------------------------ */
/* PHP tokenizer                                                             */
/* ------------------------------------------------------------------------ */

function phpUnescapeSingle( body ) {
	return body.replace( /\\([\\'])/g, '$1' );
}

function phpUnescapeDouble( body ) {
	return body.replace( /\\(u\{[0-9a-fA-F]+\}|x[0-9a-fA-F]{1,2}|[0-7]{1,3}|[nrtvef\\$"])/g, ( m, e ) => {
		switch ( e[ 0 ] ) {
			case 'n': return '\n';
			case 'r': return '\r';
			case 't': return '\t';
			case 'v': return '\v';
			case 'e': return '\x1b';
			case 'f': return '\f';
			case '\\': return '\\';
			case '$': return '$';
			case '"': return '"';
			case 'u': return String.fromCodePoint( parseInt( e.slice( 2, -1 ), 16 ) );
			case 'x': return String.fromCharCode( parseInt( e.slice( 1 ), 16 ) );
			default: return String.fromCharCode( parseInt( e, 8 ) );
		}
	} );
}

function tokenizePhp( src, file ) {
	const tokens = [];
	let i = 0;
	let line = 1;
	const n = src.length;
	const count = ( text ) => {
		for ( const ch of text ) {
			if ( ch === '\n' ) {
				line++;
			}
		}
	};
	// Skip inline HTML before the first open tag.
	const open = src.indexOf( '<?php' );
	if ( open > 0 ) {
		count( src.slice( 0, open ) );
		i = open;
	}
	while ( i < n ) {
		const ch = src[ i ];
		const start = line;
		if ( ch === '\n' ) {
			line++;
			i++;
		} else if ( /\s/.test( ch ) ) {
			i++;
		} else if ( src.startsWith( '<?php', i ) ) {
			i += 5;
		} else if ( src.startsWith( '?>', i ) ) {
			// Inline HTML until the next open tag.
			const next = src.indexOf( '<?php', i );
			const end = next < 0 ? n : next;
			count( src.slice( i, end ) );
			i = end;
		} else if ( src.startsWith( '/*', i ) ) {
			const end = src.indexOf( '*/', i + 2 );
			const stop = end < 0 ? n : end + 2;
			const text = src.slice( i, stop );
			count( text );
			tokens.push( { type: 'comment', value: text, line: start, endLine: line } );
			i = stop;
		} else if ( src.startsWith( '//', i ) || ( ch === '#' && src[ i + 1 ] !== '[' ) ) {
			let end = src.indexOf( '\n', i );
			if ( end < 0 ) {
				end = n;
			}
			tokens.push( { type: 'comment', value: src.slice( i, end ), line: start, endLine: start } );
			i = end;
		} else if ( ch === "'" || ch === '"' ) {
			let j = i + 1;
			while ( j < n && src[ j ] !== ch ) {
				j += src[ j ] === '\\' ? 2 : 1;
			}
			const body = src.slice( i + 1, j );
			count( src.slice( i, j + 1 ) );
			let value;
			let interpolated = false;
			if ( ch === "'" ) {
				value = phpUnescapeSingle( body );
			} else {
				value = phpUnescapeDouble( body );
				interpolated = /(^|[^\\])\$[A-Za-z_{]/.test( body ) || /(^|[^\\])\{\$/.test( body );
			}
			tokens.push( { type: 'string', value, interpolated, line: start } );
			i = j + 1;
		} else if ( src.startsWith( '<<<', i ) ) {
			// Heredoc / nowdoc: never a literal we can extract; skip it.
			const m = /^<<<[ \t]*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1\r?\n/.exec( src.slice( i ) );
			if ( ! m ) {
				tokens.push( { type: 'punct', value: '<', line: start } );
				i++;
				continue;
			}
			const endRe = new RegExp( `\\n[ \\t]*${ m[ 2 ] }\\b` );
			const rest = src.slice( i + m[ 0 ].length - 1 );
			const em = endRe.exec( rest );
			const stop = em ? i + m[ 0 ].length - 1 + em.index + em[ 0 ].length : n;
			count( src.slice( i, stop ) );
			tokens.push( { type: 'heredoc', line: start } );
			i = stop;
		} else if ( /[A-Za-z_\\\x80-\uffff]/.test( ch ) ) {
			let j = i;
			while ( j < n && /[A-Za-z0-9_\\\x80-\uffff]/.test( src[ j ] ) ) {
				j++;
			}
			tokens.push( { type: 'ident', value: src.slice( i, j ), line: start } );
			i = j;
		} else if ( ch === '$' ) {
			let j = i + 1;
			while ( j < n && /[A-Za-z0-9_]/.test( src[ j ] ) ) {
				j++;
			}
			tokens.push( { type: 'var', value: src.slice( i, j ), line: start } );
			i = j;
		} else if ( /[0-9]/.test( ch ) ) {
			let j = i;
			while ( j < n && /[0-9A-Za-z_.]/.test( src[ j ] ) ) {
				j++;
			}
			tokens.push( { type: 'number', value: src.slice( i, j ), line: start } );
			i = j;
		} else {
			const three = src.slice( i, i + 3 );
			const two = src.slice( i, i + 2 );
			const op = [ '...', '?->', '===', '!==', '<=>', '**=', '??=' ].includes( three )
				? three
				: [ '->', '::', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '.=', '+=', '-=', '*=', '/=', '++', '--', '#[' ].includes( two )
					? two
					: ch;
			tokens.push( { type: 'punct', value: op, line: start } );
			i += op.length;
		}
	}
	return tokens;
}

/**
 * Reads the arguments of a call whose "(" is tokens[open].
 *
 * @return {{args:Array, end:number}} Literal string or null per argument.
 */
function readPhpArgs( tokens, open ) {
	const args = [];
	let depth = 0;
	let current = [];
	let i = open;
	for ( ; i < tokens.length; i++ ) {
		const t = tokens[ i ];
		if ( t.type === 'comment' ) {
			continue;
		}
		if ( t.type === 'punct' && [ '(', '[', '{' ].includes( t.value ) ) {
			depth++;
			if ( depth === 1 ) {
				continue;
			}
		} else if ( t.type === 'punct' && [ ')', ']', '}' ].includes( t.value ) ) {
			depth--;
			if ( depth === 0 ) {
				if ( current.length ) {
					args.push( current );
				}
				break;
			}
		} else if ( depth === 1 && t.type === 'punct' && t.value === ',' ) {
			args.push( current );
			current = [];
			continue;
		}
		current.push( t );
	}
	const values = args.map( ( arg ) => {
		// A literal is: string ( "." string )*
		if ( ! arg.length || arg.length % 2 === 0 ) {
			return null;
		}
		let out = '';
		for ( let k = 0; k < arg.length; k++ ) {
			const t = arg[ k ];
			if ( k % 2 === 0 ) {
				if ( t.type !== 'string' || t.interpolated ) {
					return null;
				}
				out += t.value;
			} else if ( ! ( t.type === 'punct' && t.value === '.' ) ) {
				return null;
			}
		}
		return out;
	} );
	return { args: values, end: i };
}

/**
 * Finds the translators comment that applies to the call starting at token
 * index `at`: the closest preceding one, ending at most a few lines above,
 * with no statement boundary (";", "{" or "}") in between.
 */
function translatorsComment( tokens, at, used ) {
	const callLine = tokens[ at ].line;
	for ( let k = at - 1; k >= 0; k-- ) {
		const t = tokens[ k ];
		if ( t.type === 'punct' && [ ';', '{', '}' ].includes( t.value ) ) {
			return '';
		}
		if ( t.type === 'comment' ) {
			const text = cleanComment( t.value );
			if ( text ) {
				if ( used.has( k ) || callLine - t.endLine > 6 ) {
					return '';
				}
				used.add( k );
				return text;
			}
		}
	}
	return '';
}

function extractPhp( file ) {
	const src = readFileSync( file, 'utf8' );
	const tokens = tokenizePhp( src, file );
	const used = new Set();
	const code = ( k ) => {
		// Previous significant token.
		for ( let j = k - 1; j >= 0; j-- ) {
			if ( tokens[ j ].type !== 'comment' ) {
				return tokens[ j ];
			}
		}
		return null;
	};
	for ( let k = 0; k < tokens.length; k++ ) {
		const t = tokens[ k ];
		if ( t.type !== 'ident' ) {
			continue;
		}
		const name = t.value.replace( /^\\/, '' );
		if ( ! Object.hasOwn( PHP_FUNCTIONS, name ) ) {
			continue;
		}
		let next = k + 1;
		while ( next < tokens.length && tokens[ next ].type === 'comment' ) {
			next++;
		}
		if ( ! tokens[ next ] || tokens[ next ].type !== 'punct' || tokens[ next ].value !== '(' ) {
			continue;
		}
		const prev = code( k );
		if ( prev && ( ( prev.type === 'punct' && [ '->', '?->', '::' ].includes( prev.value ) ) || ( prev.type === 'ident' && [ 'function', 'fn', 'new' ].includes( prev.value.toLowerCase() ) ) ) ) {
			continue;
		}
		const { args } = readPhpArgs( tokens, next );
		const ref = `${ rel( file ) }:${ t.line }`;
		const comment = translatorsComment( tokens, k, used );
		handleCall( PHP_FUNCTIONS[ name ], args, ref, comment, 'php', name );
	}
}

/* ------------------------------------------------------------------------ */
/* Plugin header                                                             */
/* ------------------------------------------------------------------------ */

function extractHeader() {
	const file = join( PLUGIN, MAIN_FILE );
	const src = readFileSync( file, 'utf8' ).slice( 0, 8192 );
	const header = {};
	for ( const field of [ 'Plugin Name', 'Description', 'Version', 'Text Domain' ] ) {
		const m = new RegExp( `^[ \\t/*#@]*${ field }:(.*)$`, 'mi' ).exec( src );
		if ( m ) {
			header[ field ] = m[ 1 ].replace( /\s*(?:\*\/|\?>).*$/, '' ).trim();
		}
	}
	if ( header[ 'Text Domain' ] && header[ 'Text Domain' ] !== DOMAIN ) {
		errors.push( `${ MAIN_FILE }: Text Domain header is "${ header[ 'Text Domain' ] }", expected "${ DOMAIN }".` );
	}
	for ( const field of [ 'Plugin Name', 'Description' ] ) {
		if ( header[ field ] ) {
			addEntry( { msgid: header[ field ], ref: MAIN_FILE, comment: `${ field } of the plugin`, kind: 'php' } );
		}
	}
	return header;
}

/* ------------------------------------------------------------------------ */
/* JavaScript (via @babel/parser, installed with the plugin build tools)     */
/* ------------------------------------------------------------------------ */

function loadBabel() {
	const candidates = [ join( PLUGIN, 'package.json' ), join( ROOT, 'package.json' ) ];
	for ( const base of candidates ) {
		try {
			return createRequire( base )( '@babel/parser' );
		} catch {
			// Try the next location.
		}
	}
	console.error( 'i18n: @babel/parser is not installed. Run `npm install --prefix plugin/pressley` (it comes with @wordpress/scripts).' );
	process.exit( 1 );
}

function jsLiteral( node ) {
	if ( ! node ) {
		return null;
	}
	if ( node.type === 'StringLiteral' ) {
		return node.value;
	}
	if ( node.type === 'TemplateLiteral' && node.expressions.length === 0 ) {
		return node.quasis.map( ( q ) => q.value.cooked ).join( '' );
	}
	if ( node.type === 'BinaryExpression' && node.operator === '+' ) {
		const a = jsLiteral( node.left );
		const b = jsLiteral( node.right );
		return a === null || b === null ? null : a + b;
	}
	return null;
}

function extractJs( file, babel ) {
	const src = readFileSync( file, 'utf8' );
	const ast = babel.parse( src, {
		sourceType: 'module',
		plugins: [ 'jsx' ],
		errorRecovery: false,
	} );
	const comments = ( ast.comments || [] )
		.map( ( c ) => ( { start: c.start, end: c.end, endLine: c.loc.end.line, text: cleanComment( c.type === 'CommentBlock' ? `/*${ c.value }*/` : `//${ c.value }` ) } ) )
		.filter( ( c ) => c.text );
	const used = new Set();
	const calls = [];
	const visit = ( node ) => {
		if ( ! node || typeof node.type !== 'string' ) {
			return;
		}
		if ( node.type === 'CallExpression' ) {
			let name = null;
			if ( node.callee.type === 'Identifier' ) {
				name = node.callee.name;
			} else if ( node.callee.type === 'MemberExpression' && ! node.callee.computed && node.callee.property.type === 'Identifier' ) {
				name = node.callee.property.name; // wp.i18n.__()
			} else if ( node.callee.type === 'SequenceExpression' ) {
				const last = node.callee.expressions.at( -1 );
				if ( last.type === 'MemberExpression' && last.property.type === 'Identifier' ) {
					name = last.property.name; // (0, _i18n.__)()
				}
			}
			if ( name && Object.hasOwn( JS_FUNCTIONS, name ) ) {
				calls.push( { name, node } );
			}
		}
		for ( const key of Object.keys( node ) ) {
			if ( key === 'loc' || key === 'leadingComments' || key === 'trailingComments' || key === 'innerComments' ) {
				continue;
			}
			const value = node[ key ];
			if ( Array.isArray( value ) ) {
				value.forEach( visit );
			} else if ( value && typeof value.type === 'string' ) {
				visit( value );
			}
		}
	};
	visit( ast.program );
	calls.sort( ( a, b ) => a.node.start - b.node.start );
	for ( const { name, node } of calls ) {
		let comment = '';
		for ( let k = comments.length - 1; k >= 0; k-- ) {
			const c = comments[ k ];
			if ( c.end > node.start ) {
				continue;
			}
			const between = src.slice( c.end, node.start );
			if ( ! used.has( k ) && ! /;/.test( between ) && node.loc.start.line - c.endLine <= 6 ) {
				used.add( k );
				comment = c.text;
			}
			break;
		}
		const args = node.arguments.map( jsLiteral );
		handleCall( JS_FUNCTIONS[ name ], args, `${ rel( file ) }:${ node.loc.start.line }`, comment, 'js', name );
	}
}

/* ------------------------------------------------------------------------ */
/* Checks                                                                    */
/* ------------------------------------------------------------------------ */

const PLACEHOLDER = /%(?:%|(?:(\d+)\$)?[-+0#]?(?:'.)?\d*(?:\.\d+)?[bcdeEfFgGosuxX])/g;

function placeholders( text ) {
	const numbered = [];
	const positional = [];
	for ( const m of text.matchAll( PLACEHOLDER ) ) {
		if ( m[ 0 ] === '%%' ) {
			continue;
		}
		( m[ 1 ] ? numbered : positional ).push( m[ 0 ] );
	}
	return { numbered: numbered.sort().join( ' ' ), positional: positional.join( ' ' ), any: numbered.length + positional.length > 0 };
}

function tags( text ) {
	return [ ...text.matchAll( /<\s*(\/?)\s*([A-Za-z][\w-]*)[^<>]*?(\/?)\s*>/g ) ]
		.map( ( m ) => `<${ m[ 1 ] }${ m[ 2 ] }${ m[ 3 ] }>` )
		.sort()
		.join( ' ' );
}

function compare( source, translation, label ) {
	const a = placeholders( source );
	const b = placeholders( translation );
	if ( a.numbered !== b.numbered || a.positional !== b.positional ) {
		errors.push( `${ label }: placeholders differ.\n      source:      ${ JSON.stringify( source ) }\n      translation: ${ JSON.stringify( translation ) }` );
	}
	if ( tags( source ) !== tags( translation ) ) {
		errors.push( `${ label }: inline tags differ ("${ tags( source ) }" vs "${ tags( translation ) }").\n      translation: ${ JSON.stringify( translation ) }` );
	}
	if ( /^\s|\s$/.test( source ) !== /^\s|\s$/.test( translation ) ) {
		warnings.push( `${ label }: leading/trailing whitespace differs from the source.` );
	}
}

/* ------------------------------------------------------------------------ */
/* Output helpers                                                            */
/* ------------------------------------------------------------------------ */

const isoDate = ( d ) => {
	const pad = ( x ) => String( x ).padStart( 2, '0' );
	return `${ d.getUTCFullYear() }-${ pad( d.getUTCMonth() + 1 ) }-${ pad( d.getUTCDate() ) } ${ pad( d.getUTCHours() ) }:${ pad( d.getUTCMinutes() ) }+0000`;
};

/** Writes a file unless only its date line(s) would change. Returns true when written. */
function writeIfChanged( file, content, normalize ) {
	if ( existsSync( file ) ) {
		const old = readFileSync( file );
		const same = normalize
			? normalize( old.toString( 'utf8' ) ) === normalize( Buffer.from( content ).toString( 'utf8' ) )
			: Buffer.compare( old, Buffer.from( content ) ) === 0;
		if ( same ) {
			return false;
		}
	}
	if ( ! CHECK_ONLY ) {
		writeFileSync( file, content );
	}
	return true;
}

const stripDates = ( text ) =>
	text.replace( /"(POT-Creation-Date|PO-Revision-Date): [^"\\]*\\n"/g, '"$1: -\\n"' ).replace( /"translation-revision-date":"[^"]*"/, '"translation-revision-date":"-"' );

/** Reads a previous date header so unchanged outputs keep their date. */
function previousHeader( file, name ) {
	if ( ! existsSync( file ) ) {
		return null;
	}
	const m = new RegExp( `"${ name }: ([^"\\\\]*)\\\\n"` ).exec( readFileSync( file, 'utf8' ) );
	return m ? m[ 1 ] : null;
}

function poTable( headers, list, translate ) {
	const translations = { '': {} };
	translations[ '' ][ '' ] = { msgid: '', msgstr: [ '' ] };
	for ( const e of list ) {
		const ctx = e.context || '';
		translations[ ctx ] ||= {};
		const flags = [];
		if ( placeholders( e.msgid ).any || ( e.plural && placeholders( e.plural ).any ) ) {
			flags.push( e.php ? 'php-format' : 'javascript-format' );
		}
		const item = {
			msgid: e.msgid,
			msgstr: translate ? translate( e ) : e.plural ? [ '', '' ] : [ '' ],
			comments: {
				extracted: e.comments.join( '\n' ),
				reference: e.refs.join( '\n' ),
				flag: flags.join( ', ' ),
			},
		};
		if ( ctx ) {
			item.msgctxt = ctx;
		}
		if ( e.plural ) {
			item.msgid_plural = e.plural;
		}
		translations[ ctx ][ e.msgid ] = item;
	}
	return { charset: 'utf-8', headers, translations };
}

/* ------------------------------------------------------------------------ */
/* Main                                                                      */
/* ------------------------------------------------------------------------ */

const header = extractHeader();
for ( const file of PHP_FILES ) {
	extractPhp( file );
}
const babel = loadBabel();
for ( const file of JS_FILES ) {
	extractJs( file, babel );
}

const list = [ ...entries.values() ].sort( ( a, b ) => a.order - b.order );
for ( const e of list ) {
	if ( ( placeholders( e.msgid ).any || ( e.plural && placeholders( e.plural ).any ) ) && ! e.comments.length ) {
		warnings.push( `${ e.refs[ 0 ] }: "${ e.msgid }" has placeholders but no translators comment.` );
	}
	if ( e.plural ) {
		const a = placeholders( e.msgid );
		const b = placeholders( e.plural );
		if ( a.numbered !== b.numbered || a.positional !== b.positional ) {
			warnings.push( `${ e.refs[ 0 ] }: singular and plural of "${ e.msgid }" use different placeholders.` );
		}
	}
}

if ( ! existsSync( LANG_DIR ) && ! CHECK_ONLY ) {
	mkdirSync( LANG_DIR, { recursive: true } );
}

const now = isoDate( new Date() );
const version = header.Version || '0.0.0';
const potFile = join( LANG_DIR, `${ DOMAIN }.pot` );

const buildPot = ( date ) =>
	gettextParser.po.compile(
		poTable(
			{
				'Project-Id-Version': `BeNexe Pressley ${ version }`,
				'Report-Msgid-Bugs-To': 'https://github.com/BeNexeAndorra/pressley/issues',
				'Last-Translator': 'FULL NAME <EMAIL@ADDRESS>',
				'Language-Team': 'LANGUAGE <LL@li.org>',
				'MIME-Version': '1.0',
				'Content-Type': 'text/plain; charset=UTF-8',
				'Content-Transfer-Encoding': '8bit',
				'POT-Creation-Date': date,
				'PO-Revision-Date': 'YEAR-MO-DA HO:MI+ZONE',
				'X-Generator': 'Pressley tools/i18n/build.mjs',
				'X-Domain': DOMAIN,
			},
			list,
			null
		),
		{ foldLength: 0 }
	);

let pot = buildPot( now );
if ( existsSync( potFile ) && stripDates( readFileSync( potFile, 'utf8' ) ) === stripDates( pot.toString( 'utf8' ) ) ) {
	pot = buildPot( previousHeader( potFile, 'POT-Creation-Date' ) || now );
}
const potHeader = `# Copyright (C) ${ new Date().getUTCFullYear() } BeNexe\n# This file is distributed under the GPL-2.0-or-later.\n`;
const potText = Buffer.concat( [ Buffer.from( potHeader ), pot, Buffer.from( '\n' ) ] );
const written = [];
if ( writeIfChanged( potFile, potText, stripDates ) ) {
	written.push( rel( potFile ) );
}

const pending = []; // Locale files, written only when every check passes.
const scriptHash = createHash( 'md5' ).update( SCRIPT_PATH ).digest( 'hex' );
const stats = { total: list.length, php: list.filter( ( e ) => e.php && ! e.js ).length, js: list.filter( ( e ) => e.js && ! e.php ).length, shared: list.filter( ( e ) => e.js && e.php ).length };

for ( const [ locale, meta ] of Object.entries( LOCALES ) ) {
	const file = join( TRANSLATIONS_DIR, `${ locale }.json` );
	let map = {};
	if ( ! existsSync( file ) ) {
		errors.push( `${ relative( ROOT, file ).split( sep ).join( "/" ) } does not exist.` );
	} else {
		try {
			map = JSON.parse( readFileSync( file, 'utf8' ) );
		} catch ( error ) {
			errors.push( `${ relative( ROOT, file ) }: invalid JSON (${ error.message }).` );
		}
	}
	const keys = new Set();
	const missing = [];
	const translated = new Map();
	for ( const e of list ) {
		const key = e.context ? e.context + CTX + e.msgid : e.msgid;
		keys.add( key );
		const value = map[ key ];
		const label = `[${ locale }] "${ e.context ? e.context + '|' : '' }${ e.msgid }"`;
		if ( value === undefined || value === '' || ( Array.isArray( value ) && value.some( ( v ) => typeof v !== 'string' || v === '' ) ) ) {
			missing.push( e );
			continue;
		}
		if ( e.plural ) {
			if ( ! Array.isArray( value ) || value.length !== 2 ) {
				errors.push( `${ label }: plural string; expected ["singular", "plural"].` );
				continue;
			}
			compare( e.msgid, value[ 0 ], `${ label } (singular)` );
			compare( e.plural, value[ 1 ], `${ label } (plural)` );
			translated.set( key, value );
		} else {
			if ( typeof value !== 'string' ) {
				errors.push( `${ label }: expected a string.` );
				continue;
			}
			compare( e.msgid, value, label );
			translated.set( key, [ value ] );
		}
	}
	missingReport[ locale ] = missing.map( ( e ) => ( {
		key: e.context ? e.context + CTX + e.msgid : e.msgid,
		msgid: e.msgid,
		...( e.plural ? { msgid_plural: e.plural } : {} ),
		...( e.context ? { msgctxt: e.context } : {} ),
		...( e.comments.length ? { comments: e.comments } : {} ),
		references: e.refs,
	} ) );
	for ( const e of REPORT_MISSING ? [] : missing ) {
		errors.push( `[${ locale }] missing translation: ${ JSON.stringify( e.context ? e.context + CTX + e.msgid : e.msgid ) }${ e.plural ? ` (plural: ${ JSON.stringify( e.plural ) })` : '' }  — ${ e.refs[ 0 ] }` );
	}
	for ( const key of Object.keys( map ) ) {
		if ( ! keys.has( key ) ) {
			warnings.push( `[${ locale }] obsolete translation (no longer in the sources): ${ JSON.stringify( key ) }` );
		}
	}

	const poFile = join( LANG_DIR, `${ DOMAIN }-${ locale }.po` );
	const moFile = join( LANG_DIR, `${ DOMAIN }-${ locale }.mo` );
	const jsonFile = join( LANG_DIR, `${ DOMAIN }-${ locale }-${ scriptHash }.json` );

	const build = ( date ) => {
		const headers = {
			'Project-Id-Version': `BeNexe Pressley ${ version }`,
			'Report-Msgid-Bugs-To': 'https://github.com/BeNexeAndorra/pressley/issues',
			'POT-Creation-Date': previousHeader( potFile, 'POT-Creation-Date' ) || now,
			'PO-Revision-Date': date,
			'Last-Translator': 'Pressley',
			'Language-Team': meta.team,
			Language: meta.lang,
			'MIME-Version': '1.0',
			'Content-Type': 'text/plain; charset=UTF-8',
			'Content-Transfer-Encoding': '8bit',
			'Plural-Forms': meta.plural,
			'X-Generator': 'Pressley tools/i18n/build.mjs',
			'X-Domain': DOMAIN,
		};
		const translate = ( e ) => translated.get( e.context ? e.context + CTX + e.msgid : e.msgid ) || ( e.plural ? [ '', '' ] : [ '' ] );
		const table = poTable( headers, list, translate );
		const po = gettextParser.po.compile( table, { foldLength: 0 } );
		const mo = gettextParser.mo.compile( table );

		const messages = { '': { domain: 'messages', lang: meta.lang, 'plural-forms': meta.plural } };
		for ( const e of list.filter( ( x ) => x.js ) ) {
			const key = e.context ? e.context + CTX + e.msgid : e.msgid;
			if ( translated.has( key ) ) {
				messages[ key ] = translated.get( key );
			}
		}
		const json = JSON.stringify( {
			'translation-revision-date': date,
			generator: 'Pressley tools/i18n/build.mjs',
			source: SCRIPT_PATH,
			domain: 'messages',
			locale_data: { messages },
		} );
		return { po, mo, json, jsCount: Object.keys( messages ).length - 1 };
	};

	let out = build( now );
	if ( existsSync( poFile ) && stripDates( readFileSync( poFile, 'utf8' ) ) === stripDates( out.po.toString( 'utf8' ) ) ) {
		out = build( previousHeader( poFile, 'PO-Revision-Date' ) || now );
	}
	pending.push( [ poFile, out.po ], [ moFile, out.mo ], [ jsonFile, out.json ] );
	meta.stats = { translated: translated.size, missing: missing.length, js: out.jsCount, json: rel( jsonFile ) };
}

/* ------------------------------------------------------------------------ */
/* Report                                                                    */
/* ------------------------------------------------------------------------ */

if ( REPORT_MISSING ) {
	process.stdout.write( JSON.stringify( missingReport, null, '\t' ) + '\n' );
	console.error( `i18n: ${ list.length } strings; untranslated: ${ Object.entries( missingReport ).map( ( [ l, items ] ) => `${ l } ${ items.length }` ).join( ', ' ) }.` );
	for ( const w of warnings ) {
		console.error( `  warning: ${ w }` );
	}
	for ( const e of errors ) {
		console.error( `  error: ${ e }` );
	}
	process.exit( 0 );
}

log( `i18n: ${ stats.total } strings (${ stats.php } PHP only, ${ stats.js } JS only, ${ stats.shared } shared) from ${ PHP_FILES.length } PHP and ${ JS_FILES.length } JS files.` );
log( `i18n: script translations for ${ SCRIPT_PATH } -> md5 ${ scriptHash }` );
for ( const [ locale, meta ] of Object.entries( LOCALES ) ) {
	if ( meta.stats ) {
		log( `i18n: ${ locale.padEnd( 5 ) } ${ meta.stats.translated }/${ stats.total } translated, ${ meta.stats.js } in ${ meta.stats.json }` );
	}
}
if ( warnings.length ) {
	console.warn( `\ni18n: ${ warnings.length } warning(s):` );
	for ( const w of warnings ) {
		console.warn( `  - ${ w }` );
	}
}
if ( errors.length ) {
	console.error( `\ni18n: ${ errors.length } error(s):` );
	for ( const e of errors ) {
		console.error( `  - ${ e }` );
	}
	console.error(
		CHECK_ONLY
			? '\ni18n: check failed.'
			: `\ni18n: build FAILED. ${ written.length ? `Updated ${ written.join( ', ' ) }. ` : '' }The .po/.mo/.json files were left untouched. Fix tools/i18n/translations/*.json and run again (--report-missing lists what is untranslated).`
	);
	process.exit( 1 );
}
for ( const [ file, content ] of pending ) {
	if ( writeIfChanged( file, content ) ) {
		written.push( rel( file ) );
	}
}
log( written.length ? `i18n: ${ CHECK_ONLY ? 'would write' : 'wrote' } ${ written.join( ', ' ) }` : 'i18n: everything up to date.' );
