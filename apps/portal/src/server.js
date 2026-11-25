// Entry point: read the environment, open the database, listen.
import { createServer } from 'node:http';

import { createApp } from './app.js';
import { ConfigError, loadConfig } from './config.js';
import { openDatabase } from './db.js';
import { createMailer } from './mailer.js';

let config;
try {
	config = loadConfig();
} catch (error) {
	if (error instanceof ConfigError) {
		console.error(error.message);
		process.exit(1);
	}
	throw error;
}
for (const warning of config.warnings) console.warn(`[config] ${warning}`);

const db = openDatabase(config.dataDir);
const log = {
	info: (/** @type {string} */ message) => console.log(message),
	error: (/** @type {string} */ message) => console.error(message),
};
const app = createApp({ config, db, mailer: createMailer(config, log), log });

const server = createServer(app.handler);
// Uploads are the slowest legitimate request; nothing should take longer than this.
server.requestTimeout = 120_000;
server.headersTimeout = 20_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 100;

server.listen(config.port, config.host, () => {
	const address = server.address();
	const port = typeof address === 'object' && address ? address.port : config.port;
	console.log(`pressley-portal listening on http://${config.host}:${port} (${config.nodeEnv}), public URL ${config.baseUrl}`);
});

let closing = false;
function shutdown() {
	if (closing) return;
	closing = true;
	app.close();
	server.close(() => {
		db.close();
		process.exit(0);
	});
	server.closeIdleConnections();
	setTimeout(() => process.exit(0), 5_000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
