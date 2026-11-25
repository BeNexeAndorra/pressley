// SQLite storage (node:sqlite). Migrations are applied at start; every query in
// the app goes through `Db#get/all/run`, which only accept SQL text plus bound
// parameters and cache the prepared statements.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const CHANNELS = /** @type {const} */ (['portal', 'email', 'whatsapp', 'form', 'assistant']);
export const STATUSES = /** @type {const} */ (['received', 'in_progress', 'done']);

/** Each entry runs once, in order, inside a transaction. Never edit a released entry: append. */
const MIGRATIONS = [
	`
	CREATE TABLE sites (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		key TEXT NOT NULL UNIQUE,
		name TEXT NOT NULL,
		url TEXT NOT NULL DEFAULT '',
		plan TEXT NOT NULL CHECK (plan IN ('basic', 'pro', 'business')),
		locale TEXT NOT NULL CHECK (locale IN ('en', 'ca', 'es', 'fr')),
		created_at INTEGER NOT NULL
	) STRICT;

	CREATE TABLE users (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		email TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
		name TEXT NOT NULL DEFAULT '',
		role TEXT NOT NULL CHECK (role IN ('client', 'staff')),
		locale TEXT CHECK (locale IS NULL OR locale IN ('en', 'ca', 'es', 'fr')),
		created_at INTEGER NOT NULL
	) STRICT;

	CREATE TABLE site_users (
		site_id INTEGER NOT NULL REFERENCES sites (id) ON DELETE CASCADE,
		user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
		PRIMARY KEY (site_id, user_id)
	) STRICT, WITHOUT ROWID;
	CREATE INDEX site_users_user ON site_users (user_id);

	CREATE TABLE login_tokens (
		token_hash TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
		expires_at INTEGER NOT NULL,
		used_at INTEGER,
		created_at INTEGER NOT NULL
	) STRICT, WITHOUT ROWID;
	CREATE INDEX login_tokens_expiry ON login_tokens (expires_at);

	CREATE TABLE sessions (
		id_hash TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
		csrf_secret TEXT NOT NULL,
		expires_at INTEGER NOT NULL,
		last_seen INTEGER NOT NULL,
		created_at INTEGER NOT NULL
	) STRICT, WITHOUT ROWID;
	CREATE INDEX sessions_user ON sessions (user_id);
	CREATE INDEX sessions_expiry ON sessions (expires_at);

	CREATE TABLE requests (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		site_id INTEGER NOT NULL REFERENCES sites (id) ON DELETE RESTRICT,
		text TEXT NOT NULL,
		channel TEXT NOT NULL CHECK (channel IN ('portal', 'email', 'whatsapp', 'form', 'assistant')),
		status TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received', 'in_progress', 'done')),
		requested_by TEXT NOT NULL DEFAULT '',
		external_id TEXT,
		done_summary TEXT,
		minutes_spent INTEGER CHECK (minutes_spent IS NULL OR minutes_spent >= 0),
		created_at INTEGER NOT NULL,
		updated_at INTEGER NOT NULL,
		done_at INTEGER,
		UNIQUE (site_id, external_id)
	) STRICT;
	CREATE INDEX requests_site_status ON requests (site_id, status, created_at);
	CREATE INDEX requests_site_done ON requests (site_id, done_at);
	CREATE INDEX requests_status ON requests (status, created_at);

	CREATE TABLE attachments (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		request_id INTEGER NOT NULL REFERENCES requests (id) ON DELETE CASCADE,
		original_name TEXT NOT NULL,
		stored_name TEXT NOT NULL UNIQUE,
		mime TEXT NOT NULL,
		size INTEGER NOT NULL
	) STRICT;
	CREATE INDEX attachments_request ON attachments (request_id);

	CREATE TABLE changes (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		site_id INTEGER NOT NULL REFERENCES sites (id) ON DELETE RESTRICT,
		external_change_id TEXT NOT NULL,
		request_id INTEGER REFERENCES requests (id) ON DELETE SET NULL,
		tool TEXT NOT NULL DEFAULT '',
		area TEXT NOT NULL DEFAULT '',
		summary TEXT NOT NULL DEFAULT '',
		object_title TEXT NOT NULL DEFAULT '',
		client TEXT NOT NULL DEFAULT '',
		channel TEXT NOT NULL CHECK (channel IN ('portal', 'email', 'whatsapp', 'form', 'assistant')),
		requested_by TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('applied', 'undone')),
		at INTEGER NOT NULL,
		UNIQUE (site_id, external_change_id)
	) STRICT;
	CREATE INDEX changes_site_at ON changes (site_id, at);

	CREATE TABLE audit (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		at INTEGER NOT NULL,
		actor TEXT NOT NULL,
		action TEXT NOT NULL,
		detail TEXT NOT NULL DEFAULT ''
	) STRICT;
	CREATE INDEX audit_at ON audit (at);
	`,
];

export class Db {
	/** @param {string} filename Path to the SQLite file, or ':memory:'. */
	constructor(filename) {
		this.sqlite = new DatabaseSync(filename);
		/** @type {Map<string, import('node:sqlite').StatementSync>} */
		this.statements = new Map();
		this.sqlite.exec('PRAGMA foreign_keys = ON');
		this.sqlite.exec('PRAGMA journal_mode = WAL');
		this.sqlite.exec('PRAGMA busy_timeout = 5000');
		this.sqlite.exec('PRAGMA synchronous = NORMAL');
		this.migrate();
	}

	migrate() {
		const row = /** @type {{ user_version: number }} */ (this.sqlite.prepare('PRAGMA user_version').get());
		for (let version = row.user_version; version < MIGRATIONS.length; version += 1) {
			this.sqlite.exec('BEGIN IMMEDIATE');
			try {
				this.sqlite.exec(MIGRATIONS[version]);
				// PRAGMA cannot take bound parameters; the value is a loop counter, not input.
				this.sqlite.exec(`PRAGMA user_version = ${version + 1}`);
				this.sqlite.exec('COMMIT');
			} catch (error) {
				this.sqlite.exec('ROLLBACK');
				throw error;
			}
		}
	}

	/** @param {string} sql */
	statement(sql) {
		let statement = this.statements.get(sql);
		if (!statement) {
			statement = this.sqlite.prepare(sql);
			this.statements.set(sql, statement);
		}
		return statement;
	}

	/**
	 * @param {string} sql
	 * @param {...(string | number | bigint | null | Uint8Array)} params
	 * @returns {any}
	 */
	get(sql, ...params) {
		return this.statement(sql).get(...params);
	}

	/**
	 * @param {string} sql
	 * @param {...(string | number | bigint | null | Uint8Array)} params
	 * @returns {any[]}
	 */
	all(sql, ...params) {
		return this.statement(sql).all(...params);
	}

	/**
	 * @param {string} sql
	 * @param {...(string | number | bigint | null | Uint8Array)} params
	 * @returns {{ changes: number, lastInsertRowid: number }}
	 */
	run(sql, ...params) {
		const result = this.statement(sql).run(...params);
		return { changes: Number(result.changes), lastInsertRowid: Number(result.lastInsertRowid) };
	}

	/**
	 * Run `fn` in a transaction; rolls back if it throws.
	 * @template T
	 * @param {() => T} fn
	 * @returns {T}
	 */
	transaction(fn) {
		this.sqlite.exec('BEGIN IMMEDIATE');
		try {
			const result = fn();
			this.sqlite.exec('COMMIT');
			return result;
		} catch (error) {
			this.sqlite.exec('ROLLBACK');
			throw error;
		}
	}

	/**
	 * Append an audit row.
	 * @param {number} at
	 * @param {string} actor
	 * @param {string} action
	 * @param {Record<string, unknown>} [detail]
	 */
	audit(at, actor, action, detail = {}) {
		this.run('INSERT INTO audit (at, actor, action, detail) VALUES (?, ?, ?, ?)', at, actor, action, JSON.stringify(detail));
	}

	close() {
		this.statements.clear();
		this.sqlite.close();
	}
}

/**
 * Open the portal database inside DATA_DIR (creating the folders).
 * @param {string} dataDir
 * @returns {Db}
 */
export function openDatabase(dataDir) {
	mkdirSync(join(dataDir, 'uploads'), { recursive: true });
	return new Db(join(dataDir, 'portal.sqlite'));
}

/**
 * True when the error is a UNIQUE constraint violation.
 * @param {unknown} error
 */
export function isUniqueViolation(error) {
	return error instanceof Error && /UNIQUE constraint failed/i.test(error.message);
}
