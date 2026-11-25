// The reports lists' constants, without Zod, so the dashboard bundles them alone.

/** The statuses of the inbox (spec §9): the reports still to triage. */
export const INBOX_STATUSES = ["new", "seen"] as const;

export type InboxStatus = (typeof INBOX_STATUSES)[number];

/** The orders of the reports list: newest or oldest first, or highest priority first (then newest). */
export const reportSorts = ["newest", "oldest", "priority"] as const;

export type ReportSort = (typeof reportSorts)[number];
