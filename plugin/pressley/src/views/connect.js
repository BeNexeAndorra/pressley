/**
 * Connection wizard: choose the assistant, generate the access, connect.
 *
 * The access key exists in this component's memory only, for as long as the
 * page stays open. It is never stored in the browser and the server cannot
 * show it again.
 */
import { Notice } from '@wordpress/components';
import { createInterpolateElement, useEffect, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import { Card, CopyField, PageHeader, Plain, Primary, Secondary } from '../components/ui';
import { assistantName, assistants, listOf, urls } from '../utils';

/** A large selectable tile. */
function Choice( { selected, onSelect, name, hint } ) {
	return (
		<button
			type="button"
			className={ `pressley-choice${ selected ? ' is-selected' : '' }` }
			aria-pressed={ selected }
			onClick={ onSelect }
		>
			<span className="pressley-choice__name">{ name }</span>
			<span className="pressley-muted">{ hint }</span>
		</button>
	);
}

/** "1 Choose the assistant · 2 Connect", or with "Create an access key" in between. */
function Steps( { current, withKey } ) {
	const labels = withKey
		? [ __( 'Choose the assistant', 'benexe-pressley' ), __( 'Create an access key', 'benexe-pressley' ), __( 'Connect', 'benexe-pressley' ) ]
		: [ __( 'Choose the assistant', 'benexe-pressley' ), __( 'Connect', 'benexe-pressley' ) ];
	return (
		<ol className="pressley-steps">
			{ labels.map( ( label, index ) => {
				const number = index + 1;
				const done = number < current;
				let state = 'is-todo';
				if ( done ) {
					state = 'is-done';
				} else if ( number === current ) {
					state = 'is-current';
				}
				return (
					<li key={ label } className={ `pressley-step ${ state }` } aria-current={ number === current ? 'step' : undefined }>
						<span className="pressley-step__dot" aria-hidden="true">
							{ done ? '✓' : number }
						</span>
						<span className="pressley-step__label">{ label }</span>
					</li>
				);
			} ) }
		</ol>
	);
}

/** Offers a text as a file download without sending it anywhere. */
function download( filename, text ) {
	const url = URL.createObjectURL( new Blob( [ text ], { type: 'application/json' } ) );
	const link = document.createElement( 'a' );
	link.href = url;
	link.download = filename;
	document.body.appendChild( link );
	link.click();
	link.remove();
	URL.revokeObjectURL( url );
}

/** "Test the connection" with its result. */
function ConnectionTest( { busy, test, runTest, name } ) {
	return (
		<div className={ `pressley-test${ test && test.connected ? ' is-ok' : '' }` }>
			<Secondary onClick={ runTest } isBusy={ busy } disabled={ busy }>
				{ __( 'Test the connection', 'benexe-pressley' ) }
			</Secondary>
			<span role="status">
				{ ! test && __( 'Check that the assistant can see the site before you start.', 'benexe-pressley' ) }
				{ test && test.connected && (
					<strong className="pressley-ok">
						{ __( 'Connected. Try asking it: “Change the lunch menu price to 16 €”.', 'benexe-pressley' ) }
					</strong>
				) }
				{ test &&
					! test.connected &&
					sprintf(
						/* translators: %s: assistant name. */
						__(
							'%s has not reached the site yet. Finish the step above, ask it to “detect my site”, then test again.',
							'benexe-pressley'
						),
						name
					) }
			</span>
		</div>
	);
}

/**
 * Checks, from this browser, the two things hosting setups most often break:
 * the discovery address and the sign-in header.
 *
 * @param {{hosted: string, discovery: string}} links Addresses from the status.
 * @return {Promise<string>} '' when all is well or nothing can be concluded, else 'blocked' or 'header'.
 */
async function checkConnector( links ) {
	try {
		const found = await window.fetch( links.discovery, { credentials: 'omit', cache: 'no-store' } );
		const metadata = found.ok ? await found.json().catch( () => null ) : null;
		if ( ! metadata || ! metadata.issuer ) {
			return 'blocked';
		}
		const probe = await window.fetch( links.hosted, {
			method: 'POST',
			credentials: 'omit',
			cache: 'no-store',
			headers: {
				Authorization: 'Bearer prs_at.selfcheck00.' + 'a'.repeat( 24 ),
				'Content-Type': 'application/json',
			},
			body: '{}',
		} );
		if ( probe.status !== 401 ) {
			return 'blocked';
		}
		// The endpoint names the error only when a token reached it.
		return ( probe.headers.get( 'WWW-Authenticate' ) || '' ).includes( 'invalid_token' ) ? '' : 'header';
	} catch ( error ) {
		return '';
	}
}

/** Warning shown when the site's server would stop an app from connecting. */
function ConnectorCheck( { links } ) {
	const [ problem, setProblem ] = useState( '' );
	useEffect( () => {
		let alive = true;
		if ( links.discovery ) {
			checkConnector( links ).then( ( result ) => alive && setProblem( result ) );
		}
		return () => {
			alive = false;
		};
	}, [ links ] );
	if ( ! problem ) {
		return null;
	}
	return (
		<Notice status="warning" isDismissible={ false }>
			{ problem === 'header'
				? __(
						'This site’s server removes the sign-in header (Authorization) before it reaches WordPress, so the assistant will not be able to stay connected. Ask your hosting provider to pass it on.',
						'benexe-pressley'
				  )
				: __(
						'Something on this site (the server or a security plugin) blocks the addresses the assistant needs: /.well-known/ and /wp-json/pressley/. Ask your hosting provider to allow them, or the connection will fail.',
						'benexe-pressley'
				  ) }
		</Notice>
	);
}

/** Assistants that take a connector address (OAuth): no key to paste. */
const CONNECTOR_ASSISTANTS = [ 'claude', 'chatgpt' ];

/**
 * Where to paste the connector address, step by step.
 *
 * @param {string} assistant Assistant ID.
 * @return {string[]} Steps.
 */
function connectorSteps( assistant ) {
	if ( assistant === 'chatgpt' ) {
		return [
			__( 'In ChatGPT, open Settings → Apps and turn on developer mode in the advanced settings.', 'benexe-pressley' ),
			__( 'Create an app, name it Pressley and paste the address.', 'benexe-pressley' ),
			__( 'Connect it. A WordPress window opens: check that it is your site and click Authorize.', 'benexe-pressley' ),
		];
	}
	return [
		__( 'In Claude, open Settings → Connectors.', 'benexe-pressley' ),
		__( 'Choose “Add custom connector”, name it Pressley and paste the address.', 'benexe-pressley' ),
		__( 'Click Connect. A WordPress window opens: check that it is your site and click Authorize.', 'benexe-pressley' ),
	];
}

export default function Connect( { status, setStatus } ) {
	const [ step, setStep ] = useState( 1 );
	const [ assistant, setAssistant ] = useState( status.connection.assistant || 'claude' );
	const [ mode, setMode ] = useState( 'full' );
	const [ access, setAccess ] = useState( null );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const [ test, setTest ] = useState( null );
	const [ withKey, setWithKey ] = useState( false );

	const { site, connection, links, requirements } = status;
	const name = assistantName( assistant );
	const connector = !! links.hosted && CONNECTOR_ASSISTANTS.includes( assistant );
	const keyFlow = withKey || ! connector;
	const lastStep = keyFlow ? 3 : 2;
	const detected = [ site.builder_label, site.woocommerce ? 'WooCommerce' : '' ].filter( Boolean );

	const generate = () => {
		setBusy( true );
		setError( '' );
		api.connect( assistant, mode )
			.then( ( result ) => {
				setAccess( result );
				setStatus( result.status );
				setStep( 3 );
			} )
			.catch( ( reason ) =>
				setError( errorMessage( reason, __( 'The access could not be created. Try again.', 'benexe-pressley' ) ) )
			)
			.finally( () => setBusy( false ) );
	};

	const runTest = () => {
		setBusy( true );
		api.testConnection()
			.then( setTest )
			.catch( () => setTest( { connected: false } ) )
			.finally( () => setBusy( false ) );
	};

	return (
		<>
			<PageHeader
				title={ __( 'Connect your AI assistant', 'benexe-pressley' ) }
				lead={ __(
					'Pressley connects your assistant to the site in a few steps. Every change is logged and can be undone.',
					'benexe-pressley'
				) }
			/>
			<Steps current={ step } withKey={ keyFlow } />

			<Card className="pressley-wizard">
				{ error && (
					<Notice status="error" isDismissible onRemove={ () => setError( '' ) }>
						{ error }
					</Notice>
				) }

				{ step === 1 && (
					<>
						<div className="pressley-card__head">
							<h3 className="pressley-card__title">{ __( 'Which assistant do you use?', 'benexe-pressley' ) }</h3>
							<p className="pressley-muted">
								{ __( 'It works with your own key or with a model on your computer.', 'benexe-pressley' ) }
							</p>
						</div>
						<div className="pressley-choices">
							{ assistants().map( ( item ) => (
								<Choice
									key={ item.id }
									name={ item.name }
									hint={ item.hint }
									selected={ assistant === item.id }
									onSelect={ () => setAssistant( item.id ) }
								/>
							) ) }
						</div>
					</>
				) }

				{ step === 2 && ! keyFlow && (
					<>
						<div className="pressley-card__head">
							<h3 className="pressley-card__title">
								{ sprintf(
									/* translators: %s: assistant name, e.g. "Claude". */
									__( 'Connect it to %s', 'benexe-pressley' ),
									name
								) }
							</h3>
							<p className="pressley-muted">
								{ sprintf(
									/* translators: %s: assistant name, e.g. "Claude". */
									__(
										'Copy this address and add it to %s as a connector. It works on the web, the desktop app and mobile, and there is no code to paste.',
										'benexe-pressley'
									),
									name
								) }
							</p>
						</div>
						<CopyField
							id="pressley-connector"
							label={ __( 'Connector address', 'benexe-pressley' ) }
							value={ links.hosted }
							monospace
						/>
						<ConnectorCheck links={ links } />
						<ol className="pressley-howto">
							{ connectorSteps( assistant ).map( ( text ) => (
								<li key={ text }>{ text }</li>
							) ) }
						</ol>
						<ConnectionTest busy={ busy } test={ test } runTest={ runTest } name={ name } />
						<p className="pressley-muted">
							<Plain onClick={ () => setWithKey( true ) }>
								{ __( 'Use an access key instead (Claude Code, Cursor, local models)', 'benexe-pressley' ) }
							</Plain>
						</p>
					</>
				) }

				{ step === 2 && keyFlow && (
					<>
						<div className="pressley-card__head">
							<h3 className="pressley-card__title">{ __( 'Create an access key', 'benexe-pressley' ) }</h3>
							<p className="pressley-muted">
								{ createInterpolateElement(
									sprintf(
										/* translators: %s: what was detected, e.g. "Elementor and WooCommerce". */
										__( 'We detected <strong>%s</strong> on this site.', 'benexe-pressley' ),
										listOf( detected )
									),
									{ strong: <strong /> }
								) }
							</p>
						</div>
						<div className="pressley-choices pressley-choices--wide">
							<Choice
								name={ __( 'Full (recommended)', 'benexe-pressley' ) }
								hint={ __(
									'Every tool, including the store when you allow it. Uses this plugin, which you already have installed.',
									'benexe-pressley'
								) }
								selected={ mode === 'full' }
								onSelect={ () => setMode( 'full' ) }
							/>
							<Choice
								name={ __( 'Light', 'benexe-pressley' ) }
								hint={ __(
									'Only content, media and menus. It cannot edit the store.',
									'benexe-pressley'
								) }
								selected={ mode === 'light' }
								onSelect={ () => setMode( 'light' ) }
							/>
						</div>
						{ connection.status === 'active' && (
							<Notice status="warning" isDismissible={ false }>
								{ __(
									'An assistant is already connected. A new access key replaces the current one, which stops working at once.',
									'benexe-pressley'
								) }
							</Notice>
						) }
						{ ! requirements.app_passwords && (
							<Notice status="error" isDismissible={ false }>
								{ __(
									'This site cannot create secure access keys because it does not use HTTPS. Ask your hosting provider to enable it.',
									'benexe-pressley'
								) }
							</Notice>
						) }
						<p className="pressley-muted">
							{ createInterpolateElement(
								__(
									'You can limit what the assistant may touch in <a>Permissions</a>. Access can be revoked at any time.',
									'benexe-pressley'
								),
								// eslint-disable-next-line jsx-a11y/anchor-has-content -- content comes from the translation.
								{ a: <a href={ urls.permissions } /> }
							) }
						</p>
					</>
				) }

				{ step === 3 && access && (
					<>
						<div className="pressley-card__head">
							<h3 className="pressley-card__title">
								{ sprintf(
									/* translators: %s: assistant name, e.g. "Claude". */
									__( 'Connect it to %s', 'benexe-pressley' ),
									name
								) }
							</h3>
							<p className="pressley-muted">
								{ __( 'Choose whichever suits you. There is no file to edit by hand.', 'benexe-pressley' ) }
							</p>
						</div>

						<Notice status="warning" isDismissible={ false }>
							{ __(
								'The connection code below works like a password and is shown only this once. Keep this page open until you have finished.',
								'benexe-pressley'
							) }
						</Notice>

						<div className="pressley-ways">
							<div className="pressley-way">
								<div>
									<span className="pressley-way__title">{ __( 'On your computer', 'benexe-pressley' ) }</span>
									<p className="pressley-muted">
										{ __( 'Add this configuration to your assistant. The access is already inside it.', 'benexe-pressley' ) }
									</p>
								</div>
								<CopyField
									id="pressley-code"
									label={ __( 'Connection code', 'benexe-pressley' ) }
									value={ access.connection_code }
									monospace
								/>
								<div className="pressley-actions">
									<Secondary onClick={ () => download( 'pressley-mcp.json', access.configs.local ) }>
										{ __( 'Download the configuration file', 'benexe-pressley' ) }
									</Secondary>
								</div>
								{ ( assistant === 'other' || assistant === 'claude' ) && (
									<CopyField
										id="pressley-claude-code"
										label={ __( 'Command for Claude Code', 'benexe-pressley' ) }
										value={ access.configs.claude_code }
										monospace
									/>
								) }
							</div>

							<div className="pressley-way">
								<div>
									<span className="pressley-way__title">{ __( 'In the browser or on mobile', 'benexe-pressley' ) }</span>
									<p className="pressley-muted">
										{ links.hosted
											? __( 'Simpler: add this address as a connector. It needs no code.', 'benexe-pressley' )
											: __(
													'Needs a connector address, which comes with the managed service. Ask BeNexe to enable it for this site.',
													'benexe-pressley'
											  ) }
									</p>
								</div>
								{ links.hosted && (
									<CopyField
										id="pressley-connector-key"
										label={ __( 'Connector address', 'benexe-pressley' ) }
										hideLabel
										value={ links.hosted }
									/>
								) }
							</div>
						</div>

						<ConnectionTest busy={ busy } test={ test } runTest={ runTest } name={ name } />
					</>
				) }

				<div className="pressley-wizard__footer">
					{ step === 2 ? (
						<Plain onClick={ () => ( withKey && connector ? setWithKey( false ) : setStep( 1 ) ) }>
							{ __( 'Back', 'benexe-pressley' ) }
						</Plain>
					) : (
						<span />
					) }
					{ step === 1 && <Primary onClick={ () => setStep( 2 ) }>{ __( 'Continue', 'benexe-pressley' ) }</Primary> }
					{ step === 2 && keyFlow && (
						<Primary onClick={ generate } isBusy={ busy } disabled={ busy || ! requirements.app_passwords }>
							{ __( 'Create the access key', 'benexe-pressley' ) }
						</Primary>
					) }
					{ step === lastStep && <Primary href={ urls.changes }>{ __( 'Done — see the change log', 'benexe-pressley' ) }</Primary> }
				</div>
			</Card>
		</>
	);
}
