import { OpenAPIHono } from "@hono/zod-openapi";
import { hubErrors } from "../shared/errors.js";
import { createAuth, type HubAuth } from "./auth/auth.js";
import { SignInLockout } from "./auth/lockout.js";
import type { Config } from "./config.js";
import { deriveKey } from "./crypto.js";
import type { HubDatabase } from "./db/database.js";
import { guardBrowserWrites } from "./http/browser-writes.js";
import { dashboardRoutes } from "./http/dashboard.js";
import type { HubEnv } from "./http/env.js";
import { answerThrown, fail } from "./http/errors.js";
import { securityHeaders } from "./http/security-headers.js";
import { readSession } from "./http/session.js";
import { createReportLimits, type ReportLimits } from "./ingest/rate-limit.js";
import type { Log } from "./log.js";
import { type ReporterEmailCrypto, reporterEmailCrypto } from "./reporter-email.js";
import { healthRoutes } from "./routes/health.js";
import { invitationRoutes } from "./routes/invitations.js";
import { meRoutes } from "./routes/me.js";
import { noteRoutes } from "./routes/notes.js";
import { projectRoutes } from "./routes/projects.js";
import { publicReportRoutes } from "./routes/public-reports.js";
import { reportRoutes } from "./routes/reports.js";
import { setupRoutes } from "./routes/setup.js";
import { signInRoutes } from "./routes/sign-in.js";
import { trackerRoutes } from "./routes/tracker.js";
import { userRoutes } from "./routes/users.js";

/** What the routes need, built once by `main.ts` (or by a test, on a temporary data folder). */
export interface AppDeps {
	db: HubDatabase;
	/** The folder of the Drizzle Kit migrations, for the readiness check. */
	migrationsFolder: string;
	config: Config;
	log: Log;
	/** The setup code `startSetup()` printed, when the hub started without any user. */
	setupCode: string | undefined;
	/** The dashboard's build (`dist/ui`); without it the hub serves the API only (tests, the Vite dev server). */
	uiFolder: string | undefined;
}

/**
 * `AppDeps` plus what `createApp()` builds from them once: the Better Auth instance, the lockout, the CSRF key, the
 * reporter e-mail crypto and the public endpoint's rate limits.
 */
export interface RouteDeps extends AppDeps {
	auth: HubAuth;
	lockout: SignInLockout;
	csrfKey: Buffer;
	reporterEmail: ReporterEmailCrypto;
	reportLimits: ReportLimits;
}

/** Every route of the hub, testable with `app.request()` without a network. */
export function createApp(deps: AppDeps): OpenAPIHono<HubEnv> {
	const routeDeps: RouteDeps = {
		...deps,
		auth: createAuth(deps.db, deps.config, deps.log),
		lockout: new SignInLockout(),
		csrfKey: deriveKey(deps.config.secret, "csrf"),
		reporterEmail: reporterEmailCrypto(deps.config.secret),
		reportLimits: createReportLimits(),
	};
	const app = new OpenAPIHono<HubEnv>({
		// Lists what is wrong without echoing the values, which may be passwords.
		defaultHook: (result, c) => {
			if (result.success) return;
			const problems = result.error.issues.map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`);
			return fail(c, hubErrors.invalidRequest, problems.join("; "));
		},
	});

	app.use(securityHeaders);
	healthRoutes(app, deps);
	// Before the session and the write guard, which are for the dashboard: other sites post to it (spec §7.1).
	publicReportRoutes(app, routeDeps);
	app.use("/api/v1/*", readSession(routeDeps.auth), guardBrowserWrites(deps.config.url, routeDeps.csrfKey));
	setupRoutes(app, routeDeps);
	signInRoutes(app, routeDeps);
	meRoutes(app, routeDeps);
	projectRoutes(app, routeDeps);
	reportRoutes(app, routeDeps);
	noteRoutes(app, routeDeps);
	trackerRoutes(app, routeDeps);
	invitationRoutes(app, routeDeps);
	userRoutes(app, routeDeps);
	app.doc31("/api/v1/openapi.json", { openapi: "3.1.0", info: { title: "FixThisPlz hub API", version: "1" } });
	if (deps.uiFolder) dashboardRoutes(app, deps.uiFolder);
	app.notFound((c) => fail(c, hubErrors.notFound, "No such route."));
	app.onError(answerThrown(deps.log));
	return app;
}
