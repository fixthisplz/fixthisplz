// Without Zod, so the dashboard bundles them alone.

/** The hub's name until an admin changes it (Settings → General). */
export const DEFAULT_HUB_NAME = "FixThisPlz";

/** The longest hub name, in characters (after trimming). */
export const MAX_HUB_NAME_LENGTH = 60;

/** Settings → General (spec §10.6): the hub's name and the bell's values; `null` keeps forever. */
export interface GeneralSettings {
	hubName: string;
	/** Seconds between two asks of the bell's unread count. */
	notificationRefreshSeconds: number;
	/** Days a notification of the bell is kept, read or not. */
	notificationRetentionDays: number | null;
}

/** The general settings of a hub where no admin changed any. */
export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
	hubName: DEFAULT_HUB_NAME,
	notificationRefreshSeconds: 30,
	notificationRetentionDays: 90,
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
};

/** One value's bounds, both included; `orForever` when `null` (keep forever) is allowed too. */
export interface SettingBounds {
	min: number;
	max: number;
	orForever?: true;
}

/** The bounds of the general numbers (spec §10.6). */
export const GENERAL_BOUNDS: Record<Exclude<keyof GeneralSettings, "hubName">, SettingBounds> = {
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
};
