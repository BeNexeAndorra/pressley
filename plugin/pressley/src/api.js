/**
 * Thin wrappers around the `pressley/v1` REST routes. Authentication is the
 * dashboard cookie plus the REST nonce that `@wordpress/api-fetch` adds.
 */
import apiFetch from '@wordpress/api-fetch';
import { addQueryArgs } from '@wordpress/url';

const base = '/pressley/v1';

const get = ( path, query = {} ) =>
	apiFetch( { path: addQueryArgs( base + path, query ) } );
const post = ( path, data = {} ) =>
	apiFetch( { path: base + path, method: 'POST', data } );

export const api = {
	status: () => get( '/status' ),
	saveSettings: ( settings ) => post( '/settings', settings ),
	changes: ( query ) => get( '/changes', query ),
	change: ( id ) => get( `/changes/${ id }` ),
	undo: ( id ) => post( `/changes/${ id }/undo` ),
	redo: ( id ) => post( `/changes/${ id }/redo` ),
	approve: ( id ) => post( `/changes/${ id }/approve` ),
	reject: ( id ) => post( `/changes/${ id }/reject` ),
	connect: ( assistant, mode ) => post( '/connect', { assistant, mode } ),
	testConnection: () => post( '/connect/test' ),
	revoke: () => post( '/revoke' ),
	revokeConnector: ( id ) => post( `/connectors/${ encodeURIComponent( id ) }/revoke` ),
	pages: ( search ) => get( '/pages', { search } ),
	saveImages: ( settings ) => post( '/images', settings ),
	generateImage: ( input ) => post( '/images/generate', input ),
};

/**
 * Message of a failed request, in the words the server chose.
 *
 * @param {unknown} error    Whatever `apiFetch` rejected with.
 * @param {string}  fallback Message when the error carries none.
 * @return {string} Message to show.
 */
export function errorMessage( error, fallback ) {
	return error && typeof error === 'object' && error.message
		? String( error.message )
		: fallback;
}
