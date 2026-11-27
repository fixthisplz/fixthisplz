import type { ReportContext } from "@fixthisplz/schema";
import type { Config } from "../src/server/config.js";
import type { HubDatabase } from "../src/server/db/database.js";
import { storeReport } from "../src/server/ingest/store.js";
import { reporterEmailCrypto } from "../src/server/reporter-email.js";
import { screenshotSealer } from "../src/server/screenshots.js";

/** A context report.schema.json accepts, as the widget sends it. */
export const CONTEXT: ReportContext = {
	schema_version: 1,
	widget_version: "0.1.0",
	url: "https://shop.example.com/cart?coupon=…",
	title: "Cart – Example shop",
	locale: "fr-FR",
	timezone: "Europe/Paris",
	user_agent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
	viewport: "1280x720",
	element: null,
	console: [],
	network: [],
};

/**
 * The header of a JPEG declaring this size: SOI, an APP0 segment, the frame header (`sof`, baseline by default),
 * the scan header, a byte of scan data and EOI. Enough for the hub's checks, not for an image viewer.
 */
export function jpeg(width: number, height: number, sof = 0xc0): Uint8Array<ArrayBuffer> {
	const app0 = [
		0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
	];
	const frame = [
		0xff,
		sof,
		0x00,
		0x0b,
		0x08,
		height >> 8,
		height & 0xff,
		width >> 8,
		width & 0xff,
		0x01,
		0x01,
		0x11,
		0x00,
	];
	const scan = [0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x2a];
	return Uint8Array.from([0xff, 0xd8, ...app0, ...frame, ...scan, 0xff, 0xd9]);
}

/** What `addReport()` may set on the report it stores. */
export interface ReportOptions {
	description?: string;
	reporterEmail?: string;
	/** Stores a screenshot with the report. */
	screenshot?: boolean;
}

/** Stores a report in a project as the public endpoint does (`storeReport()`), and answers its id. */
export async function addReport(
	hub: { db: HubDatabase; config: Config },
	projectId: number,
	options: ReportOptions = {},
): Promise<number> {
	const deps = {
		db: hub.db,
		dataDir: hub.config.dataDir,
		reporterEmail: reporterEmailCrypto(hub.config),
		screenshotSealer: screenshotSealer(hub.config),
		log: () => {},
	};
	const stored = await storeReport(deps, projectId, {
		description: options.description ?? "The pay button does nothing.",
		context: CONTEXT,
		...(options.reporterEmail === undefined ? {} : { reporterEmail: options.reporterEmail }),
		...(options.screenshot ? { screenshot: jpeg(640, 480) } : {}),
	});
	if ("refusal" in stored) throw new Error(`Report not stored: ${stored.refusal.error.code}`);
	return stored.id;
}
