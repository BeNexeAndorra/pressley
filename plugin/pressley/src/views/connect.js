/**
 * Connection wizard: choose the assistant, generate the access, connect.
 *
 * The access key exists in this component's memory only, for as long as the
 * page stays open. It is never stored in the browser and the server cannot
 * show it again.
 */
import { Notice } from '@wordpress/components';
import { createInterpolateElement, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import { Card, CopyField, PageHeader, Plain, Primary, Secondary } from '../components/ui';
import { assistantName, assistants, urls } from '../utils';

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

/** "1 Choose the assistant · 2 Generate the access · 3 Connect". */
function Steps( { current } ) {
	const labels = [
		__( 'Choose the assistant', 'pressley' ),
		__( 'Generate the access', 'pressley' ),
		__( 'Connect', 'pressley' ),
	];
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

export default function Connect( { status, setStatus } ) {
	const [ step, setStep ] = useState( 1 );
	const [ assistant, setAssistant ] = useState( status.connection.assistant || 'claude' );
	const [ mode, setMode ] = useState( 'full' );
	const [ access, setAccess ] = useState( null );
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );
	const [ test, setTest ] = useState( null );

	const { site, connection, links, requirements } = status;
	const name = assistantName( assistant );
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
				setError( errorMessage( reason, __( 'The access could not be created. Try again.', 'pressley' ) ) )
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
				title={ __( 'Connect your AI assistant', 'pressley' ) }
				lead={ __(
					'Pressley connects your assistant to the site in three steps. Every change is logged and can be undone.',
					'pressley'
				) }
			/>
			<Steps current={ step } />

			<Card className="pressley-wizard">
				{ error && (
					<Notice status="error" isDismissible onRemove={ () => setError( '' ) }>
						{ error }
					</Notice>
				) }

				{ step === 1 && (
					<>
						<div className="pressley-card__head">
							<h3 className="pressley-card__title">{ __( 'Which assistant do you use?', 'pressley' ) }</h3>
							<p className="pressley-muted">
								{ __( 'It works with your own key or with a model on your computer.', 'pressley' ) }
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

				{ step === 2 && (
					<>
						<div className="pressley-card__head">
							<h3 className="pressley-card__title">{ __( 'Generate the access', 'pressley' ) }</h3>
							<p className="pressley-muted">
								{ createInterpolateElement(
									sprintf(
										/* translators: %s: what was detected, e.g. "Elementor and WooCommerce". */
										__( 'We detected <strong>%s</strong> on this site.', 'pressley' ),
										detected.join( ` ${ __( 'and', 'pressley' ) } ` )
									),
									{ strong: <strong /> }
								) }
							</p>
						</div>
						<div className="pressley-choices pressley-choices--wide">
							<Choice
								name={ __( 'Full (recommended)', 'pressley' ) }
								hint={ __(
									'Every tool, including design and the store when you allow them. Uses this plugin, which you already have installed.',
									'pressley'
								) }
								selected={ mode === 'full' }
								onSelect={ () => setMode( 'full' ) }
							/>
							<Choice
								name={ __( 'Light', 'pressley' ) }
								hint={ __(
									'Only content, media and menus. It cannot edit the design or the store.',
									'pressley'
								) }
								selected={ mode === 'light' }
								onSelect={ () => setMode( 'light' ) }
							/>
						</div>
						{ connection.status === 'active' && (
							<Notice status="warning" isDismissible={ false }>
								{ __(
									'An assistant is already connected. Generating a new access replaces the current one, which stops working at once.',
									'pressley'
								) }
							</Notice>
						) }
						{ ! requirements.app_passwords && (
							<Notice status="error" isDismissible={ false }>
								{ __(
									'This site cannot create secure access keys because it does not use HTTPS. Ask your hosting provider to enable it.',
									'pressley'
								) }
							</Notice>
						) }
						<p className="pressley-muted">
							{ createInterpolateElement(
								__(
									'You can limit what the assistant may touch in <a>Permissions</a>. Access can be revoked at any time.',
									'pressley'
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
									__( 'Connect it to %s', 'pressley' ),
									name
								) }
							</h3>
							<p className="pressley-muted">
								{ __( 'Choose whichever suits you. There is no file to edit by hand.', 'pressley' ) }
							</p>
						</div>

						<Notice status="warning" isDismissible={ false }>
							{ __(
								'The connection code below works like a password and is shown only this once. Keep this page open until you have finished.',
								'pressley'
							) }
						</Notice>

						<div className="pressley-ways">
							<div className="pressley-way">
								<div>
									<span className="pressley-way__title">{ __( 'On your computer', 'pressley' ) }</span>
									<p className="pressley-muted">
										{ assistant === 'claude'
											? __( 'Install the extension with a double click, then paste the code when it asks.', 'pressley' )
											: __( 'Add this configuration to your assistant. The access is already inside it.', 'pressley' ) }
									</p>
								</div>
								{ assistant === 'claude' && links.extension && (
									<Primary href={ links.extension } download>
										{ __( 'Download the extension', 'pressley' ) }
									</Primary>
								) }
								{ assistant === 'claude' && ! links.extension && (
									<p className="pressley-muted">
										{ __(
											'The extension file is not included in this copy of the plugin. Ask Nexe for it, or use the configuration file below.',
											'pressley'
										) }
									</p>
								) }
								<CopyField
									id="pressley-code"
									label={ __( 'Connection code', 'pressley' ) }
									value={ access.connection_code }
									monospace
								/>
								<div className="pressley-actions">
									<Secondary onClick={ () => download( 'pressley-mcp.json', access.configs.local ) }>
										{ __( 'Download the configuration file', 'pressley' ) }
									</Secondary>
								</div>
								{ assistant === 'other' && (
									<CopyField
										id="pressley-claude-code"
										label={ __( 'Command for Claude Code', 'pressley' ) }
										value={ access.configs.claude_code }
										monospace
									/>
								) }
							</div>

							<div className="pressley-way">
								<div>
									<span className="pressley-way__title">{ __( 'In the browser or on mobile', 'pressley' ) }</span>
									<p className="pressley-muted">
										{ links.hosted
											? __( 'Add this address as a connector.', 'pressley' )
											: __(
													'Needs a connector address, which comes with the managed service. Ask Nexe to enable it for this site.',
													'pressley'
											  ) }
									</p>
								</div>
								{ links.hosted && (
									<CopyField
										id="pressley-connector"
										label={ __( 'Connector address', 'pressley' ) }
										hideLabel
										value={ links.hosted }
									/>
								) }
							</div>
						</div>

						<div className={ `pressley-test${ test && test.connected ? ' is-ok' : '' }` }>
							<Secondary onClick={ runTest } isBusy={ busy } disabled={ busy }>
								{ __( 'Test the connection', 'pressley' ) }
							</Secondary>
							<span role="status">
								{ ! test && __( 'Check that the assistant can see the site before you start.', 'pressley' ) }
								{ test && test.connected && (
									<strong className="pressley-ok">
										{ __( 'Connected. Try asking it: “Change the lunch menu price to 16 €”.', 'pressley' ) }
									</strong>
								) }
								{ test &&
									! test.connected &&
									sprintf(
										/* translators: %s: assistant name. */
										__(
											'%s has not reached the site yet. Finish the step above, ask it to “detect my site”, then test again.',
											'pressley'
										),
										name
									) }
							</span>
						</div>
					</>
				) }

				<div className="pressley-wizard__footer">
					{ step === 2 ? (
						<Plain onClick={ () => setStep( 1 ) }>{ __( 'Back', 'pressley' ) }</Plain>
					) : (
						<span />
					) }
					{ step === 1 && <Primary onClick={ () => setStep( 2 ) }>{ __( 'Continue', 'pressley' ) }</Primary> }
					{ step === 2 && (
						<Primary onClick={ generate } isBusy={ busy } disabled={ busy || ! requirements.app_passwords }>
							{ __( 'Generate the access', 'pressley' ) }
						</Primary>
					) }
					{ step === 3 && <Primary href={ urls.changes }>{ __( 'Done, see the change log', 'pressley' ) }</Primary> }
				</div>
			</Card>
		</>
	);
}
