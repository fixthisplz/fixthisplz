import { useState } from "react";
import { Link } from "react-router";
import type { Webhook } from "../../../shared/webhooks.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { formatAge, formatDateTime } from "../../format.js";
import { errorMessage, messages } from "../../messages.js";
import { Tip } from "../../Tip.js";
import { useDeleteWebhook, useWebhooks } from "../../webhook-queries.js";
import { eventsText } from "../../webhooks.js";
import { DeliveryState } from "./WebhookDeliveries.js";
import { WebhookDialog } from "./WebhookDialog.js";

const text = messages.webhooks;

type Opened = { kind: "add" } | { kind: "edit" | "delete"; webhook: Webhook } | null;

/**
 * A project's Notifications topic (spec §9): its webhooks with their last delivery, each leading to its delivery log;
 * with `notifications: write`, adding, changing and deleting them.
 */
export function WebhooksTopic({ projectId, canEdit }: { projectId: number; canEdit: boolean }) {
	const webhooks = useWebhooks(projectId);
	const remove = useDeleteWebhook(projectId);
	const [opened, setOpened] = useState<Opened>(null);
	const close = () => setOpened(null);

	return (
		<>
			<p className="pane-intro">{text.intro}</p>
			{canEdit ? null : <p className="muted">{text.readOnly}</p>}
			{canEdit ? (
				<div className="actions">
					<button type="button" className="btn primary" onClick={() => setOpened({ kind: "add" })}>
						{text.add}
					</button>
				</div>
			) : null}
			<Done message={remove.isSuccess ? text.deleted : null} />
			{webhooks.isPending ? <p className="muted">{messages.loading}</p> : null}
			{webhooks.isError ? <p className="alert">{errorMessage(webhooks.error)}</p> : null}
			{webhooks.data?.length === 0 ? <p className="muted">{text.empty}</p> : null}
			{canEdit && webhooks.data?.length === 0 ? <Tip id="chat-webhook" /> : null}
			{webhooks.data?.length ? (
				<div className="table-wrap">
					<table className="team webhooks" aria-label={messages.projects.topics.notifications}>
						<thead>
							<tr>
								<th scope="col">{text.webhook}</th>
								<th scope="col">{text.events}</th>
								<th scope="col">{text.sending}</th>
								<th scope="col">{text.lastDelivery}</th>
								<th scope="col">
									<span className="sr">{text.deliveries}</span>
								</th>
							</tr>
						</thead>
						<tbody>
							{webhooks.data.map((webhook) => (
								<tr key={webhook.id}>
									<td>
										<span className="mono">{webhook.urlHint}</span>
										<span className="hint">{text.formats[webhook.format]}</span>
										{webhook.urlLost ? <span className="hint">{text.urlLost}</span> : null}
									</td>
									<td>{eventsText(webhook.events)}</td>
									<td>{webhook.enabled ? text.on : <span className="muted">{text.off}</span>}</td>
									<td>
										{webhook.lastDelivery ? (
											<>
												<DeliveryState state={webhook.lastDelivery.state} />{" "}
												<time
													className="muted"
													dateTime={webhook.lastDelivery.at}
													title={formatDateTime(webhook.lastDelivery.at)}
												>
													{formatAge(webhook.lastDelivery.at)}
												</time>
											</>
										) : (
											<span className="muted">{text.noDelivery}</span>
										)}
									</td>
									<td className="end">
										<span className="row-actions">
											<Link
												className="btn"
												to={`/projects/${projectId}/notifications/${webhook.id}`}
												aria-label={text.deliveriesLabel(webhook.urlHint)}
											>
												{text.deliveries}
											</Link>
											{canEdit ? (
												<>
													<button
														type="button"
														className="btn"
														aria-label={text.editLabel(webhook.urlHint)}
														onClick={() => setOpened({ kind: "edit", webhook })}
													>
														{text.edit}
													</button>
													<button
														type="button"
														className="btn"
														aria-label={text.deleteLabel(webhook.urlHint)}
														onClick={() => {
															remove.reset();
															setOpened({ kind: "delete", webhook });
														}}
													>
														{text.delete}
													</button>
												</>
											) : null}
										</span>
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			) : null}
			{opened?.kind === "add" ? <WebhookDialog projectId={projectId} webhook={null} onClose={close} /> : null}
			{opened?.kind === "edit" ? (
				<WebhookDialog projectId={projectId} webhook={opened.webhook} onClose={close} />
			) : null}
			{opened?.kind === "delete" ? (
				<Dialog title={text.deleteTitle(opened.webhook.urlHint)} onClose={close}>
					<div className="stack">
						<p className="warning">{text.deleteBody}</p>
						<FormAlert error={remove.error} />
						<div className="actions">
							<button
								type="button"
								className="btn danger"
								disabled={remove.isPending}
								onClick={() => remove.mutate(opened.webhook.id, { onSuccess: close })}
							>
								{remove.isPending ? text.deleting : text.deleteSubmit}
							</button>
							<CancelButton onClick={close} />
						</div>
					</div>
				</Dialog>
			) : null}
		</>
	);
}
