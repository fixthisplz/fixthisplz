import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
	Delivery,
	NewWebhook,
	Webhook,
	WebhookDetail,
	WebhookPatch,
	WebhookTestResult,
} from "../shared/webhooks.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";
import { isFinished } from "./webhooks.js";

// While a shown delivery is still being sent, its log is read again this often.
const SENDING_REFRESH_MS = 5000;

const webhooksPath = (projectId: number) => `/projects/${projectId}/webhooks`;
const webhookPath = (projectId: number, webhookId: number) => `${webhooksPath(projectId)}/${webhookId}`;

/** A project's webhooks (`GET /projects/{id}/webhooks`), oldest first, never their URL or secret. */
export function useWebhooks(projectId: number) {
	return useQuery({
		queryKey: queryKeys.webhooks(projectId),
		queryFn: () => api.get<{ webhooks: Webhook[] }>(webhooksPath(projectId)),
		select: (answer) => answer.webhooks,
	});
}

/** One webhook in full; its `url` only for someone who writes the project's notifications. */
export function useWebhook(projectId: number, webhookId: number) {
	return useQuery({
		queryKey: queryKeys.webhook(projectId, webhookId),
		queryFn: () => api.get<WebhookDetail>(webhookPath(projectId, webhookId)),
	});
}

/**
 * Adds a webhook (no `webhookId`: `POST`, answering its secret once) or changes one (`PATCH`); the webhook is stored
 * and the list read again.
 */
export function useSaveWebhook(projectId: number) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: async ({ webhookId, body }: { webhookId: number | null; body: NewWebhook | WebhookPatch }) => {
			if (webhookId === null)
				return api.post<{ webhook: WebhookDetail; secret: string }>(webhooksPath(projectId), body);
			return { webhook: await api.patch<WebhookDetail>(webhookPath(projectId, webhookId), body), secret: null };
		},
		onSuccess: ({ webhook }) => {
			client.setQueryData(queryKeys.webhook(projectId, webhook.id), webhook);
			void client.invalidateQueries({ queryKey: queryKeys.webhooks(projectId), exact: true });
		},
	});
}

/** Deletes a webhook and its delivery log, then reads the list again. */
export function useDeleteWebhook(projectId: number) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (webhookId: number) => api.delete(webhookPath(projectId, webhookId)),
		onSuccess: (_answer, webhookId) => {
			client.removeQueries({ queryKey: queryKeys.webhook(projectId, webhookId) });
			void client.invalidateQueries({ queryKey: queryKeys.webhooks(projectId), exact: true });
		},
	});
}

/** Sends a `test` event at once (`POST …/test`); the list's last delivery and the log are read again. */
export function useTestWebhook(projectId: number, webhookId: number) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: () => api.post<WebhookTestResult>(`${webhookPath(projectId, webhookId)}/test`),
		onSettled: () => void client.invalidateQueries({ queryKey: queryKeys.webhooks(projectId) }),
	});
}

/** The signing secret: revealed (`GET …/secret`) or replaced by a new one (`POST …/secret`). */
export function useWebhookSecret(projectId: number, webhookId: number) {
	return useMutation({
		mutationFn: (action: "reveal" | "rotate") => {
			const path = `${webhookPath(projectId, webhookId)}/secret`;
			return action === "reveal" ? api.get<{ secret: string }>(path) : api.post<{ secret: string }>(path);
		},
	});
}

type DeliveriesPage = { deliveries: Delivery[]; next: string | null };

/** A webhook's delivery log, newest first, 50 at a time; read again every few seconds while one is being sent. */
export function useDeliveries(projectId: number, webhookId: number) {
	return useInfiniteQuery({
		queryKey: queryKeys.deliveries(projectId, webhookId),
		queryFn: ({ pageParam }) =>
			api.get<DeliveriesPage>(
				`${webhookPath(projectId, webhookId)}/deliveries${pageParam ? `?cursor=${pageParam}` : ""}`,
			),
		initialPageParam: null as string | null,
		getNextPageParam: (page) => page.next,
		select: (answer) => answer.pages.flatMap((page) => page.deliveries),
		refetchInterval: (query) =>
			query.state.data?.pages.some((page) => page.deliveries.some((delivery) => !isFinished(delivery.state)))
				? SENDING_REFRESH_MS
				: false,
	});
}

/** Sends a finished delivery again (`POST …/redeliver`): the log and the list's last delivery are read again. */
export function useRedeliver(projectId: number, webhookId: number) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (deliveryId: number) =>
			api.post<{ delivery: Delivery }>(`${webhookPath(projectId, webhookId)}/deliveries/${deliveryId}/redeliver`),
		onSuccess: () => void client.invalidateQueries({ queryKey: queryKeys.webhooks(projectId) }),
	});
}
