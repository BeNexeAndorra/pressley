import { __ } from '@wordpress/i18n';

/** Logo, name and tagline shown at the top of every screen. */
export default function Brand() {
	return (
		<div className="pressley-brand">
			<svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
				<rect width="36" height="36" rx="9" fill="#0E1A2B" />
				<path d="M7 12 L16 16.5 L16 19.5 L7 24 Z" fill="#E3C47E" />
				<path d="M29 12 L20 16.5 L20 19.5 L29 24 Z" fill="#E3C47E" />
				<rect x="15.5" y="15" width="5" height="6" rx="1.5" fill="#C9A24A" />
			</svg>
			<span className="pressley-brand__name">BeNexe Pressley</span>
			<span className="pressley-brand__tagline">{ __( 'The butler for your website', 'benexe-pressley' ) }</span>
		</div>
	);
}
