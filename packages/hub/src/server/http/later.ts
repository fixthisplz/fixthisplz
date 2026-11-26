import { describeError, type Log } from "../log.js";

/** Work a route starts without waiting for it, so its answer is sent first and its time tells nothing of that work. */
export interface Later {
	/** Runs `task` once the current work is done (after the answer is sent); a failure is logged. */
	run(task: () => Promise<unknown>): void;
	/** Resolves once every task started so far has finished: before the database closes, and in tests. */
	settled(): Promise<void>;
}

export function createLater(log: Log): Later {
	const running = new Set<Promise<void>>();
	return {
		run(task) {
			const done: Promise<void> = new Promise((resolve) => setImmediate(resolve))
				.then(task)
				.then(
					() => {},
					(error) => log({ level: "error", message: "deferred task failed", error: describeError(error) }),
				)
				.finally(() => running.delete(done));
			running.add(done);
		},
		async settled() {
			while (running.size > 0) await Promise.all(running);
		},
	};
}
