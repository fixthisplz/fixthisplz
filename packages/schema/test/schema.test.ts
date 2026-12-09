import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { describe, expect, test } from "vitest";
import schema from "../report.schema.json" with { type: "json" };
import {
	BUTTON_ICONS,
	BUTTON_POSITIONS,
	type ConsoleEntry,
	DEFAULT_APPEARANCE,
	DEFAULT_DISPLAY,
	DEFAULT_MASKING,
	DIALOG_THEMES,
	DISPLAY_MODES,
	HEX_COLOR_PATTERN,
	LINK_NAME_PATTERN,
	limits,
	type NetworkEntry,
	type ReportContext,
	SCHEMA_VERSION,
	widgetLimits,
} from "../src/index.js";

const ajv = new Ajv2020({ strict: true, allErrors: true });
addFormats(ajv);
const validateContext = ajv.compile(schema);
const validateDef = (name: string) => {
	const validate = ajv.getSchema(`${schema.$id}#/$defs/${name}`);
	if (!validate) throw new Error(`No $defs/${name} in the schema`);
	return validate;
};

/** A context as the plugin's widget builds it (assets/js/lib/report.js buildDraft), in its v1 form. */
function realisticContext(): ReportContext {
	return {
		schema_version: 1,
		widget_version: "1.2.0",
		url: "https://example.com/shop/cart?coupon=…",
		title: "Cart – Example shop",
		locale: "fr-FR",
		timezone: "Europe/Paris",
		user_agent: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
		viewport: "1280x720",
		element: {
			selector: "#checkout > button:nth-of-type(2)",
			tag: "button",
			role: "button",
			name: "Pay now",
			text: "Pay now",
			rect: { x: 640, y: 412, width: 120, height: 40 },
		},
		console: [consoleEntry()],
		network: [networkEntry()],
		capture: { method: "tab", masked: true },
		metadata: { wp_page: "page:42", app_version: "2.3.1" },
	};
}

const consoleEntry = (): ConsoleEntry => ({
	level: "error",
	message: "TypeError: cart is undefined",
	at: "2026-11-24T10:15:02.123Z",
});
const networkEntry = (): NetworkEntry => ({
	method: "POST",
	url: "https://example.com/api/cart?id=…",
	status: 500,
	at: "2026-11-24T10:15:01.987Z",
});

type Context = Record<string, unknown>;

function errorsOf(validate: { errors?: unknown }) {
	return JSON.stringify(validate.errors, null, 2);
}

function expectValid(context: unknown) {
	expect(validateContext(context), errorsOf(validateContext)).toBe(true);
}

function expectInvalid(context: unknown) {
	expect(validateContext(context)).toBe(false);
}

/** Valid context with one change applied; the change may break the types on purpose. */
function contextWith(
	change: (c: Required<ReportContext> & { element: NonNullable<ReportContext["element"]> }) => void,
): Context {
	const context = realisticContext() as Parameters<typeof change>[0];
	change(context);
	return context as unknown as Context;
}

const longString = (length: number) => "a".repeat(length);
const entries = <T>(count: number, entry: () => T) => Array.from({ length: count }, entry);
const metadataWith = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`key${i}`, "v"]));

describe("report.schema.json", () => {
	test("is a valid JSON Schema 2020-12 document", () => {
		expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
		expect(ajv.validateSchema(schema), errorsOf(ajv)).toBe(true);
	});

	test("accepts a realistic context built like the plugin's widget", () => {
		expectValid(realisticContext());
	});

	test("accepts a whole-page report without screenshot, diagnostics or metadata", () => {
		expectValid(
			contextWith((c) => {
				Object.assign(c, { element: null, console: [], network: [] });
				delete (c as Context).capture;
				delete (c as Context).metadata;
			}),
		);
	});

	test("accepts every field at its exact limit", () => {
		expectValid(
			contextWith((c) => {
				c.url = `https://e.co/${longString(limits.urlLength - 13)}`;
				c.title = longString(limits.titleLength);
				c.element.selector = longString(limits.selectorLength);
				c.element.rect.x = -limits.coordinate;
				c.console = entries(limits.consoleEntries, () => ({
					...consoleEntry(),
					message: longString(limits.consoleMessageLength),
				}));
				c.network = entries(limits.networkEntries, () => ({ ...networkEntry(), method: "PROPFIND", status: 599 }));
				c.metadata = {
					...metadataWith(limits.metadataKeys - 1),
					[longString(limits.metadataKeyLength)]: longString(limits.metadataValueLength),
				};
			}),
		);
	});

	test("rejects top-level wp_page but accepts metadata.wp_page", () => {
		expectInvalid(contextWith((c) => Object.assign(c, { wp_page: "page:42" })));
		expectValid(contextWith((c) => (c.metadata = { wp_page: "page:42" })));
	});

	test("rejects the 1.2.0 plugin_version key and any other unknown key", () => {
		expectInvalid(contextWith((c) => Object.assign(c, { plugin_version: "1.2.0" })));
		expectInvalid(contextWith((c) => Object.assign(c.element, { value: "secret" })));
	});

	test.each<[string, Parameters<typeof contextWith>[0]]>([
		["a missing schema_version", (c) => delete (c as Context).schema_version],
		["another schema_version", (c) => Object.assign(c, { schema_version: 2 })],
		["a URL that is not http(s)", (c) => (c.url = "javascript:alert(1)")],
		["a URL over its limit", (c) => (c.url = `https://e.co/${longString(limits.urlLength - 12)}`)],
		["a title over its limit", (c) => (c.title = longString(limits.titleLength + 1))],
		["a locale over its limit", (c) => (c.locale = longString(limits.localeLength + 1))],
		["a timezone over its limit", (c) => (c.timezone = longString(limits.timezoneLength + 1))],
		["a user agent over its limit", (c) => (c.user_agent = longString(limits.userAgentLength + 1))],
		["a viewport over its limit", (c) => (c.viewport = longString(limits.viewportLength + 1))],
		["a widget version over its limit", (c) => (c.widget_version = longString(limits.widgetVersionLength + 1))],
		["a selector over its limit", (c) => (c.element.selector = longString(limits.selectorLength + 1))],
		["a tag over its limit", (c) => (c.element.tag = longString(limits.tagLength + 1))],
		["a role over its limit", (c) => (c.element.role = longString(limits.roleLength + 1))],
		["an accessible name over its limit", (c) => (c.element.name = longString(limits.nameLength + 1))],
		["an element text over its limit", (c) => (c.element.text = longString(limits.textLength + 1))],
		["a coordinate over its limit", (c) => (c.element.rect.width = limits.coordinate + 1)],
		["a coordinate under its limit", (c) => (c.element.rect.y = -limits.coordinate - 1)],
		["a fractional coordinate", (c) => (c.element.rect.x = 1.5)],
		["too many console entries", (c) => (c.console = entries(limits.consoleEntries + 1, consoleEntry))],
		[
			"a console message over its limit",
			(c) => (c.console = [{ ...consoleEntry(), message: longString(limits.consoleMessageLength + 1) }]),
		],
		[
			"a console level other than error or warn",
			(c) => Object.assign(c, { console: [{ ...consoleEntry(), level: "log" }] }),
		],
		[
			"a timestamp over its limit",
			(c) => (c.console = [{ ...consoleEntry(), at: longString(limits.timestampLength + 1) }]),
		],
		["too many network entries", (c) => (c.network = entries(limits.networkEntries + 1, networkEntry))],
		[
			"a request URL over its limit",
			(c) => (c.network = [{ ...networkEntry(), url: longString(limits.networkUrlLength + 1) }]),
		],
		[
			"a method over its limit",
			(c) => (c.network = [{ ...networkEntry(), method: longString(limits.methodLength + 1).toUpperCase() }]),
		],
		["a lowercase method", (c) => (c.network = [{ ...networkEntry(), method: "post" }])],
		["a status over 599", (c) => (c.network = [{ ...networkEntry(), status: 600 }])],
		["an unknown capture method", (c) => Object.assign(c.capture, { method: "png" })],
		["too many metadata keys", (c) => (c.metadata = metadataWith(limits.metadataKeys + 1))],
		["a metadata key over its limit", (c) => (c.metadata = { [longString(limits.metadataKeyLength + 1)]: "v" })],
		["a metadata value over its limit", (c) => (c.metadata = { app: longString(limits.metadataValueLength + 1) })],
		["a metadata value that is not a string", (c) => Object.assign(c, { metadata: { tenant: 7 } })],
	])("rejects %s", (_, change) => {
		expectInvalid(contextWith(change));
	});

	test("SCHEMA_VERSION matches the schema", () => {
		expect(schema.properties.schema_version.const).toBe(SCHEMA_VERSION);
	});
});

describe("limits agree with the schema", () => {
	const defs = schema.$defs;
	const props = schema.properties;

	test.each<[keyof typeof limits, number]>([
		["urlLength", props.url.maxLength],
		["titleLength", props.title.maxLength],
		["localeLength", props.locale.maxLength],
		["timezoneLength", props.timezone.maxLength],
		["userAgentLength", props.user_agent.maxLength],
		["viewportLength", props.viewport.maxLength],
		["widgetVersionLength", props.widget_version.maxLength],
		["selectorLength", defs.ReportElement.properties.selector.maxLength],
		["tagLength", defs.ReportElement.properties.tag.maxLength],
		["roleLength", defs.ReportElement.properties.role.maxLength],
		["nameLength", defs.ReportElement.properties.name.maxLength],
		["textLength", defs.ReportElement.properties.text.maxLength],
		["coordinate", defs.ElementRect.$defs.coordinate.maximum],
		["consoleEntries", props.console.maxItems],
		["consoleMessageLength", defs.ConsoleEntry.properties.message.maxLength],
		["networkEntries", props.network.maxItems],
		["networkUrlLength", defs.NetworkEntry.properties.url.maxLength],
		["methodLength", defs.NetworkEntry.properties.method.maxLength],
		["timestampLength", defs.Timestamp.maxLength],
		["metadataKeys", defs.ReportMetadata.maxProperties],
		["metadataKeyLength", defs.ReportMetadata.propertyNames.maxLength],
		["metadataValueLength", defs.ReportMetadata.additionalProperties.maxLength],
		["descriptionLength", defs.SubmissionFields.properties.description.maxLength],
		["reporterEmailLength", defs.SubmissionFields.properties.reporter_email.maxLength],
		["maskedParams", defs.MaskingSettings.properties.keys.maxItems],
		["maskedParamLength", defs.MaskingSettings.properties.keys.items.maxLength],
	])("%s", (name, value) => {
		expect(limits[name]).toBe(value);
	});

	test("coordinate bounds are symmetric", () => {
		expect(defs.ElementRect.$defs.coordinate.minimum).toBe(-limits.coordinate);
	});

	test.each<[keyof typeof limits, string]>([
		["contextBytes", defs.SubmissionFields.properties.context.description],
		["screenshotBytes", defs.SubmissionFields.description],
		["screenshotPixels", defs.SubmissionFields.description],
	])("%s is stated in the schema's description (not expressible as a keyword)", (name, description) => {
		expect(description).toContain(limits[name].toLocaleString("en-US"));
	});

	test("every limit is checked against the schema", () => {
		expect(Object.keys(limits)).toHaveLength(29);
	});
});

describe("submission fields", () => {
	const validate = validateDef("SubmissionFields");
	const fields = { description: "The pay button does nothing.", context: JSON.stringify(realisticContext()) };

	test("accept a minimal and a complete submission", () => {
		expect(validate(fields), errorsOf(validate)).toBe(true);
		expect(
			validate({ ...fields, reporter_email: "ada@example.com", website: "", captcha_token: "XXXX.DUMMY.TOKEN" }),
		).toBe(true);
	});

	test.each([
		["an empty description", { ...fields, description: "" }],
		["a blank description", { ...fields, description: " \n\t" }],
		["a description over its limit", { ...fields, description: longString(limits.descriptionLength + 1) }],
		["a missing context", { description: fields.description }],
		["an invalid e-mail", { ...fields, reporter_email: "not an e-mail" }],
		[
			"an e-mail over its limit",
			{ ...fields, reporter_email: `${longString(64)}@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.com` },
		],
		["a filled honeypot", { ...fields, website: "https://spam.example" }],
		["an unknown field", { ...fields, wp_page: "page:42" }],
	])("reject %s", (_, value) => {
		expect(validate(value)).toBe(false);
	});
});

describe("submission responses", () => {
	test("success is the plugin's 201 body, including the honeypot's", () => {
		const validate = validateDef("SubmissionSuccess");
		expect(validate({ id: 42, number: "#42" }), errorsOf(validate)).toBe(true);
		expect(validate({ id: 0, number: "" })).toBe(true);
		expect(validate({ number: "#42" })).toBe(false);
	});

	test("error is a WordPress REST error body, extra keys allowed", () => {
		const validate = validateDef("SubmissionError");
		const body = { code: "fixthisplz_rate_limited", message: "Too many reports.", data: { status: 429 } };
		expect(validate(body), errorsOf(validate)).toBe(true);
		expect(validate({ code: "fixthisplz_disabled" })).toBe(false);
	});
});

describe("widget settings", () => {
	const validate = validateDef("WidgetSettings");

	test("accept the default masking and a disabled one", () => {
		expect(validate({ masking: DEFAULT_MASKING }), errorsOf(validate)).toBe(true);
		expect(validate({ masking: { enabled: false, keys: [] } }), errorsOf(validate)).toBe(true);
	});

	test.each<[string, unknown]>([
		["no masking", {}],
		["a key with a space", { masking: { enabled: true, keys: ["a b"] } }],
		["an empty key", { masking: { enabled: true, keys: [""] } }],
		["a key over its limit", { masking: { enabled: true, keys: [longString(limits.maskedParamLength + 1)] } }],
		["too many keys", { masking: { enabled: true, keys: entries(limits.maskedParams + 1, () => "k") } }],
		["an unknown masking key", { masking: { enabled: true, keys: [], extra: 1 } }],
		["an unknown display mode", { masking: DEFAULT_MASKING, display: { mode: "sometimes" } }],
		["0 reveal days", { masking: DEFAULT_MASKING, display: { revealDays: 0 } }],
		["a fractional reveal duration", { masking: DEFAULT_MASKING, display: { revealDays: 1.5 } }],
		["an uppercase link name", { masking: DEFAULT_MASKING, display: { linkName: "Review" } }],
		["an unknown display key", { masking: DEFAULT_MASKING, display: { extra: 1 } }],
		["an unknown position", { masking: DEFAULT_MASKING, appearance: { position: "bottom-center" } }],
		["a label over its limit", { masking: DEFAULT_MASKING, appearance: { label: longString(61) } }],
		["an icon that is markup", { masking: DEFAULT_MASKING, appearance: { icon: "<svg></svg>" } }],
		["a button too small", { masking: DEFAULT_MASKING, appearance: { buttonSize: 39 } }],
		["a short colour", { masking: DEFAULT_MASKING, appearance: { buttonColor: "#fff" } }],
		["a colour with CSS after it", { masking: DEFAULT_MASKING, appearance: { accentColor: "#6825D5;}" } }],
		["an unknown theme", { masking: DEFAULT_MASKING, appearance: { theme: "system" } }],
		["a radius over its limit", { masking: DEFAULT_MASKING, appearance: { radius: 25 } }],
		["an unknown appearance key", { masking: DEFAULT_MASKING, appearance: { extra: 1 } }],
	])("refuse %s", (_name, body) => {
		expect(validate(body)).toBe(false);
	});

	test("accept the display and appearance defaults, partial and empty parts, and unknown top-level keys", () => {
		const body = { masking: DEFAULT_MASKING, display: DEFAULT_DISPLAY, appearance: DEFAULT_APPEARANCE };
		expect(validate(body), errorsOf(validate)).toBe(true);
		expect(validate({ masking: DEFAULT_MASKING, display: { mode: "reveal" }, appearance: {} })).toBe(true);
		expect(validate({ masking: DEFAULT_MASKING, later: 1 })).toBe(true);
	});
});

describe("widget settings constants agree with the schema", () => {
	const display = schema.$defs.DisplaySettings.properties;
	const appearance = schema.$defs.AppearanceSettings.properties;

	test("value lists", () => {
		expect(display.mode.enum).toEqual(DISPLAY_MODES);
		expect(appearance.position.enum).toEqual(BUTTON_POSITIONS);
		expect(appearance.icon.enum).toEqual(BUTTON_ICONS);
		expect(appearance.theme.enum).toEqual(DIALOG_THEMES);
	});

	test("bounds", () => {
		expect(widgetLimits).toEqual({
			revealDays: { min: display.revealDays.minimum, max: display.revealDays.maximum },
			linkNameLength: Number(/\{1,(\d+)\}/.exec(display.linkName.pattern)?.[1]),
			labelLength: appearance.label.maxLength,
			buttonSize: { min: appearance.buttonSize.minimum, max: appearance.buttonSize.maximum },
			radius: { min: appearance.radius.minimum, max: appearance.radius.maximum },
		});
	});

	test("patterns", () => {
		expect(LINK_NAME_PATTERN.source).toBe(display.linkName.pattern);
		expect(HEX_COLOR_PATTERN.source).toBe(appearance.buttonColor.pattern);
		expect(HEX_COLOR_PATTERN.source).toBe(appearance.accentColor.pattern);
	});
});
