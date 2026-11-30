// Without Zod, so the dashboard bundles them alone.

import type { Language } from "./languages.js";

/** The hub's name until an admin changes it (Settings → General). */
export const DEFAULT_HUB_NAME = "FixThisPlz";

/** The longest hub name, in characters (after trimming). */
export const MAX_HUB_NAME_LENGTH = 60;

/**
 * Settings → General (spec §10.6): the hub's name, the bell's values, the default language and whether the tips are
 * shown to anyone; `null` keeps forever.
 */
export interface GeneralSettings {
	hubName: string;
	/** Seconds between two asks of the bell's unread count. */
	notificationRefreshSeconds: number;
	/** Days a notification of the bell is kept, read or not. */
	notificationRetentionDays: number | null;
	/** The language of whoever chose none and whose browser asks for none the hub speaks, and of invitations. */
	defaultLanguage: Language;
	/** Whether the good-practice tips are shown at all (spec §9); each person can also hide them for themselves. */
	tipsEnabled: boolean;
}

/** The general settings of a hub where no admin changed any. */
export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
	hubName: DEFAULT_HUB_NAME,
	notificationRefreshSeconds: 30,
	notificationRetentionDays: 90,
	defaultLanguage: "en",
	tipsEnabled: true,
};

/** The adjustable values of the queue, e-mail and webhooks (spec §10.4); `null` keeps forever. */
export interface DeliverySettings {
	/** Attempts before a job is dead. */
	maxAttempts: number;
	/** The delay after each failed attempt, in seconds: always one fewer than `maxAttempts`. */
	retryDelaysSeconds: number[];
	/** Jobs run at the same time. */
	concurrency: number;
	/** E-mails sent per minute, hub-wide. */
	emailsPerMinute: number;
	/** Days a finished job is kept. */
	jobsRetentionDays: number | null;
	/** Deliveries kept per webhook. */
	deliveriesKept: number | null;
	/** Days a delivery is kept. */
	deliveryRetentionDays: number | null;
	maxWebhooksPerProject: number;
	/** Characters of the description in a webhook payload (0: none). */
	webhookExcerptLength: number;
	/** Characters of the description in a team e-mail (0: none). */
	emailExcerptLength: number;
	webhookTimeoutSeconds: number;
	/** Minutes an e-mailed link (password reset, sign-in link) works. */
	authLinkMinutes: number;
	/** The hour (UTC) the daily maintenance runs at. */
	maintenanceHourUtc: number;
}

/** The values of a hub where no admin changed any. */
export const DEFAULT_DELIVERY_SETTINGS: DeliverySettings = {
	maxAttempts: 6,
	retryDelaysSeconds: [60, 300, 1800, 7200, 43200],
	concurrency: 4,
	emailsPerMinute: 60,
	jobsRetentionDays: 30,
	deliveriesKept: 100,
	deliveryRetentionDays: 30,
	maxWebhooksPerProject: 5,
	webhookExcerptLength: 140,
	emailExcerptLength: 300,
	webhookTimeoutSeconds: 5,
	authLinkMinutes: 30,
	maintenanceHourUtc: 3,
};

/** One value's bounds, both included; `orForever` when `null` (keep forever) is allowed too. */
export interface SettingBounds {
	min: number;
	max: number;
	orForever?: true;
}

/** The bounds of the general numbers (spec §10.6). */
export const GENERAL_BOUNDS: Record<
	Exclude<keyof GeneralSettings, "hubName" | "defaultLanguage" | "tipsEnabled">,
	SettingBounds
> = {
	notificationRefreshSeconds: { min: 10, max: 600 },
	notificationRetentionDays: { min: 1, max: 365, orForever: true },
};

/** The bounds of every value (spec §10.4); for `retryDelaysSeconds`, those of each delay. */
export const DELIVERY_BOUNDS: Record<keyof DeliverySettings, SettingBounds> = {
	maxAttempts: { min: 1, max: 20 },
	retryDelaysSeconds: { min: 10, max: 172_800 },
	concurrency: { min: 1, max: 16 },
	emailsPerMinute: { min: 1, max: 1000 },
	jobsRetentionDays: { min: 1, max: 365, orForever: true },
	deliveriesKept: { min: 10, max: 1000, orForever: true },
	deliveryRetentionDays: { min: 1, max: 365, orForever: true },
	maxWebhooksPerProject: { min: 1, max: 50 },
	webhookExcerptLength: { min: 0, max: 500 },
	emailExcerptLength: { min: 0, max: 1000 },
	webhookTimeoutSeconds: { min: 1, max: 30 },
	authLinkMinutes: { min: 5, max: 1440 },
	maintenanceHourUtc: { min: 0, max: 23 },
};

/** Settings → Privacy (spec §10.6, §11.2): how long each kind of data is kept; `null` keeps it forever. */
export interface PrivacySettings {
	/** Months a done report is kept, counted from done. */
	doneReportsKeptMonths: number | null;
	/** Days the screenshot of a done report is kept; `null`: as long as the report. */
	screenshotsKeptDays: number | null;
	/** Days the reporter's e-mail of a done report is kept. */
	reporterEmailsKeptDays: number | null;
	/** Days an accepted, cancelled or expired invitation is kept. */
	closedInvitationsKeptDays: number | null;
	/** Days an audit entry is kept. */
	auditKeptDays: number | null;
}

/** The retention of a hub where no admin changed any. */
export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
	doneReportsKeptMonths: null,
	screenshotsKeptDays: null,
	reporterEmailsKeptDays: 90,
	closedInvitationsKeptDays: 30,
	auditKeptDays: 365,
};

/** The bounds of each retention value (spec §10.6). */
export const PRIVACY_BOUNDS: Record<keyof PrivacySettings, SettingBounds> = {
	doneReportsKeptMonths: { min: 1, max: 120, orForever: true },
	screenshotsKeptDays: { min: 1, max: 3650, orForever: true },
	reporterEmailsKeptDays: { min: 1, max: 3650, orForever: true },
	closedInvitationsKeptDays: { min: 1, max: 365, orForever: true },
	auditKeptDays: { min: 30, max: 3650, orForever: true },
};

/**
 * Settings → Privacy → Breached passwords (spec §6.2, §10.6): whether every new password is checked against the
 * breached-password list, which calls an outside service, and how long the check waits for it.
 */
export interface PasswordSettings {
	breachedCheck: boolean;
	/** Seconds the check waits for the service before accepting the password unchecked. */
	breachedTimeoutSeconds: number;
}

/** Off until an admin turns it on, since it calls an outside service. */
export const DEFAULT_PASSWORD_SETTINGS: PasswordSettings = {
	breachedCheck: false,
	breachedTimeoutSeconds: 3,
};

/** The bounds of the check's timeout (spec §10.6). */
export const PASSWORD_BOUNDS: Record<Exclude<keyof PasswordSettings, "breachedCheck">, SettingBounds> = {
	breachedTimeoutSeconds: { min: 1, max: 10 },
};

/** Settings → Backups (spec §10.6, §12): the daily backup and the copies kept; `null` keeps them all. */
export interface BackupSettings {
	/** Whether the daily maintenance writes a backup. */
	enabled: boolean;
	/** Daily backups kept, the newest. */
	dailyKept: number | null;
	/** Copies made before a migration kept, the newest. */
	beforeMigrationKept: number | null;
	/** Free disk space, in MB, under which Settings warns. */
	lowDiskWarningMb: number;
}

/** The backups of a hub where no admin changed any. */
export const DEFAULT_BACKUP_SETTINGS: BackupSettings = {
	enabled: true,
	dailyKept: 7,
	beforeMigrationKept: 3,
	lowDiskWarningMb: 1024,
};

/** The bounds of each backup number (spec §10.6). */
export const BACKUP_BOUNDS: Record<Exclude<keyof BackupSettings, "enabled">, SettingBounds> = {
	dailyKept: { min: 1, max: 90, orForever: true },
	beforeMigrationKept: { min: 1, max: 20, orForever: true },
	lowDiskWarningMb: { min: 100, max: 102_400 },
};

/**
 * Settings → Security (spec §6.2, §6.5, §10.6): the two-factor values and the API key limits. Stored under
 * `security.*`, beside the key check the section never reads or writes.
 */
export interface SecuritySettings {
	/** Whether every admin must use two-factor; only an admin who uses it turns it on. */
	requireTwoFactorForAdmins: boolean;
	/** Consecutive wrong codes, per account, before the second step of signing in locks. */
	twoFactorMaxFailedCodes: number;
	/** Minutes the second step stays locked. */
	twoFactorLockoutMinutes: number;
	/** Minutes to type the code once the password (or the sign-in link) was right. */
	twoFactorChallengeMinutes: number;
	/** Recovery codes in each set made from now on. */
	recoveryCodeCount: number;
	/** Keys one person may hold; lowering it keeps the existing ones but refuses new ones. */
	apiKeysPerPerson: number;
	/** Days a new key may live at most; `null`: no limit, so a key may never expire. */
	apiKeyMaxLifetimeDays: number | null;
	/** Requests a minute one key may send. */
	apiKeyRequestsPerMinute: number;
	/** Invalid keys one client address may send within the window before every key from it is refused. */
	invalidKeysPerAddress: number;
	/** The window of the invalid keys, in minutes. */
	invalidKeysWindowMinutes: number;
}

/** The security values of a hub where no admin changed any. */
export const DEFAULT_SECURITY_SETTINGS: SecuritySettings = {
	requireTwoFactorForAdmins: false,
	twoFactorMaxFailedCodes: 5,
	twoFactorLockoutMinutes: 15,
	twoFactorChallengeMinutes: 10,
	recoveryCodeCount: 10,
	apiKeysPerPerson: 10,
	apiKeyMaxLifetimeDays: 365,
	apiKeyRequestsPerMinute: 120,
	invalidKeysPerAddress: 20,
	invalidKeysWindowMinutes: 15,
};

/** The bounds of each security number (spec §10.6); `orForever` on the lifetime is "no limit". */
export const SECURITY_BOUNDS: Record<Exclude<keyof SecuritySettings, "requireTwoFactorForAdmins">, SettingBounds> = {
	twoFactorMaxFailedCodes: { min: 3, max: 20 },
	twoFactorLockoutMinutes: { min: 1, max: 1440 },
	twoFactorChallengeMinutes: { min: 2, max: 30 },
	recoveryCodeCount: { min: 5, max: 20 },
	apiKeysPerPerson: { min: 1, max: 100 },
	apiKeyMaxLifetimeDays: { min: 1, max: 3650, orForever: true },
	apiKeyRequestsPerMinute: { min: 10, max: 6000 },
	invalidKeysPerAddress: { min: 5, max: 1000 },
	invalidKeysWindowMinutes: { min: 1, max: 1440 },
};
