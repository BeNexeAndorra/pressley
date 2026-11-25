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
		day = __( 'Today', 'pressley' );
	} else if ( days === 1 ) {
		day = __( 'Yesterday', 'pressley' );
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
	return sprintf( __( '%1$s, %2$s', 'pressley' ), day, time );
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
	return __( 'just now', 'pressley' );
}

/** Assistants offered by the connection wizard. */
export const assistants = () => [
	{
		id: 'claude',
		name: 'Claude',
		hint: __( 'Desktop, web or mobile', 'pressley' ),
	},
	{
		id: 'chatgpt',
		name: 'ChatGPT',
		hint: __( 'With connectors enabled', 'pressley' ),
	},
	{
		id: 'gemini',
		name: 'Gemini',
		hint: __( 'With your own API key', 'pressley' ),
	},
	{
		id: 'local',
		name: __( 'Local model', 'pressley' ),
		hint: __( 'Ollama or LM Studio, on your computer', 'pressley' ),
	},
	{
		id: 'other',
		name: __( 'Another MCP client', 'pressley' ),
		hint: __( 'Cursor, Claude Code and others', 'pressley' ),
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
	return found ? found.name : __( 'Assistant', 'pressley' );
}

/**
 * Where a change came from, for the change log: the channel when a person
 * asked Nexe, otherwise the program that made the call.
 *
 * @param {{channel: string, origin: string}} change Change.
 * @return {string} Origin label.
 */
export function originLabel( change ) {
	switch ( change.channel ) {
		case 'email':
			return __( 'Email', 'pressley' );
		case 'whatsapp':
			return 'WhatsApp';
		case 'form':
			return __( 'Form', 'pressley' );
		case 'portal':
			return __( 'Portal', 'pressley' );
		case 'admin':
			return __( 'Dashboard', 'pressley' );
		default:
			return change.origin || __( 'Assistant', 'pressley' );
	}
}

/** The four areas of the Permissions screen. */
export const areas = () => [
	{
		id: 'content',
		name: __( 'Content', 'pressley' ),
		hint: __( 'Texts, pages, posts, images and menus', 'pressley' ),
	},
	{
		id: 'design',
		name: __( 'Design', 'pressley' ),
		hint: __(
			'Templates, header, footer, colours and fonts. Tried on staging first.',
			'pressley'
		),
	},
	{
		id: 'store',
		name: __( 'Store', 'pressley' ),
		hint: __(
			'Products, prices and stock. Orders can only be consulted.',
			'pressley'
		),
	},
	{
		id: 'system',
		name: __( 'System', 'pressley' ),
		hint: __( 'Updates, plugins and cache', 'pressley' ),
	},
];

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
