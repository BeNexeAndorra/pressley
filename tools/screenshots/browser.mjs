/**
 * Shared browser helpers for the screenshot scripts. Uses the Chrome that is
 * already installed on the machine (no browser download).
 */
import { chromium } from 'playwright-core';

export const BASE = ( process.env.PRESSLEY_E2E_URL || 'http://127.0.0.1:9400' ).replace( /\/$/, '' );

/** Opens Chrome and returns a page signed in to the WordPress dashboard. */
export async function openDashboard( { width = 1440, height = 900, scale = 2, locale = 'en-GB' } = {} ) {
	const browser = await chromium.launch( { channel: process.env.PRESSLEY_BROWSER || 'chrome', headless: true } );
	const context = await browser.newContext( {
		viewport: { width, height },
		deviceScaleFactor: scale,
		locale,
		timezoneId: 'Europe/Andorra',
	} );
	const page = await context.newPage();
	await page.goto( `${ BASE }/wp-login.php`, { waitUntil: 'domcontentloaded' } );
	await page.fill( '#user_login', process.env.PRESSLEY_E2E_USER || 'admin' );
	await page.fill( '#user_pass', process.env.PRESSLEY_E2E_PASSWORD || 'password' );
	await Promise.all( [ page.waitForURL( /wp-admin/ ), page.click( '#wp-submit' ) ] );
	return { browser, context, page };
}

/** Opens one Pressley screen and waits until the app has rendered. */
export async function openScreen( page, slug ) {
	await page.goto( `${ BASE }/wp-admin/admin.php?page=${ slug }`, { waitUntil: 'networkidle' } );
	await page.waitForSelector( '.pressley-title' );
	await page.evaluate( () => document.fonts.ready );
}
