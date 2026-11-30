import { useQuery } from "@tanstack/react-query";
import { type KeyboardEvent, useId, useState } from "react";
import { Link } from "react-router";
import {
	apiSnippets,
	type JsonSchema,
	type SnippetRequest,
	type Snippets,
	sampleBody,
} from "../../shared/api-snippets.js";
import { API_BASE, api } from "../api.js";
import { CopyButton } from "../CopyButton.js";
import { errorMessage, messages } from "../messages.js";
import { queryKeys } from "../query-client.js";
import { useSessionQueries } from "../session.js";

const text = messages.apiDocs;
// Endpoint descriptions stay in English (spec §7.2): said so to screen readers on a page in another language.
const ENGLISH = messages.locale === "en" ? undefined : "en";
// The header a script sends, typed as it is in every language.
const AUTH_HEADER = "Authorization: Bearer sk_…";
const LANGUAGES = [
	["curl", "curl"],
	["php", "PHP"],
	["javascript", "JavaScript"],
	["python", "Python"],
] as const satisfies readonly (readonly [keyof Snippets, string])[];
// Where an example saves an answer that is not JSON.
const SAVED_AS: Record<string, string> = {
	"text/csv": "export.csv",
	"application/zip": "export.zip",
	"image/jpeg": "screenshot.jpg",
	"application/octet-stream": "backup.db",
};
// The address a site sends from, in the public endpoint's examples.
const SITE = "https://www.example.com";
// Nested fields are shown this deep at most: a schema may point back at itself.
const MAX_DEPTH = 6;

interface Parameter {
	name: string;
	in: string;
	required?: boolean;
	description?: string;
	schema?: JsonSchema;
}
interface Operation {
	tags?: string[];
	summary?: string;
	description?: string;
	security?: Record<string, string[]>[];
	"x-session-only"?: boolean;
	parameters?: Parameter[];
	requestBody?: { content: Record<string, { schema: JsonSchema }> };
	responses: Record<string, { description: string; content?: Record<string, { schema?: JsonSchema }> }>;
}
interface ApiDocument {
	paths: Record<string, Record<string, Operation>>;
	components?: { schemas?: Record<string, JsonSchema> };
}
interface Entry {
	method: string;
	path: string;
	operation: Operation;
}

const slug = (tag: string) => `api-${tag.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`;

// The operations by tag, in the document's order.
function sectionsOf(document: ApiDocument): [string, Entry[]][] {
	const sections = new Map<string, Entry[]>();
	for (const [path, operations] of Object.entries(document.paths)) {
		for (const [method, operation] of Object.entries(operations)) {
			const tag = operation.tags?.[0] ?? "";
			sections.set(tag, [...(sections.get(tag) ?? []), { method: method.toUpperCase(), path, operation }]);
		}
	}
	return [...sections];
}

/**
 * The API reference (`/api/docs`, spec §7.2), public: `openapi.json` read and shown by tag (the sections in a side list
 * on a wide screen, stacked on a phone), each operation with its rights, parameters, bodies as nested tables, error
 * codes, and examples in curl, PHP, JavaScript and Python. Signed in, it links to one's API keys.
 */
export function ApiDocsPage() {
	const signedIn = useSessionQueries().me.data != null;
	const reference = useQuery({ queryKey: queryKeys.apiDocument, queryFn: () => api.get<ApiDocument>("/openapi.json") });
	const sections = reference.data ? sectionsOf(reference.data) : [];
	return (
		<div className="docs">
			<title>{`${text.title} · ${messages.titleSuffix}`}</title>
			<header className="docs-head">
				<h1>{text.title}</h1>
				<p className="pane-intro">
					{text.intro.beforeHeader}
					<code>{AUTH_HEADER}</code>
					{text.intro.afterHeader}
				</p>
				<p className="docs-links">
					{signedIn ? <Link to="/profile/keys">{text.yourKeys}</Link> : <Link to="/sign-in">{text.signIn}</Link>}
					<a href={`${API_BASE}/openapi.json`}>{text.document}</a>
				</p>
			</header>
			{reference.isPending ? <p className="muted">{text.loading}</p> : null}
			{reference.isError ? <p className="alert">{`${text.failed} ${errorMessage(reference.error)}`}</p> : null}
			{reference.data ? (
				<div className="docs-layout">
					<nav className="docs-nav" aria-label={text.sections}>
						<ul>
							{sections.map(([tag]) => (
								<li key={tag}>
									<a href={`#${slug(tag)}`} lang={ENGLISH}>
										{tag}
									</a>
								</li>
							))}
						</ul>
					</nav>
					<main className="docs-main">
						{sections.map(([tag, entries]) => (
							<section key={tag} id={slug(tag)} aria-labelledby={`${slug(tag)}-title`}>
								<h2 id={`${slug(tag)}-title`} className="docs-section-title" lang={ENGLISH}>
									{tag}
								</h2>
								{entries.map((entry) => (
									<OperationBlock
										key={`${entry.method} ${entry.path}`}
										entry={entry}
										components={reference.data.components?.schemas ?? {}}
									/>
								))}
							</section>
						))}
					</main>
				</div>
			) : null}
		</div>
	);
}

// The request an operation's examples send, or none for a session-only one (a key is refused there).
function snippetRequest(
	{ method, path, operation }: Entry,
	components: Record<string, JsonSchema>,
): SnippetRequest | null {
	if (operation["x-session-only"]) return null;
	const content = operation.requestBody?.content ?? {};
	const json = content["application/json"]?.schema;
	const multipart = content["multipart/form-data"]?.schema.example as Record<string, string> | undefined;
	const answers = Object.values(operation.responses).flatMap((answer) => Object.keys(answer.content ?? {}));
	const saveAs = answers.map((type) => SAVED_AS[type]).find(Boolean);
	const keyed = (operation.security ?? []).length > 0;
	return {
		method,
		path,
		keyed,
		...(json ? { json: sampleBody(json, components) } : {}),
		...(multipart ? { multipart, origin: SITE } : {}),
		...(saveAs ? { saveAs } : {}),
	};
}

function OperationBlock({ entry, components }: { entry: Entry; components: Record<string, JsonSchema> }) {
	const id = useId();
	const { method, path, operation } = entry;
	const keyed = (operation.security ?? []).length > 0;
	const sessionOnly = operation["x-session-only"] === true;
	const request = snippetRequest(entry, components);
	const body = Object.entries(operation.requestBody?.content ?? {})[0];
	const errors = [...new Set(JSON.stringify(operation.responses).match(/hub_[a-z_]+/g) ?? [])];
	return (
		<article className="docs-op" aria-labelledby={id}>
			<h3 id={id} className="docs-op-title">
				<span className={`docs-method docs-${method.toLowerCase()}`}>{method}</span> <code>{path}</code>
			</h3>
			<p className="docs-badges docs-op-text">
				{keyed ? null : <span className="tag">{text.public}</span>}
				{sessionOnly ? (
					<span className="tag" title={text.sessionOnlyHint}>
						{text.sessionOnly}
					</span>
				) : null}
				{keyed && !sessionOnly && method !== "GET" ? <span className="tag">{text.write}</span> : null}
			</p>
			{sessionOnly ? <p className="hint docs-op-text">{text.sessionOnlyHint}</p> : null}
			<p className="docs-op-text" lang={ENGLISH}>
				<Inline text={operation.summary ?? ""} />
			</p>
			{operation.description ? (
				<p className="hint docs-op-text" lang={ENGLISH}>
					<Inline text={operation.description} />
				</p>
			) : null}
			{operation.parameters?.length ? (
				<details className="docs-details">
					<summary>{text.parameters}</summary>
					<ParameterTable parameters={operation.parameters} />
				</details>
			) : null}
			{body ? (
				<details className="docs-details">
					<summary>{`${text.body} · ${body[0]}`}</summary>
					<SchemaTable schema={body[1].schema} components={components} depth={0} />
				</details>
			) : null}
			<details className="docs-details">
				<summary>{text.answers}</summary>
				{Object.entries(operation.responses).map(([status, answer]) => {
					const schema = Object.values(answer.content ?? {})[0]?.schema;
					return (
						<details key={status} className="docs-details docs-answer">
							<summary lang={ENGLISH}>
								{`${status} · `}
								<Inline text={answer.description} />
							</summary>
							{schema ? <SchemaTable schema={schema} components={components} depth={0} /> : null}
						</details>
					);
				})}
			</details>
			{errors.length ? (
				<div className="docs-errors">
					<h4>{text.errors}</h4>
					<ul>
						{errors.map((code) => (
							<li key={code}>
								<code>{code}</code>
							</li>
						))}
					</ul>
				</div>
			) : null}
			{request ? <Examples snippets={apiSnippets(request, location.origin)} operation={`${method} ${path}`} /> : null}
		</article>
	);
}

function ParameterTable({ parameters }: { parameters: Parameter[] }) {
	return (
		<div className="table-wrap">
			<table className="docs-table">
				<thead>
					<tr>
						<th scope="col">{text.field}</th>
						<th scope="col">{text.place}</th>
						<th scope="col">{text.type}</th>
						<th scope="col">{text.required}</th>
						<th scope="col">{text.about}</th>
					</tr>
				</thead>
				<tbody>
					{parameters.map((parameter) => (
						<tr key={`${parameter.in} ${parameter.name}`}>
							<td>
								<code>{parameter.name}</code>
							</td>
							<td lang={ENGLISH}>{parameter.in}</td>
							<td>
								<code lang={ENGLISH}>{typeText(parameter.schema ?? {})}</code>
							</td>
							<td>{parameter.required ? text.yes : null}</td>
							<td lang={ENGLISH}>{parameter.description ? <Inline text={parameter.description} /> : null}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

const resolved = (schema: JsonSchema, components: Record<string, JsonSchema>): JsonSchema =>
	schema.$ref ? (components[schema.$ref.split("/").at(-1) ?? ""] ?? {}) : schema;

// A description's text, what it puts in backticks (Markdown's inline code) shown as code.
function Inline({ text: written }: { text: string }) {
	// Split on a capture group: the odd parts are the code.
	return written.split(/`([^`]+)`/).map((part, index) =>
		// biome-ignore lint/suspicious/noArrayIndexKey: the parts of one text never change order.
		index % 2 ? <code key={index}>{part}</code> : part,
	);
}

// A schema's type in a few characters: `string (email)`, `"a" | "b"`, `array of object`, `integer | null`.
function typeText(schema: JsonSchema): string {
	if (schema.enum) return schema.enum.map((value) => JSON.stringify(value)).join(" | ");
	const options = schema.oneOf ?? schema.anyOf;
	if (options) return options.map(typeText).join(" | ");
	const types = Array.isArray(schema.type)
		? schema.type.join(" | ")
		: (schema.type ?? (schema.$ref ? "object" : "any"));
	if (types === "array" && schema.items) return `array of ${typeText(schema.items)}`;
	return schema.format ? `${types} (${schema.format})` : types;
}

/** A schema's fields as a table, a field holding an object (or a list of them) as a nested `<details className="docs-details">` table. */
function SchemaTable({
	schema: given,
	components,
	depth,
}: {
	schema: JsonSchema;
	components: Record<string, JsonSchema>;
	depth: number;
}) {
	const schema = resolved(given, components);
	const options = schema.oneOf ?? schema.anyOf;
	if (options && depth < MAX_DEPTH) {
		return (
			<>
				{options.map((option, index) => (
					// The options have no names of their own: their place is what tells them apart.
					// biome-ignore lint/suspicious/noArrayIndexKey: the list never changes order.
					<SchemaTable key={index} schema={option} components={components} depth={depth + 1} />
				))}
			</>
		);
	}
	const fields = Object.entries(schema.properties ?? {});
	if (fields.length === 0) {
		return (
			<p className="hint" lang={ENGLISH}>
				{typeText(schema)}
			</p>
		);
	}
	return (
		<div className="table-wrap">
			<table className="docs-table">
				<thead>
					<tr>
						<th scope="col">{text.field}</th>
						<th scope="col">{text.type}</th>
						<th scope="col">{text.required}</th>
						<th scope="col">{text.about}</th>
					</tr>
				</thead>
				<tbody>
					{fields.map(([name, field]) => {
						const inner = resolved(field.type === "array" && field.items ? field.items : field, components);
						const nested = (inner.properties || inner.oneOf || inner.anyOf) && depth < MAX_DEPTH;
						return (
							<tr key={name}>
								<td>
									<code>{name}</code>
								</td>
								<td>
									<code lang={ENGLISH}>{typeText(field)}</code>
								</td>
								<td>{schema.required?.includes(name) ? text.yes : null}</td>
								<td>
									{field.description ? (
										<span lang={ENGLISH}>
											<Inline text={field.description} />
										</span>
									) : null}
									{nested ? (
										<details className="docs-details">
											<summary>{text.schemaOf(name)}</summary>
											<SchemaTable schema={inner} components={components} depth={depth + 1} />
										</details>
									) : null}
								</td>
							</tr>
						);
					})}
				</tbody>
			</table>
		</div>
	);
}

/** The examples as tabs (arrows move between them), each in a box that scrolls on its own, with Copy. */
function Examples({ snippets, operation }: { snippets: Snippets; operation: string }) {
	const id = useId();
	const [shown, setShown] = useState(0);
	const [language, label] = LANGUAGES[shown] ?? LANGUAGES[0];

	function move(event: KeyboardEvent<HTMLButtonElement>): void {
		const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
		if (step === undefined) return;
		const next = (shown + step + LANGUAGES.length) % LANGUAGES.length;
		setShown(next);
		document.getElementById(`${id}-tab-${next}`)?.focus();
	}

	return (
		<div className="docs-examples">
			<div role="tablist" aria-label={text.examples} className="docs-tabs">
				{LANGUAGES.map(([key, name], index) => (
					<button
						key={key}
						type="button"
						role="tab"
						id={`${id}-tab-${index}`}
						aria-selected={index === shown}
						aria-controls={`${id}-panel`}
						tabIndex={index === shown ? 0 : -1}
						onClick={() => setShown(index)}
						onKeyDown={move}
					>
						{name}
					</button>
				))}
			</div>
			<div role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-tab-${shown}`}>
				{/* biome-ignore lint/a11y/noNoninteractiveTabindex: a long line scrolls sideways, which the keyboard must reach too (WCAG 2.1.1). */}
				<pre className="docs-code" lang="en" tabIndex={0}>
					<code>{snippets[language]}</code>
				</pre>
				<CopyButton text={snippets[language]} label={text.copyExample(label, operation)} />
			</div>
		</div>
	);
}
