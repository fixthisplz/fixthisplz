import { eq } from "drizzle-orm";
import type { TipId, Tips } from "../shared/tips.js";
import type { HubDatabase } from "./db/database.js";
import { dismissedTips } from "./db/schema/index.js";
import { readPreferences } from "./preferences.js";
import { readGeneralSettings } from "./settings.js";

/** A person's tips: on while the hub's setting and their own are, the ones they hid in the order they hid them. */
export function readTips(db: HubDatabase, userId: string): Tips {
	const dismissed = db
		.select({ tip: dismissedTips.tip })
		.from(dismissedTips)
		.where(eq(dismissedTips.userId, userId))
		.orderBy(dismissedTips.dismissedAt)
		.all()
		.map((row) => row.tip as TipId);
	return { enabled: readGeneralSettings(db).tipsEnabled && readPreferences(db, userId).showTips, dismissed };
}

/** Hides one tip for one person; hiding it again changes nothing. */
export function dismissTip(db: HubDatabase, userId: string, tip: TipId): void {
	db.insert(dismissedTips).values({ userId, tip }).onConflictDoNothing().run();
}

/** Shows every tip a person hid again (*Show the hidden tips again*). */
export function showTipsAgain(db: HubDatabase, userId: string): void {
	db.delete(dismissedTips).where(eq(dismissedTips.userId, userId)).run();
}
