import { describe, expect, it } from "vitest";
import { apiSnippets, sampleBody } from "../src/shared/api-snippets.js";

const HUB = "https://bugs.example.com";

describe("sampleBody()", () => {
	it("takes the schema's example when it has one", () => {
		expect(sampleBody({ type: "object", properties: { a: { type: "string" } }, example: { a: "given" } })).toEqual({
			a: "given",
		});
	});

	it("fills the required fields: first enum value, formats, bounds; a change with none required gets its first", () => {
		const schema = {
			type: "object",
			required: ["name", "color", "count", "email", "at", "tags", "nested", "language"],
			properties: {
				name: { type: "string", minLength: 1, maxLength: 4 },
				color: { type: "string", enum: ["purple", "orange"] },
				count: { type: "integer", minimum: 3 },
				email: { type: "string", format: "email" },
				at: { type: "string", format: "date-time" },
				tags: { type: "array", minItems: 1, items: { type: "string" } },
				nested: { $ref: "#/components/schemas/Nested" },
				language: { type: ["string", "null"], enum: ["en", "fr", null] },
				optional: { type: "string" },
			},
		};
		const components = { Nested: { type: "object", required: ["on"], properties: { on: { type: "boolean" } } } };

		expect(sampleBody(schema, components)).toEqual({
			name: "Exam",
			color: "purple",
			count: 3,
			email: "ada@example.com",
			at: "2027-01-01T00:00:00.000Z",
			tags: ["Example"],
			nested: { on: false },
			language: "en",
		});
		expect(sampleBody({ type: "object", properties: { name: { type: "string" }, other: { type: "number" } } })).toEqual(
			{
				name: "Example",
			},
		);
		expect(
			sampleBody({ oneOf: [{ type: "object", required: ["role"], properties: { role: { enum: ["admin"] } } }] }),
		).toEqual({ role: "admin" });
	});
});

describe("apiSnippets()", () => {
	it("reads a list with the key from FIXTHISPLZ_KEY, never a key written out", () => {
		const snippets = apiSnippets({ method: "GET", path: "/api/v1/reports", keyed: true }, HUB);

		expect(snippets.curl).toBe(`curl "${HUB}/api/v1/reports" \\
  -H "Authorization: Bearer $FIXTHISPLZ_KEY"`);
		expect(snippets.php).toBe(`<?php
$curl = curl_init("${HUB}/api/v1/reports");
curl_setopt_array($curl, [
    CURLOPT_CUSTOMREQUEST => "GET",
    CURLOPT_HTTPHEADER => ["Authorization: Bearer " . getenv("FIXTHISPLZ_KEY")],
    CURLOPT_RETURNTRANSFER => true,
]);
$answer = json_decode(curl_exec($curl), true);`);
		expect(snippets.javascript).toBe(`const response = await fetch("${HUB}/api/v1/reports", {
  method: "GET",
  headers: { Authorization: \`Bearer \${process.env.FIXTHISPLZ_KEY}\` },
});
const answer = await response.json();`);
		expect(snippets.python).toBe(`import os
import requests

response = requests.request(
    "GET",
    "${HUB}/api/v1/reports",
    headers={"Authorization": f"Bearer {os.environ['FIXTHISPLZ_KEY']}"},
)
answer = response.json()`);
	});

	it("sends a JSON body, and saves a binary answer to a file", () => {
		const post = apiSnippets(
			{ method: "POST", path: "/api/v1/projects", keyed: true, json: { name: "Shop", color: "orange" } },
			HUB,
		);
		expect(post.curl).toBe(`curl -X POST "${HUB}/api/v1/projects" \\
  -H "Authorization: Bearer $FIXTHISPLZ_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"name":"Shop","color":"orange"}'`);
		expect(post.php).toContain(`CURLOPT_POSTFIELDS => json_encode(["name" => "Shop", "color" => "orange"]),`);
		expect(post.javascript).toContain(`body: JSON.stringify({"name":"Shop","color":"orange"}),`);
		expect(post.python).toContain(`json={"name": "Shop", "color": "orange"},`);

		const csv = apiSnippets({ method: "GET", path: "/api/v1/reports.csv", keyed: true, saveAs: "reports.csv" }, HUB);
		expect(csv.curl).toContain(`-o reports.csv`);
		expect(csv.php).toContain(`file_put_contents("reports.csv", curl_exec($curl));`);
		expect(csv.javascript).toContain(`await writeFile("reports.csv", Buffer.from(await response.arrayBuffer()));`);
		expect(csv.python).toContain(`open("reports.csv", "wb").write(response.content)`);
	});

	it("sends the public endpoint's form without a key, from a site's Origin", () => {
		const snippets = apiSnippets(
			{
				method: "POST",
				path: "/api/v1/projects/{publicKey}/reports",
				keyed: false,
				origin: "https://www.example.com",
				multipart: { description: "It's broken", context: '{"a":1}' },
			},
			HUB,
		);

		expect(snippets.curl).toBe(`curl -X POST "${HUB}/api/v1/projects/{publicKey}/reports" \\
  -H "Origin: https://www.example.com" \\
  -F 'description=It'\\''s broken' \\
  -F 'context={"a":1}'`);
		expect(snippets.python).toContain(
			`files={"description": (None, "It's broken"), "context": (None, "{\\"a\\":1}")},`,
		);
		for (const snippet of Object.values(snippets)) expect(snippet).not.toContain("FIXTHISPLZ_KEY");
	});
});
