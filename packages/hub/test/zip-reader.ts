import { expect } from "vitest";

/** One file of a ZIP, as `readZip()` finds it. */
export interface ZipEntry {
	name: string;
	crc: number;
	size: number;
	data: Buffer;
}

// Reads a store-only ZIP the way an unzip tool does: from the end-of-central-directory record, through the central
// directory, to each local header and its data.
export function readZip(zip: Buffer): ZipEntry[] {
	const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
	expect(end).toBe(zip.length - 22);
	const count = zip.readUInt16LE(end + 10);
	let at = zip.readUInt32LE(end + 16);
	expect(zip.readUInt32LE(end + 12)).toBe(end - at);
	const entries: ZipEntry[] = [];
	for (let index = 0; index < count; index++) {
		expect(zip.readUInt32LE(at)).toBe(0x02014b50);
		expect(zip.readUInt16LE(at + 10)).toBe(0);
		const crc = zip.readUInt32LE(at + 16);
		const size = zip.readUInt32LE(at + 24);
		expect(zip.readUInt32LE(at + 20)).toBe(size);
		const nameLength = zip.readUInt16LE(at + 28);
		const local = zip.readUInt32LE(at + 42);
		const name = zip.toString("utf8", at + 46, at + 46 + nameLength);
		expect(zip.readUInt32LE(local)).toBe(0x04034b50);
		expect(zip.readUInt32LE(local + 14)).toBe(crc);
		const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
		entries.push({ name, crc, size, data: zip.subarray(start, start + size) });
		at += 46 + nameLength;
	}
	return entries;
}
