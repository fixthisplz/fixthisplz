import { isIPv4, isIPv6 } from "node:net";

/** A limit's number: fixed, or read on every take (a setting an admin may change while the hub runs). */
type LimitValue = number | (() => number);

/**
 * At most `max` takes per key within a sliding window of `windowMs`, kept in memory only, so client addresses never
 * reach the disk (spec §11). A refused take is not counted. Keys whose takes all left the window are forgotten by a
 * sweep run at most once a window, so a take costs the same however many keys there are. Given as functions, `max` and
 * `windowMs` are read again on every take.
 */
export class WindowLimit {
	readonly #takes = new Map<string, number[]>();
	#nextSweep = Number.NEGATIVE_INFINITY;
	readonly #max: () => number;
	readonly #windowMs: () => number;

	constructor(
		max: LimitValue,
		windowMs: LimitValue,
		private readonly now: () => number = Date.now,
	) {
		this.#max = typeof max === "number" ? () => max : max;
		this.#windowMs = typeof windowMs === "number" ? () => windowMs : windowMs;
	}

	/** How many keys are remembered. */
	get size(): number {
		return this.#takes.size;
	}

	/** Whether the next take for this key would be refused. */
	isFull(key: string): boolean {
		return this.#recent(key, this.now()).length >= this.#max();
	}

	/** Counts a take for this key, or answers false when the key already has `max` takes in the window. */
	take(key: string): boolean {
		const now = this.now();
		if (now >= this.#nextSweep) {
			this.#forgetStale(now);
			this.#nextSweep = now + this.#windowMs();
		}
		const recent = this.#recent(key, now);
		if (recent.length >= this.#max()) return false;
		this.#takes.set(key, [...recent, now]);
		return true;
	}

	#recent(key: string, now: number): number[] {
		const windowMs = this.#windowMs();
		return (this.#takes.get(key) ?? []).filter((at) => at > now - windowMs);
	}

	#forgetStale(now: number): void {
		const windowMs = this.#windowMs();
		for (const [key, takes] of this.#takes) {
			if (takes.every((at) => at <= now - windowMs)) this.#takes.delete(key);
		}
	}
}

/**
 * The rate-limit key of a client address: an IPv6 address counts by its /64, which one client usually holds whole
 * (`2001:db8:1:2::/64`), an IPv4-mapped one as its IPv4 address; anything else as it is.
 */
export function addressBucket(address: string): string {
	const withoutZone = address.split("%")[0] ?? address;
	if (!isIPv6(withoutZone)) return address;
	const groups = ipv6Groups(withoutZone);
	const mapped = groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff;
	if (mapped)
		return groups
			.slice(6)
			.flatMap((group) => [group >> 8, group & 0xff])
			.join(".");
	return `${groups
		.slice(0, 4)
		.map((group) => group.toString(16))
		.join(":")}::/64`;
}

/** The eight 16-bit groups of a valid IPv6 address, `::` and a trailing dotted IPv4 part expanded. */
function ipv6Groups(address: string): number[] {
	const toGroups = (part: string) =>
		part === ""
			? []
			: part.split(":").flatMap((piece) => {
					if (!isIPv4(piece)) return [Number.parseInt(piece, 16)];
					const [a = 0, b = 0, c = 0, d = 0] = piece.split(".").map(Number);
					return [(a << 8) | b, (c << 8) | d];
				});
	const [head = "", tail] = address.split("::");
	const start = toGroups(head);
	if (tail === undefined) return start;
	const end = toGroups(tail);
	return [...start, ...Array<number>(8 - start.length - end.length).fill(0), ...end];
}

/**
 * The public endpoint's limits (spec §7.1): 10 reports a minute per client address, 100 stored an hour per project,
 * and 60 widget settings reads a minute per client address.
 */
export interface ReportLimits {
	perAddress: WindowLimit;
	perProject: WindowLimit;
	settingsPerAddress: WindowLimit;
}

export function createReportLimits(): ReportLimits {
	return {
		perAddress: new WindowLimit(10, 60_000),
		perProject: new WindowLimit(100, 3_600_000),
		settingsPerAddress: new WindowLimit(60, 60_000),
	};
}
