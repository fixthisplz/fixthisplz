import { errorCodes, limits, type ReportContext } from "@fixthisplz/schema";
import schema from "@fixthisplz/schema/report.schema.json" with { type: "json" };
import Ajv2020, { type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { jpegSize } from "./jpeg.js";
import type { Refusal, SubmissionMessage } from "./messages.js";

// report.schema.json stays the single source of the rules (spec §3): the context and the text fields are checked
// against it, not against a copy.
const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
const validateContext = ajv.compile<ReportContext>(schema);
const field = (name: string) => {
	const validate = ajv.getSchema(`${schema.$id}#/$defs/SubmissionFields/properties/${name}`);
	if (!validate) throw new Error(`report.schema.json has no submission field ${name}`);
	return validate as ValidateFunction<string>;
};
const validDescription = field("description");
const validEmail = field("reporter_email");

// Control characters but tab and line feed (carriage returns become line feeds first).
// biome-ignore lint/suspicious/noControlCharactersInRegex: removing them is the point.
const CONTROL_CHARACTERS = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** A submission that passed every check of the protocol v1 (V0 spec §5.3), ready to store. */
export interface Submission {
	/** Trimmed, with LF newlines and without control characters. */
	description: string;
	/** Trimmed; absent when not given. */
	reporterEmail?: string;
	context: ReportContext;
	/** A JPEG within `limits.screenshotBytes` and `limits.screenshotPixels`. */
	screenshot?: Uint8Array<ArrayBuffer>;
}

/** What a multipart submission gives: a submission, a filled honeypot to drop, or why it is refused. */
export type SubmissionResult = { submission: Submission } | { dropped: true } | { refusal: Refusal };

const refuse = (error: Refusal["error"], message: SubmissionMessage) => ({ refusal: { error, message } });
const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value : undefined);

/**
 * Checks a submission's fields in the order of the plugin: honeypot, description, e-mail, context, screenshot. The
 * screenshot's type is read from its bytes, never from its name or the type the client sent.
 */
export async function readSubmission(form: FormData): Promise<SubmissionResult> {
	if (text(form.get("website"))) return { dropped: true };

	const description = (text(form.get("description")) ?? "")
		.replace(/\r\n?/g, "\n")
		.replace(CONTROL_CHARACTERS, "")
		.trim();
	if (!validDescription(description)) return refuse(errorCodes.invalid, "description");

	const reporterEmail = text(form.get("reporter_email"))?.trim() || undefined;
	if (reporterEmail !== undefined && !validEmail(reporterEmail)) return refuse(errorCodes.invalid, "email");

	const rawContext = text(form.get("context"));
	if (rawContext !== undefined && Buffer.byteLength(rawContext) > limits.contextBytes) {
		return refuse(errorCodes.invalid, "contextTooLarge");
	}
	const context = parseJson(rawContext);
	if (!validateContext(context)) return refuse(errorCodes.invalidContext, "contextInvalid");

	const part = form.get("screenshot");
	let screenshot: Uint8Array<ArrayBuffer> | undefined;
	if (part !== null) {
		if (typeof part === "string") return refuse(errorCodes.badType, "screenshotType");
		if (part.size > limits.screenshotBytes) return refuse(errorCodes.tooLarge, "screenshotTooLarge");
		screenshot = new Uint8Array(await part.arrayBuffer());
		const size = jpegSize(screenshot);
		if (!size || size.width * size.height > limits.screenshotPixels) {
			return refuse(errorCodes.badType, "screenshotType");
		}
	}

	return {
		submission: {
			description,
			context,
			...(reporterEmail === undefined ? {} : { reporterEmail }),
			...(screenshot === undefined ? {} : { screenshot }),
		},
	};
}

function parseJson(raw: string | undefined): unknown {
	if (raw === undefined) return undefined;
	try {
		return JSON.parse(raw);
	} catch {
		return undefined;
	}
}
