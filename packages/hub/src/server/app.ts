import { OpenAPIHono } from "@hono/zod-openapi";
import { hubErrors } from "../shared/errors.js";
import { createKeyLimits, type KeyLimits } from "./api-keys.js";
import { createAuth, type HubAuth } from "./auth/auth.js";
import type { Fetch } from "./auth/breached-passwords.js";
import { createLinkLimits, type LinkLimits, queueLinkEmail } from "./auth/email-links.js";
import { SignInLockout } from "./auth/lockout.js";
import type { Config } from "./config.js";
import { deriveKey, type Sealer } from "./crypto.js";
import type { HubDatabase } from "./db/database.js";
import { guardBrowserWrites } from "./http/browser-writes.js";
import { dashboardRoutes } from "./http/dashboard.js";
import type { HubEnv } from "./http/env.js";
import { answerThrown, fail } from "./http/errors.js";
import { keyRules } from "./http/key-rules.js";
import type { Later } from "./http/later.js";
import { apiDocument } from "./http/openapi.js";
import { withRequestContext } from "./http/request-context.js";
import { securityHeaders } from "./http/security-headers.js";
import { readCaller } from "./http/session.js";
import { twoFactorGate } from "./http/two-factor-gate.js";
import { widgetRoutes } from "./http/widget.js";
import { createReportLimits, type ReportLimits } from "./ingest/rate-limit.js";
import { jobSealer } from "./jobs/queue.js";
import type { JobHandlers, Poke } from "./jobs/worker.js";
import type { Log } from "./log.js";
import type { Mailers } from "./notify/mailer.js";
import type { Resolve } from "./notify/webhook-url.js";
import { type WebhookCrypto, webhookCrypto } from "./notify/webhooks.js";
import { type ReporterEmailCrypto, reporterEmailCrypto } from "./reporter-email.js";
import { apiKeyRoutes } from "./routes/api-keys.js";
import { auditRoutes } from "./routes/audit.js";
import { authLinkRoutes } from "./routes/auth-links.js";
import { backupRoutes } from "./routes/backups.js";
import { healthRoutes } from "./routes/health.js";
import { invitationRoutes } from "./routes/invitations.js";
import { jobRoutes } from "./routes/jobs.js";
import { meRoutes } from "./routes/me.js";
import { noteRoutes } from "./routes/notes.js";
import { notificationRoutes } from "./routes/notifications.js";
import { privacyRoutes } from "./routes/privacy.js";
import { projectRoutes } from "./routes/projects.js";
import { publicReportRoutes } from "./routes/public-reports.js";
import { reportRoutes } from "./routes/reports.js";
import { settingsRoutes } from "./routes/settings.js";
import { setupRoutes } from "./routes/setup.js";
import { signInRoutes } from "./routes/sign-in.js";
import { statusRoutes } from "./routes/status.js";
import { trackerRoutes } from "./routes/tracker.js";
import { twoFactorRoutes } from "./routes/two-factor.js";
import { userRoutes } from "./routes/users.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { screenshotSealer } from "./screenshots.js";

/** What the routes need, built once by `main.ts` (or by a test, on a temporary data folder). */
export interface AppDeps {
	db: HubDatabase;
	/** The folder of the Drizzle Kit migrations, for the readiness check (counted once). */
	migrationsFolder: string;
	config: Config;
	log: Log;
	/** The setup code `startSetup()` printed, when the hub started without any user. */
	setupCode: string | undefined;
	/** The dashboard's build (`dist/ui`); without it the hub serves the API only (tests, the Vite dev server). */
	uiFolder: string | undefined;
	/** The widget's CDN build (`dist/widget`), served at `/widget/`; without it the hub serves no widget (tests, development). */
	widgetFolder: string | undefined;
	/** The hub's mailer of the moment (`createMailers()`): while it has none, e-mail is off and none is queued (spec §10.1). */
	mailers: Mailers;
	/** The queue's worker, poked after a commit that queued jobs so they run at once rather than at its next poll. */
	queue: Poke;
	/** The worker's handlers (`jobHandlers()`), whose `revived` and `cancelled` the Jobs view's actions call. */
	handlers: JobHandlers;
	/** Resolves webhook host names: `systemResolve` in the hub, a fixed answer in the tests. */
	resolve: Resolve;
	/** Calls outside services (the breached-password check): the global `fetch` in the hub, a fake in the tests. */
	fetchOutside: Fetch;
	/** Work started once an answer is sent (`createLater()`), settled before the database closes. */
	later: Later;
	/** Set by `main.ts` as the hub begins to stop: `/health/ready` then answers 503. */
	lifecycle: Lifecycle;
}

/** Where the hub process stands. */
export interface Lifecycle {
	stopping: boolean;
}

/**
 * `AppDeps` plus what `createApp()` builds from them once: the Better Auth instance, the lockout, the CSRF key, the
 * reporter e-mail crypto, the public endpoint's rate limits, the e-mailed links' limits, the API key limits, the sealer of job payloads,
 * the webhooks' sealers and the screenshots' sealer.
 */
export interface RouteDeps extends AppDeps {
	auth: HubAuth;
	lockout: SignInLockout;
	csrfKey: Buffer;
	reporterEmail: ReporterEmailCrypto;
	reportLimits: ReportLimits;
	linkLimits: LinkLimits;
	keyLimits: KeyLimits;
	jobSealer: Sealer;
	webhookCrypto: WebhookCrypto;
	screenshotSealer: Sealer;
}

/** Every route of the hub, testable with `app.request()` without a network. */
export function createApp(deps: AppDeps): OpenAPIHono<HubEnv> {
	const sealer = jobSealer(deps.config);
	const routeDeps: RouteDeps = {
		...deps,
		auth: createAuth(deps.db, deps.config, deps.log, (kind, email, token) =>
			queueLinkEmail({ ...deps, jobSealer: sealer }, kind, email, token),
		),
		lockout: new SignInLockout(),
		csrfKey: deriveKey(deps.config.secret, "csrf"),
		reporterEmail: reporterEmailCrypto(deps.config),
		reportLimits: createReportLimits(),
		linkLimits: createLinkLimits(),
		keyLimits: createKeyLimits(deps.db),
		jobSealer: sealer,
		webhookCrypto: webhookCrypto(deps.config),
		screenshotSealer: screenshotSealer(deps.config),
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
	app.use(
		"/api/v1/*",
		withRequestContext,
		readCaller({ ...routeDeps, trustProxy: deps.config.trustProxy }),
		twoFactorGate(deps.db),
		keyRules,
		guardBrowserWrites(deps.config.url, routeDeps.csrfKey),
	);
	setupRoutes(app, routeDeps);
	signInRoutes(app, routeDeps);
	authLinkRoutes(app, routeDeps);
	meRoutes(app, routeDeps);
	twoFactorRoutes(app, routeDeps);
	apiKeyRoutes(app, routeDeps);
	notificationRoutes(app, routeDeps);
	projectRoutes(app, routeDeps);
	reportRoutes(app, routeDeps);
	noteRoutes(app, routeDeps);
	trackerRoutes(app, routeDeps);
	webhookRoutes(app, routeDeps);
	invitationRoutes(app, routeDeps);
	userRoutes(app, routeDeps);
	settingsRoutes(app, routeDeps);
	jobRoutes(app, routeDeps);
	auditRoutes(app, routeDeps);
	privacyRoutes(app, routeDeps);
	backupRoutes(app, routeDeps);
	statusRoutes(app, routeDeps);
	let document: ReturnType<typeof apiDocument> | undefined;
	app.get("/api/v1/openapi.json", (c) => {
		document ??= apiDocument(app);
		return c.json(document);
	});
	if (deps.widgetFolder) widgetRoutes(app, deps.widgetFolder);
	if (deps.uiFolder) dashboardRoutes(app, deps.uiFolder, routeDeps);
	app.notFound((c) => fail(c, hubErrors.notFound, "No such route."));
	app.onError(answerThrown(deps.log));
	return app;
}
