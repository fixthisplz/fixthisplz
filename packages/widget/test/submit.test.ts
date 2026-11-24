import assert from "node:assert/strict";
import { errorCodes, type ReportContext } from "@fixthisplz/schema";
import { afterEach, test, vi } from "vitest";
import { LocalError } from "../src/lib/dialog-errors.js";
import { translator } from "../src/lib/i18n.js";
import { catalogs } from "../src/lib/messages.js";
import { sendReport } from "../src/lib/submit.js";
import type { Submission, SubmitTarget } from "../src/options.js";

const t = translator(catalogs, "en", {});
const context = { schema_version: 1, widget_version: "0.0.0" } as ReportContext; // the fields are not read here
const target: SubmitTarget = {
	endpoint: "https://example.test/api/reports",
	headers: { "X-WP-Nonce": "abc" },
	credentials: "include",
};

afterEach(() => {
	vi.unstubAllGlobals();
});

/** Stubs fetch with one answer; returns the calls it received. */
function answer(status: number, body: unknown): Array<[string, RequestInit]> {
	const calls: Array<[string, RequestInit]> = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		calls.push([url, init]);
		return new Response(body === undefined ? null : JSON.stringify(body), { status });
	});
	return calls;
}

async function refused(promise: Promise<unknown>): Promise<LocalError> {
	const error = await promise.then(
		() => assert.fail("expected a refusal"),
		(e: unknown) => e,
	);
	assert.ok(error instanceof LocalError);
	return error;
}

const refusal = async (promise: Promise<unknown>): Promise<string> => (await refused(promise)).message;

test("endpoint mode posts the protocol v1 multipart fields with the headers and credentials", async () => {
	const calls = answer(201, { id: 42, number: "#42" });
	const screenshot = new Blob(["jpeg"], { type: "image/jpeg" });
	const submission: Submission = {
		description: "Broken",
		context,
		reporterEmail: "me@example.test",
		screenshot,
		captchaToken: "tok",
	};
	assert.equal(await sendReport(target, submission, "", t), "#42");

	const [url, init] = calls[0] ?? assert.fail("no request");
	assert.equal(url, target.endpoint);
	assert.equal(init.method, "POST");
	assert.deepEqual(init.headers, { "X-WP-Nonce": "abc" });
	assert.equal(init.credentials, "include");
	const body = init.body as FormData;
	assert.deepEqual(
		[...body.keys()],
		["description", "context", "reporter_email", "website", "captcha_token", "screenshot"],
	);
	assert.equal(body.get("description"), "Broken");
	assert.deepEqual(JSON.parse(String(body.get("context"))), context);
	assert.equal(body.get("reporter_email"), "me@example.test");
	assert.equal(body.get("website"), "");
	assert.equal(body.get("captcha_token"), "tok");
	const file = body.get("screenshot") as File;
	assert.equal(file.name, "capture.jpg");
	assert.equal(await file.text(), "jpeg");
});

test("endpoint mode leaves out the optional fields it does not have, but always sends the honeypot", async () => {
	const calls = answer(201, { id: 0, number: "" });
	assert.equal(await sendReport(target, { description: "Broken", context }, "bot", t), "");
	const body = calls[0]?.[1].body as FormData;
	assert.deepEqual([...body.keys()], ["description", "context", "website"]);
	assert.equal(body.get("website"), "bot");
});

test("a 422 shows the server's message to the reporter", async () => {
	answer(422, { code: errorCodes.invalid.code, message: "La description est vide.", data: { status: 422 } });
	assert.equal(await refusal(sendReport(target, { description: "x", context }, "", t)), "La description est vide.");
});

test("only the refusals the form can fix (422, failed captcha) leave out the downloads", async () => {
	const cases: Array<[number, unknown, boolean]> = [
		[422, { code: errorCodes.invalid.code, message: "Empty" }, false],
		[403, { code: errorCodes.captchaFailed.code, message: "No" }, false],
		[403, { code: errorCodes.notAllowed.code, message: "No" }, true],
		[429, { code: errorCodes.rateLimited.code, message: "Slow" }, true],
		[500, { code: errorCodes.storeFailed.code, message: "Disk" }, true],
		[200, { ok: true }, true],
	];
	for (const [status, body, offered] of cases) {
		answer(status, body);
		const error = await refused(sendReport(target, { description: "x", context }, "", t));
		assert.equal(error.offerDownloads, offered, String(status));
	}
	vi.stubGlobal("fetch", async () => {
		throw new TypeError("Failed to fetch");
	});
	assert.equal((await refused(sendReport(target, { description: "x", context }, "", t))).offerDownloads, true);
});

test("other refusals show the translated message of their status and code", async () => {
	const cases: Array<[number, unknown, string]> = [
		[403, { code: errorCodes.notAllowed.code, message: "No" }, t("errorNotAllowed")],
		[403, { code: errorCodes.captchaFailed.code, message: "No" }, t("errorCaptcha")],
		[404, { code: errorCodes.disabled.code, message: "Off" }, t("errorDisabled")],
		[413, { code: errorCodes.tooLarge.code, message: "Big" }, t("errorTooLarge")],
		[429, { code: errorCodes.rateLimited.code, message: "Slow" }, t("errorRateLimit")],
		[500, { code: errorCodes.storeFailed.code, message: "Disk" }, t("errorGeneric")],
		[503, { code: errorCodes.captchaUnavailable.code, message: "Down" }, t("errorCaptchaUnavailable")],
		[502, undefined, t("errorGeneric")],
	];
	for (const [status, body, expected] of cases) {
		answer(status, body);
		assert.equal(await refusal(sendReport(target, { description: "x", context }, "", t)), expected, String(status));
	}
});

test("a network failure shows the generic message", async () => {
	vi.stubGlobal("fetch", async () => {
		throw new TypeError("Failed to fetch");
	});
	assert.equal(await refusal(sendReport(target, { description: "x", context }, "", t)), t("errorGeneric"));
});

test("onSubmit mode hands the typed submission to the callback and shows its number", async () => {
	vi.stubGlobal("fetch", () => assert.fail("no request in onSubmit mode"));
	const received: Submission[] = [];
	const onSubmit = async (submission: Submission) => {
		received.push(submission);
		return { number: "#7" };
	};
	const screenshot = new Blob(["jpeg"]);
	const submission = { description: "Broken", context, screenshot };
	assert.equal(await sendReport({ onSubmit }, submission, "", t), "#7");
	assert.deepEqual(received, [submission]);
	assert.equal(await sendReport({ onSubmit: () => ({ number: "A-1" }) }, submission, "", t), "A-1", "sync callback");
});

test("onSubmit mode drops a submission caught by the honeypot: silent success, callback not called", async () => {
	const onSubmit = () => assert.fail("a filled honeypot never reaches onSubmit");
	assert.equal(await sendReport({ onSubmit }, { description: "x", context }, "https://spam.test", t), "");
});

test("only a 201 with a JSON body is a success (protocol v1)", async () => {
	vi.stubGlobal("fetch", async () => new Response("<html>Log in</html>", { status: 200 }));
	assert.equal(await refusal(sendReport(target, { description: "x", context }, "", t)), t("errorGeneric"));
	answer(200, { id: 1, number: "#1" });
	assert.equal(await refusal(sendReport(target, { description: "x", context }, "", t)), t("errorGeneric"));
	vi.stubGlobal("fetch", async () => new Response("Created", { status: 201 }));
	assert.equal(await refusal(sendReport(target, { description: "x", context }, "", t)), t("errorGeneric"));
});

test("onSubmit mode shows the generic message when the callback throws, and no number without one", async () => {
	const failing = async () => {
		throw new Error("backend down");
	};
	assert.equal(
		await refusal(sendReport({ onSubmit: failing }, { description: "x", context }, "", t)),
		t("errorGeneric"),
	);
	const noNumber = async () => ({}) as { number: string };
	assert.equal(await sendReport({ onSubmit: noNumber }, { description: "x", context }, "", t), "");
});
