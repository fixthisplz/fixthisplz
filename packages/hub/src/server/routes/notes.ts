import { createRoute, type OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { hubErrors } from "../../shared/errors.js";
import { MAX_MENTIONS, MAX_NOTE_LENGTH } from "../../shared/limits.js";
import { reportActivityEntrySchema } from "../../shared/reports.js";
import { isAdmin } from "../access.js";
import type { RouteDeps } from "../app.js";
import type { HubEnv } from "../http/env.js";
import { errorResponse, fail } from "../http/errors.js";
import { requireSignedIn } from "../http/session.js";
import { addReportNote, deleteReportNote, editReportNote, findNote, listReportActivity } from "../notes.js";
import {
	forbiddenWrite,
	hidden,
	hiddenReport,
	invalid,
	json,
	jsonBody,
	openReportFor,
	params,
	refuseReport,
	signedOut,
} from "./reports.js";

const tags = ["Reports"];
const noteParams = params.extend({ noteId: z.coerce.number().int().positive() });
const noteSchema = z
	.strictObject({
		body: z.string().trim().min(1).max(MAX_NOTE_LENGTH).describe("The note, trimmed"),
		mentions: z
			.array(z.string().max(100))
			.max(MAX_MENTIONS)
			.refine((ids) => new Set(ids).size === ids.length, { message: "Each person at most once" })
			.default([])
			.describe(
				`The people the note mentions (\`GET /projects/{id}/mentionable\`), at most ${MAX_MENTIONS}; none when left out`,
			),
	})
	.openapi({ example: { body: "Reproduced on Firefox 140.", mentions: [] } });
const entryResponse = json(reportActivityEntrySchema, "The history entry of the note");
const notOwnNote = errorResponse(
	"The caller may not change this note: not its author (an admin may only delete it), or without reports: write (`hub_forbidden`), or the write is not from the hub's pages",
);
const noNote = errorResponse("No such report for the caller, or no such note on it (`hub_not_found`)");
const badMention = "mentions: not someone who reads this project's reports.";

const addRoute = createRoute({
	method: "post",
	path: "/api/v1/reports/{id}/notes",
	tags,
	summary: "Add an internal note to a report's history, with the people it mentions (reports: write)",
	description: `The note is trimmed; empty or longer than ${MAX_NOTE_LENGTH} characters, it is refused. Never shown to the reporter. Each mentioned person must read the project's reports.`,
	middleware: [requireSignedIn] as const,
	request: { params, body: jsonBody(noteSchema) },
	responses: { 201: entryResponse, 400: invalid, 401: signedOut, 403: forbiddenWrite, 404: hidden },
});

const editRoute = createRoute({
	method: "patch",
	path: "/api/v1/reports/{id}/notes/{noteId}",
	tags,
	summary: "Replace a note's body and mentions (its author, with reports: write)",
	description: "The entry gets an `editedAt` date; mentions left out are dropped.",
	middleware: [requireSignedIn] as const,
	request: { params: noteParams, body: jsonBody(noteSchema) },
	responses: { 200: entryResponse, 400: invalid, 401: signedOut, 403: notOwnNote, 404: noNote },
});

const deleteRoute = createRoute({
	method: "delete",
	path: "/api/v1/reports/{id}/notes/{noteId}",
	tags,
	summary: "Delete a note (its author with reports: write, or an admin)",
	description: "The note and its mentions go; a `note_deleted` entry by the caller takes its place in the history.",
	middleware: [requireSignedIn] as const,
	request: { params: noteParams },
	responses: { 204: { description: "Deleted" }, 400: invalid, 401: signedOut, 403: notOwnNote, 404: noNote },
});

const activityRoute = createRoute({
	method: "get",
	path: "/api/v1/reports/{id}/activity",
	tags,
	summary: "A report's history, oldest first (reports: read)",
	middleware: [requireSignedIn] as const,
	request: { params },
	responses: {
		200: json(z.object({ activity: z.array(reportActivityEntrySchema) }), "The history"),
		400: invalid,
		401: signedOut,
		404: hidden,
	},
});

/**
 * A report's history and its notes (spec §5.1, §6.3): whoever writes the project's reports adds notes and mentions
 * its readers; the author edits and deletes their own, an admin deletes any. Refusals follow the reports' (404 hidden,
 * 403 for a reader), then 404 for a note that is not on the report, then 403 for someone else's note.
 */
export function noteRoutes(app: OpenAPIHono<HubEnv>, { db, queue }: RouteDeps): void {
	const noSuchNote = (c: Context) => fail(c, hubErrors.notFound, "No such note.");
	const notYours = (c: Context) => fail(c, hubErrors.forbidden, "Only the note's author may do this.");

	app.openapi(addRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "write");
		if (opened.refusal) return refuseReport(c, opened.refusal);
		const entry = addReportNote(db, opened.row, opened.actor.id, c.req.valid("json"));
		if (entry === "mentions") return fail(c, hubErrors.invalidRequest, badMention);
		queue.poke();
		return c.json(entry, 201);
	});

	app.openapi(editRoute, (c) => {
		const { id, noteId } = c.req.valid("param");
		const opened = openReportFor(db, c.var.signedIn, id, "write");
		if (opened.refusal) return refuseReport(c, opened.refusal);
		const note = findNote(db, opened.row, noteId);
		if (!note) return noSuchNote(c);
		if (note.userId !== opened.actor.id) return notYours(c);
		const entry = editReportNote(db, opened.row, note, c.req.valid("json"));
		if (entry === "mentions") return fail(c, hubErrors.invalidRequest, badMention);
		queue.poke();
		return c.json(entry, 200);
	});

	app.openapi(deleteRoute, (c) => {
		const { id, noteId } = c.req.valid("param");
		const opened = openReportFor(db, c.var.signedIn, id, "write");
		if (opened.refusal) return refuseReport(c, opened.refusal);
		const note = findNote(db, opened.row, noteId);
		if (!note) return noSuchNote(c);
		if (note.userId !== opened.actor.id && !isAdmin(opened.actor)) return notYours(c);
		deleteReportNote(db, opened.row, note, opened.actor.id);
		return c.body(null, 204);
	});

	app.openapi(activityRoute, (c) => {
		const opened = openReportFor(db, c.var.signedIn, c.req.valid("param").id, "read");
		if (opened.refusal) return hiddenReport(c);
		return c.json({ activity: listReportActivity(db, opened.row.id) }, 200);
	});
}
