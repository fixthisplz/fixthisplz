import { lookup } from "node:dns/promises";
import { BlockList, isIP, isIPv4, isIPv6, type LookupFunction } from "node:net";

/** Every address a host name resolves to; `dns.promises.lookup` with `all` in the hub, a fixed answer in the tests. */
export type Resolve = (host: string) => Promise<{ address: string; family: number }[]>;

/** The system's resolver, every address in the order it answers them. */
export const systemResolve: Resolve = (host) => lookup(host, { all: true, verbatim: true });

/** Why a webhook URL is refused (`hub_webhook_url_invalid`). */
export type UrlRefusal = "scheme" | "private" | "unresolvable";

/** The `code` of the connection error when a host resolves to an address that is not public at connect time. */
export const PRIVATE_ADDRESS_CODE = "EWEBHOOKPRIVATE";

// Private, loopback, link-local, shared, documentation, benchmarking, multicast and reserved ranges (spec §10.2).
const blocked = new BlockList();
for (const [network, prefix] of [
	["0.0.0.0", 8],
	["10.0.0.0", 8],
	["100.64.0.0", 10],
	["127.0.0.0", 8],
	["169.254.0.0", 16],
	["172.16.0.0", 12],
	["192.0.0.0", 24],
	["192.0.2.0", 24],
	["192.88.99.0", 24],
	["192.168.0.0", 16],
	["198.18.0.0", 15],
	["198.51.100.0", 24],
	["203.0.113.0", 24],
	["224.0.0.0", 4],
	["240.0.0.0", 4],
] as const) {
	blocked.addSubnet(network, prefix, "ipv4");
}
for (const [network, prefix] of [
	["::", 128],
	["::1", 128],
	["::ffff:0:0:0", 96],
	["64:ff9b:1::", 48],
	["100::", 64],
	["2001::", 23],
	["2001:db8::", 32],
	["2002::", 16],
	["fc00::", 7],
	["fe80::", 10],
	["fec0::", 10],
	["ff00::", 8],
] as const) {
	blocked.addSubnet(network, prefix, "ipv6");
}

// The eight 16-bit groups of a valid IPv6 address, a trailing dotted IPv4 part included.
function ipv6Groups(address: string): number[] {
	let text = address;
	const dotted = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text);
	if (dotted) {
		const [a, b, c, d] = dotted.slice(1).map(Number) as [number, number, number, number];
		text = `${text.slice(0, dotted.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const [head = "", tail] = text.split("::");
	const groups = (part: string) => (part ? part.split(":").map((group) => Number.parseInt(group, 16)) : []);
	const start = groups(head);
	const end = tail === undefined ? [] : groups(tail);
	return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}

/**
 * Whether an address may receive webhooks: none of the private, loopback, link-local, multicast or reserved ranges,
 * an IPv4 address written as IPv4-mapped (`::ffff:a.b.c.d`) or NAT64 (`64:ff9b::a.b.c.d`) judged as that IPv4 address.
 */
export function isPublicAddress(address: string): boolean {
	const plain = address.replace(/%.*$/, "");
	if (isIPv4(plain)) return !blocked.check(plain, "ipv4");
	if (!isIPv6(plain)) return false;
	const groups = ipv6Groups(plain);
	const [g6 = 0, g7 = 0] = groups.slice(6);
	const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
	const nat64 = groups[0] === 0x64 && groups[1] === 0xff9b && groups.slice(2, 6).every((group) => group === 0);
	if (mapped || nat64) return isPublicAddress(`${g6 >> 8}.${g6 & 0xff}.${g7 >> 8}.${g7 & 0xff}`);
	return !blocked.check(plain, "ipv6");
}

/**
 * Checks a webhook URL (spec §10.2): `https` without credentials (`http` too with local webhooks allowed), a host
 * whose every address is public (any address with local webhooks allowed). Answers the URL without its fragment.
 */
export async function checkWebhookUrl(
	input: string,
	{ resolve, allowLocal }: { resolve: Resolve; allowLocal: boolean },
): Promise<{ ok: true; url: string } | { reason: UrlRefusal }> {
	let url: URL;
	try {
		url = new URL(input);
	} catch {
		return { reason: "scheme" };
	}
	const schemes = allowLocal ? ["https:", "http:"] : ["https:"];
	if (!schemes.includes(url.protocol) || url.username || url.password) return { reason: "scheme" };
	url.hash = "";
	const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
	let addresses: string[];
	if (isIP(host)) {
		addresses = [host];
	} else {
		try {
			addresses = (await resolve(host)).map((entry) => entry.address);
		} catch {
			return { reason: "unresolvable" };
		}
		if (addresses.length === 0) return { reason: "unresolvable" };
	}
	if (!allowLocal && !addresses.every(isPublicAddress)) return { reason: "private" };
	return { ok: true, url: url.href };
}

/**
 * The `lookup` of a webhook's connection: the host is resolved again and every address checked as
 * `checkWebhookUrl()` does, so the address actually connected to is a public one (no DNS rebinding); refused with
 * the code `PRIVATE_ADDRESS_CODE`.
 */
export function pinnedLookup(resolve: Resolve, allowLocal: boolean): LookupFunction {
	return (hostname, options, callback) => {
		resolve(hostname).then(
			(entries) => {
				const addresses = entries.map(({ address, family }) => ({ address, family }));
				const [first] = addresses;
				if (!first) {
					callback(Object.assign(new Error("No address"), { code: "ENOTFOUND" }), "");
				} else if (!allowLocal && !addresses.every((entry) => isPublicAddress(entry.address))) {
					callback(Object.assign(new Error("Address not public"), { code: PRIVATE_ADDRESS_CODE }), "");
				} else if (options.all) {
					callback(null, addresses);
				} else {
					callback(null, first.address, first.family);
				}
			},
			(error: NodeJS.ErrnoException) => callback(error, ""),
		);
	};
}

/** What lists show of a webhook URL, which may be a bearer secret: its host and the last 4 characters of its path. */
export function urlHint(input: string): string {
	const url = new URL(input);
	const path = url.pathname.replace(/\/+$/, "");
	return path ? `${url.host}/…/${path.slice(-4)}` : url.host;
}
