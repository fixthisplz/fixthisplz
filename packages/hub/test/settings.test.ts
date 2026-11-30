import { describe, expect, it } from "vitest";
import { settings } from "../src/server/db/schema/index.js";
import {
	changeBackupSettings,
	changeDeliverySettings,
	changeGeneralSettings,
	changePasswordSettings,
	changePrivacySettings,
	hubName,
	readBackupSettings,
	readDeliverySettings,
	readGeneralSettings,
	readPasswordSettings,
	readPrivacySettings,
} from "../src/server/settings.js";
import {
	BACKUP_BOUNDS,
	DEFAULT_BACKUP_SETTINGS,
	DEFAULT_DELIVERY_SETTINGS,
	DEFAULT_GENERAL_SETTINGS,
	DEFAULT_HUB_NAME,
	DEFAULT_PASSWORD_SETTINGS,
	DEFAULT_PRIVACY_SETTINGS,
	DELIVERY_BOUNDS,
	type DeliverySettings,
	PASSWORD_BOUNDS,
	PRIVACY_BOUNDS,
} from "../src/shared/settings-values.js";
import { testDatabase } from "./helpers.js";

describe("general settings", () => {
	it("answers the defaults until an admin changes them", () => {
		const { db } = testDatabase();

		expect(readGeneralSettings(db)).toEqual({
			hubName: DEFAULT_HUB_NAME,
			notificationRefreshSeconds: 30,
			notificationRetentionDays: 90,
			defaultLanguage: "en",
			tipsEnabled: true,
		});
		expect(hubName(db)).toBe("FixThisPlz");
		expect(changeGeneralSettings(db, { hubName: "Acme bugs" })).toEqual({
			...DEFAULT_GENERAL_SETTINGS,
			hubName: "Acme bugs",
		});
		expect(hubName(db)).toBe("Acme bugs");
		expect(db.select().from(settings).all()).toEqual([{ key: "general.hubName", value: "Acme bugs" }]);
	});
});

describe("delivery settings", () => {
	it("answers every default with an empty table", () => {
		const { db } = testDatabase();

		expect(readDeliverySettings(db)).toEqual(DEFAULT_DELIVERY_SETTINGS);
		expect(DEFAULT_DELIVERY_SETTINGS).toEqual({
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
		});
	});

	it("keeps a change and the defaults of the others, one row per changed value", () => {
		const { db } = testDatabase();

		const answer = changeDeliverySettings(db, { concurrency: 2, emailsPerMinute: 10 });

		expect(answer).toEqual({ ...DEFAULT_DELIVERY_SETTINGS, concurrency: 2, emailsPerMinute: 10 });
		expect(readDeliverySettings(db)).toEqual(answer);
		expect(db.select().from(settings).orderBy(settings.key).all()).toEqual([
			{ key: "delivery.concurrency", value: 2 },
			{ key: "delivery.emailsPerMinute", value: 10 },
		]);
	});

	it("stores keep forever as null and reads it back", () => {
		const { db } = testDatabase();

		changeDeliverySettings(db, { jobsRetentionDays: null, deliveriesKept: null });

		expect(readDeliverySettings(db)).toMatchObject({ jobsRetentionDays: null, deliveriesKept: null });
	});

	it("refuses attempts that no longer match the delays once merged, and writes nothing", () => {
		const { db } = testDatabase();

		expect(changeDeliverySettings(db, { maxAttempts: 3, concurrency: 2 })).toEqual({
			invalid: expect.stringContaining("retryDelaysSeconds"),
		});
		expect(db.select().from(settings).all()).toEqual([]);
		expect(changeDeliverySettings(db, { maxAttempts: 3, retryDelaysSeconds: [60, 300] })).toMatchObject({
			maxAttempts: 3,
			retryDelaysSeconds: [60, 300],
		});
	});

	it("accepts one attempt with no delay", () => {
		const { db } = testDatabase();

		expect(changeDeliverySettings(db, { maxAttempts: 1, retryDelaysSeconds: [] })).toMatchObject({
			maxAttempts: 1,
			retryDelaysSeconds: [],
		});
	});

	const scalars = Object.entries(DELIVERY_BOUNDS).filter(
		([field]) => field !== "maxAttempts" && field !== "retryDelaysSeconds",
	) as [keyof DeliverySettings, { min: number; max: number }][];

	it.each(scalars)("accepts %s at its bounds and refuses it one step outside", (field, { min, max }) => {
		const { db } = testDatabase();
		const change = (value: number) => changeDeliverySettings(db, { [field]: value });

		expect(change(min)).toMatchObject({ [field]: min });
		expect(change(max)).toMatchObject({ [field]: max });
		expect(change(min - 1)).toEqual({ invalid: expect.stringContaining(field) });
		expect(change(max + 1)).toEqual({ invalid: expect.stringContaining(field) });
		expect(change(min + 0.5)).toEqual({ invalid: expect.stringContaining(field) });
		expect(readDeliverySettings(db)[field]).toBe(max);
	});

	it("bounds the attempts and each retry delay", () => {
		const { db } = testDatabase();
		const { maxAttempts, retryDelaysSeconds } = DELIVERY_BOUNDS;
		const delays = (count: number, value = 60) => Array.from({ length: count }, () => value);
		const attempts = (count: number) =>
			changeDeliverySettings(db, { maxAttempts: count, retryDelaysSeconds: delays(Math.max(count - 1, 0)) });

		expect(attempts(maxAttempts.min)).toMatchObject({ maxAttempts: 1 });
		expect(attempts(maxAttempts.max)).toMatchObject({ maxAttempts: 20 });
		expect(attempts(maxAttempts.min - 1)).toEqual({ invalid: expect.stringContaining("maxAttempts") });
		expect(attempts(maxAttempts.max + 1)).toEqual({ invalid: expect.stringContaining("maxAttempts") });

		const oneDelay = (value: number) => changeDeliverySettings(db, { maxAttempts: 2, retryDelaysSeconds: [value] });
		expect(oneDelay(retryDelaysSeconds.min)).toMatchObject({ retryDelaysSeconds: [10] });
		expect(oneDelay(retryDelaysSeconds.max)).toMatchObject({ retryDelaysSeconds: [172800] });
		expect(oneDelay(retryDelaysSeconds.min - 1)).toEqual({ invalid: expect.stringContaining("retryDelaysSeconds") });
		expect(oneDelay(retryDelaysSeconds.max + 1)).toEqual({ invalid: expect.stringContaining("retryDelaysSeconds") });
	});

	it("offers keep forever only for the three retention values", () => {
		const forever = Object.entries(DELIVERY_BOUNDS)
			.filter(([, bounds]) => "orForever" in bounds)
			.map(([field]) => field);

		expect(forever).toEqual(["jobsRetentionDays", "deliveriesKept", "deliveryRetentionDays"]);
		const { db } = testDatabase();
		for (const field of scalars.map(([name]) => name)) {
			const answer = changeDeliverySettings(db, { [field]: null });
			expect("invalid" in answer, field).toBe(!forever.includes(field));
		}
	});
});

describe("privacy settings", () => {
	it("answers the defaults of spec §10.6 until an admin changes them", () => {
		const { db } = testDatabase();
		expect(readPrivacySettings(db)).toEqual({
			doneReportsKeptMonths: null,
			screenshotsKeptDays: null,
			reporterEmailsKeptDays: 90,
			closedInvitationsKeptDays: 30,
			auditKeptDays: 365,
		});
		expect(DEFAULT_PRIVACY_SETTINGS).toEqual(readPrivacySettings(db));
	});

	it.each(Object.entries(PRIVACY_BOUNDS))(
		"accepts %s at its bounds and forever, refuses it outside",
		(field, { min, max }) => {
			const { db } = testDatabase();
			const change = (value: number | null) => changePrivacySettings(db, { [field]: value });
			expect(change(min)).toMatchObject({ [field]: min });
			expect(change(max)).toMatchObject({ [field]: max });
			expect(change(null)).toMatchObject({ [field]: null });
			expect(change(min - 1)).toEqual({ invalid: expect.stringContaining(field) });
			expect(change(max + 1)).toEqual({ invalid: expect.stringContaining(field) });
			expect(readPrivacySettings(db)).toMatchObject({ [field]: null });
		},
	);

	it("keeps the months of done reports between 1 and 120 and the audit at least 30 days", () => {
		expect(PRIVACY_BOUNDS.doneReportsKeptMonths).toEqual({ min: 1, max: 120, orForever: true });
		expect(PRIVACY_BOUNDS.auditKeptDays).toEqual({ min: 30, max: 3650, orForever: true });
	});
});

describe("password settings", () => {
	it("leaves the breached-password check off, with a 3-second timeout, until an admin changes them", () => {
		const { db } = testDatabase();
		expect(readPasswordSettings(db)).toEqual({ breachedCheck: false, breachedTimeoutSeconds: 3 });
		expect(DEFAULT_PASSWORD_SETTINGS).toEqual(readPasswordSettings(db));
	});

	it("turns the check on and keeps the timeout between 1 and 10 seconds", () => {
		const { db } = testDatabase();
		expect(PASSWORD_BOUNDS.breachedTimeoutSeconds).toEqual({ min: 1, max: 10 });
		expect(changePasswordSettings(db, { breachedCheck: true, breachedTimeoutSeconds: 10 })).toEqual({
			breachedCheck: true,
			breachedTimeoutSeconds: 10,
		});
		for (const wrong of [0, 11, null]) {
			expect(changePasswordSettings(db, { breachedTimeoutSeconds: wrong as number })).toEqual({
				invalid: expect.stringContaining("breachedTimeoutSeconds"),
			});
		}
		expect(readPasswordSettings(db)).toEqual({ breachedCheck: true, breachedTimeoutSeconds: 10 });
	});
});

describe("backup settings", () => {
	it("answers the defaults of spec §10.6 until an admin changes them", () => {
		const { db } = testDatabase();
		expect(readBackupSettings(db)).toEqual({
			enabled: true,
			dailyKept: 7,
			beforeMigrationKept: 3,
			lowDiskWarningMb: 1024,
		});
		expect(DEFAULT_BACKUP_SETTINGS).toEqual(readBackupSettings(db));
	});

	it.each(Object.entries(BACKUP_BOUNDS))("accepts %s at its bounds, refuses it outside", (field, bounds) => {
		const { db } = testDatabase();
		const change = (value: number | null) => changeBackupSettings(db, { [field]: value });
		expect(change(bounds.min)).toMatchObject({ [field]: bounds.min });
		expect(change(bounds.max)).toMatchObject({ [field]: bounds.max });
		expect(change(bounds.min - 1)).toEqual({ invalid: expect.stringContaining(field) });
		expect(change(bounds.max + 1)).toEqual({ invalid: expect.stringContaining(field) });
		expect("invalid" in change(null)).toBe(!bounds.orForever);
	});

	it("turns the daily backup off and keeps every copy with null", () => {
		const { db } = testDatabase();
		expect(changeBackupSettings(db, { enabled: false, dailyKept: null, beforeMigrationKept: null })).toEqual({
			enabled: false,
			dailyKept: null,
			beforeMigrationKept: null,
			lowDiskWarningMb: 1024,
		});
	});
});

describe("maintenance hour", () => {
	it("is 3 by default, from 0 to 23", () => {
		const { db } = testDatabase();
		expect(readDeliverySettings(db).maintenanceHourUtc).toBe(3);
		expect(DELIVERY_BOUNDS.maintenanceHourUtc).toEqual({ min: 0, max: 23 });
		expect(changeDeliverySettings(db, { maintenanceHourUtc: 0 })).toMatchObject({ maintenanceHourUtc: 0 });
		expect(changeDeliverySettings(db, { maintenanceHourUtc: 24 })).toEqual({
			invalid: expect.stringContaining("maintenanceHourUtc"),
		});
	});
});
