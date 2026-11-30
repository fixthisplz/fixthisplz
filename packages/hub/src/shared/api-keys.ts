import { z } from "zod";
import { MAX_PASSWORD_LENGTH } from "./passwords.js";

/** The longest name of an API key, in characters (after trimming). */
export const MAX_API_KEY_NAME_LENGTH = 60;

/** A personal API key as lists show it (spec §6.5): never its secret, only `sk_` and 8 characters. */
export const apiKeySchema = z.object({
	id: z.number().int(),
	name: z.string(),
	prefix: z.string().describe("`sk_` and the key's first 8 characters"),
	readOnly: z.boolean(),
	createdAt: z.iso.datetime(),
	expiresAt: z.iso.datetime().nullable().describe("Null: never expires"),
	lastUsedAt: z.iso.datetime().nullable().describe("Written at most once a minute"),
});
export type ApiKey = z.infer<typeof apiKeySchema>;

/** A key in Settings → Security: with its owner. */
export const hubApiKeySchema = apiKeySchema.extend({ owner: z.object({ id: z.string(), name: z.string() }) });
export type HubApiKey = z.infer<typeof hubApiKeySchema>;

/** `POST /me/keys`: a name, read-only or not, an expiry (null: never) and the person's password. */
export const newApiKeySchema = z.object({
	name: z.string().trim().min(1).max(MAX_API_KEY_NAME_LENGTH),
	readOnly: z.boolean(),
	expiresAt: z.iso.datetime().nullable(),
	password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});
export type NewApiKeyInput = z.infer<typeof newApiKeySchema>;

/** The answer to a creation: the key as listed, and its secret, this once. */
export const createdApiKeySchema = z.object({ key: apiKeySchema, secret: z.string() });
export type CreatedApiKey = z.infer<typeof createdApiKeySchema>;

/** `GET /me/keys`: one's keys, and the limits a new one meets (members cannot read Settings → Security). */
export const ownApiKeysSchema = z.object({
	keys: z.array(apiKeySchema),
	limits: z.object({
		keysPerPerson: z.number().int(),
		maxLifetimeDays: z.number().int().nullable().describe("The longest lifetime of a new key; null: no limit"),
	}),
});
export type OwnApiKeys = z.infer<typeof ownApiKeysSchema>;
