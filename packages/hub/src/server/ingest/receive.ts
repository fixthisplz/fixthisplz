import { errorCodes, maskContext, type SubmissionSuccess } from "@fixthisplz/schema";
import { normalizeOrigin } from "../../shared/origins.js";
import { listOrigins, type ProjectRow, projectForPublicKey, projectHoldingKey, projectMasking } from "../projects.js";
import { readLimitedBody } from "./body.js";
import type { Refusal } from "./messages.js";
import { addressBucket, type ReportLimits } from "./rate-limit.js";
import { type StoreDeps, storeReport } from "./store.js";
import { readSubmission } from "./submission.js";

/** The largest request the public endpoint reads (spec §7.1): a 5 MiB screenshot and the text fields fit. */
export const MAX_SUBMISSION_BYTES = 6 * 1024 * 1024;

const MULTIPART = /^multipart\/form-data\s*;/i;

/** What `receiveReport()` needs: the store's dependencies and the in-memory rate limits. */
export interface ReceiveDeps extends StoreDeps {
	limits: ReportLimits;
}

/** A report as the public endpoint receives it, without anything from HTTP but what the rules read. */
export interface IncomingReport {
	/** The client's address (`clientAddress()`), for the rate limit only: never stored or logged. */
	address: string;
	contentType: string | undefined;
	contentLength: string | undefined;
	body: ReadableStream<Uint8Array> | null;
}

/** The answer: `201` with the stored report (`{ id: 0, number: "" }` for a filled honeypot), or a refusal. */
export type ReceiveOutcome = { success: SubmissionSuccess } | { refusal: Refusal };

/**
 * The project a key opens for this `Origin`: a known, unarchived key (the replaced one within its grace), and an
 * origin among the project's allowed ones, answered as the browser sent it: CORS is granted to it only (spec §7.1).
 * A key that no longer opens its project is refused as disabled, with that `origin` too when the project allows it,
 * so the widget on the project's own site can read the answer and say that reporting is switched off.
 */
export function projectForOrigin(
	db: StoreDeps["db"],
	publicKey: string,
	origin: string | undefined,
):
	| { project: ProjectRow; origin: string }
	| { refusal: Refusal<typeof errorCodes.disabled | typeof errorCodes.notAllowed>; origin?: string } {
	const normalized = origin === undefined ? undefined : normalizeOrigin(origin);
	const allows = (project: ProjectRow) => normalized !== undefined && listOrigins(db, project.id).includes(normalized);
	const project = projectForPublicKey(db, publicKey);
	if (!project) {
		const holder = projectHoldingKey(db, publicKey);
		const disabled = { error: errorCodes.disabled, message: "disabled" } as const;
		return origin !== undefined && holder && allows(holder) ? { refusal: disabled, origin } : { refusal: disabled };
	}
	if (origin === undefined || !allows(project)) {
		return { refusal: { error: errorCodes.notAllowed, message: "notAllowed" } };
	}
	return { project, origin };
}

/**
 * Receives a submission (protocol v1, spec §7.1) for the project `projectForOrigin()` allowed, checked in this order:
 * the client address's rate limit (every request counts, an IPv6 address by its /64), the project's (only stored reports count), the size (refused above
 * `MAX_SUBMISSION_BYTES` before parsing, by `Content-Length` and by counting the bytes), then the fields. The context
 * is masked again with the project's setting before it is stored, so a hand-made request cannot skip the widget's
 * masking (protocol V0 §5.2); what the widget masked with the same setting comes through unchanged.
 */
export async function receiveReport(
	deps: ReceiveDeps,
	project: ProjectRow,
	incoming: IncomingReport,
): Promise<ReceiveOutcome> {
	const projectKey = String(project.id);
	const rateLimited = { refusal: { error: errorCodes.rateLimited, message: "rateLimited" } } as const;
	if (!deps.limits.perAddress.take(addressBucket(incoming.address)) || deps.limits.perProject.isFull(projectKey))
		return rateLimited;

	const tooLarge = { refusal: { error: errorCodes.tooLarge, message: "requestTooLarge" } } as const;
	if (Number(incoming.contentLength) > MAX_SUBMISSION_BYTES) return tooLarge;
	const unreadable = { refusal: { error: errorCodes.invalid, message: "unreadable" } } as const;
	if (!MULTIPART.test(incoming.contentType ?? "")) return unreadable;
	const bytes = await readLimitedBody(incoming.body, MAX_SUBMISSION_BYTES);
	if (!bytes) return tooLarge;
	let form: FormData;
	try {
		form = await new Request("http://hub.invalid/", {
			method: "POST",
			headers: { "content-type": incoming.contentType ?? "" },
			body: bytes,
		}).formData();
	} catch {
		return unreadable;
	}

	const result = await readSubmission(form);
	if ("dropped" in result) return { success: { id: 0, number: "" } };
	if ("refusal" in result) return result;
	// Checked again here: other submissions of the project may have been stored while this one was read.
	if (!deps.limits.perProject.take(projectKey)) return rateLimited;
	const { submission } = result;
	const masked = { ...submission, context: maskContext(submission.context, projectMasking(project)) };
	const stored = await storeReport(deps, project.id, masked);
	return "refusal" in stored ? stored : { success: stored };
}
