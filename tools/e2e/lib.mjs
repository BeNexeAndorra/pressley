/**
 * Helpers for the end-to-end tests. They talk to a real WordPress started
 * with `npm run playground` (see tools/playground/start.mjs).
 */

export const BASE = ( process.env.PRESSLEY_E2E_URL || 'http://127.0.0.1:9400' ).replace( /\/$/, '' );

/** Minimal cookie jar for `fetch`. */
class Jar {
	cookies = new Map();

	store( response ) {
		for ( const line of response.headers.getSetCookie?.() ?? [] ) {
			const [ pair ] = line.split( ';' );
			const index = pair.indexOf( '=' );
			if ( index > 0 ) {
				this.cookies.set( pair.slice( 0, index ).trim(), pair.slice( index + 1 ).trim() );
			}
		}
	}

	header() {
		return [ ...this.cookies ].map( ( [ name, value ] ) => `${ name }=${ value }` ).join( '; ' );
	}
}

/** `fetch` that follows redirects by hand so cookies set along the way are kept. */
async function fetchWithJar( jar, url, init = {} ) {
	let target = url;
	for ( let hop = 0; hop < 10; hop++ ) {
		const response = await fetch( target, {
			...init,
			redirect: 'manual',
			headers: { ...( init.headers || {} ), cookie: jar.header() },
		} );
		jar.store( response );
		if ( response.status >= 300 && response.status < 400 && response.headers.get( 'location' ) ) {
			target = new URL( response.headers.get( 'location' ), target ).toString();
			init = { ...init, method: 'GET', body: undefined };
			continue;
		}
		return response;
	}
	throw new Error( `Too many redirects for ${ url }` );
}

/**
 * Signs in as the site administrator through the normal login form (the
 * Playground site has the user "admin" with the password "password") and
 * returns a caller for the dashboard REST API.
 */
export async function adminSession() {
	const jar = new Jar();
	const form = new URLSearchParams( {
		log: process.env.PRESSLEY_E2E_USER || 'admin',
		pwd: process.env.PRESSLEY_E2E_PASSWORD || 'password',
		'wp-submit': 'Log In',
		redirect_to: `${ BASE }/wp-admin/`,
	} );
	const page = await fetchWithJar( jar, `${ BASE }/wp-login.php`, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: form.toString(),
	} );
	if ( page.status !== 200 || ! [ ...jar.cookies.keys() ].some( ( name ) => name.startsWith( 'wordpress_logged_in' ) ) ) {
		throw new Error( `Could not sign in to the dashboard (HTTP ${ page.status }). Is the Playground running at ${ BASE }?` );
	}
	const nonce = ( await ( await fetchWithJar( jar, `${ BASE }/wp-admin/admin-ajax.php?action=rest-nonce` ) ).text() ).trim();

	/** Calls a REST route as the administrator. */
	async function call( method, path, body ) {
		const response = await fetchWithJar( jar, `${ BASE }/wp-json${ path }`, {
			method,
			headers: { 'x-wp-nonce': nonce, 'content-type': 'application/json' },
			body: body === undefined ? undefined : JSON.stringify( body ),
		} );
		return { status: response.status, body: await response.json().catch( () => null ) };
	}
	return { call, jar, nonce };
}

/** Encodes a nested value the way PHP reads query strings: input[a][0]=x. */
function phpQuery( prefix, value, out ) {
	if ( value === undefined || value === null ) {
		return;
	}
	if ( Array.isArray( value ) ) {
		value.forEach( ( item, index ) => phpQuery( `${ prefix }[${ index }]`, item, out ) );
	} else if ( typeof value === 'object' ) {
		for ( const [ key, item ] of Object.entries( value ) ) {
			phpQuery( `${ prefix }[${ key }]`, item, out );
		}
	} else {
		out.push( `${ encodeURIComponent( prefix ) }=${ encodeURIComponent( String( value ) ) }` );
	}
}

/**
 * Returns a caller that runs abilities with HTTP Basic credentials, the way
 * the MCP server does. Read-only abilities use GET, the rest POST.
 */
export function abilityClient( { username, password }, headers = {} ) {
	const auth = 'Basic ' + Buffer.from( `${ username }:${ password }` ).toString( 'base64' );
	let readonly = null;

	async function raw( method, path, body ) {
		const response = await fetch( `${ BASE }/wp-json${ path }`, {
			method,
			headers: { authorization: auth, 'content-type': 'application/json', ...headers },
			body: body === undefined ? undefined : JSON.stringify( body ),
		} );
		return { status: response.status, body: await response.json().catch( () => null ) };
	}

	async function run( name, input = {} ) {
		if ( ! readonly ) {
			const list = await raw( 'GET', '/wp-abilities/v1/abilities?per_page=100' );
			readonly = new Map( ( list.body || [] ).map( ( ability ) => [ ability.name, !! ability.meta?.annotations?.readonly ] ) );
		}
		if ( readonly.get( name ) ) {
			const query = [];
			phpQuery( 'input', input, query );
			return raw( 'GET', `/wp-abilities/v1/abilities/${ name }/run${ query.length ? '?' + query.join( '&' ) : '' }` );
		}
		return raw( 'POST', `/wp-abilities/v1/abilities/${ name }/run`, { input } );
	}
	return { run, raw };
}
