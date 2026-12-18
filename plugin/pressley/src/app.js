/**
 * App shell: loads the site status once and hands it to the current screen.
 */
import { useCallback, useEffect, useState } from '@wordpress/element';
import { Notice, Spinner } from '@wordpress/components';
import { __ } from '@wordpress/i18n';

import { api, errorMessage } from './api';
import Brand from './components/brand';
import Home from './views/home';
import Connect from './views/connect';
import Changes from './views/changes';
import Permissions from './views/permissions';
import Images from './views/images';

const views = {
	home: Home,
	connect: Connect,
	changes: Changes,
	permissions: Permissions,
	images: Images,
};

/** Screens that read better in a narrower column, as in the mockups. */
const widths = { connect: 880, changes: 1180 };

export default function App( { view } ) {
	const [ status, setStatus ] = useState( null );
	const [ error, setError ] = useState( '' );

	const reload = useCallback( () => {
		return api
			.status()
			.then( ( next ) => {
				setStatus( next );
				setError( '' );
				return next;
			} )
			.catch( ( reason ) => {
				setError(
					errorMessage(
						reason,
						__( 'Pressley could not load. Reload the page to try again.', 'benexe-pressley' )
					)
				);
			} );
	}, [] );

	useEffect( () => {
		reload();
	}, [ reload ] );

	const View = views[ view ] || Home;

	return (
		<div className="pressley" style={ { '--pressley-width': `${ widths[ view ] || 1080 }px` } }>
			<div className="pressley__column">
				<Brand />
				{ error && (
					<Notice status="error" isDismissible={ false }>
						{ error }
					</Notice>
				) }
				{ ! status && ! error && (
					<div className="pressley__loading" role="status">
						<Spinner />
						<span>{ __( 'Loading…', 'benexe-pressley' ) }</span>
					</div>
				) }
				{ status && <View status={ status } setStatus={ setStatus } reload={ reload } /> }
			</div>
		</div>
	);
}
