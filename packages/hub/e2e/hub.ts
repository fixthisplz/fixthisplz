import { fileURLToPath } from "node:url";

/** The port of the hub the end-to-end tests start: neither the hub's default (3000) nor Vite's. */
export const HUB_PORT = 4391;
export const HUB_URL = `http://localhost:${HUB_PORT}`;

/** Where playwright.config.ts serves the production build of `examples/basic`, the site the journeys report from. */
export const EXAMPLE_PORT = 4392;
export const EXAMPLE_URL = `http://localhost:${EXAMPLE_PORT}`;

/** The admin the setup project creates, with the session it saves for the browser projects. */
export const ADMIN = { name: "Ada Admin", email: "ada@example.com", password: "a long enough password" };
export const ADMIN_STATE = fileURLToPath(new URL("../test-results/admin.json", import.meta.url));

/** What the setup project seeded for the checks of every page (`HubSeed`), written once for every worker. */
export const SEED_STATE = fileURLToPath(new URL("../test-results/seed.json", import.meta.url));

/** Where global-setup.ts passes the setup code the hub logged. */
export const SETUP_CODE_VARIABLE = "FIXTHISPLZ_E2E_SETUP_CODE";
