/** Markers of a frame header (SOF0 to SOF15), which carries the image size; C4, C8 and CC are other segments. */
const isFrameHeader = (marker: number) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);
const START_OF_SCAN = 0xda;

/**
 * The width and height a JPEG declares in its frame header, read without decoding it; undefined when the bytes do
 * not start with the JPEG signature, end before a frame header, or declare an empty image. Checking the size before
 * anyone decodes the image guards against decompression bombs (`limits.screenshotPixels`).
 */
export function jpegSize(bytes: Uint8Array): { width: number; height: number } | undefined {
	if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return undefined;
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = 2;
	// Each segment: 0xFF, its marker, then a big-endian length that counts itself but not the marker.
	while (offset + 4 <= bytes.length) {
		if (bytes[offset] !== 0xff) return undefined;
		const marker = bytes[offset + 1] as number;
		if (marker === 0xff) {
			offset += 1; // fill byte
			continue;
		}
		if (marker === START_OF_SCAN) return undefined;
		if (isFrameHeader(marker)) {
			if (offset + 9 > bytes.length) return undefined;
			const height = view.getUint16(offset + 5);
			const width = view.getUint16(offset + 7);
			return width > 0 && height > 0 ? { width, height } : undefined;
		}
		offset += 2 + view.getUint16(offset + 2);
	}
	return undefined;
}
