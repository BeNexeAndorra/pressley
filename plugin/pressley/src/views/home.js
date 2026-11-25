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

	let title = __( 'Connect your AI assistant', 'pressley' );
	let lead = __(
		'Three steps and your assistant can update this site for you. Every change is logged and can be undone.',
		'pressley'
	);
	if ( active ) {
		title = __( 'All in order', 'pressley' );
		lead = __( 'The assistant is connected and works within the limits you set here.', 'pressley' );
	} else if ( revoked ) {
		title = __( 'Access revoked', 'pressley' );
		lead = __( 'The assistant cannot see this site. You can connect it again whenever you like.', 'pressley' );
	}

	let connectionValue = __( 'Not connected', 'pressley' );
	let connectionDetail = __( 'No assistant has access', 'pressley' );
	if ( active ) {
		connectionValue = __( 'Active', 'pressley' );
		connectionDetail = sprintf(
			/* translators: 1: assistant name, e.g. "Claude". 2: relative time, e.g. "3 days ago". */
			__( '%1$s, connected %2$s', 'pressley' ),
			assistantName( connection.assistant ),
			timeAgo( connection.created )
		);
	} else if ( revoked ) {
		connectionValue = __( 'Revoked', 'pressley' );
	}

	const light = connection.mode === 'light';
	const total = stats.applied + stats.undone;
	const monthDetail = total
		? sprintf(
				/* translators: 1: number of undone changes. 2: relative time of the last change. */
				__( '%1$d undone · last %2$s', 'pressley' ),
				stats.undone,
				timeAgo( stats.last )
		  )
		: __( 'Nothing yet', 'pressley' );

	return (
		<>
			<PageHeader
				title={ title }
				lead={ lead }
				action={
					active ? (
						<Primary href={ urls.changes }>{ __( 'See the change log', 'pressley' ) }</Primary>
					) : (
						<Primary href={ urls.connect }>{ __( 'Connect an assistant', 'pressley' ) }</Primary>
					)
				}
			/>

			<div className="pressley-stats">
				<Stat
					label={ __( 'Connection', 'pressley' ) }
					value={ connectionValue }
					detail={ connectionDetail }
					dot={ active ? 'on' : 'off' }
				/>
				<Stat
					label={ __( 'Mode', 'pressley' ) }
					value={ light ? __( 'Light', 'pressley' ) : __( 'Full', 'pressley' ) }
					detail={
						light
							? __( 'Content, media and menus only', 'pressley' )
							: __( 'All tools available', 'pressley' )
					}
				/>
				<Stat
					label={ __( 'Builder detected', 'pressley' ) }
					value={ site.builder_label }
					detail={ site.woocommerce ? __( 'and WooCommerce', 'pressley' ) : site.name }
				/>
				<Stat
					label={ __( 'This month', 'pressley' ) }
					value={ sprintf(
						/* translators: %d: number of changes. */
						_n( '%d change', '%d changes', total, 'pressley' ),
						total
					) }
					detail={ monthDetail }
				/>
			</div>

			<PermissionsCard status={ status } setStatus={ setStatus } />

			{ active && <RevokeCard setStatus={ setStatus } /> }
		</>
	);
}
