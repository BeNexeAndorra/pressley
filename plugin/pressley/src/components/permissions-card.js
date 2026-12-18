/**
 * "What the assistant may touch": one switch per area and the list of locked
 * pages. Shown on Home and on Permissions. Every change saves at once.
 */
import { ComboboxControl, FormToggle, Notice } from '@wordpress/components';
import { useEffect, useId, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import { areas } from '../utils';
import { Card, Plain } from './ui';

export default function PermissionsCard( { status, setStatus } ) {
	const [ error, setError ] = useState( '' );
	const [ saving, setSaving ] = useState( '' );
	const [ adding, setAdding ] = useState( false );
	const [ search, setSearch ] = useState( '' );
	const [ options, setOptions ] = useState( [] );
	const titleId = useId();

	const { settings, connection } = status;
	const light = connection.mode === 'light' && connection.status === 'active';

	const save = ( changes, key ) => {
		setSaving( key );
		setError( '' );
		return api
			.saveSettings( changes )
			.then( setStatus )
			.catch( ( reason ) =>
				setError( errorMessage( reason, __( 'That could not be saved. Try again.', 'benexe-pressley' ) ) )
			)
			.finally( () => setSaving( '' ) );
	};

	// Look pages up as the person types, without flooding the server.
	useEffect( () => {
		if ( ! adding ) {
			return undefined;
		}
		let cancelled = false;
		const timer = setTimeout( () => {
			api.pages( search )
				.then( ( pages ) => {
					if ( ! cancelled ) {
						setOptions(
							pages
								.filter( ( page ) => ! settings.locked_posts.includes( page.id ) )
								.map( ( page ) => ( {
									value: String( page.id ),
									label: `${ page.title } (${ page.type })`,
								} ) )
						);
					}
				} )
				.catch( () => {} );
		}, 250 );
		return () => {
			cancelled = true;
			clearTimeout( timer );
		};
	}, [ adding, search, settings.locked_posts ] );

	return (
		<Card
			aria-labelledby={ titleId }
			title={ <span id={ titleId }>{ __( 'What the assistant may touch', 'benexe-pressley' ) }</span> }
			hint={ __( 'Changes that are switched off are refused, and the assistant explains why.', 'benexe-pressley' ) }
		>
			{ error && (
				<Notice status="error" isDismissible onRemove={ () => setError( '' ) }>
					{ error }
				</Notice>
			) }
			{ light && (
				<Notice status="info" isDismissible={ false }>
					{ __(
						'This connection is in Light mode: only Content is available. Create a new access key in Full mode to use the other areas.',
						'benexe-pressley'
					) }
				</Notice>
			) }
			<div className="pressley-areas">
				{ areas( settings.available_areas ).map( ( area ) => {
					const disabled = saving === area.id || ( light && area.id !== 'content' );
					const checked = !! settings.areas[ area.id ] && ! ( light && area.id !== 'content' );
					const inputId = `${ titleId }-${ area.id }`;
					return (
						<div className="pressley-area" key={ area.id }>
							<label className="pressley-area__text" htmlFor={ inputId }>
								<span className="pressley-area__name">{ area.name }</span>
								<span className="pressley-muted">{ area.hint }</span>
							</label>
							<FormToggle
								id={ inputId }
								checked={ checked }
								disabled={ disabled }
								onChange={ () => save( { areas: { [ area.id ]: ! settings.areas[ area.id ] } }, area.id ) }
							/>
						</div>
					);
				} ) }
			</div>

			<div className="pressley-locked">
				<div>
					<span className="pressley-area__name">{ __( 'Locked pages', 'benexe-pressley' ) }</span>
					<p className="pressley-muted">{ __( 'The assistant can never modify them.', 'benexe-pressley' ) }</p>
				</div>
				<ul className="pressley-locked__list">
					{ settings.locked.map( ( page ) => (
						<li className="pressley-pill" key={ page.id }>
							<span>{ page.title }</span>
							<button
								type="button"
								className="pressley-pill__remove"
								disabled={ saving === 'locked' }
								/* translators: %s: page title. */
								aria-label={ sprintf( __( 'Unlock “%s”', 'benexe-pressley' ), page.title ) }
								onClick={ () =>
									save(
										{ locked_posts: settings.locked_posts.filter( ( id ) => id !== page.id ) },
										'locked'
									)
								}
							>
								<span aria-hidden="true">×</span>
							</button>
						</li>
					) ) }
					{ ! adding && (
						<li>
							<button type="button" className="pressley-pill pressley-pill--add" onClick={ () => setAdding( true ) }>
								{ __( 'Add a page', 'benexe-pressley' ) }
							</button>
						</li>
					) }
				</ul>
				{ adding && (
					<div className="pressley-locked__picker">
						<ComboboxControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							label={ __( 'Page to lock', 'benexe-pressley' ) }
							value={ null }
							options={ options }
							onFilterValueChange={ setSearch }
							onChange={ ( value ) => {
								if ( value ) {
									save( { locked_posts: [ ...settings.locked_posts, Number( value ) ] }, 'locked' );
									setAdding( false );
									setSearch( '' );
								}
							} }
						/>
						<Plain onClick={ () => setAdding( false ) }>{ __( 'Cancel', 'benexe-pressley' ) }</Plain>
					</div>
				) }
			</div>
		</Card>
	);
}
