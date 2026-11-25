/**
 * Light mode has no plugin on the site to filter model output, and the
 * dedicated user may hold unfiltered_html. So the server refuses to *add*
 * scripts, event handlers, script URLs and active embeds. Constructs that
 * were already on the page (an owner's embed) are counted, not refused, so
 * editing text next to them still works.
 */
import { ToolError } from '../errors.js';

/** Decodes the entity tricks used to hide "javascript:" (java&#115;cript:, &#x6A;…, &Tab;). */
function decodeEntities( text: string ): string {
	return text
		.replace( /&#x([0-9a-f]+);?/gi, ( _, hex: string ) => String.fromCodePoint( parseInt( hex, 16 ) || 32 ) )
		.replace( /&#(\d+);?/g, ( _, dec: string ) => String.fromCodePoint( parseInt( dec, 10 ) || 32 ) )
		.replace( /&(tab|newline|colon);/gi, ( _, name: string ) => ( name.toLowerCase() === 'colon' ? ':' : ' ' ) );
}

const RULES: Array<{ name: string; pattern: RegExp }> = [
	{ name: '<script>', pattern: /<\s*script\b/gi },
	{ name: 'event handler attribute (on…=)', pattern: /<[^>]*?[\s"'\/]on[a-z]+\s*=/gi },
	{ name: 'event handler attribute (on…=)', pattern: /(^|[\s"'\/])on[a-z]{3,}\s*=\s*["'`]/gi },
	{ name: 'javascript: URL', pattern: /j\s*a\s*v\s*a\s*s\s*c\s*r\s*i\s*p\s*t\s*:/gi },
	{ name: 'vbscript: URL', pattern: /v\s*b\s*s\s*c\s*r\s*i\s*p\s*t\s*:/gi },
	{ name: 'data:text/html URL', pattern: /data\s*:\s*text\/html/gi },
	{ name: '<iframe>', pattern: /<\s*iframe\b/gi },
	{ name: '<object>/<embed>', pattern: /<\s*(object|embed|applet)\b/gi },
	{ name: '<base>/<meta>', pattern: /<\s*(base|meta)\b/gi },
	{ name: '<style> or style expression', pattern: /<\s*style\b|expression\s*\(/gi },
	{ name: 'srcdoc attribute', pattern: /\ssrcdoc\s*=/gi },
	{ name: 'form action', pattern: /<\s*form\b/gi },
];

export function unsafeCounts( html: string ): Map<string, number> {
	const text = decodeEntities( String( html ?? '' ) );
	const counts = new Map<string, number>();
	for ( const rule of RULES ) {
		const found = text.match( rule.pattern )?.length ?? 0;
		counts.set( rule.name, Math.max( counts.get( rule.name ) ?? 0, found ) );
	}
	return counts;
}

/** Returns the names of unsafe constructs that `after` adds compared to `before`. */
export function addedUnsafe( before: string, after: string ): string[] {
	const was = unsafeCounts( before );
	const now = unsafeCounts( after );
	const added: string[] = [];
	for ( const [ name, count ] of now ) {
		if ( count > ( was.get( name ) ?? 0 ) ) {
			added.push( name );
		}
	}
	return added;
}

/** Throws a model-readable refusal if the edit adds unsafe HTML. */
export function assertSafeEdit( field: string, before: string, after: string ): void {
	const added = addedUnsafe( before, after );
	if ( added.length ) {
		throw new ToolError(
			'pressley_unsafe_html',
			`Refused: the new ${ field } would add ${ added.join( ', ' ) }. Scripts, event handlers, script URLs and embeds cannot be added by the assistant. Write plain text, links (https://) and simple formatting instead; nothing was changed.`,
			400,
		);
	}
}
