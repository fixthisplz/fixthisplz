import { errorMessage } from "./messages.js";

/**
 * A failed form's message. The live region is always there, so screen readers announce the message when it appears;
 * a new failure after a first one is announced too, since the text is rendered again.
 */
export function FormAlert({ error }: { error: Error | null }) {
	return <div role="alert">{error ? <p className="alert">{errorMessage(error)}</p> : null}</div>;
}
