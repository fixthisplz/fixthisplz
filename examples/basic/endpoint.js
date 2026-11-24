// A minimal endpoint for the submission protocol v1 (see @fixthisplz/schema), mounted at /api/reports by
// vite.config.js on the dev and preview servers. It checks each field and answers like a real backend; it keeps a
// summary of each stored report in memory, readable at GET /api/reports/<id> (the screenshot's name, type and size,
// not its bytes). Open /?mode=endpoint to try it; the end-to-end tests use it for the endpoint mode. Not a production
// server.

import { Readable } from "node:stream";
import { errorCodes, limits } from "@fixthisplz/schema";
import schema from "@fixthisplz/schema/report.schema.json" with { type: "json" };
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);

/** Checks a report context against report.schema.json; `validateContext.errors` says why it failed. */
export const validateContext = ajv.compile(schema);

/** Descriptions shorter than this are refused with a 422, to show how the widget displays the server's message. */
export const MIN_DESCRIPTION = 10;

/** Summaries of the stored reports, by id. */
const stored = new Map();

/**
 * Connect middleware, mounted at /api/reports: POST multipart/form-data → 201 { id, number } or an error
 * { code, message }; GET /<id> → the summary of that report.
 */
export async function reportEndpoint(request, response, next) {
	const reply = (status, body) => {
		response.statusCode = status;
		response.setHeader("Content-Type", "application/json");
		response.end(JSON.stringify(body));
	};
	if (request.method === "GET" && /^\/\d+$/.test(request.url)) {
		const report = stored.get(Number(request.url.slice(1)));
		return report ? reply(200, report) : next();
	}
	if (request.method !== "POST") return next();
	const refuse = ({ code, status }, message) => reply(status, { code, message });

	let form;
	try {
		form = await new Request("http://endpoint.local/", {
			method: "POST",
			headers: { "Content-Type": request.headers["content-type"] ?? "" },
			body: Readable.toWeb(request),
			duplex: "half",
		}).formData();
	} catch {
		return refuse(errorCodes.invalid, "The request is not multipart/form-data.");
	}
	// Honeypot filled: the same success as a real one, and the report is dropped.
	if (form.get("website")) return reply(201, { id: 0, number: "" });

	const description = String(form.get("description") ?? "").trim();
	if ([...description].length < MIN_DESCRIPTION) {
		return refuse(errorCodes.invalid, `Please describe the problem in at least ${MIN_DESCRIPTION} characters.`);
	}
	if ([...description].length > limits.descriptionLength) {
		return refuse(errorCodes.invalid, "The description is too long.");
	}
	let context = null;
	try {
		context = JSON.parse(String(form.get("context")));
	} catch {}
	if (!validateContext(context)) return refuse(errorCodes.invalidContext, "The technical context is not valid.");
	const screenshot = form.get("screenshot");
	if (screenshot !== null) {
		if (typeof screenshot === "string" || screenshot.type !== "image/jpeg") {
			return refuse(errorCodes.badType, "The screenshot must be a JPEG image.");
		}
		if (screenshot.size > limits.screenshotBytes) return refuse(errorCodes.tooLarge, "The screenshot is too large.");
	}
	const id = stored.size + 1;
	stored.set(id, {
		fields: [...new Set(form.keys())].sort(),
		description,
		reporterEmail: form.get("reporter_email"),
		context,
		screenshot: screenshot && { name: screenshot.name, type: screenshot.type, size: screenshot.size },
	});
	return reply(201, { id, number: `#${id}` });
}
