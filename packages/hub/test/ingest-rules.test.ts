import { errorCodes, limits } from "@fixthisplz/schema";
import { describe, expect, it } from "vitest";
import { readLimitedBody } from "../src/server/ingest/body.js";
import { jpegSize } from "../src/server/ingest/jpeg.js";
import { submissionLocale, submissionMessage } from "../src/server/ingest/messages.js";
import { addressBucket, WindowLimit } from "../src/server/ingest/rate-limit.js";
import { readSubmission } from "../src/server/ingest/submission.js";
import { CONTEXT, jpeg } from "./report-fixtures.js";

const formOf = (fields: Record<string, string | Blob>) => {
	const form = new FormData();
	for (const [name, value] of Object.entries(fields)) form.append(name, value);
	return form;
};
const valid = { description: "The pay button does nothing.", context: JSON.stringify(CONTEXT) };

describe("readSubmission", () => {
	it("reads a minimal submission, trimming the description", async () => {
		expect(await readSubmission(formOf({ ...valid, description: "  Broken  \n" }))).toEqual({
			submission: { description: "Broken", context: CONTEXT },
		});
	});

	it("reads the e-mail (trimmed) and the screenshot's bytes, and ignores an empty e-mail and captcha token", async () => {
		const bytes = jpeg(10, 10);
		const result = await readSubmission(
			formOf({ ...valid, reporter_email: " ada@example.com ", captcha_token: "x", screenshot: new Blob([bytes]) }),
		);

		expect(result).toEqual({
			submission: {
				description: valid.description,
				context: CONTEXT,
				reporterEmail: "ada@example.com",
				screenshot: bytes,
			},
		});
		expect(await readSubmission(formOf({ ...valid, reporter_email: "  " }))).toEqual({
			submission: { description: valid.description, context: CONTEXT },
		});
	});

	it("keeps the text as typed but with LF newlines and without control characters", async () => {
		const result = await readSubmission(formOf({ ...valid, description: "Line 1\r\nLine\u0000 2\rtab\there" }));

		expect(result).toMatchObject({ submission: { description: "Line 1\nLine 2\ntab\there" } });
	});

	it("drops a submission whose honeypot is filled, whatever else it holds", async () => {
		expect(await readSubmission(formOf({ website: "https://spam.example" }))).toEqual({ dropped: true });
	});

	it.each([
		["no description", { context: valid.context }, "description"],
		["a blank description", { ...valid, description: " \n\t " }, "description"],
		[
			"a description over its limit",
			{ ...valid, description: "é".repeat(limits.descriptionLength + 1) },
			"description",
		],
		["an invalid e-mail", { ...valid, reporter_email: "not an e-mail" }, "email"],
		["an e-mail over its limit", { ...valid, reporter_email: `${"a".repeat(64)}@${"b".repeat(190)}.com` }, "email"],
		[
			"a context over its limit",
			{ ...valid, context: JSON.stringify({ x: "a".repeat(limits.contextBytes) }) },
			"contextTooLarge",
		],
	] as const)("refuses %s as fixthisplz_invalid", async (_case, fields, message) => {
		expect(await readSubmission(formOf(fields))).toEqual({ refusal: { error: errorCodes.invalid, message } });
	});

	it("accepts a description of exactly the limit, counted in characters", async () => {
		const description = "é".repeat(limits.descriptionLength);

		expect(await readSubmission(formOf({ ...valid, description }))).toMatchObject({ submission: { description } });
	});

	it.each([
		["no context", { description: valid.description }],
		["a context that is not JSON", { ...valid, context: "{oops" }],
		["a context the schema refuses", { ...valid, context: JSON.stringify({ ...CONTEXT, schema_version: 2 }) }],
		["a context with an unknown key", { ...valid, context: JSON.stringify({ ...CONTEXT, wp_page: "page:1" }) }],
		["a context sent as a file", { ...valid, context: new Blob([valid.context]) }],
	])("refuses %s as fixthisplz_invalid_context", async (_case, fields) => {
		expect(await readSubmission(formOf(fields))).toEqual({
			refusal: { error: errorCodes.invalidContext, message: "contextInvalid" },
		});
	});

	it.each([
		["a screenshot sent as text", "not a file"],
		["an empty file", new Blob([])],
		["a PNG", new Blob([Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])], { type: "image/jpeg" })],
		["a JPEG signature without a frame header", new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xd9])])],
		["a JPEG over the pixel limit", new Blob([jpeg(8000, 5001)])],
	])("refuses %s as fixthisplz_bad_type", async (_case, screenshot) => {
		expect(await readSubmission(formOf({ ...valid, screenshot }))).toEqual({
			refusal: { error: errorCodes.badType, message: "screenshotType" },
		});
	});

	it("refuses a screenshot over its byte limit with a 413", async () => {
		const screenshot = new Blob([jpeg(10, 10), new Uint8Array(limits.screenshotBytes)]);

		expect(await readSubmission(formOf({ ...valid, screenshot }))).toEqual({
			refusal: { error: errorCodes.tooLarge, message: "screenshotTooLarge" },
		});
	});

	it("checks the fields in order: description, e-mail, context, screenshot", async () => {
		const result = await readSubmission(
			formOf({ description: "", reporter_email: "bad", context: "{", screenshot: "x" }),
		);

		expect(result).toMatchObject({ refusal: { message: "description" } });
	});
});

describe("jpegSize", () => {
	it("reads the width and height of the frame header, after other segments", () => {
		expect(jpegSize(jpeg(1280, 720))).toEqual({ width: 1280, height: 720 });
	});

	it("reads a progressive frame header too", () => {
		expect(jpegSize(jpeg(3, 4, 0xc2))).toEqual({ width: 3, height: 4 });
	});

	it.each([
		["no JPEG signature", Uint8Array.from([0x00, 0xd8, 0xff, 0xc0])],
		["a truncated segment", jpeg(10, 10).subarray(0, 12)],
		["the scan before any frame header", Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02])],
		["a zero width", jpeg(0, 10)],
	])("answers undefined for %s", (_case, bytes) => {
		expect(jpegSize(bytes)).toBeUndefined();
	});
});

describe("submissionLocale", () => {
	it.each([
		[undefined, "en"],
		["", "en"],
		["fr-FR,fr;q=0.9,en;q=0.8", "fr"],
		["de-DE, fr;q=0.5, en;q=0.7", "en"],
		["de, FR-ca;q=0.3", "fr"],
		["en;q=0, fr;q=0.1", "fr"],
		["*", "en"],
	])("picks %s as %s", (header, locale) => {
		expect(submissionLocale(header)).toBe(locale);
	});
});

describe("submissionMessage", () => {
	it("says the description limit in the reporter's language", () => {
		expect(submissionMessage("description", "en")).toBe("The description is required (5,000 characters maximum).");
		expect(submissionMessage("description", "fr")).toBe("La description est requise (5 000 caractères maximum).");
	});

	it("has a French text for every English one", () => {
		expect(submissionMessage("email", "fr")).toBe("L’adresse e-mail de contact n’est pas valide.");
	});
});

describe("WindowLimit", () => {
	it("allows max takes per key within the window, then refuses until the oldest leaves it", () => {
		let now = 0;
		const limit = new WindowLimit(2, 1000, () => now);

		expect([limit.take("a"), limit.take("a"), limit.take("a"), limit.take("b")]).toEqual([true, true, false, true]);
		expect(limit.isFull("a")).toBe(true);
		now = 999;
		expect(limit.take("a")).toBe(false);
		now = 1000;
		expect(limit.isFull("a")).toBe(false);
		expect(limit.take("a")).toBe(true);
	});

	it("reads its max and window on every take when given as functions, so a changed setting applies at once", () => {
		let now = 0;
		let max = 1;
		let windowMs = 1000;
		const limit = new WindowLimit(
			() => max,
			() => windowMs,
			() => now,
		);
		limit.take("a");

		expect(limit.take("a")).toBe(false);
		max = 2;
		expect(limit.take("a")).toBe(true);
		now = 1500;
		windowMs = 2000;
		expect(limit.isFull("a")).toBe(true);
	});

	it("does not count a refused take", () => {
		let now = 0;
		const limit = new WindowLimit(1, 1000, () => now);
		limit.take("a");
		now = 500;
		limit.take("a");
		now = 1000;

		expect(limit.take("a")).toBe(true);
	});

	it("forgets keys whose takes all left the window", () => {
		let now = 0;
		const limit = new WindowLimit(1, 1000, () => now);
		limit.take("a");
		now = 2000;
		limit.take("b");

		expect(limit.size).toBe(1);
	});

	it("sweeps stale keys at most once a window, so a take does not walk every key", () => {
		let now = 0;
		const limit = new WindowLimit(1, 1000, () => now);
		limit.take("a");
		now = 1;
		limit.take("b");
		now = 1000;
		limit.take("c");
		now = 1500;
		limit.take("d");

		// "a" went at the sweep of 1000; "b", stale since 1001, waits for the sweep of 2000.
		expect(limit.size).toBe(3);
		now = 2000;
		limit.take("e");
		expect(limit.size).toBe(2);
	});
});

describe("addressBucket", () => {
	it("keeps an IPv4 address as it is", () => {
		expect(addressBucket("203.0.113.7")).toBe("203.0.113.7");
	});

	it("answers the IPv4 address of an IPv4-mapped IPv6 one, in either notation", () => {
		expect(addressBucket("::ffff:203.0.113.7")).toBe("203.0.113.7");
		expect(addressBucket("::FFFF:cb00:7107")).toBe("203.0.113.7");
	});

	it("answers the /64 prefix of an IPv6 address, whatever its notation and zone", () => {
		const bucket = "2001:db8:1:2::/64";
		expect(addressBucket("2001:db8:1:2:3:4:5:6")).toBe(bucket);
		expect(addressBucket("2001:0DB8:0001:0002:ffff::1")).toBe(bucket);
		expect(addressBucket("2001:db8:1:2::")).toBe(bucket);
		expect(addressBucket("2001:db8::1")).toBe("2001:db8:0:0::/64");
		expect(addressBucket("::1")).toBe("0:0:0:0::/64");
		expect(addressBucket("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
		expect(addressBucket("64:ff9b::192.0.2.1")).toBe("64:ff9b:0:0::/64");
	});

	it("keeps anything that is not an address as it is", () => {
		expect(addressBucket("unknown")).toBe("unknown");
	});
});

describe("readLimitedBody", () => {
	const stream = (...chunks: number[]) =>
		new ReadableStream<Uint8Array>({
			start(controller) {
				for (const size of chunks) controller.enqueue(new Uint8Array(size).fill(1));
				controller.close();
			},
		});

	it("answers every byte up to the limit", async () => {
		expect(await readLimitedBody(stream(3, 4), 7)).toEqual(new Uint8Array(7).fill(1));
	});

	it("answers undefined as soon as the bytes pass the limit, and stops reading", async () => {
		let pulled = 0;
		const endless = new ReadableStream<Uint8Array>({
			pull(controller) {
				pulled += 1;
				controller.enqueue(new Uint8Array(4));
			},
		});

		expect(await readLimitedBody(endless, 10)).toBeUndefined();
		expect(pulled).toBeLessThan(10);
	});

	it("answers no bytes for no body", async () => {
		expect(await readLimitedBody(null, 10)).toEqual(new Uint8Array(0));
	});
});
