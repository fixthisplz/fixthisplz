import { useState } from "react";
import type { ApiKey, HubApiKey } from "../shared/api-keys.js";
import { CancelButton, Dialog } from "./Dialog.js";
import { FormAlert } from "./FormAlert.js";
import { formatAge, formatDate, formatDateTime } from "./format.js";
import { messages } from "./messages.js";

const text = messages.apiKeys;

// When a key expires, or that it did.
function expiryText(expiresAt: string | null, now: Date): string {
	if (expiresAt === null) return text.never;
	return new Date(expiresAt) <= now ? text.expired(formatDate(expiresAt)) : formatDate(expiresAt);
}

/**
 * Personal API keys in a table (rows on a wide screen, stacked on a phone, spec §9): the name with read-only or not and
 * `sk_` and 8 characters, the owner when the keys are anyone's (`HubApiKey`), created, expires (or when it did), last
 * used (how long ago, the full time on hover), and Revoke, which opens `RevokeKeyDialog` with `revokeHint`'s words; `revoke` deletes the key.
 */
export function ApiKeyTable<K extends ApiKey | HubApiKey>({
	label,
	keys,
	revokeHint,
	revoke,
}: {
	label: string;
	keys: K[];
	revokeHint: (key: K) => string;
	revoke: { mutate: (id: number, options: { onSuccess: () => void }) => void; isPending: boolean; error: Error | null };
}) {
	const [revoking, setRevoking] = useState<K | null>(null);
	const now = new Date();
	const withOwner = keys.some((key) => "owner" in key);
	return (
		<>
			<div className="table-wrap api-keys-wrap">
				<table className="team api-keys" aria-label={label}>
					<thead>
						<tr>
							<th scope="col">{text.name}</th>
							{withOwner ? <th scope="col">{messages.securitySettings.owner}</th> : null}
							<th scope="col">{text.created}</th>
							<th scope="col">{text.expires}</th>
							<th scope="col">{text.lastUsed}</th>
							<th scope="col">
								<span className="sr">{text.actions}</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{keys.map((key) => (
							<tr key={key.id}>
								<td className="api-key-name">
									<span className="api-key-title">
										{key.name}
										<span className="tag">{key.readOnly ? text.readOnly : text.fullAccess}</span>
									</span>
									<span className="mono hint api-key-prefix">{`${key.prefix}…`}</span>
								</td>
								{"owner" in key ? <td data-label={messages.securitySettings.owner}>{key.owner.name}</td> : null}
								<td data-label={text.created}>
									<time dateTime={key.createdAt} title={formatDateTime(key.createdAt)}>
										{formatDate(key.createdAt)}
									</time>
								</td>
								<td data-label={text.expires}>{expiryText(key.expiresAt, now)}</td>
								<td data-label={text.lastUsed}>
									{key.lastUsedAt ? (
										<time dateTime={key.lastUsedAt} title={formatDateTime(key.lastUsedAt)}>
											{formatAge(key.lastUsedAt, now)}
										</time>
									) : (
										text.notUsed
									)}
								</td>
								<td className="end">
									<button
										type="button"
										className="btn danger"
										aria-label={text.revokeLabel(key.name)}
										onClick={() => setRevoking(key)}
									>
										{text.revoke}
									</button>
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			{revoking ? (
				<Dialog title={text.revokeTitle} onClose={() => setRevoking(null)}>
					<p>{revokeHint(revoking)}</p>
					<FormAlert error={revoke.error} />
					<div className="actions">
						<button
							type="button"
							className="btn danger"
							disabled={revoke.isPending}
							onClick={() => revoke.mutate(revoking.id, { onSuccess: () => setRevoking(null) })}
						>
							{revoke.isPending ? text.revoking : text.revokeSubmit}
						</button>
						<CancelButton onClick={() => setRevoking(null)} />
					</div>
				</Dialog>
			) : null}
		</>
	);
}
