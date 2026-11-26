import { eq } from "drizzle-orm";
import { DEFAULT_PREFERENCES, type Preferences, type PreferencesPatch } from "../shared/account.js";
import type { HubDatabase } from "./db/database.js";
import { userPreferences } from "./db/schema/index.js";

/** A person's dashboard options: their stored values, or `DEFAULT_PREFERENCES` when they never changed one. */
export function readPreferences(db: HubDatabase, userId: string): Preferences {
	const row = db
		.select({ closeReportOnClickOutside: userPreferences.closeReportOnClickOutside })
		.from(userPreferences)
		.where(eq(userPreferences.userId, userId))
		.get();
	return row ?? DEFAULT_PREFERENCES;
}

/** Stores the options sent (the others kept, defaults for a first change) and answers every option. */
export function changePreferences(db: HubDatabase, userId: string, patch: PreferencesPatch): Preferences {
	db.insert(userPreferences)
		.values({ ...DEFAULT_PREFERENCES, ...patch, userId })
		.onConflictDoUpdate({ target: userPreferences.userId, set: patch })
		.run();
	return readPreferences(db, userId);
}
