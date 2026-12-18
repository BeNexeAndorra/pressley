/**
 * Permissions: the area switches and locked pages, plus the safety rules that
 * rarely need touching (kept apart, under "Advanced").
 */
import { FormToggle, Notice, SelectControl, TextControl } from '@wordpress/components';
import { useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import PermissionsCard from '../components/permissions-card';
import RevokeCard from '../components/revoke-card';
import { Card, PageHeader, Primary } from '../components/ui';

export default function Permissions( { status, setStatus } ) {
	const { settings, site, connection } = status;
	const [ retention, setRetention ] = useState( String( settings.retention_days ) );
	const [ limit, setLimit ] = useState( String( settings.write_limit ) );
	const [ busy, setBusy ] = useState( false );
	const [ message, setMessage ] = useState( null );

	const save = ( changes ) => {
		setBusy( true );
		setMessage( null );
		return api
			.saveSettings( changes )
			.then( ( next ) => {
				setStatus( next );
				setRetention( String( next.settings.retention_days ) );
				setLimit( String( next.settings.write_limit ) );
				setMessage( { status: 'success', text: __( 'Saved.', 'benexe-pressley' ) } );
			} )
			.catch( ( reason ) =>
				setMessage( { status: 'error', text: errorMessage( reason, __( 'That could not be saved. Try again.', 'benexe-pressley' ) ) } )
			)
			.finally( () => setBusy( false ) );
	};

	const live = site.environment === 'production';
	// Structural changes (templates, theme options, global styles) only exist
	// where an add-on provides the Design area.
	const hasDesign = ( settings.available_areas || [] ).includes( 'design' );

	return (
		<>
			<PageHeader
				title={ __( 'Permissions', 'benexe-pressley' ) }
				lead={ __( 'You decide what the assistant may change. These limits apply however it connects.', 'benexe-pressley' ) }
			/>

			<PermissionsCard status={ status } setStatus={ setStatus } />

			<Card
				title={ __( 'Advanced', 'benexe-pressley' ) }
				hint={ __( 'Safety rules. The defaults suit most sites.', 'benexe-pressley' ) }
			>
				{ message && (
					<Notice status={ message.status } isDismissible onRemove={ () => setMessage( null ) }>
						{ message.text }
					</Notice>
				) }

				<div className="pressley-area">
					<label className="pressley-area__text" htmlFor="pressley-approval">
						<span className="pressley-area__name">{ __( 'Review changes before they go live', 'benexe-pressley' ) }</span>
						<span className="pressley-muted">
							{ __(
								'The assistant’s changes wait in the change log until you approve them. Your own changes are not affected.',
								'benexe-pressley'
							) }
						</span>
						<span className="pressley-muted">
							{ __(
								'While this is on, the assistant cannot add files to the media library, because uploaded files are public at once.',
								'benexe-pressley'
							) }
						</span>
					</label>
					<FormToggle
						id="pressley-approval"
						checked={ !! settings.require_approval }
						disabled={ busy }
						onChange={ () => save( { require_approval: ! settings.require_approval } ) }
					/>
				</div>

				{ hasDesign && (
					<div className="pressley-area">
						<label className="pressley-area__text" htmlFor="pressley-structural">
							<span className="pressley-area__name">{ __( 'Allow structural changes on the live site', 'benexe-pressley' ) }</span>
							<span className="pressley-muted">
								{ live
									? __(
											'Off: templates, global styles and theme options are refused here and should be tried on a staging copy first.',
											'benexe-pressley'
									  )
									: __( 'This site is not marked as live, so structural changes are already allowed here.', 'benexe-pressley' ) }
							</span>
						</label>
						<FormToggle
							id="pressley-structural"
							checked={ !! settings.allow_structural_on_live }
							disabled={ busy }
							onChange={ () => save( { allow_structural_on_live: ! settings.allow_structural_on_live } ) }
						/>
					</div>
				) }

				<div className="pressley-fields">
					<SelectControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'Type of site', 'benexe-pressley' ) }
						help={ __( 'Detected from the site settings unless you say otherwise.', 'benexe-pressley' ) }
						value={ settings.environment }
						disabled={ busy }
						options={ [
							{
								value: '',
								label: live
									? __( 'Detected automatically (live)', 'benexe-pressley' )
									: __( 'Detected automatically (staging or test)', 'benexe-pressley' ),
							},
							{ value: 'production', label: __( 'The live site', 'benexe-pressley' ) },
							{ value: 'staging', label: __( 'A staging or test copy', 'benexe-pressley' ) },
						] }
						onChange={ ( environment ) => save( { environment } ) }
					/>
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						type="number"
						min={ 1 }
						max={ settings.max_retention || 3650 }
						label={ __( 'Keep copies for (days)', 'benexe-pressley' ) }
						help={ __( 'After this, a change can no longer be undone.', 'benexe-pressley' ) }
						value={ retention }
						onChange={ setRetention }
					/>
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						type="number"
						min={ 1 }
						max={ 1000 }
						label={ __( 'Changes allowed every 10 minutes', 'benexe-pressley' ) }
						help={ __( 'Stops an assistant that gets stuck repeating itself.', 'benexe-pressley' ) }
						value={ limit }
						onChange={ setLimit }
					/>
				</div>
				<div className="pressley-actions">
					<Primary
						isBusy={ busy }
						disabled={ busy }
						onClick={ () => save( { retention_days: Number( retention ), write_limit: Number( limit ) } ) }
					>
						{ __( 'Save', 'benexe-pressley' ) }
					</Primary>
				</div>
			</Card>

			{ connection.status === 'active' && <RevokeCard status={ status } setStatus={ setStatus } /> }
		</>
	);
}
