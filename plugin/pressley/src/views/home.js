/**
 * Home: is the assistant connected, what is it allowed to do, what has it done.
 */
import { __, _n, sprintf } from '@wordpress/i18n';

import PermissionsCard from '../components/permissions-card';
import RevokeCard from '../components/revoke-card';
import { PageHeader, Primary } from '../components/ui';
import { assistantName, timeAgo, urls } from '../utils';

/** One of the four figures at the top. */
function Stat( { label, value, detail, dot } ) {
	return (
		<div className="pressley-stat">
			<span className="pressley-muted">{ label }</span>
			<span className="pressley-stat__value">
				{ dot && <span className={ `pressley-dot pressley-dot--${ dot }` } aria-hidden="true" /> }
				{ value }
			</span>
			<span className="pressley-muted">{ detail }</span>
		</div>
	);
}

export default function Home( { status, setStatus } ) {
	const { connection, site, stats } = status;
	const active = connection.status === 'active';
	const revoked = connection.status === 'revoked';

	let title = __( 'Connect your AI assistant', 'nexe-pressley' );
	let lead = __(
		'Three steps and your assistant can update this site for you. Every change is logged and can be undone.',
		'nexe-pressley'
	);
	if ( active ) {
		title = __( 'All in order', 'nexe-pressley' );
		lead = __( 'The assistant is connected and works within the limits you set here.', 'nexe-pressley' );
	} else if ( revoked ) {
		title = __( 'Access revoked', 'nexe-pressley' );
		lead = __( 'The assistant cannot see this site. You can connect it again whenever you like.', 'nexe-pressley' );
	}

	let connectionValue = __( 'Not connected', 'nexe-pressley' );
	let connectionDetail = __( 'No assistant has access', 'nexe-pressley' );
	if ( active ) {
		connectionValue = __( 'Active', 'nexe-pressley' );
		connectionDetail = sprintf(
			/* translators: 1: assistant name, e.g. "Claude". 2: relative time, e.g. "3 days ago". */
			__( '%1$s, connected %2$s', 'nexe-pressley' ),
			assistantName( connection.assistant ),
			timeAgo( connection.created )
		);
	} else if ( revoked ) {
		connectionValue = __( 'Revoked', 'nexe-pressley' );
	}

	const light = connection.mode === 'light';
	const total = stats.applied + stats.undone;
	const waiting = stats.pending || 0;
	let monthDetail = total
		? sprintf(
				/* translators: 1: number of undone changes. 2: relative time of the last change, e.g. "12 minutes ago". */
				_n( '%1$d undone · last change %2$s', '%1$d undone · last change %2$s', stats.undone, 'nexe-pressley' ),
				stats.undone,
				timeAgo( stats.last )
		  )
		: __( 'Nothing yet', 'nexe-pressley' );
	if ( waiting > 0 ) {
		const waitingText = sprintf(
			/* translators: %d: number of changes waiting for the owner's approval. */
			_n( '%d waiting for your approval', '%d waiting for your approval', waiting, 'nexe-pressley' ),
			waiting
		);
		monthDetail = total ? `${ waitingText } · ${ monthDetail }` : waitingText;
	}

	return (
		<>
			<PageHeader
				title={ title }
				lead={ lead }
				action={
					active ? (
						<Primary href={ urls.changes }>{ __( 'See the change log', 'nexe-pressley' ) }</Primary>
					) : (
						<Primary href={ urls.connect }>{ __( 'Connect an assistant', 'nexe-pressley' ) }</Primary>
					)
				}
			/>

			<div className="pressley-stats">
				<Stat
					label={ __( 'Connection', 'nexe-pressley' ) }
					value={ connectionValue }
					detail={ connectionDetail }
					dot={ active ? 'on' : 'off' }
				/>
				<Stat
					label={ __( 'Mode', 'nexe-pressley' ) }
					value={ light ? __( 'Light', 'nexe-pressley' ) : __( 'Full', 'nexe-pressley' ) }
					detail={
						light
							? __( 'Content, media and menus only', 'nexe-pressley' )
							: __( 'All tools available', 'nexe-pressley' )
					}
				/>
				<Stat
					label={ __( 'Builder detected', 'nexe-pressley' ) }
					value={ site.builder_label }
					detail={ site.woocommerce ? __( 'with WooCommerce', 'nexe-pressley' ) : site.name }
				/>
				<Stat
					label={ __( 'This month', 'nexe-pressley' ) }
					value={ sprintf(
						/* translators: %d: number of changes. */
						_n( '%d change', '%d changes', total, 'nexe-pressley' ),
						total
					) }
					detail={
						waiting > 0 ? (
							<a className="pressley-stat__waiting" href={ urls.changes }>
								{ monthDetail }
							</a>
						) : (
							monthDetail
						)
					}
				/>
			</div>

			<PermissionsCard status={ status } setStatus={ setStatus } />

			{ active && <RevokeCard status={ status } setStatus={ setStatus } /> }
		</>
	);
}
