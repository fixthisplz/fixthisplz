// Without Zod, so the dashboard bundles them alone.

/** The good-practice tips of spec §9, each shown where it applies until its reader hides it. */
export const TIP_IDS = [
	"triage-first",
	"one-owner",
	"priority-impact",
	"duplicate-note",
	"notes-findings",
	"allowed-addresses",
	"few-statuses",
	"chat-webhook",
	"retention",
	"api-keys-read-only",
] as const;

/** One of the tips. */
export type TipId = (typeof TIP_IDS)[number];

/** What a person sees of the tips (spec §9): whether any is shown, and the ones they hid. */
export interface Tips {
	/** The hub shows tips (Settings → General) and the person did not turn them off (Settings → Preferences). */
	enabled: boolean;
	dismissed: TipId[];
}
