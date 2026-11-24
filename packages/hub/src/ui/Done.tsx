/** A success line, announced politely; the live region stays empty until there is one. */
export function Done({ message }: { message: string | null }) {
	return <div role="status">{message ? <p className="done">{message}</p> : null}</div>;
}
