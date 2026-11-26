// Without Zod, so the dashboard bundles them alone.

/** The longest internal note on a report, in characters (after trimming). */
export const MAX_NOTE_LENGTH = 5000;

/** The most reports one bulk action changes or deletes. */
export const MAX_BULK_REPORTS = 100;

/** The longest search, in characters. */
export const MAX_SEARCH_LENGTH = 200;

/** The most statuses a project holds (spec §5.2), the locked ones included. */
export const MAX_STATUSES = 20;

/** The most priorities a project holds (spec §5.2). */
export const MAX_PRIORITIES = 10;

/** The longest status or priority name, in characters (after trimming), as in the plugin. */
export const MAX_TRACKER_LABEL = 40;

/** The most people one note mentions. */
export const MAX_MENTIONS = 20;

/** The longest webhook URL accepted, in characters. */
export const MAX_WEBHOOK_URL_LENGTH = 2048;
