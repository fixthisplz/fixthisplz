/* Promise helpers shared by the capture and captcha modules. */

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
