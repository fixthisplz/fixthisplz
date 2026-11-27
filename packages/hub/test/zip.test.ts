import { crc32 } from "node:zlib";
import { describe, expect, it } from "vitest";
import { zipFiles } from "../src/server/zip.js";
import { readZip } from "./zip-reader.js";

describe("zipFiles", () => {
	it("stores each file with its CRC-32 and size, in order, readable through the central directory", () => {
		const zip = zipFiles(
			[
				{ name: "reports.json", data: Buffer.from("hello") },
				{ name: "screenshots/3-12.jpg", data: Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]) },
			],
			new Date("2026-11-26T10:20:30Z"),
		);

		const entries = readZip(zip);
		expect(entries.map(({ name, crc, size }) => ({ name, crc, size }))).toEqual([
			{ name: "reports.json", crc: 0x3610a686, size: 5 },
			{ name: "screenshots/3-12.jpg", crc: crc32(Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])), size: 4 },
		]);
		expect(entries[0]?.data.toString()).toBe("hello");
	});

	it("marks names as UTF-8", () => {
		const zip = zipFiles([{ name: "é.json", data: Buffer.from("{}") }], new Date("2026-11-26T10:20:30Z"));
		expect(zip.readUInt16LE(6) & 0x0800).toBe(0x0800);
		expect(readZip(zip)[0]?.name).toBe("é.json");
	});

	it("writes an empty archive without a file", () => {
		expect(readZip(zipFiles([], new Date()))).toEqual([]);
	});
});
