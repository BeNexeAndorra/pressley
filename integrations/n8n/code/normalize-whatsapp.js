// WhatsApp Business Cloud API → { channel, from, text, external_id }.
// Accepts the WhatsApp Trigger node's output (one "value" object per event)
// and the raw webhook payload ({ entry: [ { changes: [ { value } ] } ] }).
// Status updates and messages without text or caption are skipped.
function values( payload ) {
	if ( payload && Array.isArray( payload.entry ) ) {
		return payload.entry.flatMap( ( entry ) => ( entry.changes || [] ).map( ( change ) => change.value || {} ) );
	}
	if ( payload && payload.body && Array.isArray( payload.body.entry ) ) return values( payload.body );
	return [ payload || {} ];
}

const out = [];
for ( const item of $input.all() ) {
	for ( const value of values( item.json ) ) {
		for ( const message of value.messages || [] ) {
			const text = ( message.text && message.text.body ) || ( message.image && message.image.caption ) || ( message.document && message.document.caption ) || ( message.button && message.button.text ) || '';
			if ( ! String( text ).trim() ) continue;
			const contact = ( value.contacts || [] ).find( ( c ) => c.wa_id === message.from );
			out.push( { json: {
				channel: 'whatsapp',
				from: String( message.from || '' ),
				from_name: contact && contact.profile ? String( contact.profile.name || '' ) : '',
				text: String( text ).trim(),
				external_id: String( message.id || '' ),
				phone_number_id: value.metadata ? String( value.metadata.phone_number_id || '' ) : '',
			} } );
		}
	}
}
return out;
