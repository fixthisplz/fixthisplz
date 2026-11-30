import { ApiError } from "./api.js";
import { errorMessage } from "./messages.js";

/**
 * A failed form's message: `errorMessage()`, or the form's own text for a code in `own` (the same code can mean
 * something else on this form). The live region is always there, so screen readers announce the message when it
 * appears; a new failure after a first one is announced too, since the text is rendered again.
 */
export function FormAlert({
	error,
	own = {},
}: {
	error: Error | null;
	own?: Partial<Record<string, (error: ApiError) => string | undefined>>;
}) {
	const ownText = error instanceof ApiError ? own[error.code]?.(error) : undefined;
	return <div role="alert">{error ? <p className="alert">{ownText ?? errorMessage(error)}</p> : null}</div>;
}
