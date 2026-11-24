import type { ReactNode } from "react";
import { initials } from "./format.js";

/** A person in a table row: initials avatar, name, `tags` after it, and the e-mail below. */
export function Person({ name, email, tags }: { name: string; email: string; tags?: ReactNode }) {
	return (
		<span className="person">
			<span className="avatar" aria-hidden="true">
				{initials(name)}
			</span>
			<span>
				{name}
				{tags}
				<span className="hint">{email}</span>
			</span>
		</span>
	);
}
