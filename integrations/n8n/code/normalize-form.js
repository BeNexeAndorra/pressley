// Generic form webhook (JSON or urlencoded) → { channel, from, text, external_id, site_hint }.
// Expected fields: email (or from), name, message (or text), site (optional site key),
// id (optional idempotency key from the form plugin).
const out = [];
for ( const item of $input.all() ) {
	const body = ( item.json && item.json.body ) || item.json || {};
	const pick = ( ...keys ) => keys.map( ( key ) => body[ key ] ).find( ( value ) => typeof value === 'string' && value.trim() ) || '';
	const email = pick( 'email', 'from', 'your-email' ).trim().toLowerCase();
	const name = pick( 'name', 'your-name' ).trim();
	const text = pick( 'message', 'text', 'your-message' ).trim();
	out.push( { json: {
		channel: 'form',
		from: name && email ? `${ name } <${ email }>` : email || name,
		sender_key: email,
		text,
		external_id: pick( 'id', 'submission_id', 'external_id' ).slice( 0, 200 ),
		site_hint: pick( 'site' ).trim().toLowerCase(),
	} } );
}
return out;
