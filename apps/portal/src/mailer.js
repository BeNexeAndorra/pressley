// Outgoing mail. With SMTP_URL the message goes through nodemailer; without it
// (non-production only) the message is printed to stdout so a developer can
// copy the sign-in link.

/**
 * @typedef {{ to: string, subject: string, text: string, html?: string, attachments?: object[] }} Mail
 * @typedef {{ send: (mail: Mail) => Promise<void> }} Mailer
 */

/**
 * @param {import('./config.js').Config} config
 * @param {{ info: (message: string) => void }} [log]
 * @returns {Mailer}
 */
export function createMailer(config, log = console) {
	if (!config.smtpUrl) {
		if (config.isProduction) throw new Error('SMTP_URL is required in production');
		return {
			async send(mail) {
				log.info(`[mail] SMTP_URL is not set; message not sent.\n  To: ${mail.to}\n  Subject: ${mail.subject}\n\n${mail.text}\n`);
			},
		};
	}

	/** @type {Promise<{ sendMail: (message: object) => Promise<unknown> }> | undefined} */
	let transport;
	return {
		async send(mail) {
			// Loaded on first use so tests and SMTP-less development never need it.
			transport ??= import('nodemailer').then((module) => module.default.createTransport(config.smtpUrl));
			await (await transport).sendMail({
				from: config.mailFrom,
				to: mail.to,
				subject: mail.subject,
				text: mail.text,
				html: mail.html,
				attachments: mail.attachments,
				disableFileAccess: true,
				disableUrlAccess: true,
			});
		},
	};
}
