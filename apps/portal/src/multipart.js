// A small, strict multipart/form-data parser (RFC 7578) over a complete,
// size-capped buffer. The caller caps the body size before parsing; this
// module caps the number of parts, the header block of each part and the size
// of text fields. Anything malformed is rejected rather than guessed at.

export class MultipartError extends Error {
	/**
	 * @param {'bad_boundary' | 'malformed' | 'too_many_parts' | 'headers_too_large' | 'field_too_large'} code
	 * @param {string} message
	 */
	constructor(code, message) {
		super(message);
		this.name = 'MultipartError';
		this.code = code;
	}
}

/**
 * @typedef {{ field: string, filename: string, contentType: string, data: Buffer }} UploadedFile
 * @typedef {{ fields: Map<string, string>, files: UploadedFile[] }} MultipartResult
 */

const CRLF = Buffer.from('\r\n');
const HEADER_END = Buffer.from('\r\n\r\n');

/**
 * Extract the boundary from a Content-Type header, or null when the header is
 * not multipart/form-data with a valid boundary.
 * @param {string | undefined} contentType
 * @returns {string | null}
 */
export function boundaryFrom(contentType) {
	if (!contentType) return null;
	const match = /^multipart\/form-data\s*;(?:.*;)?\s*boundary=(?:"([^"]+)"|([^;\s]+))\s*(?:;.*)?$/i.exec(contentType.trim());
	if (!match) return null;
	const boundary = match[1] ?? match[2];
	// RFC 2046: 1-70 characters from a restricted set, not ending in a space.
	if (!/^[0-9A-Za-z'()+_,\-./:=? ]{1,70}$/.test(boundary) || boundary.endsWith(' ')) return null;
	return boundary;
}

/**
 * Parse the parameters of a Content-Disposition header value.
 * @param {string} value
 * @returns {{ type: string, params: Map<string, string> }}
 */
function parseDisposition(value) {
	const semi = value.indexOf(';');
	const type = (semi === -1 ? value : value.slice(0, semi)).trim().toLowerCase();
	const params = new Map();
	const pattern = /;\s*([A-Za-z0-9_*-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;\s]*))/g;
	let match;
	while ((match = pattern.exec(value)) !== null) {
		const name = match[1].toLowerCase();
		const raw = match[2] !== undefined ? match[2].replace(/\\(.)/g, '$1') : match[3];
		if (!params.has(name)) params.set(name, raw);
	}
	return { type, params };
}

/**
 * @param {Buffer} body
 * @param {string} boundary
 * @param {{ maxParts?: number, maxHeaderBytes?: number, maxFieldBytes?: number }} [limits]
 * @returns {MultipartResult}
 */
export function parseMultipart(body, boundary, { maxParts = 20, maxHeaderBytes = 2048, maxFieldBytes = 64 * 1024 } = {}) {
	const delimiter = Buffer.from(`--${boundary}`);
	const partEnd = Buffer.concat([CRLF, delimiter]);
	const fields = new Map();
	/** @type {UploadedFile[]} */
	const files = [];

	// The first delimiter starts the body or follows a preamble line.
	let position = body.indexOf(delimiter);
	if (position === -1 || (position !== 0 && !body.subarray(position - 2, position).equals(CRLF))) {
		throw new MultipartError('malformed', 'Opening boundary not found');
	}
	position += delimiter.length;
	let parts = 0;

	for (;;) {
		// After a delimiter: "--" closes the body, CRLF starts a part.
		if (body[position] === 0x2d && body[position + 1] === 0x2d) break;
		while (body[position] === 0x20 || body[position] === 0x09) position += 1; // transport padding
		if (!body.subarray(position, position + 2).equals(CRLF)) {
			throw new MultipartError('malformed', 'Boundary is not followed by a line break');
		}
		position += 2;

		parts += 1;
		if (parts > maxParts) throw new MultipartError('too_many_parts', 'Too many parts');

		const headerEnd = body.indexOf(HEADER_END, position);
		if (headerEnd === -1) throw new MultipartError('malformed', 'Part headers are not terminated');
		if (headerEnd - position > maxHeaderBytes) throw new MultipartError('headers_too_large', 'Part headers are too large');

		/** @type {Map<string, string>} */
		const headers = new Map();
		for (const line of body.toString('utf8', position, headerEnd).split('\r\n')) {
			const colon = line.indexOf(':');
			if (colon <= 0) throw new MultipartError('malformed', 'Bad part header');
			headers.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim());
		}

		const dataStart = headerEnd + HEADER_END.length;
		const dataEnd = body.indexOf(partEnd, dataStart);
		if (dataEnd === -1) throw new MultipartError('malformed', 'Closing boundary not found');
		const data = body.subarray(dataStart, dataEnd);
		position = dataEnd + partEnd.length;

		const disposition = parseDisposition(headers.get('content-disposition') ?? '');
		const name = disposition.params.get('name');
		if (disposition.type !== 'form-data' || name === undefined) {
			throw new MultipartError('malformed', 'Part has no form-data name');
		}

		const filename = disposition.params.get('filename');
		if (filename !== undefined) {
			// Browsers send an empty file part when nothing was chosen.
			if (filename === '' && data.length === 0) continue;
			files.push({
				field: name,
				filename,
				contentType: (headers.get('content-type') ?? 'application/octet-stream').toLowerCase(),
				data,
			});
		} else {
			if (data.length > maxFieldBytes) throw new MultipartError('field_too_large', 'A form field is too large');
			if (!fields.has(name)) fields.set(name, data.toString('utf8'));
		}
	}

	return { fields, files };
}
