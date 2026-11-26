import { describe, expect, it } from "vitest";
import {
	checkWebhookUrl,
	isPublicAddress,
	pinnedLookup,
	type Resolve,
	urlHint,
} from "../src/server/notify/webhook-url.js";

const PUBLIC_V4 = "93.184.215.14";
const PUBLIC_V6 = "2606:2800:21f:cb07:6820:80da:af6b:8b2c";

/** A resolver answering these addresses for every host. */
const resolvesTo =
	(...addresses: string[]): Resolve =>
	async () =>
		addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

const unresolvable: Resolve = async () => {
	throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" });
};

describe("isPublicAddress()", () => {
	it.each([
		"0.0.0.0",
		"10.1.2.3",
		"100.64.0.1",
		"127.0.0.1",
		"169.254.169.254",
		"172.16.0.1",
		"172.31.255.255",
		"192.0.0.8",
		"192.0.2.1",
		"192.168.1.1",
		"198.18.0.1",
		"198.51.100.1",
		"203.0.113.5",
		"224.0.0.1",
		"240.0.0.1",
		"255.255.255.255",
		"::",
		"::1",
		"fc00::1",
		"fd12:3456::1",
		"fe80::1",
		"fe80::1%eth0",
		"fec0::1",
		"ff02::1",
		"2001:db8::1",
		"100::1",
		"::ffff:127.0.0.1",
		"::ffff:7f00:1",
		"::ffff:10.0.0.1",
		"::ffff:0:a00:1",
		"64:ff9b::127.0.0.1",
		"64:ff9b::a9fe:a9fe",
		"64:ff9b:1::1",
		"not an address",
	])("refuses %s", (address) => {
		expect(isPublicAddress(address)).toBe(false);
	});

	it.each([PUBLIC_V4, "1.1.1.1", "172.32.0.1", PUBLIC_V6, "::ffff:93.184.215.14", "64:ff9b::808:808"])(
		"accepts %s",
		(address) => {
			expect(isPublicAddress(address)).toBe(true);
		},
	);
});

describe("checkWebhookUrl()", () => {
	const strict = { resolve: resolvesTo(PUBLIC_V4), allowLocal: false };

	it("accepts an https URL whose every address is public, without its fragment", async () => {
		expect(await checkWebhookUrl("https://hooks.example.com/services/T0/B1/abcd#part", strict)).toEqual({
			ok: true,
			url: "https://hooks.example.com/services/T0/B1/abcd",
		});
	});

	it.each([
		"http://hooks.example.com/x",
		"ftp://hooks.example.com/x",
		"https://user:pass@hooks.example.com/x",
		"not a url",
	])("refuses %s for its scheme", async (url) => {
		expect(await checkWebhookUrl(url, strict)).toEqual({ reason: "scheme" });
	});

	it("refuses a host with one private address among public ones", async () => {
		const resolve = resolvesTo(PUBLIC_V4, "10.0.0.7");

		expect(await checkWebhookUrl("https://hooks.example.com/x", { resolve, allowLocal: false })).toEqual({
			reason: "private",
		});
	});

	it.each([
		"https://127.0.0.1/x",
		"https://[::1]/x",
		"https://[::ffff:169.254.169.254]/x",
		"https://[64:ff9b::a00:1]/x",
		"https://0x7f000001/x",
		"https://2130706433/x",
	])("refuses the private IP literal %s without resolving it", async (url) => {
		expect(await checkWebhookUrl(url, { resolve: unresolvable, allowLocal: false })).toEqual({ reason: "private" });
	});

	it("refuses a host that does not resolve", async () => {
		expect(await checkWebhookUrl("https://nowhere.example/x", { resolve: unresolvable, allowLocal: false })).toEqual({
			reason: "unresolvable",
		});
	});

	it("accepts http and loopback addresses only with local webhooks allowed", async () => {
		const local = { resolve: resolvesTo("127.0.0.1"), allowLocal: true };

		expect(await checkWebhookUrl("http://localhost:8080/hook", local)).toEqual({
			ok: true,
			url: "http://localhost:8080/hook",
		});
		expect(await checkWebhookUrl("http://127.0.0.1:8080/hook", local)).toMatchObject({ ok: true });
		expect(await checkWebhookUrl("http://localhost:8080/hook", { ...local, allowLocal: false })).toEqual({
			reason: "scheme",
		});
		expect(await checkWebhookUrl("https://localhost:8080/hook", { ...local, allowLocal: false })).toEqual({
			reason: "private",
		});
	});
});

describe("pinnedLookup()", () => {
	const lookup = (resolve: Resolve, allowLocal: boolean, all: boolean) =>
		new Promise<{ error: NodeJS.ErrnoException | null; result: unknown }>((done) => {
			pinnedLookup(resolve, allowLocal)("hooks.example.com", { all }, (error, address, family) =>
				done({ error, result: all ? address : { address, family } }),
			);
		});

	it("answers the resolved addresses when they are all public, in the form asked", async () => {
		const resolve = resolvesTo(PUBLIC_V4, PUBLIC_V6);

		expect(await lookup(resolve, false, true)).toEqual({
			error: null,
			result: [
				{ address: PUBLIC_V4, family: 4 },
				{ address: PUBLIC_V6, family: 6 },
			],
		});
		expect(await lookup(resolve, false, false)).toEqual({ error: null, result: { address: PUBLIC_V4, family: 4 } });
	});

	it("refuses at connect time a host that now resolves to a private address (DNS rebinding)", async () => {
		const { error } = await lookup(resolvesTo("127.0.0.1"), false, true);

		expect(error?.code).toBe("EWEBHOOKPRIVATE");
	});

	it("lets a private address through with local webhooks allowed", async () => {
		expect(await lookup(resolvesTo("127.0.0.1"), true, false)).toEqual({
			error: null,
			result: { address: "127.0.0.1", family: 4 },
		});
	});

	it("passes a resolution failure on", async () => {
		const { error } = await lookup(unresolvable, false, true);

		expect(error?.code).toBe("ENOTFOUND");
	});
});

describe("urlHint()", () => {
	it.each([
		["https://hooks.slack.com/services/T0/B1/xyza1b2", "hooks.slack.com/…/a1b2"],
		["https://discord.com/api/webhooks/1/token/", "discord.com/…/oken"],
		["https://example.com/", "example.com"],
		["http://localhost:8080/hook", "localhost:8080/…/hook"],
	])("shows %s as %s", (url, hint) => {
		expect(urlHint(url)).toBe(hint);
	});
});
