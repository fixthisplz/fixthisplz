const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;

/** A sign-in attempt: where it comes from and which account it names. */
export interface SignInAttempt {
	address: string;
	email: string;
}

interface Counter {
	failures: number[];
	lockedUntil: number;
	/** Attempts begun and still checking their password, counted as failures until they end. */
	inFlight: number;
}

/**
 * Locks sign-ins for 15 minutes after 5 failures within 15 minutes, counted per client address and per account
 * (spec §6.2). Kept in memory only, so addresses never reach the disk (spec §11).
 *
 * An attempt is `begin()`-ed before its password is checked and ended by `recordFailure()`, `recordSuccess()` or
 * `release()`. Until then it counts as a failure, so a burst of simultaneous attempts cannot check more than 5.
 */
export class SignInLockout {
	readonly #counters = new Map<string, Counter>();

	constructor(private readonly now: () => number = Date.now) {}

	/** Whether the attempt's address or account is locked, its attempts in flight counted as failures. */
	isLocked(attempt: SignInAttempt): boolean {
		const now = this.now();
		return keysOf(attempt).some((key) => {
			const counter = this.#counters.get(key);
			if (!counter) return false;
			const recent = counter.failures.filter((at) => at > now - WINDOW_MS).length;
			return counter.lockedUntil > now || recent + counter.inFlight >= MAX_FAILURES;
		});
	}

	/** Starts an attempt, or answers false when it is locked; a started attempt must then be ended. */
	begin(attempt: SignInAttempt): boolean {
		if (this.isLocked(attempt)) return false;
		this.#forgetStale(this.now());
		for (const key of keysOf(attempt)) {
			const counter = this.#counters.get(key) ?? { failures: [], lockedUntil: 0, inFlight: 0 };
			counter.inFlight += 1;
			this.#counters.set(key, counter);
		}
		return true;
	}

	/** Ends an attempt whose password was wrong; answers whether this failure locked the account. */
	recordFailure(attempt: SignInAttempt): boolean {
		const now = this.now();
		this.#end(attempt);
		let accountLocked = false;
		for (const key of keysOf(attempt)) {
			const counter = this.#counters.get(key);
			if (!counter) continue;
			counter.failures = [...counter.failures.filter((at) => at > now - WINDOW_MS), now];
			if (counter.failures.length < MAX_FAILURES) continue;
			counter.failures = [];
			counter.lockedUntil = now + LOCK_MS;
			accountLocked ||= key === accountKey(attempt.email);
		}
		return accountLocked;
	}

	/**
	 * Ends an attempt whose password was right, clearing the account's failures. The address keeps its own: otherwise
	 * anyone could reset their address's count by signing in to an account of theirs between guesses.
	 */
	recordSuccess(attempt: SignInAttempt): void {
		this.#end(attempt);
		const account = this.#counters.get(accountKey(attempt.email));
		if (account) Object.assign(account, { failures: [], lockedUntil: 0 });
	}

	/** Ends an attempt that could not check the password (an unexpected error), without counting it. */
	release(attempt: SignInAttempt): void {
		this.#end(attempt);
	}

	// The address's and the account's counters, with the attempt no longer in flight.
	#end(attempt: SignInAttempt): Counter[] {
		return keysOf(attempt).flatMap((key) => {
			const counter = this.#counters.get(key);
			if (!counter) return [];
			counter.inFlight -= 1;
			return [counter];
		});
	}

	// Keeps the map to the attempts in flight, those of the last 15 minutes and the running locks.
	#forgetStale(now: number): void {
		for (const [key, counter] of this.#counters) {
			if (
				counter.inFlight === 0 &&
				counter.lockedUntil <= now &&
				counter.failures.every((at) => at <= now - WINDOW_MS)
			) {
				this.#counters.delete(key);
			}
		}
	}
}

const accountKey = (email: string) => `account:${email.toLowerCase()}`;
const keysOf = (attempt: SignInAttempt) => [`address:${attempt.address}`, accountKey(attempt.email)];
