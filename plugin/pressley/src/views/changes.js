/**
 * Change log: everything the assistant changed, with the version before, and
 * a button to take any of it back.
 */
import { Notice, Spinner } from '@wordpress/components';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import { Chip, Danger, PageHeader, Plain, Secondary } from '../components/ui';
import { friendlyDate, originLabel, urls } from '../utils';

const periods = () => [
	{ id: 'all', label: __( 'All', 'pressley' ) },
	{ id: 'today', label: __( 'Today', 'pressley' ) },
	{ id: 'week', label: __( 'This week', 'pressley' ) },
];

/** "Menu · Claude Desktop · Anna". */
const byline = ( change ) =>
	[ change.object_title, originLabel( change ), change.requested_by ].filter( Boolean ).join( ' · ' );

function StatusChip( { status } ) {
	return status === 'undone' ? (
		<Chip tone="neutral">{ __( 'Undone', 'pressley' ) }</Chip>
	) : (
		<Chip tone="success">{ __( 'Applied', 'pressley' ) }</Chip>
	);
}

/** Right-hand panel: one change in detail, with Undo / Apply again. */
function Detail( { id, onChanged } ) {
	const [ change, setChange ] = useState( null );
	const [ confirming, setConfirming ] = useState( false );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );

	useEffect( () => {
		let cancelled = false;
		setChange( null );
		setConfirming( false );
		setError( '' );
		api.change( id )
			.then( ( result ) => ! cancelled && setChange( result ) )
			.catch( ( reason ) => ! cancelled && setError( errorMessage( reason, __( 'This change could not be loaded.', 'pressley' ) ) ) );
		return () => {
			cancelled = true;
		};
	}, [ id ] );

	const act = ( action ) => {
		setBusy( true );
		setError( '' );
		api[ action ]( id )
			.then( ( result ) => {
				setChange( result );
				setConfirming( false );
				onChanged( result, action );
			} )
			.catch( ( reason ) => setError( errorMessage( reason, __( 'That did not work. Try again.', 'pressley' ) ) ) )
			.finally( () => setBusy( false ) );
	};

	if ( ! change ) {
		return (
			<aside className="pressley-card pressley-detail" aria-label={ __( 'Change details', 'pressley' ) }>
				{ error ? <Notice status="error" isDismissible={ false }>{ error }</Notice> : <Spinner /> }
			</aside>
		);
	}

	const undone = change.status === 'undone';
	const undo = change.undo || { possible: false, reason: '', exact: true, later: 0 };

	return (
		<aside className="pressley-card pressley-detail" aria-label={ __( 'Change details', 'pressley' ) }>
			<div>
				<span className="pressley-muted">
					{ [ friendlyDate( change.created ), originLabel( change ) ].join( ' · ' ) }
				</span>
				<h3 className="pressley-card__title">{ change.summary }</h3>
			</div>

			{ ( change.before || change.after ) && (
				<div className="pressley-diff">
					<div className="pressley-diff__side">
						<span className="pressley-diff__label">{ __( 'Before', 'pressley' ) }</span>
						<span>{ change.before || '—' }</span>
					</div>
					<div className="pressley-diff__side is-after">
						<span className="pressley-diff__label">{ __( 'After', 'pressley' ) }</span>
						<span>{ change.after || '—' }</span>
					</div>
				</div>
			) }

			<dl className="pressley-facts">
				{ change.object_title && (
					<>
						<dt>{ __( 'Where', 'pressley' ) }</dt>
						<dd>{ change.object_title }</dd>
					</>
				) }
				{ change.requested_by && (
					<>
						<dt>{ __( 'Asked by', 'pressley' ) }</dt>
						<dd>{ change.requested_by }</dd>
					</>
				) }
				<dt>{ __( 'Copy', 'pressley' ) }</dt>
				<dd>
					{ change.undoable
						? sprintf(
								/* translators: %d: number of days. */
								_n( 'Kept for %d day', 'Kept for %d days', change.retention_days, 'pressley' ),
								change.retention_days
						  )
						: __( 'Not needed for this kind of change', 'pressley' ) }
				</dd>
			</dl>

			{ error && (
				<Notice status="error" isDismissible onRemove={ () => setError( '' ) }>
					{ error }
				</Notice>
			) }

			{ ! undone && undo.possible && ! confirming && (
				<div className="pressley-actions">
					<Danger onClick={ () => setConfirming( true ) }>{ __( 'Undo this change', 'pressley' ) }</Danger>
					{ change.view_url && (
						<Secondary href={ change.view_url } target="_blank" rel="noreferrer">
							{ __( 'View the page', 'pressley' ) }
						</Secondary>
					) }
				</div>
			) }

			{ ! undone && undo.possible && confirming && (
				<div className="pressley-confirm" role="alertdialog" aria-label={ __( 'Confirm undo', 'pressley' ) }>
					<span>
						{ undo.exact
							? __( 'The version from before this change will be restored. Later changes are not touched.', 'pressley' )
							: sprintf(
									/* translators: %d: number of later changes. */
									_n(
										'The version from before this change will be restored. %d later change to the same place will be undone too.',
										'The version from before this change will be restored. %d later changes to the same place will be undone too.',
										undo.later,
										'pressley'
									),
									undo.later
							  ) }
					</span>
					<div className="pressley-actions">
						<Danger className="is-solid" isBusy={ busy } disabled={ busy } onClick={ () => act( 'undo' ) }>
							{ __( 'Yes, undo it', 'pressley' ) }
						</Danger>
						<Secondary disabled={ busy } onClick={ () => setConfirming( false ) }>
							{ __( 'Cancel', 'pressley' ) }
						</Secondary>
					</div>
				</div>
			) }

			{ ! undone && ! undo.possible && undo.reason && <p className="pressley-muted">{ undo.reason }</p> }

			{ undone && (
				<>
					<p className="pressley-muted">
						{ __( 'This change is undone. The site shows the earlier version.', 'pressley' ) }
					</p>
					<div className="pressley-actions">
						<Secondary isBusy={ busy } disabled={ busy } onClick={ () => act( 'redo' ) }>
							{ __( 'Apply it again', 'pressley' ) }
						</Secondary>
					</div>
				</>
			) }
		</aside>
	);
}

export default function Changes() {
	const [ period, setPeriod ] = useState( 'all' );
	const [ search, setSearch ] = useState( '' );
	const [ query, setQuery ] = useState( '' );
	const [ items, setItems ] = useState( null );
	const [ total, setTotal ] = useState( 0 );
	const [ page, setPage ] = useState( 1 );
	const [ selected, setSelected ] = useState( null );
	const [ toast, setToast ] = useState( null );
	const [ error, setError ] = useState( '' );
	const request = useRef( 0 );

	// Wait for a pause in typing before searching.
	useEffect( () => {
		const timer = setTimeout( () => setQuery( search.trim() ), 300 );
		return () => clearTimeout( timer );
	}, [ search ] );

	const load = useCallback(
		( nextPage ) => {
			const current = ++request.current;
			api.changes( { period, search: query, page: nextPage } )
				.then( ( result ) => {
					if ( current !== request.current ) {
						return;
					}
					setTotal( result.total );
					setPage( nextPage );
					setItems( ( previous ) => ( nextPage === 1 ? result.items : [ ...( previous || [] ), ...result.items ] ) );
					if ( nextPage === 1 ) {
						setSelected( ( id ) => ( result.items.some( ( item ) => item.id === id ) ? id : result.items[ 0 ]?.id ?? null ) );
					}
				} )
				.catch( ( reason ) => setError( errorMessage( reason, __( 'The change log could not be loaded.', 'pressley' ) ) ) );
		},
		[ period, query ]
	);

	useEffect( () => {
		setItems( null );
		load( 1 );
	}, [ load ] );

	const onChanged = ( change, action ) => {
		setItems( ( previous ) => ( previous || [] ).map( ( item ) => ( item.id === change.id ? { ...item, status: change.status } : item ) ) );
		setToast( action === 'undo' ? change.id : null );
	};

	const redoFromToast = () => {
		const id = toast;
		setToast( null );
		api.redo( id )
			.then( ( change ) => {
				setItems( ( previous ) => ( previous || [] ).map( ( item ) => ( item.id === change.id ? { ...item, status: change.status } : item ) ) );
				// Reload the open panel so it shows the new state.
				setSelected( null );
				setTimeout( () => setSelected( id ), 0 );
			} )
			.catch( ( reason ) => setError( errorMessage( reason, __( 'That did not work. Try again.', 'pressley' ) ) ) );
	};

	return (
		<>
			<PageHeader
				title={ __( 'Change log', 'pressley' ) }
				lead={ __( 'Everything the assistant has changed, with a copy of each earlier version.', 'pressley' ) }
				action={
					<div className="pressley-filters">
						<div className="pressley-segment" role="group" aria-label={ __( 'Period', 'pressley' ) }>
							{ periods().map( ( item ) => (
								<button
									key={ item.id }
									type="button"
									className={ period === item.id ? 'is-selected' : '' }
									aria-pressed={ period === item.id }
									onClick={ () => setPeriod( item.id ) }
								>
									{ item.label }
								</button>
							) ) }
						</div>
						<label htmlFor="pressley-search" className="screen-reader-text">
							{ __( 'Search the change log', 'pressley' ) }
						</label>
						<input
							id="pressley-search"
							type="search"
							className="pressley-search"
							placeholder={ __( 'Search a change or a page', 'pressley' ) }
							value={ search }
							onChange={ ( event ) => setSearch( event.target.value ) }
						/>
					</div>
				}
			/>

			{ error && (
				<Notice status="error" isDismissible onRemove={ () => setError( '' ) }>
					{ error }
				</Notice>
			) }

			{ toast && (
				<div className="pressley-toast" role="status">
					<span>
						<strong>{ __( 'Change undone.', 'pressley' ) }</strong>{ ' ' }
						{ __( 'The site shows the earlier version again.', 'pressley' ) }
					</span>
					<Plain onClick={ redoFromToast }>{ __( 'Apply it again', 'pressley' ) }</Plain>
				</div>
			) }

			{ items === null && (
				<div className="pressley__loading" role="status">
					<Spinner />
					<span>{ __( 'Loading…', 'pressley' ) }</span>
				</div>
			) }

			{ items && items.length === 0 && (
				<div className="pressley-card pressley-empty">
					<h3 className="pressley-card__title">
						{ query || period !== 'all' ? __( 'Nothing matches', 'pressley' ) : __( 'No changes yet', 'pressley' ) }
					</h3>
					<p className="pressley-muted">
						{ query || period !== 'all'
							? __( 'Try another period or a different word.', 'pressley' )
							: __( 'When your assistant changes something on the site, it will appear here with the version from before.', 'pressley' ) }
					</p>
					{ ! query && period === 'all' && (
						<div className="pressley-actions">
							<Secondary href={ urls.connect }>{ __( 'Connect an assistant', 'pressley' ) }</Secondary>
						</div>
					) }
				</div>
			) }

			{ items && items.length > 0 && (
				<div className="pressley-log">
					<section className="pressley-card pressley-log__list" aria-label={ __( 'Changes', 'pressley' ) }>
						{ items.map( ( change ) => (
							<button
								key={ change.id }
								type="button"
								className={ `pressley-row${ selected === change.id ? ' is-selected' : '' }` }
								aria-pressed={ selected === change.id }
								onClick={ () => setSelected( change.id ) }
							>
								<span className="pressley-row__main">
									<span className="pressley-strong">{ change.summary }</span>
									<span className="pressley-muted">{ byline( change ) }</span>
								</span>
								<span className="pressley-row__side">
									<span className="pressley-muted">{ friendlyDate( change.created ) }</span>
									<StatusChip status={ change.status } />
								</span>
							</button>
						) ) }
						{ items.length < total && (
							<div className="pressley-log__more">
								<Plain onClick={ () => load( page + 1 ) }>{ __( 'Show older changes', 'pressley' ) }</Plain>
							</div>
						) }
					</section>
					{ selected && <Detail key={ selected } id={ selected } onChanged={ onChanged } /> }
				</div>
			) }
		</>
	);
}
