/**
 * Input schemas and descriptions of the static tools. Descriptions are
 * written for the model: what the tool does, when to use it, what to pass.
 */
import { z } from 'zod';

import { CHANNELS } from './wp/client.js';

export const SUMMARY_DESCRIPTION = 'Short title for the change log, written for the site owner in their language, e.g. "Lunch menu price updated". Always provide it.';

export const siteArg = z.string().min( 1 ).max( 60 ).describe( 'Registered site id, from sites_list.' );

export const requestArg = z.object( {
	channel: z.enum( CHANNELS as [ string, ...string[] ] ).optional().describe( 'How the request reached the operator: assistant (default), email, whatsapp, form or portal.' ),
	requested_by: z.string().max( 80 ).optional().describe( 'Name of the person who asked for the change, e.g. "Anna".' ),
	request_ref: z.string().max( 80 ).optional().describe( 'Portal request number this change belongs to, if any.' ),
} ).strict().optional().describe( 'Optional: who asked for this change, recorded in the change log. Omit it when the person you are talking to asked.' );

const replacement = z.object( {
	search: z.string().min( 1 ).describe( 'Text exactly as it appears now (copy it from content_get). Must match once unless "all" is true.' ),
	replace: z.string().describe( 'New text.' ),
	all: z.boolean().optional().describe( 'Replace every occurrence instead of requiring a single match.' ),
} ).strict();

const status = z.enum( [ 'draft', 'pending', 'private', 'publish' ] );

export const shapes = {
	sites_list: {},
	abilities_list: {
		namespace: z.string().max( 60 ).optional().describe( 'Only abilities of this namespace, e.g. "pressley" or "elementor".' ),
		refresh: z.boolean().optional().describe( 'Fetch the list from the site again instead of using the 5-minute cache.' ),
	},
	ability_info: {
		name: z.string().min( 3 ).max( 120 ).describe( 'Ability name, e.g. "pressley/content-update".' ),
	},
	ability_run: {
		name: z.string().min( 3 ).max( 120 ).describe( 'Ability name from abilities_list, e.g. "pressley/content-update" or "elementor/…".' ),
		input: z.record( z.string(), z.unknown() ).optional().describe( 'Input object matching the ability\'s input schema (see ability_info). For abilities that change the site, include "summary".' ),
		request: requestArg,
	},
	site_detect: {},
	content_list: {
		post_type: z.string().max( 40 ).optional().describe( 'page (default), post, or another public content type.' ),
		search: z.string().max( 200 ).optional().describe( 'Only items whose title or text contains this.' ),
		status: z.string().max( 20 ).optional().describe( 'Only this status: publish, draft, pending, private, future.' ),
		page: z.number().int().min( 1 ).optional().describe( 'Page of results.' ),
		per_page: z.number().int().min( 1 ).max( 50 ).optional().describe( 'Items per page (max 50).' ),
	},
	content_get: {
		id: z.number().int().min( 1 ).describe( 'Page or post ID.' ),
		post_type: z.string().max( 40 ).optional().describe( 'Content type, when it is not a page or a post.' ),
		max_chars: z.number().int().min( 200 ).optional().describe( 'Cut the content after this many characters (default 30000).' ),
	},
	content_find: {
		query: z.string().min( 2 ).max( 200 ).describe( 'Text to look for, e.g. "Lunch menu".' ),
		post_type: z.string().max( 40 ).optional().describe( 'Restrict to one content type. Default: pages and posts.' ),
	},
	content_update: {
		id: z.number().int().min( 1 ).describe( 'Page or post ID.' ),
		post_type: z.string().max( 40 ).optional().describe( 'Content type, when it is not a page or a post.' ),
		replacements: z.array( replacement ).min( 1 ).max( 50 ).optional().describe( 'Exact text replacements, applied in order. Preferred for small edits: the rest of the page stays untouched.' ),
		content: z.string().max( 1_000_000 ).optional().describe( 'Full new content (block markup or simple HTML). Replaces everything; prefer replacements.' ),
		title: z.string().max( 500 ).optional().describe( 'New title.' ),
		excerpt: z.string().max( 5000 ).optional().describe( 'New short summary.' ),
		status: status.optional().describe( 'New status.' ),
		summary: z.string().max( 200 ).optional().describe( SUMMARY_DESCRIPTION ),
		request: requestArg,
	},
	media_list: {
		search: z.string().max( 200 ).optional().describe( 'Only files whose title or name contains this.' ),
		page: z.number().int().min( 1 ).optional().describe( 'Page of results.' ),
		per_page: z.number().int().min( 1 ).max( 50 ).optional().describe( 'Items per page (max 50).' ),
	},
	changes_list: {
		status: z.enum( [ 'applied', 'undone' ] ).optional().describe( 'Only applied or undone changes.' ),
		search: z.string().max( 200 ).optional().describe( 'Only changes that mention this.' ),
		per_page: z.number().int().min( 1 ).max( 50 ).optional().describe( 'Items per page (max 50).' ),
	},
	change_undo: {
		id: z.union( [ z.number().int().min( 1 ), z.string().min( 1 ).max( 60 ) ] ).describe( 'Change id from changes_list or from the result of the tool that made the change.' ),
		force: z.boolean().optional().describe( 'Light mode only: restore even if the page was edited again since (those later edits are lost). Ask the owner first.' ),
		request: requestArg,
	},
	wpcli_run: {
		args: z.array( z.string().min( 1 ).max( 200 ) ).min( 1 ).max( 20 ).describe( 'WP-CLI command as separate words, without "wp", e.g. ["plugin", "update", "akismet"].' ),
		request: requestArg,
	},
} as const;

export type StaticToolName = keyof typeof shapes;

export interface StaticToolMeta {
	title: string;
	description: string;
	readOnly: boolean;
	destructive?: boolean;
	idempotent?: boolean;
	/** Takes the "site" argument in multi-site mode. */
	perSite: boolean;
}

export const META: Record<StaticToolName, StaticToolMeta> = {
	sites_list: {
		title: 'List sites',
		description: 'Lists the WordPress sites you may work on: id, name, address, environment (production or staging), mode (plugin = full Pressley tool set, light = basic content tools) and whether WP-CLI is available. Call it first and pass the id as "site" to every other tool.',
		readOnly: true,
		perSite: false,
	},
	abilities_list: {
		title: 'List abilities of a site',
		description: 'Lists the abilities (tools) the WordPress site offers: Pressley\'s own (pressley/*) and those of other plugins such as Elementor. Returns name, label, description, area and whether it only reads. Then use ability_info for the input schema and ability_run to run one.',
		readOnly: true,
		perSite: true,
	},
	ability_info: {
		title: 'Describe an ability',
		description: 'Returns the full description and JSON input schema of one ability, so you can build the input for ability_run.',
		readOnly: true,
		perSite: true,
	},
	ability_run: {
		title: 'Run an ability',
		description: 'Runs one ability on the site with the given input. The site enforces the owner\'s permissions, keeps a copy before every change and logs it; errors explain what to do. For abilities that change something, always put a "summary" (short change-log title in the owner\'s language) in the input.',
		readOnly: false,
		destructive: true,
		perSite: true,
	},
	site_detect: {
		title: 'Detect how the site is built',
		description: 'Call this first on a site. Describes the site: name, builder (blocks, classic, Elementor), WooCommerce, the connected user\'s rights, and in plugin mode which areas the owner allows.',
		readOnly: true,
		perSite: true,
	},
	content_list: {
		title: 'List pages and posts',
		description: 'Lists pages (default), posts or another content type, most recently changed first, with ID, title, status and builder.',
		readOnly: true,
		perSite: true,
	},
	content_get: {
		title: 'Read a page or post',
		description: 'Returns one page or post with its raw content, so you can copy exact text for content_update replacements.',
		readOnly: true,
		perSite: true,
	},
	content_find: {
		title: 'Find text across the site',
		description: 'Searches titles and content of pages and posts for a piece of text and returns where it appears, with snippets. Use it to locate what a request refers to, e.g. "lunch menu".',
		readOnly: true,
		perSite: true,
	},
	content_update: {
		title: 'Update a page or post',
		description: 'Changes a page or post. For small edits pass "replacements" (exact search → replace, copied from content_get); pass "content" only to rewrite everything. A copy of the previous values is kept before the write and the change can be undone with change_undo. Scripts, event handlers and javascript: links are refused. Always pass "summary": a short change-log title in the owner\'s language.',
		readOnly: false,
		destructive: false,
		perSite: true,
	},
	media_list: {
		title: 'List media files',
		description: 'Lists images and other files in the media library with ID, title, URL, type and alt text.',
		readOnly: true,
		perSite: true,
	},
	changes_list: {
		title: 'List recent changes',
		description: 'The change log, newest first: what changed, where, before and after, and whether it is still applied. Use the id with change_undo.',
		readOnly: true,
		perSite: true,
	},
	change_undo: {
		title: 'Undo a change',
		description: 'Puts back the version from before a change (by change id). In light mode it refuses when the page was edited again since, unless "force" is true.',
		readOnly: false,
		destructive: false,
		perSite: true,
	},
	wpcli_run: {
		title: 'Run an allowed WP-CLI command',
		description: 'Runs one WP-CLI command over SSH on a managed server, from a fixed allow-list: cache flush, core version, core check-update, core update-db, plugin list, plugin update <slug>, theme list, theme update <slug>, rewrite flush, elementor flush-css, option get <name>. Database, eval, shell, config, user and package commands are refused. Updates are recorded in the site\'s change log.',
		readOnly: false,
		destructive: true,
		perSite: true,
	},
};

/** Ability each common tool maps to on a plugin site. */
export const PLUGIN_EQUIVALENT: Partial<Record<StaticToolName, string>> = {
	site_detect: 'pressley/site-detect',
	content_list: 'pressley/content-list',
	content_get: 'pressley/content-get',
	content_find: 'pressley/content-find',
	content_update: 'pressley/content-update',
	media_list: 'pressley/media-list',
	changes_list: 'pressley/changes-list',
	change_undo: 'pressley/change-undo',
};

export const LIGHT_TOOLS: StaticToolName[] = [ 'site_detect', 'content_list', 'content_get', 'content_find', 'content_update', 'media_list', 'changes_list', 'change_undo' ];
export const ABILITY_TOOLS: StaticToolName[] = [ 'abilities_list', 'ability_info', 'ability_run' ];

/** zod object for a static tool, with "site" when the server serves several sites. */
export function toolSchema( name: StaticToolName, multi: boolean ): z.ZodObject {
	const shape = shapes[ name ] as Record<string, z.ZodType>;
	return z.object( multi && META[ name ].perSite ? { site: siteArg, ...shape } : shape ).strict();
}

export function jsonSchema( schema: z.ZodType ): Record<string, unknown> {
	const json = z.toJSONSchema( schema, { target: 'draft-7', io: 'input' } ) as Record<string, unknown>;
	delete json.$schema;
	return json;
}
