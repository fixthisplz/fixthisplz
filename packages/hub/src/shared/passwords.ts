// Without Zod, so the dashboard can import these without bundling it.

/** Shortest password the hub accepts (spec §6.2). */
export const MIN_PASSWORD_LENGTH = 12;

/** Better Auth's own maximum, repeated so our schemas and the dashboard's fields refuse what it would refuse. */
export const MAX_PASSWORD_LENGTH = 128;
