import { join } from "node:path";

/** The folder of the reports' screenshots, in the data folder (spec §4); never served as files. */
export const SCREENSHOTS_FOLDER = "screenshots";

/** Where a report's screenshot is: `<data dir>/screenshots/<id>.jpg`, named after the report's id, never reused. */
export function screenshotPath(dataDir: string, reportId: number): string {
	return join(dataDir, SCREENSHOTS_FOLDER, `${reportId}.jpg`);
}
