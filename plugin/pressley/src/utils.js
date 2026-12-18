/**
 * Dates and labels shared by the screens.
 */
import { __, sprintf } from '@wordpress/i18n';

const config = window.pressleyAdmin || { urls: {}, locale: 'en', logo: '' };

export const urls = config.urls;
export const logoUrl = config.logo;

/** Locale for `Intl`, falling back to English when the tag is not valid. */
const locale = ( () => {
	try {
		return Intl.DateTimeFormat.supportedLocalesOf( config.locale )[ 0 ] || 'en';
	} catch {
		return 'en';
	}
} )();

const dayMs = 24 * 60 * 60 * 1000;

/** Midnight of a date, in the viewer's time zone. */
const startOfDay = ( date ) =>
	new Date( date.getFullYear(), date.getMonth(), date.getDate() ).getTime();

const capitalize = ( text ) => text.charAt( 0 ).toUpperCase() + text.slice( 1 );

/**
 * "Elementor and WooCommerce" in the viewer's language ("Elementor i WooCommerce", "Elementor y WooCommerce"…).
 *
 * @param {string[]} items Items to list.
 * @return {string} The list as a phrase.
 */
export function listOf( items ) {
	const list = items.filter( Boolean );
	try {
		return new Intl.ListFormat( locale, { style: 'long', type: 'conjunction' } ).format( list );
	} catch {
		return list.join( ', ' );
	}
}

/**
 * "Today, 10:42" · "Yesterday, 18:03" · "Monday, 17:20" · "3 November, 09:15".
 *
 * @param {string} iso ISO 8601 date.
 * @return {string} Friendly date.
 */
export function friendlyDate( iso ) {
	const date = new Date( iso );
	if ( ! iso || Number.isNaN( date.getTime() ) ) {
		return '';
	}
	const time = new Intl.DateTimeFormat( locale, {
		hour: '2-digit',
		minute: '2-digit',
	} ).format( date );
	const days = Math.round(
		( startOfDay( new Date() ) - startOfDay( date ) ) / dayMs
	);
	let day;
	if ( days === 0 ) {
		day = __( 'Today', 'benexe-pressley' );
	} else if ( days === 1 ) {
		day = __( 'Yesterday', 'benexe-pressley' );
	} else if ( days > 1 && days < 7 ) {
		day = capitalize(
			new Intl.DateTimeFormat( locale, { weekday: 'long' } ).format( date )
		);
	} else {
		day = new Intl.DateTimeFormat( locale, {
			day: 'numeric',
			month: 'long',
			year:
				date.getFullYear() === new Date().getFullYear()
					? undefined
					: 'numeric',
		} ).format( date );
	}
	/* translators: 1: day, e.g. "Today". 2: time, e.g. "10:42". */
	return sprintf( __( '%1$s, %2$s', 'benexe-pressley' ), day, time );
}

/**
 * "3 days ago", "12 minutes ago".
 *
 * @param {string} iso ISO 8601 date.
 * @return {string} Relative time.
 */
export function timeAgo( iso ) {
	const date = new Date( iso );
	if ( ! iso || Number.isNaN( date.getTime() ) ) {
		return '';
	}
	const seconds = Math.round( ( date.getTime() - Date.now() ) / 1000 );
	const units = [
		[ 'day', 86400 ],
		[ 'hour', 3600 ],
		[ 'minute', 60 ],
	];
	const format = new Intl.RelativeTimeFormat( locale, { numeric: 'auto' } );
	for ( const [ unit, size ] of units ) {
		if ( Math.abs( seconds ) >= size ) {
			return format.format( Math.round( seconds / size ), unit );
		}
	}
	return __( 'just now', 'benexe-pressley' );
}

/** Assistants offered by the connection wizard. */
export const assistants = () => [
	{
		id: 'claude',
		name: 'Claude',
		hint: __( 'Desktop, web or mobile', 'benexe-pressley' ),
	},
	{
		id: 'chatgpt',
		name: 'ChatGPT',
		hint: __( 'With connectors enabled', 'benexe-pressley' ),
	},
	{
		id: 'gemini',
		name: 'Gemini',
		hint: __( 'With your own API key', 'benexe-pressley' ),
	},
	{
		id: 'local',
		name: __( 'Local model', 'benexe-pressley' ),
		hint: __( 'Ollama or LM Studio, on your computer', 'benexe-pressley' ),
	},
	{
		id: 'other',
		name: __( 'Another MCP client', 'benexe-pressley' ),
		hint: __( 'Cursor, Claude Code and others', 'benexe-pressley' ),
	},
];

/**
 * Name of an assistant by ID.
 *
 * @param {string} id Assistant ID.
 * @return {string} Display name.
 */
export function assistantName( id ) {
	const found = assistants().find( ( item ) => item.id === id );
	return found ? found.name : __( 'Assistant', 'benexe-pressley' );
}

/**
 * Where a change came from, for the change log: the channel when a person
 * asked BeNexe, otherwise the program that made the call.
 *
 * @param {{channel: string, origin: string}} change Change.
 * @return {string} Origin label.
 */
export function originLabel( change ) {
	switch ( change.channel ) {
		case 'email':
			return __( 'Email', 'benexe-pressley' );
		case 'whatsapp':
			return 'WhatsApp';
		case 'form':
			return __( 'Form', 'benexe-pressley' );
		case 'portal':
			return __( 'Portal', 'benexe-pressley' );
		case 'admin':
			return __( 'Dashboard', 'benexe-pressley' );
		default:
			return change.origin || __( 'Assistant', 'benexe-pressley' );
	}
}

/**
 * Label and chip tone of a change status.
 *
 * @param {string} status applied, undone, pending, rejected or expired.
 * @return {{label: string, tone: string}} Label and tone.
 */
export function statusInfo( status ) {
	switch ( status ) {
		case 'pending':
			return { label: __( 'Waiting for approval', 'benexe-pressley' ), tone: 'gold' };
		case 'rejected':
			return { label: __( 'Rejected', 'benexe-pressley' ), tone: 'neutral' };
		case 'expired':
			return { label: __( 'Expired', 'benexe-pressley' ), tone: 'neutral' };
		case 'undone':
			return { label: __( 'Undone', 'benexe-pressley' ), tone: 'neutral' };
		default:
			return { label: __( 'Applied', 'benexe-pressley' ), tone: 'success' };
	}
}

/**
 * What the change log says after the owner acted on a change, or null for
 * an action it has no message for.
 *
 * @param {string} action undo, redo, approve or reject.
 * @return {{title: string, text: string}|null} Message.
 */
export function toastMessage( action ) {
	switch ( action ) {
		case 'undo':
			return {
				title: __( 'Change undone.', 'benexe-pressley' ),
				text: __( 'The site shows the earlier version again.', 'benexe-pressley' ),
			};
		case 'redo':
			return {
				title: __( 'Change applied again.', 'benexe-pressley' ),
				text: __( 'It is live again, and can still be undone from here.', 'benexe-pressley' ),
			};
		case 'approve':
			return {
				title: __( 'Change approved.', 'benexe-pressley' ),
				text: __( 'It is live now, and can still be undone from here.', 'benexe-pressley' ),
			};
		case 'reject':
			return {
				title: __( 'Change rejected.', 'benexe-pressley' ),
				text: __( 'The site keeps the version from before.', 'benexe-pressley' ),
			};
		default:
			return null;
	}
}

/**
 * The areas of the Permissions screen that exist on this site.
 *
 * @param {string[]} [available] Area IDs the site offers (settings.available_areas).
 * @return {Array<{id: string, name: string, hint: string}>} Areas.
 */
export const areas = ( available ) =>
	[
		{
			id: 'content',
			name: __( 'Content', 'benexe-pressley' ),
			hint: __( 'Texts, pages, posts, images and menus', 'benexe-pressley' ),
		},
		{
			id: 'design',
			name: __( 'Design', 'benexe-pressley' ),
			hint: __(
				'Templates, header, footer, colours and fonts. Tried on staging first.',
				'benexe-pressley'
			),
		},
		{
			id: 'store',
			name: __( 'Store', 'benexe-pressley' ),
			hint: __(
				'Products, prices and stock. Orders can only be consulted.',
				'benexe-pressley'
			),
		},
		{
			id: 'system',
			name: __( 'System', 'benexe-pressley' ),
			hint: __( 'Clearing caches, and tools other plugins add', 'benexe-pressley' ),
		},
	].filter( ( area ) => ! available || available.includes( area.id ) );

/**
 * Copies text to the clipboard, with a fallback for non-secure contexts.
 *
 * @param {string} text Text to copy.
 * @return {Promise<boolean>} Whether it worked.
 */
export async function copyText( text ) {
	try {
		if ( window.navigator.clipboard && window.isSecureContext ) {
			await window.navigator.clipboard.writeText( text );
			return true;
		}
	} catch {
		// Fall through to the legacy path.
	}
	const field = document.createElement( 'textarea' );
	field.value = text;
	field.setAttribute( 'readonly', '' );
	field.style.position = 'fixed';
	field.style.opacity = '0';
	document.body.appendChild( field );
	field.select();
	let ok = false;
	try {
		ok = document.execCommand( 'copy' );
	} catch {
		ok = false;
	}
	field.remove();
	return ok;
}
