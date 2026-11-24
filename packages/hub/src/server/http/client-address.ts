/** What the client address is read from. */
export interface AddressSources {
	/** The `X-Forwarded-For` header, if any. */
	forwardedFor: string | undefined;
	/** The address of the connection's other end. */
	socketAddress: string;
	/** `FIXTHISPLZ_TRUST_PROXY`: the connection comes from a reverse proxy. */
	trustProxy: boolean;
}

/**
 * The client's address. Behind a proxy it is the last `X-Forwarded-For` entry, the one the proxy appended itself: the
 * entries before it come from the client and can be forged.
 */
export function clientAddress({ forwardedFor, socketAddress, trustProxy }: AddressSources): string {
	const forwarded = trustProxy ? forwardedFor?.split(",").at(-1)?.trim() : undefined;
	return forwarded || socketAddress;
}
