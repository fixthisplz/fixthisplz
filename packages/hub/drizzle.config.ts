import { defineConfig } from "drizzle-kit";

// `pnpm db:generate` writes a migration into migrations/ after a change to the schema; commit both together.
export default defineConfig({
	dialect: "sqlite",
	schema: "./src/server/db/schema/index.ts",
	out: "./migrations",
	migrations: { table: "schema_version" },
});
