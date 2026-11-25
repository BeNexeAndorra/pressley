/**
 * "Revoke access": cuts the assistant off at once, after a confirmation.
 */
import { Modal } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { api } from '../api';
import { Danger, Secondary } from './ui';

export default function RevokeCard( { setStatus } ) {
	const [ open, setOpen ] = useState( false );
	const [ busy, setBusy ] = useState( false );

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
		<section className="pressley-card pressley-card--row" aria-label={ __( 'Access', 'pressley' ) }>
			<div>
				<span className="pressley-strong">{ __( 'Revoke access', 'pressley' ) }</span>
				<p className="pressley-muted">
					{ __( 'The assistant stops seeing the site at once. The change log is kept.', 'pressley' ) }
				</p>
			</div>
			<Danger onClick={ () => setOpen( true ) }>{ __( 'Revoke', 'pressley' ) }</Danger>
			{ open && (
				<Modal
					title={ __( 'Revoke the assistant’s access?', 'pressley' ) }
					onRequestClose={ () => setOpen( false ) }
					size="small"
				>
					<p>
						{ __(
							'Its access key is deleted now. To connect it again you will need to create a new access in Connection.',
							'pressley'
						) }
					</p>
					<div className="pressley-actions pressley-actions--end">
						<Secondary onClick={ () => setOpen( false ) }>{ __( 'Cancel', 'pressley' ) }</Secondary>
						<Danger className="is-solid" isBusy={ busy } disabled={ busy } onClick={ revoke }>
							{ __( 'Yes, revoke it', 'pressley' ) }
						</Danger>
					</div>
				</Modal>
			) }
		</section>
	);
}
