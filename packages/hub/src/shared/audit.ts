import { z } from "zod";

/** The audit's actions (spec §11.4), by the group Settings → Audit filters on. */
export const auditActionGroups = {
	sign_in: [
		"sign_in",
		"sign_in_failed",
		"locked",
		"password_changed",
		"password_reset",
		"sign_in_link_used",
		"session_revoked",
		"two_factor.enabled",
		"two_factor.disabled",
		"two_factor.reset",
		"two_factor.recovery_codes_regenerated",
		"two_factor.recovery_code_used",
		"two_factor_failed",
		"two_factor_locked",
	],
	api_keys: ["api_key.created", "api_key.revoked"],
	team: [
		"invitation.created",
		"invitation.resent",
		"invitation.cancelled",
		"invitation.accepted",
		"user.role_changed",
		"user.access_changed",
		"user.deleted",
	],
	projects: [
		"project.created",
		"project.deleted",
		"project.archived",
		"project.unarchived",
		"project.key_replaced",
		"project.origin_added",
		"project.origin_removed",
		"project.masking_changed",
		"project.widget_display_changed",
	],
	webhooks: [
		"webhook.created",
		"webhook.changed",
		"webhook.deleted",
		"webhook.secret_revealed",
		"webhook.secret_rotated",
	],
	settings: ["settings.changed", "email.server_saved", "email.server_removed", "job.retried", "job.cancelled"],
	reports: ["report.deleted", "reports.exported_csv"],
	privacy: ["privacy.searched", "privacy.exported", "privacy.erased", "retention.ran"],
	operations: [
		"backup.created",
		"backup.failed",
		"backup.downloaded",
		"backup.deleted",
		"secret.rotated",
		"secret.forgotten",
	],
} as const;

export type AuditGroup = keyof typeof auditActionGroups;
export type AuditAction = (typeof auditActionGroups)[AuditGroup][number];

/** The groups, in the order the filter lists them. */
export const auditGroups = Object.keys(auditActionGroups) as AuditGroup[];

/** Every action of the audit. */
export const auditActions = auditGroups.flatMap((group) => auditActionGroups[group]) as AuditAction[];

/** The group an action belongs to. */
export function auditGroupOf(action: AuditAction): AuditGroup {
	const group = auditGroups.find((name) => (auditActionGroups[name] as readonly string[]).includes(action));
	if (!group) throw new Error(`Unknown audit action ${action}`);
	return group;
}

/** A value an entry keeps: never a password, token, URL, secret, typed e-mail or description (spec §11.4). */
export type AuditValue = string | number | boolean | null | AuditValue[] | { [key: string]: AuditValue };

/** One entry of Settings → Audit. */
export const auditEntrySchema = z.object({
	id: z.number().int(),
	at: z.iso.datetime(),
	actor: z
		.object({
			id: z.string().nullable().describe("Null once the person was deleted (a former member)"),
			name: z.string().nullable(),
		})
		.nullable()
		.describe("Who did it, their name as it was; null for the hub itself (System)"),
	action: z.enum(auditActions as [AuditAction, ...AuditAction[]]),
	group: z.enum(auditGroups as [AuditGroup, ...AuditGroup[]]),
	project: z
		.object({ id: z.number().int().nullable().describe("Null once the project was deleted"), name: z.string() })
		.nullable(),
	target: z.object({ kind: z.string(), id: z.string() }).nullable(),
	// `AuditValue`s; a recursive JSON schema would overflow the OpenAPI generator.
	data: z.record(z.string(), z.unknown()).describe("A few values of the action, never a secret"),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;

/** `GET /audit`'s filters, all optional; the days are date-times, `to` excluded. */
export const auditFiltersSchema = z.object({
	group: z.enum(auditGroups as [AuditGroup, ...AuditGroup[]]).optional(),
	actorId: z.string().min(1).max(100).optional().describe("A user id, or `system` for the hub itself"),
	projectId: z.coerce.number().int().positive().optional(),
	from: z.iso.datetime({ offset: true }).optional().describe("At or after this date-time"),
	to: z.iso.datetime({ offset: true }).optional().describe("Before this date-time"),
	cursor: z
		.string()
		.regex(/^\d{1,15}\.\d{1,15}$/)
		.optional()
		.describe("The `next` of the previous page"),
});
export type AuditFilters = z.infer<typeof auditFiltersSchema>;

/** A page of the audit, newest first, and the cursor of the next one. */
export const auditPageSchema = z.object({ entries: z.array(auditEntrySchema), next: z.string().nullable() });
export type AuditPage = z.infer<typeof auditPageSchema>;

/** `actorId` for the entries of the hub itself. */
export const SYSTEM_ACTOR = "system";
