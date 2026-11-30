// Without Zod: the reference page bundles it. Pure, so the server's tests send what the page shows.

/** The reference page's address (spec §7.2): a dashboard page, though under `/api`. */
export const API_DOCS_PATH = "/api/docs";

/** The part of a JSON Schema (OpenAPI 3.1) a sample is drawn from. */
export interface JsonSchema {
	type?: string | string[];
	properties?: Record<string, JsonSchema>;
	required?: string[];
	items?: JsonSchema;
	enum?: unknown[];
	const?: unknown;
	anyOf?: JsonSchema[];
	oneOf?: JsonSchema[];
	allOf?: JsonSchema[];
	format?: string;
	minimum?: number;
	exclusiveMinimum?: number;
	minLength?: number;
	maxLength?: number;
	minItems?: number;
	example?: unknown;
	default?: unknown;
	$ref?: string;
	description?: string;
	[other: string]: unknown;
}

const SAMPLE_TEXT = "Example";
const SAMPLE_FORMATS: Record<string, string> = {
	email: "ada@example.com",
	"date-time": "2027-01-01T00:00:00.000Z",
	date: "2027-01-01",
	uri: "https://www.example.com",
	url: "https://www.example.com",
};

const typeOf = (schema: JsonSchema) =>
	(Array.isArray(schema.type) ? schema.type.find((type) => type !== "null") : schema.type) ??
	(schema.properties ? "object" : undefined);

/**
 * A body a schema accepts, for the reference page's examples: the schema's `example` when it has one; else its
 * required fields (a change with none required gets its first field), the first `enum` value, a value of its format, a
 * number at its minimum, a text within its lengths, one item of an array that needs one; `$ref` read in `components`.
 */
export function sampleBody(schema: JsonSchema, components: Record<string, JsonSchema> = {}): unknown {
	if (schema.$ref) return sampleBody(components[schema.$ref.split("/").at(-1) ?? ""] ?? {}, components);
	if (schema.example !== undefined) return schema.example;
	if (schema.const !== undefined) return schema.const;
	const choice = (schema.oneOf ?? schema.anyOf)?.find((option) => option.type !== "null");
	if (choice) return sampleBody(choice, components);
	if (schema.allOf) {
		return Object.assign({}, ...schema.allOf.map((part) => sampleBody(part, components) as object));
	}
	const listed = schema.enum?.find((value) => value !== null);
	if (listed !== undefined) return listed;
	switch (typeOf(schema)) {
		case "object": {
			const properties = schema.properties ?? {};
			const names = schema.required?.length ? schema.required : Object.keys(properties).slice(0, 1);
			return Object.fromEntries(names.map((name) => [name, sampleBody(properties[name] ?? {}, components)]));
		}
		case "array":
			return (schema.minItems ?? 0) > 0 ? [sampleBody(schema.items ?? {}, components)] : [];
		case "integer":
		case "number":
			return schema.minimum ?? (schema.exclusiveMinimum === undefined ? 1 : schema.exclusiveMinimum + 1);
		case "boolean":
			return false;
		case "string": {
			const formatted = schema.format && SAMPLE_FORMATS[schema.format];
			if (formatted) return formatted;
			return SAMPLE_TEXT.padEnd(schema.minLength ?? 0, "e").slice(0, schema.maxLength ?? SAMPLE_TEXT.length);
		}
		default:
			return null;
	}
}

/** One request as the reference page writes it out. */
export interface SnippetRequest {
	method: string;
	/** As the document names it, `{id}` placeholders kept. */
	path: string;
	/** Sends `Authorization: Bearer $FIXTHISPLZ_KEY` (false for the public endpoint). */
	keyed: boolean;
	json?: unknown;
	/** A `multipart/form-data` body's text fields (the public endpoint). */
	multipart?: Record<string, string>;
	/** The `Origin` a site sends (the public endpoint). */
	origin?: string;
	/** Saves a binary answer (CSV, ZIP, JPEG, backup) to this file instead of reading JSON. */
	saveAs?: string;
}

/** The same request in curl, PHP (ext-curl), JavaScript (`fetch`) and Python (`requests`). */
export interface Snippets {
	curl: string;
	php: string;
	javascript: string;
	python: string;
}

const quoted = (text: string) => JSON.stringify(text);
const shellQuoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

function phpValue(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(phpValue).join(", ")}]`;
	if (value !== null && typeof value === "object") {
		const entries = Object.entries(value).map(([key, inner]) => `${quoted(key)} => ${phpValue(inner)}`);
		return `[${entries.join(", ")}]`;
	}
	return value === null ? "null" : JSON.stringify(value);
}

function pythonValue(value: unknown): string {
	if (Array.isArray(value)) return `[${value.map(pythonValue).join(", ")}]`;
	if (value !== null && typeof value === "object") {
		return `{${Object.entries(value)
			.map(([key, inner]) => `${quoted(key)}: ${pythonValue(inner)}`)
			.join(", ")}}`;
	}
	if (value === null) return "None";
	if (typeof value === "boolean") return value ? "True" : "False";
	return JSON.stringify(value);
}

function curl(request: SnippetRequest, url: string): string {
	const lines = [request.method === "GET" ? `curl ${quoted(url)}` : `curl -X ${request.method} ${quoted(url)}`];
	if (request.keyed) lines.push(`-H "Authorization: Bearer $FIXTHISPLZ_KEY"`);
	if (request.origin) lines.push(`-H ${quoted(`Origin: ${request.origin}`)}`);
	if (request.json !== undefined) {
		lines.push(`-H "Content-Type: application/json"`, `-d ${shellQuoted(JSON.stringify(request.json))}`);
	}
	for (const [name, value] of Object.entries(request.multipart ?? {}))
		lines.push(`-F ${shellQuoted(`${name}=${value}`)}`);
	if (request.saveAs) lines.push(`-o ${request.saveAs}`);
	return lines.join(" \\\n  ");
}

function php(request: SnippetRequest, url: string): string {
	const headers = [
		...(request.keyed ? [`"Authorization: Bearer " . getenv("FIXTHISPLZ_KEY")`] : []),
		...(request.origin ? [quoted(`Origin: ${request.origin}`)] : []),
		...(request.json === undefined ? [] : [`"Content-Type: application/json"`]),
	];
	const options = [
		`CURLOPT_CUSTOMREQUEST => ${quoted(request.method)}`,
		...(headers.length ? [`CURLOPT_HTTPHEADER => [${headers.join(", ")}]`] : []),
		...(request.json === undefined ? [] : [`CURLOPT_POSTFIELDS => json_encode(${phpValue(request.json)})`]),
		...(request.multipart ? [`CURLOPT_POSTFIELDS => ${phpValue(request.multipart)}`] : []),
		"CURLOPT_RETURNTRANSFER => true",
	];
	const answer = request.saveAs
		? `file_put_contents(${quoted(request.saveAs)}, curl_exec($curl));`
		: "$answer = json_decode(curl_exec($curl), true);";
	return [
		"<?php",
		`$curl = curl_init(${quoted(url)});`,
		"curl_setopt_array($curl, [",
		...options.map((option) => `    ${option},`),
		"]);",
		answer,
	].join("\n");
}

function javascript(request: SnippetRequest, url: string): string {
	const headers = [
		...(request.keyed ? [`Authorization: \`Bearer \${process.env.FIXTHISPLZ_KEY}\``] : []),
		...(request.origin ? [`Origin: ${quoted(request.origin)}`] : []),
		...(request.json === undefined ? [] : [`"Content-Type": "application/json"`]),
	];
	const form = request.multipart
		? [
				"const body = new FormData();",
				...Object.entries(request.multipart).map(([name, value]) => `body.append(${quoted(name)}, ${quoted(value)});`),
			]
		: [];
	const options = [
		`  method: ${quoted(request.method)},`,
		...(headers.length ? [`  headers: { ${headers.join(", ")} },`] : []),
		...(request.json === undefined ? [] : [`  body: JSON.stringify(${JSON.stringify(request.json)}),`]),
		...(request.multipart ? ["  body,"] : []),
	];
	const answer = request.saveAs
		? [`await writeFile(${quoted(request.saveAs)}, Buffer.from(await response.arrayBuffer()));`]
		: ["const answer = await response.json();"];
	return [
		...(request.saveAs ? [`import { writeFile } from "node:fs/promises";`, ""] : []),
		...form,
		`const response = await fetch(${quoted(url)}, {`,
		...options,
		"});",
		...answer,
	].join("\n");
}

function python(request: SnippetRequest, url: string): string {
	const headers = [
		...(request.keyed ? [`"Authorization": f"Bearer {os.environ['FIXTHISPLZ_KEY']}"`] : []),
		...(request.origin ? [`"Origin": ${quoted(request.origin)}`] : []),
	];
	const files = Object.entries(request.multipart ?? {}).map(
		([name, value]) => `${quoted(name)}: (None, ${quoted(value)})`,
	);
	const lines = [
		`    ${quoted(request.method)},`,
		`    ${quoted(url)},`,
		...(headers.length ? [`    headers={${headers.join(", ")}},`] : []),
		...(request.json === undefined ? [] : [`    json=${pythonValue(request.json)},`]),
		...(files.length ? [`    files={${files.join(", ")}},`] : []),
	];
	const answer = request.saveAs
		? `open(${quoted(request.saveAs)}, "wb").write(response.content)`
		: "answer = response.json()";
	return [
		...(request.keyed ? ["import os"] : []),
		"import requests",
		"",
		"response = requests.request(",
		...lines,
		")",
		answer,
	].join("\n");
}

/** The examples of one operation, the key always read from `FIXTHISPLZ_KEY`, never written out. */
export function apiSnippets(request: SnippetRequest, hubOrigin: string): Snippets {
	const url = `${hubOrigin}${request.path}`;
	return {
		curl: curl(request, url),
		php: php(request, url),
		javascript: javascript(request, url),
		python: python(request, url),
	};
}
