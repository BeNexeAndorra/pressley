/**
 * "Revoke access": cuts the assistant off at once, after a confirmation.
 */
import { Modal } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { api } from '../api';
import { timeAgo } from '../utils';
import { Danger, Plain, Secondary } from './ui';

/** Apps connected through the connector address, each with "Disconnect". */
function ConnectedApps( { apps, setStatus } ) {
	const [ busy, setBusy ] = useState( '' );
	if ( ! apps.length ) {
		return null;
	}
	const disconnect = ( id ) => {
		setBusy( id );
		api.revokeConnector( id )
			.then( setStatus )
			.finally( () => setBusy( '' ) );
	};
	return (
		<ul className="pressley-apps" aria-label={ __( 'Connected apps', 'benexe-pressley' ) }>
			{ apps.map( ( app ) => (
				<li key={ app.id }>
					<span>
						<span className="pressley-strong">{ app.name }</span>{ ' ' }
						<span className="pressley-muted">
							{ app.last_used
								? sprintf(
										/* translators: %s: relative time, e.g. "3 minutes ago". */
										__( 'last used %s', 'benexe-pressley' ),
										timeAgo( app.last_used )
								  )
								: sprintf(
										/* translators: %s: relative time, e.g. "3 minutes ago". */
										__( 'connected %s', 'benexe-pressley' ),
										timeAgo( app.created )
								  ) }
						</span>
					</span>
					<Plain isBusy={ busy === app.id } disabled={ !! busy } onClick={ () => disconnect( app.id ) }>
						{ __( 'Disconnect', 'benexe-pressley' ) }
					</Plain>
				</li>
			) ) }
		</ul>
	);
}

export default function RevokeCard( { status, setStatus } ) {
	const [ open, setOpen ] = useState( false );
	const [ busy, setBusy ] = useState( false );
	const apps = status?.connection?.apps || [];

	const revoke = () => {
		setBusy( true );
		api.revoke()
			.then( setStatus )
			.finally( () => {
				setBusy( false );
				setOpen( false );
			} );
	};

	return (
		<section className="pressley-card" aria-label={ __( 'Access', 'benexe-pressley' ) }>
			<div className="pressley-row">
				<div>
					<span className="pressley-strong">{ __( 'Revoke access', 'benexe-pressley' ) }</span>
					<p className="pressley-muted">
						{ __( 'The assistant stops seeing the site at once. The change log is kept.', 'benexe-pressley' ) }
					</p>
				</div>
				<Danger onClick={ () => setOpen( true ) }>{ __( 'Revoke', 'benexe-pressley' ) }</Danger>
			</div>
			<ConnectedApps apps={ apps } setStatus={ setStatus } />
			{ open && (
				<Modal
					title={ __( 'Revoke the assistant’s access?', 'benexe-pressley' ) }
					onRequestClose={ () => setOpen( false ) }
					size="small"
				>
					<p>
						{ __(
							'Its access key is deleted and every connected app is cut off now. To connect it again, go to Connection.',
							'benexe-pressley'
						) }
					</p>
					<div className="pressley-actions pressley-actions--end">
						<Secondary onClick={ () => setOpen( false ) }>{ __( 'Cancel', 'benexe-pressley' ) }</Secondary>
						<Danger className="is-solid" isBusy={ busy } disabled={ busy } onClick={ revoke }>
							{ __( 'Yes, revoke it', 'benexe-pressley' ) }
						</Danger>
					</div>
				</Modal>
			) }
		</section>
	);
}
