/**
 * Pressley dashboard app. One bundle serves every Pressley screen; the screen
 * to show comes from the `data-view` attribute printed by PHP.
 */
import { createRoot } from '@wordpress/element';

import App from './app';
import './admin.scss';

const root = document.getElementById( 'pressley-root' );
if ( root ) {
	createRoot( root ).render( <App view={ root.dataset.view || 'home' } /> );
}
