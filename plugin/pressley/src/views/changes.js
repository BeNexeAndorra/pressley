/**
 * Change log: everything the assistant changed, with the version before, and
 * a button to take any of it back. When the owner reviews changes first, the
 * assistant's proposals wait here to be approved or rejected.
 */
import { Notice, Spinner } from '@wordpress/components';
import { useCallback, useEffect, useRef, useState } from '@wordpress/element';
import { __, _n, sprintf, _x } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import { Chip, Danger, PageHeader, Plain, Primary, Secondary } from '../components/ui';
import { friendlyDate, originLabel, statusInfo, toastMessage, urls } from '../utils';

const periods = () => [
	{ id: 'all', label: __( 'All', 'pressley' ) },
	{ id: 'today', label: __( 'Today', 'pressley' ) },
	{ id: 'week', label: __( 'This week', 'pressley' ) },
];

/** "Menu · Claude Desktop · Anna". */
const byline = ( change ) =>
	[ change.object_title, originLabel( change ), change.requested_by ].filter( Boolean ).join( ' · ' );

function StatusChip( { status } ) {
	const { label, tone } = statusInfo( status );
	return <Chip tone={ tone }>{ label }</Chip>;
}

/** One changed field: the whole value, or the places where a long one differs. */
function ReviewField( { field } ) {
	const hunks = field.hunks || [ { before: field.before, after: field.after } ];
	return (
		<li className="pressley-review__field">
			<span className="pressley-review__label">{ field.label }</span>
			{ hunks.map( ( hunk, index ) => (
				<div className="pressley-review__hunk" key={ index }>
					<div className="pressley-review__side">
						<span className="pressley-diff__label">{ __( 'Now', 'pressley' ) }</span>
						<code>{ hunk.before || '—' }</code>
					</div>
					<div className="pressley-review__side is-after">
						<span className="pressley-diff__label">{ __( 'Proposed', 'pressley' ) }</span>
						<code>{ hunk.after || '—' }</code>
					</div>
				</div>
			) ) }
			{ field.more > 0 && (
				<span className="pressley-muted">
					{ sprintf(
						/* translators: %d: number of other places that change. */
						_n( 'And %d more place in this field.', 'And %d more places in this field.', field.more, 'pressley' ),
						field.more
					) }
				</span>
			) }
		</li>
	);
}

/**
 * Everything approving would put live: every field, link and setting that
 * differs, markup included. The summary is written by the assistant and the
 * excerpt shows only visible text, so this is what the owner checks.
 */
function Review( { review } ) {
	if ( ! review || ( ! review.items.length && ! review.links_added.length ) ) {
		return null;
	}
	return (
		<section className="pressley-review" aria-label={ __( 'What approving changes', 'pressley' ) }>
			<h4 className="pressley-review__title">{ __( 'What approving changes', 'pressley' ) }</h4>
			{ review.text_unchanged && (
				<Notice status="warning" isDismissible={ false }>
					{ __(
						'The visible text stays the same: only the markup, links or settings change. Check them below before you approve.',
						'pressley'
					) }
				</Notice>
			) }
			{ review.links_added.length > 0 && (
				<div className="pressley-review__links is-added">
					<span className="pressley-review__label">{ __( 'New or changed links', 'pressley' ) }</span>
					<ul>
						{ review.links_added.map( ( url ) => (
							<li key={ url }>
								<code>{ url }</code>
							</li>
						) ) }
					</ul>
				</div>
			) }
			{ review.links_removed.length > 0 && (
				<div className="pressley-review__links">
					<span className="pressley-review__label">{ __( 'Links that disappear', 'pressley' ) }</span>
					<ul>
						{ review.links_removed.map( ( url ) => (
							<li key={ url }>
								<code>{ url }</code>
							</li>
						) ) }
					</ul>
				</div>
			) }
			{ review.items.map( ( item, index ) => (
				<div className="pressley-review__item" key={ index }>
					<span className="pressley-strong">
						{ item.title }
						{ item.created && (
							<>
								{ ' ' }
								<Chip tone="gold">{ __( 'New', 'pressley' ) }</Chip>
							</>
						) }
					</span>
					{ item.fields.length > 0 && (
						<ul className="pressley-review__fields">
							{ item.fields.map( ( field, position ) => (
								<ReviewField key={ position } field={ field } />
							) ) }
						</ul>
					) }
				</div>
			) ) }
		</section>
	);
}

/** Approve and publish / Reject, for a change waiting for approval. */
function Approval( { change, busy, act } ) {
	const [ confirming, setConfirming ] = useState( false );
	const approve = change.approve || { possible: false, reason: '', expires: '' };

	return (
		<div className="pressley-approval">
			<p className="pressley-approval__lead">
				{ __( 'Waiting for your approval. The site still shows the version from before.', 'pressley' ) }
			</p>
			{ ! approve.possible && approve.reason && (
				<Notice status="warning" isDismissible={ false }>
					{ approve.reason }
				</Notice>
			) }

			{ ! confirming && (
				<div className="pressley-actions">
					<Primary isBusy={ busy } disabled={ busy || ! approve.possible } onClick={ () => act( 'approve' ) }>
						{ __( 'Approve and publish', 'pressley' ) }
					</Primary>
					<Danger disabled={ busy } onClick={ () => setConfirming( true ) }>
						{ __( 'Reject', 'pressley' ) }
					</Danger>
					{ change.view_url && (
						<Secondary href={ change.view_url } target="_blank" rel="noreferrer">
							{ __( 'View the live page', 'pressley' ) }
						</Secondary>
					) }
				</div>
			) }

			{ confirming && (
				<div className="pressley-confirm" role="alertdialog" aria-label={ __( 'Confirm rejection', 'pressley' ) }>
					<span>
						{ __(
							'Reject this change? It will never go live, and anything it created (a draft page, a menu item) is removed, unless you have edited it since.',
							'pressley'
						) }
					</span>
					<div className="pressley-actions">
						<Danger
							className="is-solid"
							isBusy={ busy }
							disabled={ busy }
							onClick={ () => act( 'reject' ).then( () => setConfirming( false ) ) }
						>
							{ __( 'Yes, reject it', 'pressley' ) }
						</Danger>
						<Secondary disabled={ busy } onClick={ () => setConfirming( false ) }>
							{ __( 'Cancel', 'pressley' ) }
						</Secondary>
					</div>
				</div>
			) }
		</div>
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
		return api[ action ]( id )
			.then( ( result ) => {
				setChange( result );
				setConfirming( false );
				onChanged( result, action );
			} )
			.catch( ( reason ) => {
				setError( errorMessage( reason, __( 'That did not work. Try again.', 'pressley' ) ) );
				// Show why, as things stand now (a page may have been locked meanwhile).
				api.change( id ).then( setChange ).catch( () => {} );
			} )
			.finally( () => setBusy( false ) );
	};

	if ( ! change ) {
		return (
			<aside className="pressley-card pressley-detail" aria-label={ __( 'Change details', 'pressley' ) }>
				{ error ? <Notice status="error" isDismissible={ false }>{ error }</Notice> : <Spinner /> }
			</aside>
		);
	}

	const pending = change.status === 'pending';
	const closed = change.status === 'rejected' || change.status === 'expired';
	const undone = change.status === 'undone';
	const applied = change.status === 'applied';
	const undo = change.undo || { possible: false, reason: '', exact: true, later: 0 };

	let copy = __( 'Not needed for this kind of change', 'pressley' );
	if ( pending ) {
		copy = change.approve?.expires
			? sprintf(
					/* translators: %s: date, e.g. "3 December, 10:42". */
					__( 'The proposal is kept until %s', 'pressley' ),
					friendlyDate( change.approve.expires )
			  )
			: __( 'The proposal is kept until you decide', 'pressley' );
	} else if ( closed ) {
		copy = __( 'Not kept: this change never went live', 'pressley' );
	} else if ( change.undoable ) {
		copy = sprintf(
			/* translators: %d: number of days. */
			_n( 'Kept for %d day', 'Kept for %d days', change.retention_days, 'pressley' ),
			change.retention_days
		);
	}

	return (
		<aside className="pressley-card pressley-detail" aria-label={ __( 'Change details', 'pressley' ) }>
			<div>
				<span className="pressley-muted">
					{ [ friendlyDate( change.created ), originLabel( change ) ].join( ' · ' ) }
				</span>
				<h3 className="pressley-card__title">{ change.summary }</h3>
				{ pending && (
					<span className="pressley-muted">
						{ __( 'Title written by the assistant. Check what really changes below.', 'pressley' ) }
					</span>
				) }
				{ ( pending || closed ) && (
					<div className="pressley-detail__status">
						<StatusChip status={ change.status } />
					</div>
				) }
			</div>

			{ ( change.before || change.after ) && (
				<div className="pressley-diff">
					<div className="pressley-diff__side">
						<span className="pressley-diff__label">{ __( 'Before', 'pressley' ) }</span>
						<span>{ change.before || '—' }</span>
					</div>
					<div className="pressley-diff__side is-after">
						<span className="pressley-diff__label">
							{ pending || closed ? __( 'Proposed', 'pressley' ) : __( 'After', 'pressley' ) }
						</span>
						<span>{ change.after || '—' }</span>
					</div>
				</div>
			) }

			{ pending && <Review review={ change.review } /> }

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
				{ change.approval?.state === 'unreviewed' && (
					<>
						<dt>{ __( 'Review', 'pressley' ) }</dt>
						<dd>{ __( 'Went live without review: this kind of change cannot be held back.', 'pressley' ) }</dd>
					</>
				) }
				{ change.approval?.kept > 0 && (
					<>
						<dt>{ __( 'Kept', 'pressley' ) }</dt>
						<dd>
							{ __( 'What this proposal created was kept, because it was edited or used after it was proposed.', 'pressley' ) }
						</dd>
					</>
				) }
				{ change.approval?.decided && change.approval.state !== 'pending' && (
					<>
						<dt>
							{ change.approval.state === 'approved' ? __( 'Approved', 'pressley' ) : __( 'Decided', 'pressley' ) }
						</dt>
						<dd>{ [ friendlyDate( change.approval.decided ), change.approval.decided_by ].filter( Boolean ).join( ' · ' ) }</dd>
					</>
				) }
				<dt>{ _x( 'Copy', 'noun: the saved earlier version', 'pressley' ) }</dt>
				<dd>{ copy }</dd>
			</dl>

			{ error && (
				<Notice status="error" isDismissible onRemove={ () => setError( '' ) }>
					{ error }
				</Notice>
			) }

			{ pending && <Approval change={ change } busy={ busy } act={ act } /> }

			{ closed && (
				<p className="pressley-muted">
					{ change.status === 'rejected'
						? __( 'This change was rejected. The site keeps the version from before.', 'pressley' )
						: __( 'Nobody approved this change in time, so it expired. The site keeps the version from before.', 'pressley' ) }
				</p>
			) }

			{ applied && undo.possible && ! confirming && (
				<div className="pressley-actions">
					<Danger onClick={ () => setConfirming( true ) }>{ __( 'Undo this change', 'pressley' ) }</Danger>
					{ change.view_url && (
						<Secondary href={ change.view_url } target="_blank" rel="noreferrer">
							{ __( 'View the page', 'pressley' ) }
						</Secondary>
					) }
				</div>
			) }

			{ applied && undo.possible && confirming && (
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

			{ applied && ! undo.possible && undo.reason && <p className="pressley-muted">{ undo.reason }</p> }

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

/** Message shown above the list after an action. */
function Toast( { toast, onRedo } ) {
	const message = toastMessage( toast.action );
	if ( ! message ) {
		return null;
	}
	return (
		<div className="pressley-toast" role="status">
			<span>
				<strong>{ message.title }</strong> { message.text }
			</span>
			{ toast.action === 'undo' && <Plain onClick={ onRedo }>{ __( 'Apply it again', 'pressley' ) }</Plain> }
		</div>
	);
}

export default function Changes( { reload } ) {
	const [ period, setPeriod ] = useState( 'all' );
	const [ waiting, setWaiting ] = useState( false );
	const [ search, setSearch ] = useState( '' );
	const [ query, setQuery ] = useState( '' );
	const [ items, setItems ] = useState( null );
	const [ total, setTotal ] = useState( 0 );
	const [ pendingCount, setPendingCount ] = useState( 0 );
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
			const args = { period, search: query, page: nextPage };
			if ( waiting ) {
				args.status = 'pending';
			}
			api.changes( args )
				.then( ( result ) => {
					if ( current !== request.current ) {
						return;
					}
					setTotal( result.total );
					setPendingCount( result.pending || 0 );
					setPage( nextPage );
					setItems( ( previous ) => ( nextPage === 1 ? result.items : [ ...( previous || [] ), ...result.items ] ) );
					if ( nextPage === 1 ) {
						setSelected( ( id ) => ( result.items.some( ( item ) => item.id === id ) ? id : result.items[ 0 ]?.id ?? null ) );
					}
				} )
				.catch( ( reason ) => setError( errorMessage( reason, __( 'The change log could not be loaded.', 'pressley' ) ) ) );
		},
		[ period, query, waiting ]
	);

	useEffect( () => {
		setItems( null );
		load( 1 );
	}, [ load ] );

	const updateItem = ( change ) =>
		setItems( ( previous ) => ( previous || [] ).map( ( item ) => ( item.id === change.id ? { ...item, status: change.status } : item ) ) );

	const onChanged = ( change, action ) => {
		updateItem( change );
		setToast( { action, id: change.id } );
		if ( action === 'approve' || action === 'reject' ) {
			setPendingCount( ( count ) => Math.max( 0, count - 1 ) );
			if ( reload ) {
				reload();
			}
		}
	};

	const redoFromToast = () => {
		const id = toast.id;
		setToast( null );
		api.redo( id )
			.then( ( change ) => {
				updateItem( change );
				// Reload the open panel so it shows the new state.
				setSelected( null );
				setTimeout( () => setSelected( id ), 0 );
			} )
			.catch( ( reason ) => setError( errorMessage( reason, __( 'That did not work. Try again.', 'pressley' ) ) ) );
	};

	const filtered = query || period !== 'all' || waiting;
	const empty = {
		title: __( 'No changes yet', 'pressley' ),
		hint: __( 'When your assistant changes something on the site, it will appear here with the version from before.', 'pressley' ),
	};
	if ( waiting && ! query && period === 'all' ) {
		empty.title = __( 'Nothing is waiting for approval', 'pressley' );
		empty.hint = __( 'Changes the assistant proposes wait here until you approve or reject them.', 'pressley' );
	} else if ( filtered ) {
		empty.title = __( 'Nothing matches', 'pressley' );
		empty.hint = __( 'Try another period or a different word.', 'pressley' );
	}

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
						{ ( pendingCount > 0 || waiting ) && (
							<button
								type="button"
								className={ `pressley-waiting-filter${ waiting ? ' is-selected' : '' }` }
								aria-pressed={ waiting }
								onClick={ () => setWaiting( ! waiting ) }
							>
								{ sprintf(
									/* translators: %d: number of changes waiting for approval. */
									_n( '%d waiting for approval', '%d waiting for approval', pendingCount, 'pressley' ),
									pendingCount
								) }
							</button>
						) }
						<label htmlFor="pressley-search" className="screen-reader-text">
							{ __( 'Search the change log', 'pressley' ) }
						</label>
						<input
							id="pressley-search"
							type="search"
							className="pressley-search"
							placeholder={ __( 'Search for a change or a page', 'pressley' ) }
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

			{ toast && <Toast toast={ toast } onRedo={ redoFromToast } /> }

			{ items === null && (
				<div className="pressley__loading" role="status">
					<Spinner />
					<span>{ __( 'Loading…', 'pressley' ) }</span>
				</div>
			) }

			{ items && items.length === 0 && (
				<div className="pressley-card pressley-empty">
					<h3 className="pressley-card__title">{ empty.title }</h3>
					<p className="pressley-muted">{ empty.hint }</p>
					{ ! filtered && (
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
								className={ `pressley-row${ selected === change.id ? ' is-selected' : '' }${ change.status === 'pending' ? ' is-pending' : '' }` }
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
