// Just enough of the ZIP format to look inside an uploaded plugin: list the
// central directory and read one entry (stored or deflated). No ZIP64, no
// encryption, no multi-disk archives: a WordPress plugin zip needs none of them.
import { crc32, inflateRawSync } from 'node:zlib';

export class ZipError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = 'ZipError';
	}
}

/**
 * @typedef {object} ZipEntry
 * @property {string} name
 * @property {number} method          0 = stored, 8 = deflated
 * @property {number} flags
 * @property {number} crc
 * @property {number} compressedSize
 * @property {number} size
 * @property {number} localOffset
 */

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 20_000;

/**
 * Read the central directory.
 * @param {Buffer} zip
 * @returns {ZipEntry[]}
 */
export function listZip(zip) {
	if (zip.length < 22 || zip.readUInt32LE(0) !== LOCAL) throw new ZipError('Not a zip file.');
	// The end record is in the last 22 bytes plus at most a 65,535-byte comment.
	let eocd = -1;
	for (let i = zip.length - 22; i >= Math.max(0, zip.length - 22 - 0xffff); i -= 1) {
		if (zip.readUInt32LE(i) === EOCD) {
			eocd = i;
			break;
		}
	}
	if (eocd < 0) throw new ZipError('The zip has no central directory.');
	const count = zip.readUInt16LE(eocd + 10);
	const size = zip.readUInt32LE(eocd + 12);
	const offset = zip.readUInt32LE(eocd + 16);
	if (count === 0xffff || offset === 0xffffffff) throw new ZipError('ZIP64 archives are not supported.');
	if (count > MAX_ENTRIES || offset + size > eocd) throw new ZipError('The zip central directory is damaged.');

	/** @type {ZipEntry[]} */
	const entries = [];
	let p = offset;
	for (let i = 0; i < count; i += 1) {
		if (p + 46 > eocd || zip.readUInt32LE(p) !== CENTRAL) throw new ZipError('The zip central directory is damaged.');
		const nameLength = zip.readUInt16LE(p + 28);
		const extraLength = zip.readUInt16LE(p + 30);
		const commentLength = zip.readUInt16LE(p + 32);
		if (p + 46 + nameLength > eocd) throw new ZipError('The zip central directory is damaged.');
		const flags = zip.readUInt16LE(p + 8);
		entries.push({
			name: zip.toString(flags & 0x800 ? 'utf8' : 'latin1', p + 46, p + 46 + nameLength),
			method: zip.readUInt16LE(p + 10),
			flags,
			crc: zip.readUInt32LE(p + 16),
			compressedSize: zip.readUInt32LE(p + 20),
			size: zip.readUInt32LE(p + 24),
			localOffset: zip.readUInt32LE(p + 42),
		});
		p += 46 + nameLength + extraLength + commentLength;
	}
	return entries;
}

/**
 * The uncompressed bytes of one entry.
 * @param {Buffer} zip
 * @param {ZipEntry} entry
 * @param {number} [maxBytes] refuse entries larger than this
 * @returns {Buffer}
 */
export function readZipEntry(zip, entry, maxBytes = 4 * 1024 * 1024) {
	if (entry.flags & 0x1) throw new ZipError('Encrypted zip entries are not supported.');
	if (entry.size > maxBytes) throw new ZipError(`${entry.name} is too large to read.`);
	const p = entry.localOffset;
	if (p + 30 > zip.length || zip.readUInt32LE(p) !== LOCAL) throw new ZipError('The zip is damaged.');
	const start = p + 30 + zip.readUInt16LE(p + 26) + zip.readUInt16LE(p + 28);
	const end = start + entry.compressedSize;
	if (end > zip.length) throw new ZipError('The zip is damaged.');
	const raw = zip.subarray(start, end);

	let data;
	if (entry.method === 0) data = Buffer.from(raw);
	else if (entry.method === 8) {
		try {
			data = inflateRawSync(raw, { maxOutputLength: maxBytes });
		} catch {
			throw new ZipError(`${entry.name} could not be decompressed.`);
		}
	} else throw new ZipError(`${entry.name} uses an unsupported compression method.`);

	if (data.length !== entry.size || crc32(data) >>> 0 !== entry.crc >>> 0) throw new ZipError(`${entry.name} is damaged (checksum).`);
	return data;
}
