import { crc32 } from "node:zlib";

/** One file of a ZIP archive: its path inside the archive (`/` between folders) and its bytes. */
export interface ZipFile {
	name: string;
	data: Uint8Array;
}

// Version 2.0 (folders), bit 11: the names are UTF-8.
const VERSION = 20;
const UTF8_NAMES = 0x0800;

// The MS-DOS date and time ZIP keeps, in UTC.
function dosTime(at: Date): { time: number; date: number } {
	return {
		time: (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1),
		date: ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate(),
	};
}

/**
 * A ZIP archive of these files, stored without compression (a reporter's export: JPEGs and a small JSON file), each
 * dated `at`. No ZIP64: the archive stays under 4 GiB.
 */
export function zipFiles(files: ZipFile[], at: Date): Buffer {
	const { time, date } = dosTime(at);
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;
	for (const file of files) {
		const name = Buffer.from(file.name, "utf8");
		const crc = crc32(file.data);
		const size = file.data.length;
		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(VERSION, 4);
		local.writeUInt16LE(UTF8_NAMES, 6);
		local.writeUInt16LE(0, 8);
		local.writeUInt16LE(time, 10);
		local.writeUInt16LE(date, 12);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(size, 18);
		local.writeUInt32LE(size, 22);
		local.writeUInt16LE(name.length, 26);
		local.writeUInt16LE(0, 28);
		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(VERSION, 4);
		central.writeUInt16LE(VERSION, 6);
		central.writeUInt16LE(UTF8_NAMES, 8);
		central.writeUInt16LE(0, 10);
		central.writeUInt16LE(time, 12);
		central.writeUInt16LE(date, 14);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(size, 20);
		central.writeUInt32LE(size, 24);
		central.writeUInt16LE(name.length, 28);
		central.writeUInt32LE(offset, 42);
		locals.push(local, name, Buffer.from(file.data.buffer, file.data.byteOffset, size));
		centrals.push(central, name);
		offset += 30 + name.length + size;
	}
	const directory = Buffer.concat(centrals);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(files.length, 8);
	end.writeUInt16LE(files.length, 10);
	end.writeUInt32LE(directory.length, 12);
	end.writeUInt32LE(offset, 16);
	return Buffer.concat([...locals, directory, end]);
}
