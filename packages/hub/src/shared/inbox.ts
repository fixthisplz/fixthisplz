// The reports lists' constants, without Zod, so the dashboard bundles them alone.

/** The statuses of the inbox (spec §9): the reports still to triage. */
export const INBOX_STATUSES = ["new", "seen"] as const;

export type InboxStatus = (typeof INBOX_STATUSES)[number];

/**
 * The orders of the reports API: newest or oldest first, highest priority first (each priority's position in its
 * project, then newest), or a board column's order (`board_position`, then id).
 */
export const reportSorts = ["newest", "oldest", "priority", "board"] as const;

export type ReportSort = (typeof reportSorts)[number];

/** The orders the reports list offers: every one but the board's. */
export const listSorts = ["newest", "oldest", "priority"] as const satisfies readonly ReportSort[];

export type ListSort = (typeof listSorts)[number];
