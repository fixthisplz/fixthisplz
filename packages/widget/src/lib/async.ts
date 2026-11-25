/* Promise and timeout helpers shared by the capture, captcha and settings modules. */

/** Rejects with error() when promise has not settled after ms; the timer is always cleared. */
export function withTimeout<T>(promise: PromiseLike<T>, ms: number, error: () => Error): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	return Promise.race([
		promise,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(error()), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/** A signal that aborts after ms, like AbortSignal.timeout (missing before Chrome 103, which the widget supports). */
export function timeoutSignal(ms: number): AbortSignal {
	const controller = new AbortController();
	setTimeout(() => controller.abort(new DOMException("The operation timed out.", "TimeoutError")), ms);
	return controller.signal;
}
