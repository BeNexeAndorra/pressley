/**
 * Images: connect an image service with your own key, and create images
 * straight into the media library. The assistant can use the same service
 * through the "Generate an image" tool.
 */
import { Notice, SelectControl, TextControl, TextareaControl } from '@wordpress/components';
import { createInterpolateElement, useState } from '@wordpress/element';
import { __, sprintf } from '@wordpress/i18n';

import { api, errorMessage } from '../api';
import { Card, PageHeader, Primary, Secondary } from '../components/ui';

const aspectLabels = () => ( {
	landscape: __( 'Landscape (3:2)', 'benexe-pressley' ),
	square: __( 'Square', 'benexe-pressley' ),
	portrait: __( 'Portrait (2:3)', 'benexe-pressley' ),
	wide: __( 'Wide banner (16:9)', 'benexe-pressley' ),
} );

export default function Images( { status, setStatus } ) {
	const [ images, setImages ] = useState( status.images );
	const [ provider, setProvider ] = useState( images.provider );
	const [ model, setModel ] = useState( images.model );
	const [ baseUrl, setBaseUrl ] = useState( images.base_url );
	const [ apiKey, setApiKey ] = useState( '' );
	const [ limit, setLimit ] = useState( String( images.monthly_limit ) );
	const [ saving, setSaving ] = useState( false );
	const [ message, setMessage ] = useState( null );

	const [ prompt, setPrompt ] = useState( '' );
	const [ aspect, setAspect ] = useState( 'landscape' );
	const [ alt, setAlt ] = useState( '' );
	const [ generating, setGenerating ] = useState( false );
	const [ result, setResult ] = useState( null );
	const [ generateError, setGenerateError ] = useState( '' );

	const current = images.providers.find( ( item ) => item.id === provider );
	// WordPress's own AI client keeps the credentials: nothing to enter here.
	const ownKey = current && current.needs_key !== false;

	const apply = ( next ) => {
		setImages( next );
		setStatus( { ...status, images: next } );
	};

	const save = ( extra = {} ) => {
		setSaving( true );
		setMessage( null );
		const payload = { provider, model, base_url: baseUrl, monthly_limit: Number( limit ), ...extra };
		if ( apiKey.trim() ) {
			payload.api_key = apiKey.trim();
		}
		api.saveImages( payload )
			.then( ( next ) => {
				apply( next );
				setApiKey( '' );
				setMessage( { status: 'success', text: __( 'Saved.', 'benexe-pressley' ) } );
			} )
			.catch( ( reason ) =>
				setMessage( { status: 'error', text: errorMessage( reason, __( 'That could not be saved. Try again.', 'benexe-pressley' ) ) } )
			)
			.finally( () => setSaving( false ) );
	};

	const generate = () => {
		setGenerating( true );
		setGenerateError( '' );
		setResult( null );
		api.generateImage( { prompt, aspect, alt } )
			.then( ( media ) => {
				setResult( media );
				apply( media.state );
			} )
			.catch( ( reason ) =>
				setGenerateError( errorMessage( reason, __( 'The image could not be created. Try again.', 'benexe-pressley' ) ) )
			)
			.finally( () => setGenerating( false ) );
	};

	return (
		<>
			<PageHeader
				title={ __( 'Images', 'benexe-pressley' ) }
				lead={ __(
					'Create images from a description and save them to your media library. Your assistant can do it for you too.',
					'benexe-pressley'
				) }
			/>

			<Card
				title={ __( 'Create an image', 'benexe-pressley' ) }
				hint={
					images.ready
						? sprintf(
								/* translators: 1: images created this month. 2: monthly limit. */
								__( '%1$d of %2$d images used this month.', 'benexe-pressley' ),
								images.used,
								images.monthly_limit
						  )
						: __( 'Connect an image service below to start.', 'benexe-pressley' )
				}
			>
				{ generateError && (
					<Notice status="error" isDismissible onRemove={ () => setGenerateError( '' ) }>
						{ generateError }
					</Notice>
				) }
				<TextareaControl
					__nextHasNoMarginBottom
					label={ __( 'What should the image show?', 'benexe-pressley' ) }
					help={ __( 'Describe the subject, the place and the style. English usually gives the best results.', 'benexe-pressley' ) }
					placeholder={ __( 'For example: a cosy mountain restaurant dining room decorated for Christmas, warm light, photo', 'benexe-pressley' ) }
					rows={ 3 }
					value={ prompt }
					disabled={ ! images.ready || generating }
					onChange={ setPrompt }
				/>
				<div className="pressley-fields">
					<SelectControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'Shape', 'benexe-pressley' ) }
						value={ aspect }
						disabled={ ! images.ready || generating }
						options={ images.aspects.map( ( id ) => ( { value: id, label: aspectLabels()[ id ] || id } ) ) }
						onChange={ setAspect }
					/>
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'Alternative text', 'benexe-pressley' ) }
						help={ __( 'What the image shows, for people who cannot see it.', 'benexe-pressley' ) }
						value={ alt }
						disabled={ ! images.ready || generating }
						onChange={ setAlt }
					/>
				</div>
				<div className="pressley-actions">
					<Primary
						isBusy={ generating }
						disabled={ ! images.ready || generating || prompt.trim().length < 3 }
						onClick={ generate }
					>
						{ generating ? __( 'Creating… this can take a minute', 'benexe-pressley' ) : __( 'Create the image', 'benexe-pressley' ) }
					</Primary>
				</div>
				{ result && (
					<figure className="pressley-result">
						<img src={ result.url } alt={ result.alt } />
						<figcaption>
							<span role="status">{ __( 'Saved to your media library.', 'benexe-pressley' ) }</span>
							<Secondary href={ result.edit_url }>{ __( 'Open it in the media library', 'benexe-pressley' ) }</Secondary>
						</figcaption>
					</figure>
				) }
			</Card>

			<Card
				title={ __( 'Image service', 'benexe-pressley' ) }
				hint={ __( 'You use your own account with the service, and pay it directly for what you create.', 'benexe-pressley' ) }
			>
				{ message && (
					<Notice status={ message.status } isDismissible onRemove={ () => setMessage( null ) }>
						{ message.text }
					</Notice>
				) }
				<div className="pressley-fields">
					<SelectControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						label={ __( 'Service', 'benexe-pressley' ) }
						value={ provider }
						options={ [
							{ value: '', label: __( 'None (image creation off)', 'benexe-pressley' ) },
							...images.providers.map( ( item ) => ( { value: item.id, label: item.label } ) ),
						] }
						onChange={ ( next ) => {
							setProvider( next );
							setModel( '' );
						} }
					/>
					{ images.providers.length === 0 && (
						<p className="pressley-muted">
							{ __(
								'Images are created with the AI service you connect to WordPress itself (WordPress 7.0 or newer). Connect one in the WordPress AI settings and it appears here.',
								'benexe-pressley'
							) }
						</p>
					) }
					{ current && ! ownKey && (
						<p className="pressley-muted">
							{ __(
								'Images are created by the AI service connected to WordPress itself, with the account set up there.',
								'benexe-pressley'
							) }
						</p>
					) }
					{ ownKey && (
						<TextControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							label={ __( 'Model', 'benexe-pressley' ) }
							help={
								current.default_model
									? sprintf(
											/* translators: %s: model name. */
											__( 'Leave empty to use %s.', 'benexe-pressley' ),
											current.default_model
									  )
									: __( 'The model name your service expects.', 'benexe-pressley' )
							}
							value={ model }
							onChange={ setModel }
						/>
					) }
					{ current && current.custom_url && (
						<TextControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							type="url"
							label={ __( 'API address', 'benexe-pressley' ) }
							help={ __( 'The https:// address of the image service API, e.g. https://api.example.com/v1', 'benexe-pressley' ) }
							value={ baseUrl }
							onChange={ setBaseUrl }
						/>
					) }
					{ ownKey && (
						<TextControl
							__next40pxDefaultSize
							__nextHasNoMarginBottom
							type="password"
							autoComplete="off"
							label={ __( 'API key', 'benexe-pressley' ) }
							disabled={ images.key_in_file }
							help={ ( () => {
								if ( images.key_in_file ) {
									return __( 'Set in wp-config.php (PRESSLEY_IMAGE_API_KEY).', 'benexe-pressley' );
								}
								if ( images.has_key ) {
									return __( 'A key is saved. Type a new one to replace it. It is stored encrypted and never shown again.', 'benexe-pressley' );
								}
								return current.key_url
									? createInterpolateElement(
											__( 'Paste the key from <a>your account with the service</a>. It is stored encrypted and never shown again.', 'benexe-pressley' ),
											// eslint-disable-next-line jsx-a11y/anchor-has-content -- content comes from the translation.
											{ a: <a href={ current.key_url } target="_blank" rel="noreferrer" /> }
									  )
									: __( 'It is stored encrypted and never shown again.', 'benexe-pressley' );
							} )() }
							value={ apiKey }
							onChange={ setApiKey }
						/>
					) }
					<TextControl
						__next40pxDefaultSize
						__nextHasNoMarginBottom
						type="number"
						min={ 0 }
						max={ 10000 }
						label={ __( 'Images allowed per month', 'benexe-pressley' ) }
						help={ __( 'A ceiling on what you and the assistant can create, to keep the cost under control. 0 means no limit.', 'benexe-pressley' ) }
						value={ limit }
						onChange={ setLimit }
					/>
				</div>
				<p className="pressley-muted">
					{ __(
						'When an image is created, its description is sent to the service you chose. Nothing else from your site is shared.',
						'benexe-pressley'
					) }
				</p>
				<div className="pressley-actions">
					<Primary isBusy={ saving } disabled={ saving } onClick={ () => save() }>
						{ __( 'Save', 'benexe-pressley' ) }
					</Primary>
					{ images.has_key && ! images.key_in_file && (
						<Secondary disabled={ saving } onClick={ () => save( { api_key: '' } ) }>
							{ __( 'Remove the saved key', 'benexe-pressley' ) }
						</Secondary>
					) }
				</div>
			</Card>
		</>
	);
}
