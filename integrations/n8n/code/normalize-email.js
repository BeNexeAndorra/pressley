// Email (IMAP) → { channel, from, text, external_id }.
// Works with the "simple" and "resolved" output formats of the Email Trigger (IMAP) node.
function address( value ) {
	if ( ! value ) return '';
	if ( typeof value === 'object' ) {
		const first = Array.isArray( value.value ) ? value.value[ 0 ] : null;
		if ( first && first.address ) return String( first.address );
		if ( value.text ) value = value.text;
	}
	const text = String( value );
	const match = /<([^<>\s]+@[^<>\s]+)>/.exec( text ) || /([^\s<>"]+@[^\s<>"]+)/.exec( text );
	return match ? match[ 1 ] : text.trim();
}

function plain( html ) {
	return String( html || '' )
		.replace( /<(script|style)[\s\S]*?<\/\1>/gi, ' ' )
		.replace( /<br\s*\/?>|<\/p>/gi, '\n' )
		.replace( /<[^>]+>/g, ' ' )
		.replace( /&nbsp;/g, ' ' )
		.replace( /[ \t]+/g, ' ' )
		.trim();
}

const out = [];
for ( const item of $input.all() ) {
	const mail = item.json || {};
	const subject = String( mail.subject || '' ).trim();
	const body = String( mail.textPlain || mail.text || '' ).trim() || plain( mail.textHtml || mail.html );
	const text = [ subject, body ].filter( Boolean ).join( '\n\n' );
	if ( ! text ) continue;
	const metadata = mail.metadata || mail.headers || {};
	const externalId = mail.messageId || metadata[ 'message-id' ] || metadata[ 'Message-ID' ] || ( mail.attributes && mail.attributes.uid ? `imap-${ mail.attributes.uid }` : '' );
	out.push( { json: { channel: 'email', from: address( mail.from ).toLowerCase(), text, external_id: String( externalId || '' ) } } );
}
return out;
