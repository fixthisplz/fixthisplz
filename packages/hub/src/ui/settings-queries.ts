import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Me } from "../shared/account.js";
import type {
	DeliverySettingsPatch,
	EmailStatus,
	EmailTestResult,
	GeneralSettingsPatch,
	MailServerInput,
} from "../shared/settings.js";
import type { DeliverySettings, GeneralSettings } from "../shared/settings-values.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

/** Settings → General as stored (`GET /settings/general`, admin). */
export function useGeneralSettings() {
	return useQuery({
		queryKey: queryKeys.generalSettings,
		queryFn: () => api.get<GeneralSettings>("/settings/general"),
	});
}

/** Changes the general settings (`PATCH /settings/general`); the rail and the bell follow at once. */
export function useChangeGeneralSettings() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (patch: GeneralSettingsPatch) => api.patch<GeneralSettings>("/settings/general", patch),
		onSuccess: (answer) => {
			client.setQueryData(queryKeys.generalSettings, answer);
			const hub = { name: answer.hubName, notificationRefreshSeconds: answer.notificationRefreshSeconds };
			client.setQueryData<Me | null>(queryKeys.me, (me) => (me ? { ...me, hub } : me));
		},
	});
}

/** The queue, e-mail and webhook values as stored (`GET /settings/delivery`, admin). */
export function useDeliverySettings() {
	return useQuery({
		queryKey: queryKeys.deliverySettings,
		queryFn: () => api.get<DeliverySettings>("/settings/delivery"),
	});
}

/** Changes some of them (`PATCH /settings/delivery`), then stores every value the hub answers. */
export function useChangeDeliverySettings() {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (patch: DeliverySettingsPatch) => api.patch<DeliverySettings>("/settings/delivery", patch),
		onSuccess: (answer) => client.setQueryData(queryKeys.deliverySettings, answer),
	});
}

/** E-mail delivery: on or off, where its mail server comes from, that server (`GET /settings/email`, admin). */
export function useEmailStatus() {
	return useQuery({ queryKey: queryKeys.emailStatus, queryFn: () => api.get<EmailStatus>("/settings/email") });
}

// Turning e-mail on or off changes what Profile → Notifications offers too.
function useEmailWrite<T>(write: (input: T) => Promise<EmailStatus | undefined>) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: write,
		onSuccess: (answer) => {
			if (answer) client.setQueryData(queryKeys.emailStatus, answer);
			else client.invalidateQueries({ queryKey: queryKeys.emailStatus });
			client.invalidateQueries({ queryKey: queryKeys.notificationPrefs });
		},
	});
}

/** Sets the mail server (`PUT /settings/email`); it applies at once. */
export function useSaveMailServer() {
	return useEmailWrite((server: MailServerInput) => api.put<EmailStatus>("/settings/email", server));
}

/** Forgets the mail server, turning e-mail off (`DELETE /settings/email`). */
export function useRemoveMailServer() {
	return useEmailWrite(async () => {
		await api.delete("/settings/email");
		return undefined;
	});
}

/** Sends a test e-mail to oneself at once (`POST /settings/email/test`): sent, or the SMTP error. */
export function useTestEmail() {
	return useMutation({ mutationFn: () => api.post<EmailTestResult>("/settings/email/test") });
}
