#!/usr/bin/env node
/**
 * Assembles pressley-intake.json (the importable n8n workflow) from the Code
 * node sources in code/. Edit the sources, then run: node build-workflow.mjs
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname( fileURLToPath( import.meta.url ) );
const code = async ( name ) => readFile( path.join( here, 'code', name ), 'utf8' );

const channelIs = ( value ) => ( {
	conditions: {
		options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
		conditions: [ { id: `channel-${ value }`, leftValue: "={{ $('Resolve site and sign').item.json.channel }}", rightValue: value, operator: { type: 'string', operation: 'equals' } } ],
		combinator: 'and',
	},
	renameOutput: true,
	outputKey: value,
} );

const nodes = [
	{
		id: 'a1', name: 'Email (IMAP)', type: 'n8n-nodes-base.emailReadImap', typeVersion: 2, position: [ 0, 0 ],
		parameters: { mailbox: 'INBOX', postProcessAction: 'read', format: 'simple', options: {} },
		credentials: { imap: { id: '', name: 'Pressley requests mailbox (IMAP)' } },
	},
	{
		id: 'a2', name: 'WhatsApp', type: 'n8n-nodes-base.whatsAppTrigger', typeVersion: 1, position: [ 0, 220 ],
		parameters: { updates: [ 'messages' ] },
		credentials: { whatsAppTriggerApi: { id: '', name: 'WhatsApp Business (trigger)' } },
	},
	{
		id: 'a3', name: 'Form webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [ 0, 440 ],
		webhookId: 'pressley-form',
		parameters: { httpMethod: 'POST', path: 'pressley-form', authentication: 'headerAuth', responseMode: 'responseNode', options: { rawBody: false } },
		credentials: { httpHeaderAuth: { id: '', name: 'Pressley form webhook key' } },
	},
	{ id: 'b1', name: 'Normalize email', type: 'n8n-nodes-base.code', typeVersion: 2, position: [ 260, 0 ], parameters: { language: 'javaScript', jsCode: await code( 'normalize-email.js' ) } },
	{ id: 'b2', name: 'Normalize WhatsApp', type: 'n8n-nodes-base.code', typeVersion: 2, position: [ 260, 220 ], parameters: { language: 'javaScript', jsCode: await code( 'normalize-whatsapp.js' ) } },
	{ id: 'b3', name: 'Normalize form', type: 'n8n-nodes-base.code', typeVersion: 2, position: [ 260, 440 ], parameters: { language: 'javaScript', jsCode: await code( 'normalize-form.js' ) } },
	{ id: 'c1', name: 'Resolve site and sign', type: 'n8n-nodes-base.code', typeVersion: 2, position: [ 520, 220 ], parameters: { language: 'javaScript', jsCode: await code( 'resolve-and-sign.js' ) } },
	{
		id: 'c2', name: 'Known sender?', type: 'n8n-nodes-base.if', typeVersion: 2, position: [ 760, 220 ],
		parameters: {
			conditions: {
				options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
				conditions: [ { id: 'known', leftValue: '={{ $json.ok }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } } ],
				combinator: 'and',
			},
			options: {},
		},
	},
	{
		id: 'd1', name: 'POST to portal intake', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [ 1000, 120 ],
		onError: 'continueRegularOutput',
		parameters: {
			method: 'POST',
			url: '={{ $json.url }}',
			sendHeaders: true,
			headerParameters: { parameters: [
				{ name: 'Content-Type', value: 'application/json' },
				{ name: 'X-Pressley-Signature', value: '={{ $json.signature }}' },
			] },
			sendBody: true,
			contentType: 'raw',
			rawContentType: 'application/json',
			body: '={{ $json.body }}',
			options: { timeout: 15000, redirect: { redirect: { followRedirects: false } } },
		},
	},
	{
		id: 'e1', name: 'Reply by channel', type: 'n8n-nodes-base.switch', typeVersion: 3, position: [ 1240, 120 ],
		parameters: { rules: { values: [ channelIs( 'email' ), channelIs( 'whatsapp' ), channelIs( 'form' ) ] }, options: {} },
	},
	{
		id: 'f1', name: 'Email acknowledgement', type: 'n8n-nodes-base.emailSend', typeVersion: 2.1, position: [ 1480, 0 ],
		parameters: {
			fromEmail: '={{ $vars.PRESSLEY_REPLY_FROM }}',
			toEmail: "={{ $('Resolve site and sign').item.json.reply_to }}",
			subject: '={{ $json.id ? "Request received #" + $json.id : "Request received" }}',
			emailFormat: 'text',
			text: '={{ $json.id ? "We have received your request (#" + $json.id + "). We will let you know when it is done.\\n\\nHem rebut la teva petició (#" + $json.id + "). T\'avisarem quan estigui feta." : "We have received your request. / Hem rebut la teva petició." }}',
			options: { appendAttribution: false },
		},
		credentials: { smtp: { id: '', name: 'Pressley replies (SMTP)' } },
	},
	{
		id: 'f2', name: 'WhatsApp acknowledgement', type: 'n8n-nodes-base.whatsApp', typeVersion: 1, position: [ 1480, 160 ],
		parameters: {
			operation: 'send',
			phoneNumberId: "={{ $('Resolve site and sign').item.json.phone_number_id }}",
			recipientPhoneNumber: "={{ $('Resolve site and sign').item.json.reply_to }}",
			textBody: '={{ $json.id ? "Rebut! Petició #" + $json.id + ". / Received! Request #" + $json.id + "." : "Rebut! / Received!" }}',
			additionalFields: {},
		},
		credentials: { whatsAppApi: { id: '', name: 'WhatsApp Business (send)' } },
	},
	{
		id: 'f3', name: 'Form acknowledgement', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [ 1480, 320 ],
		parameters: {
			respondWith: 'json',
			responseBody: '={{ JSON.stringify( $json.id ? { ok: true, id: $json.id, duplicate: !! $json.duplicate } : { ok: false, error: "The request could not be queued. Please try again later." } ) }}',
			options: { responseCode: '={{ $json.id ? 200 : 502 }}' },
		},
	},
	{
		id: 'g1', name: 'Unknown sender: form?', type: 'n8n-nodes-base.if', typeVersion: 2, position: [ 1000, 380 ],
		parameters: {
			conditions: {
				options: { caseSensitive: true, leftValue: '', typeValidation: 'strict' },
				conditions: [ { id: 'is-form', leftValue: '={{ $json.channel }}', rightValue: 'form', operator: { type: 'string', operation: 'equals' } } ],
				combinator: 'and',
			},
			options: {},
		},
	},
	{
		id: 'g2', name: 'Refuse form', type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position: [ 1240, 360 ],
		parameters: { respondWith: 'json', responseBody: '={{ JSON.stringify( { ok: false, error: "This form is not linked to a site." } ) }}', options: { responseCode: 422 } },
	},
	{ id: 'g3', name: 'Ignore unknown sender', type: 'n8n-nodes-base.noOp', typeVersion: 1, position: [ 1240, 520 ], parameters: {} },
];

const connect = ( to, index = 0 ) => ( { node: to, type: 'main', index } );
const connections = {
	'Email (IMAP)': { main: [ [ connect( 'Normalize email' ) ] ] },
	WhatsApp: { main: [ [ connect( 'Normalize WhatsApp' ) ] ] },
	'Form webhook': { main: [ [ connect( 'Normalize form' ) ] ] },
	'Normalize email': { main: [ [ connect( 'Resolve site and sign' ) ] ] },
	'Normalize WhatsApp': { main: [ [ connect( 'Resolve site and sign' ) ] ] },
	'Normalize form': { main: [ [ connect( 'Resolve site and sign' ) ] ] },
	'Resolve site and sign': { main: [ [ connect( 'Known sender?' ) ] ] },
	'Known sender?': { main: [ [ connect( 'POST to portal intake' ) ], [ connect( 'Unknown sender: form?' ) ] ] },
	'POST to portal intake': { main: [ [ connect( 'Reply by channel' ) ] ] },
	'Reply by channel': { main: [ [ connect( 'Email acknowledgement' ) ], [ connect( 'WhatsApp acknowledgement' ) ], [ connect( 'Form acknowledgement' ) ] ] },
	'Unknown sender: form?': { main: [ [ connect( 'Refuse form' ) ], [ connect( 'Ignore unknown sender' ) ] ] },
};

const workflow = {
	name: 'Pressley — request intake (email, WhatsApp, form)',
	nodes,
	connections,
	settings: { executionOrder: 'v1', saveDataSuccessExecution: 'none', saveDataErrorExecution: 'all' },
	pinData: {},
	meta: { templateCredsSetupCompleted: false },
	tags: [],
};

await writeFile( path.join( here, 'pressley-intake.json' ), JSON.stringify( workflow, null, '\t' ) + '\n' );
console.log( 'pressley-intake.json written' );
