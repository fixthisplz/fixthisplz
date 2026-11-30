import { z } from "zod";
import { LANGUAGES } from "./languages.js";
import {
	BACKUP_BOUNDS,
	type BackupSettings,
	DELIVERY_BOUNDS,
	type DeliverySettings,
	GENERAL_BOUNDS,
	type GeneralSettings,
	MAX_HUB_NAME_LENGTH,
	PASSWORD_BOUNDS,
	type PasswordSettings,
	PRIVACY_BOUNDS,
	type PrivacySettings,
	SECURITY_BOUNDS,
	type SecuritySettings,
	type SettingBounds,
} from "./settings-values.js";

// A change of some values: at least one, the others kept.
const patchOf = <T extends z.ZodRawShape>(schema: z.ZodObject<T>) =>
	schema
		.partial()
		.strict()
		.refine((patch) => Object.keys(patch).length > 0, { message: "Change at least one setting" });

const generalNumber = (field: keyof typeof GENERAL_BOUNDS) => {
	const { min, max } = GENERAL_BOUNDS[field];
	return z.number().int().min(min).max(max);
};

/**
 * Settings → General (spec §9, §10.6): the hub's name, shown in the rail, e-mail subjects and webhook payloads; the
 * bell's refresh interval and how long its notifications are kept (`null`: forever); the default language and the
 * tips for everyone (§9).
 */
export const generalSettingsSchema = z.object({
	hubName: z.string().trim().min(1).max(MAX_HUB_NAME_LENGTH),
	notificationRefreshSeconds: generalNumber("notificationRefreshSeconds"),
	notificationRetentionDays: generalNumber("notificationRetentionDays").nullable(),
	defaultLanguage: z.enum(LANGUAGES),
	tipsEnabled: z.boolean(),
}) satisfies z.ZodType<GeneralSettings>;

/** A change of some general settings: at least one, the others kept. */
export const generalSettingsPatchSchema = patchOf(generalSettingsSchema);

export type GeneralSettingsPatch = z.infer<typeof generalSettingsPatchSchema>;

const bounded = (field: keyof DeliverySettings) => {
	const { min, max } = DELIVERY_BOUNDS[field];
	return z.number().int().min(min).max(max);
};

const deliveryFields = z.object({
	maxAttempts: bounded("maxAttempts"),
	retryDelaysSeconds: z.array(bounded("retryDelaysSeconds")),
	concurrency: bounded("concurrency"),
	emailsPerMinute: bounded("emailsPerMinute"),
	// `null`: keep forever; these are the ones `DELIVERY_BOUNDS` marks `orForever`.
	jobsRetentionDays: bounded("jobsRetentionDays").nullable(),
	deliveriesKept: bounded("deliveriesKept").nullable(),
	deliveryRetentionDays: bounded("deliveryRetentionDays").nullable(),
	maxWebhooksPerProject: bounded("maxWebhooksPerProject"),
	webhookExcerptLength: bounded("webhookExcerptLength"),
	emailExcerptLength: bounded("emailExcerptLength"),
	webhookTimeoutSeconds: bounded("webhookTimeoutSeconds"),
	authLinkMinutes: bounded("authLinkMinutes"),
	maintenanceHourUtc: bounded("maintenanceHourUtc"),
});

/** Every value of spec §10.4 within its bounds, with exactly one retry delay fewer than the attempts. */
export const deliverySettingsSchema = deliveryFields.refine(
	(settings) => settings.retryDelaysSeconds.length === settings.maxAttempts - 1,
	{ path: ["retryDelaysSeconds"], message: "Give exactly one delay fewer than maxAttempts" },
) satisfies z.ZodType<DeliverySettings>;

/** A change of some values, each within its bounds; the whole is checked again once merged with the others. */
export const deliverySettingsPatchSchema = patchOf(deliveryFields);

export type DeliverySettingsPatch = z.infer<typeof deliverySettingsPatchSchema>;

// An integer within its bounds.
const within = ({ min, max }: SettingBounds) => z.number().int().min(min).max(max);

/** Settings → Privacy (spec §10.6): the retention of each kind of data, `null` forever. */
export const privacySettingsSchema = z.object({
	doneReportsKeptMonths: within(PRIVACY_BOUNDS.doneReportsKeptMonths).nullable(),
	screenshotsKeptDays: within(PRIVACY_BOUNDS.screenshotsKeptDays).nullable(),
	reporterEmailsKeptDays: within(PRIVACY_BOUNDS.reporterEmailsKeptDays).nullable(),
	closedInvitationsKeptDays: within(PRIVACY_BOUNDS.closedInvitationsKeptDays).nullable(),
	auditKeptDays: within(PRIVACY_BOUNDS.auditKeptDays).nullable(),
}) satisfies z.ZodType<PrivacySettings>;

export const privacySettingsPatchSchema = patchOf(privacySettingsSchema);
export type PrivacySettingsPatch = z.infer<typeof privacySettingsPatchSchema>;

/** The breached-password check (spec §6.2): on or off, and its timeout. */
export const passwordSettingsSchema = z.object({
	breachedCheck: z.boolean(),
	breachedTimeoutSeconds: within(PASSWORD_BOUNDS.breachedTimeoutSeconds),
}) satisfies z.ZodType<PasswordSettings>;

export const passwordSettingsPatchSchema = patchOf(passwordSettingsSchema);
export type PasswordSettingsPatch = z.infer<typeof passwordSettingsPatchSchema>;

/**
 * Settings → Security (spec §6.2, §6.5, §10.6): two-factor and the API key limits; `apiKeyMaxLifetimeDays: null` is
 * no limit.
 */
export const securitySettingsSchema = z.object({
	requireTwoFactorForAdmins: z.boolean(),
	twoFactorMaxFailedCodes: within(SECURITY_BOUNDS.twoFactorMaxFailedCodes),
	twoFactorLockoutMinutes: within(SECURITY_BOUNDS.twoFactorLockoutMinutes),
	twoFactorChallengeMinutes: within(SECURITY_BOUNDS.twoFactorChallengeMinutes),
	recoveryCodeCount: within(SECURITY_BOUNDS.recoveryCodeCount),
	apiKeysPerPerson: within(SECURITY_BOUNDS.apiKeysPerPerson),
	apiKeyMaxLifetimeDays: within(SECURITY_BOUNDS.apiKeyMaxLifetimeDays).nullable(),
	apiKeyRequestsPerMinute: within(SECURITY_BOUNDS.apiKeyRequestsPerMinute),
	invalidKeysPerAddress: within(SECURITY_BOUNDS.invalidKeysPerAddress),
	invalidKeysWindowMinutes: within(SECURITY_BOUNDS.invalidKeysWindowMinutes),
}) satisfies z.ZodType<SecuritySettings>;

export const securitySettingsPatchSchema = patchOf(securitySettingsSchema);
export type SecuritySettingsPatch = z.infer<typeof securitySettingsPatchSchema>;

/** Settings → Backups (spec §10.6): the daily backup on or off, the copies kept (`null`: all), the disk warning. */
export const backupSettingsSchema = z.object({
	enabled: z.boolean(),
	dailyKept: within(BACKUP_BOUNDS.dailyKept).nullable(),
	beforeMigrationKept: within(BACKUP_BOUNDS.beforeMigrationKept).nullable(),
	lowDiskWarningMb: within(BACKUP_BOUNDS.lowDiskWarningMb),
}) satisfies z.ZodType<BackupSettings>;

export const backupSettingsPatchSchema = patchOf(backupSettingsSchema);
export type BackupSettingsPatch = z.infer<typeof backupSettingsPatchSchema>;

/** How the hub talks to its mail server: in clear, STARTTLS (required), or TLS from the start. */
export const emailSecurities = ["none", "starttls", "tls"] as const;

export type EmailSecurity = (typeof emailSecurities)[number];

// "Name <address>" or an address, as SMTP_FROM takes it.
const SENDER = /^(?:[^<>]*\S[^<>]*<([^<>\s]+)>|([^<>\s]+))$/;
const isSender = (from: string) => {
	const address = SENDER.exec(from)?.slice(1).find(Boolean);
	return address !== undefined && z.email().safeParse(address).success;
};

/**
 * The mail server of Settings → E-mail (spec §10.1), as an admin sends it: `password` left out keeps the stored one,
 * `null` removes it.
 */
export const mailServerInputSchema = z
	.object({
		host: z.union([z.hostname().max(253), z.ipv4(), z.ipv6()]),
		port: z.number().int().min(1).max(65535),
		security: z.enum(emailSecurities),
		user: z.string().min(1).max(254).nullable(),
		password: z.string().min(1).max(256).nullable().optional(),
		from: z.string().trim().max(320).refine(isSender, { message: "Give an address, or Name <address>" }),
	})
	.strict();

export type MailServerInput = z.infer<typeof mailServerInputSchema>;

/** The mail server as the hub answers it: never its password, only whether one is stored. */
export const mailServerSchema = mailServerInputSchema
	.omit({ password: true })
	.extend({ from: z.string(), hasPassword: z.boolean() });

export type MailServer = z.infer<typeof mailServerSchema>;

/**
 * E-mail delivery as Settings → E-mail shows it: on or off, where the mail server comes from (`SMTP_URL` in the
 * environment wins over the one stored in Settings), and that server (from `SMTP_URL`: without its user).
 */
export const emailStatusSchema = z.object({
	enabled: z.boolean(),
	source: z.enum(["environment", "settings", "none"]),
	server: mailServerSchema.nullable(),
});

export type EmailStatus = z.infer<typeof emailStatusSchema>;

/** The test e-mail's outcome: sent, or the SMTP error (`SMTP 535`…), never the server's own text. */
export const emailTestResultSchema = z.union([
	z.object({ ok: z.literal(true) }),
	z.object({ ok: z.literal(false), error: z.string() }),
]);

export type EmailTestResult = z.infer<typeof emailTestResultSchema>;
