import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Me } from "../shared/account.js";
import type {
	BackupSettingsPatch,
	DeliverySettingsPatch,
	EmailStatus,
	EmailTestResult,
	GeneralSettingsPatch,
	MailServerInput,
	PasswordSettingsPatch,
	PrivacySettingsPatch,
	SecuritySettingsPatch,
} from "../shared/settings.js";
import type {
	BackupSettings,
	DeliverySettings,
	GeneralSettings,
	PasswordSettings,
	PrivacySettings,
	SecuritySettings,
} from "../shared/settings-values.js";
import { api } from "./api.js";
import { queryKeys } from "./query-client.js";

// A section of values as stored (`GET /settings/<section>`, admin).
const useSection = <T>(queryKey: readonly string[], path: string, enabled = true) =>
	useQuery({ queryKey, queryFn: () => api.get<T>(path), enabled });

// Changes some values of a section (`PATCH /settings/<section>`), then stores every value the hub answers; the audit
// gains an entry, and what depends on the values (`stale`) is read again.
function useChangeSection<T, P>(queryKey: readonly string[], path: string, stale: readonly (readonly string[])[] = []) {
	const client = useQueryClient();
	return useMutation({
		mutationFn: (patch: P) => api.patch<T>(path, patch),
		onSuccess: (answer) => {
			client.setQueryData(queryKey, answer);
			for (const key of [queryKeys.audit().slice(0, 1), ...stale]) void client.invalidateQueries({ queryKey: key });
		},
	});
}

// What the backup and maintenance values change: the next daily backup, the low disk warning, the dot behind them.
const BACKUP_STATUS = [queryKeys.backups, queryKeys.status];

/** Settings → General as stored (`GET /settings/general`, admin). */
export function useGeneralSettings() {
	return useSection<GeneralSettings>(queryKeys.generalSettings, "/settings/general");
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
			void client.invalidateQueries({ queryKey: queryKeys.audit().slice(0, 1) });
			void client.invalidateQueries({ queryKey: queryKeys.tips });
		},
	});
}

/** The queue, e-mail and webhook values as stored (`GET /settings/delivery`, admin). */
export function useDeliverySettings() {
	return useSection<DeliverySettings>(queryKeys.deliverySettings, "/settings/delivery");
}

/** Changes some of them (`PATCH /settings/delivery`), then stores every value the hub answers; the maintenance hour moves the next backup. */
export function useChangeDeliverySettings() {
	return useChangeSection<DeliverySettings, DeliverySettingsPatch>(
		queryKeys.deliverySettings,
		"/settings/delivery",
		BACKUP_STATUS,
	);
}

/** Settings → Privacy as stored (`GET /settings/privacy`, admin). */
export function usePrivacySettings() {
	return useSection<PrivacySettings>(queryKeys.privacySettings, "/settings/privacy");
}

/** Changes some retention values (`PATCH /settings/privacy`); the retention's preview follows. */
export function useChangePrivacySettings() {
	return useChangeSection<PrivacySettings, PrivacySettingsPatch>(queryKeys.privacySettings, "/settings/privacy", [
		queryKeys.retentionPreview,
	]);
}

/** The breached-password check as stored (`GET /settings/passwords`, admin). */
export function usePasswordSettings() {
	return useSection<PasswordSettings>(queryKeys.passwordSettings, "/settings/passwords");
}

/** Turns the check on or off, or changes its timeout (`PATCH /settings/passwords`). */
export function useChangePasswordSettings() {
	return useChangeSection<PasswordSettings, PasswordSettingsPatch>(queryKeys.passwordSettings, "/settings/passwords");
}

/** Settings → Security's API key limits as stored (`GET /settings/security`, admin). */
export function useSecuritySettings(enabled = true) {
	return useSection<SecuritySettings>(queryKeys.securitySettings, "/settings/security", enabled);
}

/** Changes some two-factor values and API key limits (`PATCH /settings/security`); one's own keys' limits follow. */
export function useChangeSecuritySettings() {
	return useChangeSection<SecuritySettings, SecuritySettingsPatch>(queryKeys.securitySettings, "/settings/security", [
		queryKeys.ownApiKeys,
	]);
}

/** Settings → Backups' values as stored (`GET /settings/backups`, admin). */
export function useBackupSettings() {
	return useSection<BackupSettings>(queryKeys.backupSettings, "/settings/backups");
}

/** Changes some backup values (`PATCH /settings/backups`); the status and its warning dot follow. */
export function useChangeBackupSettings() {
	return useChangeSection<BackupSettings, BackupSettingsPatch>(
		queryKeys.backupSettings,
		"/settings/backups",
		BACKUP_STATUS,
	);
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
