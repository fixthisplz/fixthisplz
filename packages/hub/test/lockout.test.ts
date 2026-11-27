import { describe, expect, it } from "vitest";
import { type SignInAttempt, SignInLockout } from "../src/server/auth/lockout.js";

const MINUTE = 60_000;

function lockoutAt(start = 0) {
	const clock = { now: start };
	return { lockout: new SignInLockout(() => clock.now), clock };
}

const attempt = (address: string, email: string) => ({ address, email });

/** A sign-in that checked a wrong password: begun, then failed. */
function failOnce(lockout: SignInLockout, signIn: SignInAttempt): void {
	expect(lockout.begin(signIn)).toBe(true);
	lockout.recordFailure(signIn);
}

describe("SignInLockout", () => {
	it("does not lock before the fifth failure", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 4; i++) failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));

		expect(lockout.isLocked(attempt("203.0.113.1", "ada@example.com"))).toBe(false);
	});

	it("locks the account after five failures, from any address", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 5; i++) failOnce(lockout, attempt(`203.0.113.${i}`, "ada@example.com"));

		expect(lockout.isLocked(attempt("198.51.100.9", "ada@example.com"))).toBe(true);
		expect(lockout.isLocked(attempt("198.51.100.9", "bob@example.com"))).toBe(false);
	});

	it("says which failure locked the account, and only that one", () => {
		const { lockout } = lockoutAt();
		const ada = attempt("203.0.113.1", "ada@example.com");
		const locks = Array.from({ length: 5 }, (_, i) => {
			const signIn = attempt(`203.0.113.${i}`, ada.email);
			lockout.begin(signIn);
			return lockout.recordFailure(signIn);
		});

		expect(locks).toEqual([false, false, false, false, true]);
	});

	it("does not say the account is locked when only the address is", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 4; i++) failOnce(lockout, attempt("203.0.113.1", `user${i}@example.com`));
		const ada = attempt("203.0.113.1", "ada@example.com");
		lockout.begin(ada);

		expect(lockout.recordFailure(ada)).toBe(false);
		expect(lockout.isLocked(ada)).toBe(true);
	});

	it("locks the address after five failures, for any account", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 5; i++) failOnce(lockout, attempt("203.0.113.1", `user${i}@example.com`));

		expect(lockout.isLocked(attempt("203.0.113.1", "someone@example.com"))).toBe(true);
		expect(lockout.isLocked(attempt("198.51.100.9", "someone@example.com"))).toBe(false);
	});

	it("matches the account whatever the case of the e-mail", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 5; i++) failOnce(lockout, attempt(`203.0.113.${i}`, "Ada@Example.com"));

		expect(lockout.isLocked(attempt("198.51.100.9", "ada@example.com"))).toBe(true);
	});

	it("only counts the failures of the last 15 minutes", () => {
		const { lockout, clock } = lockoutAt();
		for (let i = 0; i < 4; i++) failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));
		clock.now += 15 * MINUTE + 1;
		failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));

		expect(lockout.isLocked(attempt("203.0.113.1", "ada@example.com"))).toBe(false);
	});

	it("unlocks 15 minutes after the lock", () => {
		const { lockout, clock } = lockoutAt();
		for (let i = 0; i < 5; i++) failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));

		clock.now += 15 * MINUTE - 1;
		expect(lockout.isLocked(attempt("203.0.113.1", "ada@example.com"))).toBe(true);
		clock.now += 1;
		expect(lockout.isLocked(attempt("203.0.113.1", "ada@example.com"))).toBe(false);
	});

	it("starts counting again from zero after a lock ends", () => {
		const { lockout, clock } = lockoutAt();
		for (let i = 0; i < 5; i++) failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));
		clock.now += 15 * MINUTE;
		failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));

		expect(lockout.isLocked(attempt("203.0.113.1", "ada@example.com"))).toBe(false);
	});

	it("forgets the account's failures after a successful sign-in, not the address's", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 4; i++) failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));
		lockout.begin(attempt("203.0.113.1", "ada@example.com"));
		lockout.recordSuccess(attempt("203.0.113.1", "ada@example.com"));
		failOnce(lockout, attempt("198.51.100.9", "ada@example.com"));
		failOnce(lockout, attempt("203.0.113.1", "bob@example.com"));

		expect(lockout.isLocked(attempt("198.51.100.9", "ada@example.com"))).toBe(false);
		expect(lockout.isLocked(attempt("203.0.113.1", "carol@example.com"))).toBe(true);
	});

	it("counts the attempts still checking their password, so a burst cannot try more than 5", () => {
		const { lockout } = lockoutAt();
		const signIn = attempt("203.0.113.1", "ada@example.com");

		const begun = Array.from({ length: 8 }, () => lockout.begin(signIn));

		expect(begun).toEqual([true, true, true, true, true, false, false, false]);
		expect(lockout.isLocked(attempt("198.51.100.9", "ada@example.com"))).toBe(true);
		expect(lockout.isLocked(attempt("203.0.113.1", "bob@example.com"))).toBe(true);
	});

	it("frees the slot of an attempt that succeeded", () => {
		const { lockout } = lockoutAt();
		const signIn = attempt("203.0.113.1", "ada@example.com");
		for (let i = 0; i < 5; i++) lockout.begin(signIn);

		lockout.recordSuccess(signIn);

		expect(lockout.isLocked(signIn)).toBe(false);
	});

	it("frees the slot of an attempt that ended in an unexpected error, without counting a failure", () => {
		const { lockout } = lockoutAt();
		const signIn = attempt("203.0.113.1", "ada@example.com");
		for (let i = 0; i < 4; i++) failOnce(lockout, signIn);
		lockout.begin(signIn);

		lockout.release(signIn);

		expect(lockout.isLocked(signIn)).toBe(false);
	});

	it("refuses to begin a locked attempt", () => {
		const { lockout } = lockoutAt();
		for (let i = 0; i < 5; i++) failOnce(lockout, attempt("203.0.113.1", "ada@example.com"));

		expect(lockout.begin(attempt("198.51.100.9", "ada@example.com"))).toBe(false);
	});
});
