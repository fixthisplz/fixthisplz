import { type AuditEntry, type AuditGroup, auditGroups } from "../shared/audit.js";
import { formatSize } from "./format.js";
import { messages } from "./messages.js";
import { dayOrNull, localMidnight } from "./report-list.js";
import { foreverKindOf } from "./settings-form.js";

const text = messages.audit;

// Every settings value's label and unit, by its key, across the sections a `settings.changed` entry names.
const FIELDS: Record<string, { label: string; unit: string }> = {
	hubName: { label: messages.generalSettings.hubName, unit: "" },
	enabled: { label: messages.backupSettings.daily, unit: "" },
	breachedCheck: { label: messages.securitySettings.breachedCheckRow, unit: "" },
	requireTwoFactorForAdmins: { label: messages.securitySettings.requireRow, unit: "" },
	tipsEnabled: { label: messages.generalSettings.tipsRow, unit: "" },
	...Object.fromEntries(
		[
			messages.generalSettings.fields,
			messages.deliverySettings.fields,
			messages.privacySettings.fields,
			messages.securitySettings.fields,
			messages.backupSettings.fields,
		].flatMap((fields) => Object.entries(fields)),
	),
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);
const textOf = (value: unknown): string => (Array.isArray(value) ? value.map(textOf).join(", ") : String(value));
// A setting's value as its form shows it: on or off, with its unit, `null` as what keeping it means for that field.
function settingText(key: string, value: unknown): string {
	if (typeof value === "boolean") return value ? text.on : text.off;
	if (value === null) return text.nullMeans[foreverKindOf(key)];
	const unit = FIELDS[key]?.unit;
	return unit ? `${textOf(value)} ${unit}` : textOf(value);
}
const roleOf = (value: unknown) => messages.team.roles[value === "admin" ? "admin" : "member"];

function accessOf(access: unknown): string | null {
	if (!isRecord(access)) return null;
	if (access.scope === "all") return text.allProjectsAccess;
	return Array.isArray(access.projects) ? text.projectsAccess(access.projects.length) : null;
}

function settingsChanges(data: Record<string, unknown>): string {
	const section = text.sections[data.section as keyof typeof text.sections] ?? String(data.section);
	const changes = isRecord(data.changes) ? Object.entries(data.changes) : [];
	const lines = changes.map(([key, change]) => {
		const { from, to } = isRecord(change) ? change : { from: undefined, to: undefined };
		return `${FIELDS[key]?.label ?? key} ${settingText(key, from)} → ${settingText(key, to)}`;
	});
	return messages.labelled(section, lines.join(", "));
}

// What a rotation re-sealed or the forget mode forgot, the kinds with none left out.
function sealedCounts(data: Record<string, unknown>): string {
	const kinds = Object.keys(text.sealed) as (keyof typeof text.sealed)[];
	return kinds
		.filter((kind) => Number(data[kind]) > 0)
		.map((kind) => text.sealed[kind](Number(data[kind])))
		.join(", ");
}

// What a retention run removed, the kinds with none left out.
function retentionCounts(data: Record<string, unknown>): string {
	const kinds = Object.keys(text.retention) as (keyof typeof text.retention)[];
	const parts = kinds.filter((kind) => Number(data[kind]) > 0).map((kind) => text.retention[kind](Number(data[kind])));
	return parts.length === 0 ? text.nothingRemoved : parts.join(", ");
}

// The names of the widget settings a change touched, in the dashboard's words.
function widgetFieldsOf(fields: unknown): string | null {
	const names = messages.projects.widgetFields;
	return Array.isArray(fields) && fields.length > 0
		? fields.map((field: keyof typeof names) => names[field]).join(", ")
		: null;
}

// The details of an entry, from the values it keeps, then the API key it was made with; null when its words say it all.
function detailOf(entry: AuditEntry): string | null {
	const { via } = entry.data;
	const key = isRecord(via) ? text.via(String(via.key), String(via.prefix)) : null;
	return [actionDetail(entry), key].filter(Boolean).join(" · ") || null;
}

function actionDetail({ action, data }: AuditEntry): string | null {
	switch (action) {
		case "api_key.created":
			return data.readOnly ? `${data.name}, ${text.readOnlyKey}` : String(data.name);
		case "api_key.revoked":
			return data.by === "admin" ? `${data.name}, ${text.byAdmin}` : String(data.name);
		case "two_factor.recovery_code_used":
			return text.codesLeft(Number(data.left));
		case "user.role_changed":
			return messages.labelled(String(data.name), `${roleOf(data.from)} → ${roleOf(data.to)}`);
		case "user.access_changed":
		case "user.deleted":
			return data.name ? String(data.name) : null;
		case "invitation.created":
		case "invitation.accepted":
			return [roleOf(data.role), accessOf(data.access)].filter(Boolean).join(" · ");
		case "project.key_replaced":
			return data.grace ? text.keyGrace : text.keyNoGrace;
		case "project.origin_added":
		case "project.origin_removed":
			return String(data.origin);
		case "project.masking_changed": {
			const enabled = isRecord(data.enabled) && data.enabled.to === true;
			const params = isRecord(data.params) ? Number(data.params.to) : 0;
			return text.masking(enabled, params);
		}
		case "project.widget_display_changed":
			return widgetFieldsOf(data.fields);
		case "webhook.created":
		case "webhook.changed":
		case "webhook.deleted":
		case "webhook.secret_revealed":
		case "webhook.secret_rotated":
			return String(data.urlHint);
		case "settings.changed":
			return settingsChanges(data);
		case "email.server_saved":
			return [`${data.host}:${data.port}`, data.passwordChanged ? text.passwordChanged : null]
				.filter(Boolean)
				.join(", ");
		case "job.retried":
		case "job.cancelled":
			return messages.jobs.kinds[data.kind as keyof typeof messages.jobs.kinds] ?? null;
		case "report.deleted":
			return typeof data.count === "number"
				? messages.labelled(text.reports(data.count), textOf(data.numbers))
				: `#${data.number}`;
		case "reports.exported_csv":
			return text.reports(Number(data.count));
		case "privacy.searched":
			return text.searched(Number(data.reports), Number(data.mentioned));
		case "privacy.exported":
			return text.privacyExported(Number(data.count), data.includeNotes === true);
		case "privacy.erased":
			return text.privacyErased(data.mode === "anonymise" ? "anonymise" : "delete", Number(data.count));
		case "retention.ran":
			return retentionCounts(data);
		case "backup.created":
			return `${data.name}, ${formatSize(Number(data.sizeBytes))}`;
		case "backup.failed":
			return messages.labelled(String(data.name), String(data.reason));
		case "backup.downloaded":
		case "backup.deleted":
			return String(data.name);
		case "secret.rotated":
		case "secret.forgotten":
			return sealedCounts(data);
		default:
			return null;
	}
}

/** What an entry did, in a few words, and its details (who or what it changed), never a secret. */
export function auditEntryText(entry: AuditEntry): { what: string; detail: string | null } {
	return { what: text.actions[entry.action], detail: detailOf(entry) };
}

/** Who did it: their name as it was, "(former member)" once deleted, or System for the hub itself. */
export function auditWho({ actor }: AuditEntry): string {
	if (!actor) return text.system;
	const name = actor.name ?? "";
	return actor.id === null ? text.formerMember(name) : name;
}

/** Settings → Audit's filters, as the address holds them: the days `YYYY-MM-DD`, `actor` a user id or `system`. */
export interface AuditViewFilters {
	group: AuditGroup | null;
	actor: string | null;
	project: number | null;
	from: string | null;
	to: string | null;
}

/** The filters of an address's query, a value it cannot use left out. */
export function parseAuditFilters(search: URLSearchParams): AuditViewFilters {
	const group = search.get("group");
	const actor = search.get("actor");
	const project = Number(search.get("project"));
	return {
		group: auditGroups.find((known) => known === group) ?? null,
		actor: actor && actor.length <= 100 ? actor : null,
		project: Number.isSafeInteger(project) && project > 0 ? project : null,
		from: dayOrNull(search.get("from")),
		to: dayOrNull(search.get("to")),
	};
}

/** The address query of these filters, with its `?`, or "" without any. */
export function auditSearch(filters: AuditViewFilters): string {
	const set = Object.entries(filters).filter(([, value]) => value !== null);
	const query = new URLSearchParams(set.map(([key, value]) => [key, String(value)])).toString();
	return query ? `?${query}` : "";
}

/** `GET /audit`'s query: the days become date-times at the browser's local midnight, the last day included. */
export function auditApiQuery(filters: AuditViewFilters): URLSearchParams {
	const query = new URLSearchParams();
	if (filters.group) query.set("group", filters.group);
	if (filters.actor) query.set("actorId", filters.actor);
	if (filters.project) query.set("projectId", String(filters.project));
	const from = filters.from === null ? undefined : localMidnight(filters.from);
	const to = filters.to === null ? undefined : localMidnight(filters.to, 1);
	if (from) query.set("from", from.toISOString());
	if (to) query.set("to", to.toISOString());
	return query;
}
