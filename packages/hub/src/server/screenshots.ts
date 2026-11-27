import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { keyring, type Sealer, type Secrets } from "./crypto.js";

/** The folder of the reports' screenshots, in the data folder (spec §4); never served as files. */
export const SCREENSHOTS_FOLDER = "screenshots";

/** The sealer of screenshot files (spec §11.1). */
export function screenshotSealer(secrets: Secrets): Sealer {
	return keyring(secrets, "screenshot");
}

/** Where a report's sealed screenshot is: `<data dir>/screenshots/<id>.sealed`, named after the report's id, never reused. */
export function sealedScreenshotPath(dataDir: string, reportId: number): string {
	return join(dataDir, SCREENSHOTS_FOLDER, `${reportId}.sealed`);
}

/** Where a screenshot stored before step 6 is, in clear, until `security.seal_screenshots` seals it. */
export function legacyScreenshotPath(dataDir: string, reportId: number): string {
	return join(dataDir, SCREENSHOTS_FOLDER, `${reportId}.jpg`);
}

/** A temporary file of the screenshots' folder: written first, then renamed, so no screenshot is ever half written. */
export function temporaryScreenshotPath(dataDir: string): string {
	return join(dataDir, SCREENSHOTS_FOLDER, `${randomBytes(16).toString("hex")}.tmp`);
}

/**
 * Seals the JPEG into the report's `<id>.sealed`, through a temporary file. Synchronous on purpose: a caller reads a
 * screenshot then writes it again, and no erasure or removal may run in between and see its file come back.
 */
export function writeScreenshot(dataDir: string, sealer: Sealer, reportId: number, jpeg: Uint8Array): void {
	const temporary = temporaryScreenshotPath(dataDir);
	try {
		writeFileSync(temporary, sealer.sealBytes(jpeg), { flag: "wx" });
		renameSync(temporary, sealedScreenshotPath(dataDir, reportId));
	} finally {
		rmSync(temporary, { force: true });
	}
}

/** The report's screenshot as a JPEG, from its sealed file or else its file from before step 6; undefined when neither exists. */
export async function readScreenshot(dataDir: string, sealer: Sealer, reportId: number): Promise<Buffer | undefined> {
	const sealed = await readFile(sealedScreenshotPath(dataDir, reportId)).catch(missing);
	if (sealed) return sealer.openBytes(sealed);
	return readFile(legacyScreenshotPath(dataDir, reportId)).catch(missing);
}

/** Whether the report's screenshot file exists, under either name. */
export function hasScreenshotFile(dataDir: string, reportId: number): boolean {
	return existsSync(sealedScreenshotPath(dataDir, reportId)) || existsSync(legacyScreenshotPath(dataDir, reportId));
}

/** The names in the screenshots' folder (none before the first screenshot). */
export function listScreenshotFolder(dataDir: string): string[] {
	try {
		return readdirSync(join(dataDir, SCREENSHOTS_FOLDER));
	} catch (error) {
		return missing(error as NodeJS.ErrnoException) ?? [];
	}
}

/** Removes the report's screenshot, under either name. */
export function removeScreenshot(dataDir: string, reportId: number): void {
	rmSync(sealedScreenshotPath(dataDir, reportId), { force: true });
	rmSync(legacyScreenshotPath(dataDir, reportId), { force: true });
}

// Only a missing file is an answer; any other error is thrown.
function missing(error: NodeJS.ErrnoException): undefined {
	if (error.code !== "ENOENT") throw error;
	return undefined;
}
