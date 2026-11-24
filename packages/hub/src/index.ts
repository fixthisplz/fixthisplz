// The names `pnpm check:catalogue` checks against CATALOGUE.md. Not importable: the package has no `exports` and
// tsup builds only the command, dist/server/main.js. Tests import from src/server/ directly.

export { can, visibleProjects } from "./server/access.js";
export { type AppDeps, createApp } from "./server/app.js";
export { type Config, ConfigError, loadConfig } from "./server/config.js";
export { type HubDatabase, openDatabase } from "./server/db/database.js";
export { projectForPublicKey } from "./server/projects.js";
export { normalizeOrigin } from "./shared/origins.js";
