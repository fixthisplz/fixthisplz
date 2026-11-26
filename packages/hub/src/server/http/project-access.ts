import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { type Actor, projectRefusal } from "../access.js";
import type { HubDatabase } from "../db/database.js";
import { findProject, type ProjectRow } from "../projects.js";
import { actorOf } from "./actor.js";
import type { SignedIn } from "./env.js";
import { fail } from "./errors.js";

/** Whether the actor may do what a route does on a project (`can()` or `isAdmin()`). */
export type ProjectAllowed = (actor: Actor, projectId: number) => boolean;

/** The project and the caller, or why the caller may not act on it. */
export type OpenedProject =
	| { refusal: "hidden" | "forbidden" }
	| { refusal?: undefined; actor: Actor; row: ProjectRow };

/**
 * Opens a project for a route (spec §7.2): `"hidden"` when it does not exist or the caller holds no right on it,
 * `"forbidden"` when they see it but `allowed` is false (`projectRefusal()`).
 */
export function openProjectFor(
	db: HubDatabase,
	signedIn: SignedIn,
	id: number,
	allowed: ProjectAllowed,
): OpenedProject {
	const actor = actorOf(db, signedIn);
	const row = findProject(db, id);
	if (!row) return { refusal: "hidden" };
	const refusal = projectRefusal(actor, id, allowed(actor, id));
	return refusal ? { refusal } : { actor, row };
}

/** Answers a refusal of `openProjectFor()`: `404 hub_not_found`, or `403 hub_forbidden` with this message. */
export function refuseProject(c: Context, refusal: "hidden" | "forbidden", forbiddenMessage: string) {
	return refusal === "hidden"
		? fail(c, hubErrors.notFound, "No such project.")
		: fail(c, hubErrors.forbidden, forbiddenMessage);
}
