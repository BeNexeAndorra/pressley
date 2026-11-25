// Resolves the portal site key for each request and signs the body.
//
// Secrets never live in this workflow. They come from n8n Variables ($vars) or,
// on self-hosted n8n, environment variables ($env):
//   PRESSLEY_PORTAL_URL            https://portal.example.com (no trailing slash)
//   PRESSLEY_PORTAL_INTAKE_SECRET  the portal's PORTAL_INTAKE_SECRET
//   PRESSLEY_SITE_MAP              optional JSON, merged over SITE_MAP below
// Self-hosted n8n needs NODE_FUNCTION_ALLOW_BUILTIN=crypto.
const crypto = require( 'crypto' );

// Sender → portal site key. Keys: a full email address, "@domain", or a
// WhatsApp number (digits with country code). Not secret; edit to taste.
const SITE_MAP = {
	// 'anna@elroure.example': 'el-roure',
	// '@elroure.example': 'el-roure',
	// '376000000': 'el-roure',
};

function setting( name ) {
	let value;
	try { value = $vars[ name ]; } catch ( error ) { value = undefined; }
	if ( value === undefined || value === null || value === '' ) {
		try { value = $env[ name ]; } catch ( error ) { value = undefined; }
	}
	return value === undefined || value === null ? '' : String( value );
}

// Same scheme as apps/portal/src/signature.js:
// X-Pressley-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, t + "." + body)>
function signBody( secret, body, t ) {
	const mac = crypto.createHmac( 'sha256', secret ).update( `${ t }.` ).update( body ).digest( 'hex' );
	return `t=${ t },v1=${ mac }`;
}

let map = { ...SITE_MAP };
const extra = setting( 'PRESSLEY_SITE_MAP' );
if ( extra ) {
	try { map = { ...map, ...JSON.parse( extra ) }; } catch ( error ) { throw new Error( 'PRESSLEY_SITE_MAP is not valid JSON' ); }
}
const normalized = {};
for ( const [ key, site ] of Object.entries( map ) ) {
	const k = String( key ).trim().toLowerCase();
	normalized[ k.includes( '@' ) ? k : k.replace( /\D+/g, '' ) || k ] = String( site );
}
const knownSites = new Set( Object.values( normalized ) );

function resolve( channel, sender, hint ) {
	if ( channel === 'whatsapp' ) {
		return normalized[ String( sender ).replace( /\D+/g, '' ) ] || '';
	}
	const email = String( sender ).trim().toLowerCase();
	if ( email && normalized[ email ] ) return normalized[ email ];
	const domain = email.includes( '@' ) ? email.slice( email.lastIndexOf( '@' ) ) : '';
	if ( domain && normalized[ domain ] ) return normalized[ domain ];
	// A form may name its site, but only a site that is in the map.
	if ( channel === 'form' && hint && knownSites.has( hint ) ) return hint;
	return '';
}

const portalUrl = setting( 'PRESSLEY_PORTAL_URL' ).replace( /\/+$/, '' );
const secret = setting( 'PRESSLEY_PORTAL_INTAKE_SECRET' );
if ( ! /^(https:\/\/[^\s/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test( portalUrl ) ) {
	throw new Error( 'Set PRESSLEY_PORTAL_URL (https://…, origin only) in n8n Variables or the environment.' );
}
if ( secret.length < 32 ) {
	throw new Error( 'Set PRESSLEY_PORTAL_INTAKE_SECRET (at least 32 characters) in n8n Variables or the environment.' );
}

const out = [];
for ( const item of $input.all() ) {
	const request = item.json || {};
	const channel = request.channel;
	const sender = request.sender_key || request.from || '';
	const site = resolve( channel, sender, request.site_hint || '' );
	const reply = { channel, reply_to: String( channel === 'whatsapp' ? request.from || '' : sender ), phone_number_id: request.phone_number_id || '' };
	if ( ! site || ! String( request.text || '' ).trim() ) {
		out.push( { json: { ok: false, reason: site ? 'empty_text' : 'unknown_sender', ...reply } } );
		continue;
	}
	const payload = {
		site,
		channel,
		from: String( request.from_name ? `${ request.from_name } (+${ request.from })` : request.from || '' ).slice( 0, 200 ),
		text: String( request.text ).slice( 0, 20000 ),
	};
	if ( request.external_id ) payload.external_id = String( request.external_id ).slice( 0, 200 );
	const body = JSON.stringify( payload );
	const t = Math.floor( Date.now() / 1000 );
	out.push( { json: { ok: true, site, url: `${ portalUrl }/api/v1/intake`, body, signature: signBody( secret, body, t ), ...reply } } );
}
return out;
