import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import type { LookupFunction } from "node:net";
import { PRIVATE_ADDRESS_CODE } from "./webhook-url.js";

/** The most of a receiver's answer read (spec §10.2). */
const MAX_ANSWER_BYTES = 4096;

/** The characters of the answer a delivery keeps (`response_excerpt`). */
const EXCERPT_LENGTH = 500;

/**
 * What a post got: a 2xx answer; or a failure with a fixed `error` (never the URL), `permanent` when trying again
 * cannot help (HTTP 4xx other than 408 and 429, a private address), and `retryAfterMs` from a 429 or 503's
 * `Retry-After`.
 */
export type PostOutcome =
	| { ok: true; status: number; ms: number; excerpt: string }
	| {
			ok: false;
			status: number | null;
			ms: number | null;
			excerpt: string | null;
			error: string;
			permanent: boolean;
			retryAfterMs?: number;
	  };

function retryAfterMs(answer: IncomingMessage): number | undefined {
	const header = answer.headers["retry-after"];
	if (!header || (answer.statusCode !== 429 && answer.statusCode !== 503)) return undefined;
	const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
	return Number.isNaN(ms) ? undefined : Math.max(0, ms);
}

function failureOf(status: number, ms: number, excerpt: string, answer: IncomingMessage): PostOutcome {
	const after = retryAfterMs(answer);
	const redirect = status >= 300 && status < 400;
	return {
		ok: false,
		status,
		ms,
		excerpt,
		error: redirect ? `HTTP ${status} (redirects are not followed)` : `HTTP ${status}`,
		permanent: status >= 400 && status < 500 && status !== 408 && status !== 429,
		...(after === undefined ? {} : { retryAfterMs: after }),
	};
}

/**
 * Posts a webhook body (spec §10.2): `https` (`http` only for a URL checked with local webhooks allowed), the
 * connection's addresses checked by `lookup` (`pinnedLookup()`), no redirect followed, the answer read up to 4 KiB,
 * everything within `timeoutMs`.
 */
export function postWebhook({
	url,
	body,
	headers,
	timeoutMs,
	lookup,
}: {
	url: string;
	body: string;
	headers: Record<string, string>;
	timeoutMs: number;
	lookup: LookupFunction;
}): Promise<PostOutcome> {
	const started = Date.now();
	const send = new URL(url).protocol === "http:" ? httpRequest : httpsRequest;
	return new Promise((resolve) => {
		let settled = false;
		const settle = (outcome: PostOutcome) => {
			if (settled) return;
			settled = true;
			clearTimeout(timer);
			resolve(outcome);
		};
		const timer = setTimeout(() => {
			settle({ ok: false, status: null, ms: null, excerpt: null, error: "Timed out", permanent: false });
			outgoing.destroy();
		}, timeoutMs);
		const outgoing = send(url, {
			method: "POST",
			headers: { ...headers, "content-length": String(Buffer.byteLength(body)) },
			lookup,
			agent: false,
		});
		outgoing.on("response", (answer) => {
			const chunks: Buffer[] = [];
			let size = 0;
			const finish = () => {
				const status = answer.statusCode ?? 0;
				const excerpt = Buffer.concat(chunks).subarray(0, MAX_ANSWER_BYTES).toString("utf8").slice(0, EXCERPT_LENGTH);
				const ms = Date.now() - started;
				settle(
					status >= 200 && status < 300 ? { ok: true, status, ms, excerpt } : failureOf(status, ms, excerpt, answer),
				);
				answer.destroy();
			};
			answer.on("data", (chunk: Buffer) => {
				chunks.push(chunk);
				size += chunk.length;
				if (size >= MAX_ANSWER_BYTES) finish();
			});
			answer.on("end", finish);
			answer.on("error", finish);
		});
		outgoing.on("error", (error: NodeJS.ErrnoException) => {
			const permanent = error.code === PRIVATE_ADDRESS_CODE;
			const detail = permanent ? "Address not public" : `Connection failed (${error.code ?? "unknown"})`;
			settle({ ok: false, status: null, ms: null, excerpt: null, error: detail, permanent });
		});
		outgoing.end(body);
	});
}
