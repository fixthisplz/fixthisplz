import { useId, useState } from "react";
import type { BackupFile } from "../../../shared/backups.js";
import { API_BASE } from "../../api.js";
import { useDeleteBackup } from "../../backup-queries.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { FormAlert } from "../../FormAlert.js";
import { formatDateTime, formatSize } from "../../format.js";
import { messages } from "../../messages.js";

const text = messages.backupSettings;

/**
 * Settings → Backups' files (spec §12), a row each (stacked on a phone): Download, a plain link the browser saves,
 * and Delete, once confirmed.
 */
export function BackupList({ backups }: { backups: BackupFile[] }) {
	const headingId = useId();
	const [deleting, setDeleting] = useState<string | null>(null);
	return (
		<>
			<h4 id={headingId}>{text.filesTitle}</h4>
			<p className="hint">{text.filesHint}</p>
			{backups.length === 0 ? (
				<p className="muted">{text.noFiles}</p>
			) : (
				<div className="table-wrap">
					<table className="team backups" aria-labelledby={headingId}>
						<thead>
							<tr>
								<th scope="col">{text.file}</th>
								<th scope="col">{text.kind}</th>
								<th scope="col">{text.written}</th>
								<th scope="col">{text.size}</th>
								<th scope="col">
									<span className="sr">{text.actions}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{backups.map((backup) => (
								<tr key={backup.name}>
									<td className="mono backup-name">{backup.name}</td>
									<td data-label={text.kind}>{text.kinds[backup.kind]}</td>
									<td data-label={text.written}>
										<time dateTime={backup.at}>{formatDateTime(backup.at)}</time>
									</td>
									<td data-label={text.size}>{formatSize(backup.sizeBytes)}</td>
									<td className="end">
										<div className="actions backup-actions">
											<a
												className="btn"
												href={`${API_BASE}/backups/${backup.name}`}
												download={backup.name}
												aria-label={text.download(backup.name)}
											>
												{text.downloadShort}
											</a>
											<button
												type="button"
												className="btn danger"
												aria-label={text.delete(backup.name)}
												onClick={() => setDeleting(backup.name)}
											>
												{text.deleteShort}
											</button>
										</div>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{deleting ? <DeleteDialog name={deleting} onClose={() => setDeleting(null)} /> : null}
		</>
	);
}

function DeleteDialog({ name, onClose }: { name: string; onClose: () => void }) {
	const remove = useDeleteBackup();
	return (
		<Dialog title={text.deleteTitle} onClose={onClose}>
			<p>{text.deleteHint(name)}</p>
			<FormAlert error={remove.error} />
			<div className="actions">
				<button
					type="button"
					className="btn danger"
					disabled={remove.isPending}
					onClick={() => remove.mutate(name, { onSuccess: onClose })}
				>
					{remove.isPending ? text.deleting : text.deleteSubmit}
				</button>
				<CancelButton onClick={onClose} />
			</div>
		</Dialog>
	);
}
