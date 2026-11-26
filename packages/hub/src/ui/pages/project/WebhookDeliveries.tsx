import { Link } from "react-router";
import type { Delivery, DeliveryState as State } from "../../../shared/webhooks.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { formatAge, formatDateTime } from "../../format.js";
import { errorMessage, messages } from "../../messages.js";
import { Section } from "../../Section.js";
import { useDeliveries, useRedeliver, useWebhook } from "../../webhook-queries.js";
import { isFinished } from "../../webhooks.js";

const text = messages.webhooks;

/** A delivery's state: its name after a dot of its colour (styles.css `.state-dot`). */
export function DeliveryState({ state }: { state: State }) {
	return (
		<span className="state-dot" data-state={state}>
			{text.states[state]}
		</span>
	);
}

/**
 * One webhook's delivery log (spec §9, `/projects/:id/notifications/:webhookId`): each delivery newest first with its
 * outcome, the error or the receiver's answer to open, 50 at a time; with `notifications: write`, Redeliver on the
 * finished ones.
 */
export function WebhookDeliveries({
	projectId,
	webhookId,
	canEdit,
}: {
	projectId: number;
	webhookId: number;
	canEdit: boolean;
}) {
	const webhook = useWebhook(projectId, webhookId);

	return (
		<>
			<p className="back">
				<Link to={`/projects/${projectId}/notifications`}>← {text.back}</Link>
			</p>
			{webhook.isPending ? <p className="muted">{messages.loading}</p> : null}
			{webhook.isError ? <p className="alert">{text.gone}</p> : null}
			{webhook.data ? (
				<Section title={text.deliveriesLabel(webhook.data.urlHint)}>
					<p className="pane-intro">{text.deliveriesIntro}</p>
					<DeliveryLog projectId={projectId} webhookId={webhookId} hint={webhook.data.urlHint} canEdit={canEdit} />
				</Section>
			) : null}
		</>
	);
}

function DeliveryLog({
	projectId,
	webhookId,
	hint,
	canEdit,
}: {
	projectId: number;
	webhookId: number;
	hint: string;
	canEdit: boolean;
}) {
	const deliveries = useDeliveries(projectId, webhookId);
	const redeliver = useRedeliver(projectId, webhookId);

	if (deliveries.isPending) return <p className="muted">{messages.loading}</p>;
	if (deliveries.isError) return <p className="alert">{errorMessage(deliveries.error)}</p>;
	if (deliveries.data.length === 0) return <p className="muted">{text.deliveriesEmpty}</p>;
	return (
		<>
			<Done message={redeliver.isSuccess ? text.redelivered : null} />
			<FormAlert error={redeliver.error} />
			<div className="table-wrap">
				<table className="team deliveries" aria-label={text.deliveriesLabel(hint)}>
					<thead>
						<tr>
							<th scope="col">{text.event}</th>
							<th scope="col">{text.queued}</th>
							<th scope="col">{text.state}</th>
							<th scope="col">{text.answer}</th>
							<th scope="col">{text.attempts}</th>
							<th scope="col">{text.nextTry}</th>
							{canEdit ? (
								<th scope="col">
									<span className="sr">{text.redeliver}</span>
								</th>
							) : null}
						</tr>
					</thead>
					<tbody>
						{deliveries.data.map((delivery) => (
							<DeliveryRow
								key={delivery.id}
								delivery={delivery}
								canEdit={canEdit}
								busy={redeliver.isPending}
								onRedeliver={() => redeliver.mutate(delivery.id)}
							/>
						))}
					</tbody>
				</table>
			</div>
			{deliveries.hasNextPage ? (
				<p className="actions log-more">
					<button
						type="button"
						className="btn"
						disabled={deliveries.isFetchingNextPage}
						onClick={() => void deliveries.fetchNextPage()}
					>
						{deliveries.isFetchingNextPage ? messages.loading : text.showMore}
					</button>
				</p>
			) : null}
		</>
	);
}

function DeliveryRow({
	delivery,
	canEdit,
	busy,
	onRedeliver,
}: {
	delivery: Delivery;
	canEdit: boolean;
	busy: boolean;
	onRedeliver: () => void;
}) {
	const event = text.eventNames[delivery.event];
	const detail = delivery.error ?? delivery.responseExcerpt;
	return (
		<tr>
			<td>{event}</td>
			<td data-label={text.queued}>
				<time dateTime={delivery.createdAt} title={formatDateTime(delivery.createdAt)}>
					{formatAge(delivery.createdAt)}
				</time>
			</td>
			<td data-label={text.state}>
				<DeliveryState state={delivery.state} />
				{detail ? (
					<details className="delivery-detail">
						<summary>{delivery.error ? text.errorDetails : text.answerDetails}</summary>
						<pre>{detail}</pre>
					</details>
				) : null}
			</td>
			<td data-label={text.answer}>
				{delivery.responseStatus === null ? text.noAnswer : text.answered(delivery.responseStatus, delivery.responseMs)}
			</td>
			<td data-label={text.attempts}>{delivery.attempts}</td>
			<td data-label={text.nextTry}>
				{delivery.nextAttemptAt ? (
					<time dateTime={delivery.nextAttemptAt}>{formatDateTime(delivery.nextAttemptAt)}</time>
				) : (
					text.noAnswer
				)}
			</td>
			{canEdit ? (
				<td className="end">
					{isFinished(delivery.state) ? (
						<button
							type="button"
							className="btn"
							disabled={busy}
							aria-label={text.redeliverLabel(event, formatDateTime(delivery.createdAt))}
							onClick={onRedeliver}
						>
							{text.redeliver}
						</button>
					) : null}
				</td>
			) : null}
		</tr>
	);
}
