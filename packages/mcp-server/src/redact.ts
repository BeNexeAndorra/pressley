/**
 * Removes anything that looks like a secret from text and objects before it
 * is written to a log.
 */
const SECRET_KEY = /pass(word|wd|phrase)?|secret|token|authori[sz]ation|api[-_]?key|apikey|cookie|connection|credential|private[-_]?key|signature/i;

const PATTERNS: Array<[ RegExp, string ]> = [
	[ /pressley1\.[A-Za-z0-9_-]+/g, 'pressley1.[redacted]' ],
	[ /pmcp_[A-Za-z0-9_-]+/g, 'pmcp_[redacted]' ],
	[ /\b(Basic|Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [redacted]' ],
	// WordPress application passwords: six groups of four characters.
	[ /\b[A-Za-z0-9]{4}(?: [A-Za-z0-9]{4}){5}\b/g, '[redacted]' ],
	[ /\b(sk|pk|rk)-[A-Za-z0-9_-]{16,}/g, '$1-[redacted]' ],
	[ /\bhf_[A-Za-z0-9]{16,}/g, 'hf_[redacted]' ],
	[ /\b(ghp|gho|github_pat|xox[abpr])_[A-Za-z0-9_-]{10,}/g, '$1_[redacted]' ],
	[ /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[redacted private key]' ],
	[ /((?:pass(?:word)?|secret|token|api[-_]?key|key|authorization)\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&]+)/gi, '$1[redacted]' ],
	[ /\bt=\d+,v1=[0-9a-f]{64}\b/g, 't=[redacted],v1=[redacted]' ],
];

export function redactText( text: string ): string {
	let out = String( text );
	for ( const [ pattern, replacement ] of PATTERNS ) {
		out = out.replace( pattern, replacement );
	}
	return out;
}

export function redact<T>( value: T, depth = 0 ): T {
	if ( depth > 8 ) {
		return '[…]' as T;
	}
	if ( typeof value === 'string' ) {
		return redactText( value ) as T;
	}
	if ( Array.isArray( value ) ) {
		return value.map( ( item ) => redact( item, depth + 1 ) ) as T;
	}
	if ( value && typeof value === 'object' ) {
		const out: Record<string, unknown> = {};
		for ( const [ key, item ] of Object.entries( value as Record<string, unknown> ) ) {
			out[ key ] = SECRET_KEY.test( key ) && item !== null && typeof item !== 'boolean' && typeof item !== 'number' ? '[redacted]' : redact( item, depth + 1 );
		}
		return out as T;
	}
	return value;
}
