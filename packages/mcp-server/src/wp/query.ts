/**
 * Encodes a nested value the way PHP parses query strings: input[a][0]=x.
 * Byte-for-byte the same as tools/e2e/lib.mjs (parity is tested).
 */
export function phpQuery( prefix: string, value: unknown, out: string[] = [] ): string[] {
	if ( value === undefined || value === null ) {
		return out;
	}
	if ( Array.isArray( value ) ) {
		value.forEach( ( item, index ) => phpQuery( `${ prefix }[${ index }]`, item, out ) );
	} else if ( typeof value === 'object' ) {
		for ( const [ key, item ] of Object.entries( value as Record<string, unknown> ) ) {
			phpQuery( `${ prefix }[${ key }]`, item, out );
		}
	} else {
		out.push( `${ encodeURIComponent( prefix ) }=${ encodeURIComponent( String( value ) ) }` );
	}
	return out;
}

/** Query string (without "?") for an ability input, or "" when empty. */
export function abilityQuery( input: unknown ): string {
	return phpQuery( 'input', input ).join( '&' );
}

/** Flat query string for plain REST parameters (undefined values skipped). */
export function flatQuery( params: Record<string, string | number | boolean | undefined> ): string {
	const parts: string[] = [];
	for ( const [ key, value ] of Object.entries( params ) ) {
		if ( value !== undefined && value !== '' ) {
			parts.push( `${ encodeURIComponent( key ) }=${ encodeURIComponent( String( value ) ) }` );
		}
	}
	return parts.join( '&' );
}
