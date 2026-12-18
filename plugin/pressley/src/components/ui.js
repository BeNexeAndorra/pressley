/**
 * Small presentational pieces shared by the screens. Interactive controls
 * are WordPress components, styled with the Pressley tokens.
 */
import { Button } from '@wordpress/components';
import { useEffect, useState } from '@wordpress/element';
import { __ } from '@wordpress/i18n';

import { copyText } from '../utils';

/** Page title with its lead paragraph and an optional action on the right. */
export function PageHeader( { title, lead, action } ) {
	return (
		<div className="pressley-header">
			<div className="pressley-header__text">
				<h2 className="pressley-title">{ title }</h2>
				{ lead && <p className="pressley-lead">{ lead }</p> }
			</div>
			{ action }
		</div>
	);
}

/** White card. Pass `title` and `hint` for the usual heading. */
export function Card( { title, hint, children, className = '', ...props } ) {
	return (
		<section className={ `pressley-card ${ className }` } { ...props }>
			{ ( title || hint ) && (
				<div className="pressley-card__head">
					{ title && <h3 className="pressley-card__title">{ title }</h3> }
					{ hint && <p className="pressley-muted">{ hint }</p> }
				</div>
			) }
			{ children }
		</section>
	);
}

/** Navy primary button (also renders as a link when given `href`). */
export function Primary( props ) {
	return <Button { ...props } className={ `pressley-button pressley-button--primary ${ props.className || '' }` } />;
}

/** Outlined secondary button. */
export function Secondary( props ) {
	return <Button { ...props } className={ `pressley-button pressley-button--secondary ${ props.className || '' }` } />;
}

/** Outlined red button for actions that take something away. */
export function Danger( props ) {
	return <Button { ...props } className={ `pressley-button pressley-button--danger ${ props.className || '' }` } />;
}

/** Text-only button. */
export function Plain( props ) {
	return <Button { ...props } className={ `pressley-button pressley-button--plain ${ props.className || '' }` } />;
}

/** Status pill: "applied", "undone" or a neutral tone. */
export function Chip( { tone = 'neutral', children } ) {
	return <span className={ `pressley-chip pressley-chip--${ tone }` }>{ children }</span>;
}

/** Read-only field with a Copy button that confirms for a moment. */
export function CopyField( { id, label, value, hideLabel = false, monospace = false } ) {
	const [ copied, setCopied ] = useState( false );
	useEffect( () => {
		if ( ! copied ) {
			return undefined;
		}
		const timer = setTimeout( () => setCopied( false ), 2500 );
		return () => clearTimeout( timer );
	}, [ copied ] );

	return (
		<div className="pressley-copy">
			<label htmlFor={ id } className={ hideLabel ? 'screen-reader-text' : 'pressley-copy__label' }>
				{ label }
			</label>
			<div className="pressley-copy__row">
				<input
					id={ id }
					className={ `pressley-copy__input${ monospace ? ' is-mono' : '' }` }
					readOnly
					value={ value }
					onFocus={ ( event ) => event.target.select() }
				/>
				<Secondary onClick={ async () => setCopied( await copyText( value ) ) }>
					{ copied ? __( 'Copied', 'benexe-pressley' ) : __( 'Copy', 'benexe-pressley' ) }
				</Secondary>
			</div>
			<span className="screen-reader-text" role="status">
				{ copied ? __( 'Copied to the clipboard.', 'benexe-pressley' ) : '' }
			</span>
		</div>
	);
}
