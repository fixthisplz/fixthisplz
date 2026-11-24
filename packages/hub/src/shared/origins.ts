const MAX_ORIGIN_LENGTH = 2048;

/**
 * The origin a widget's page sends (`scheme://host[:port]`) for an address an admin typed, or undefined when it is not
 * one (spec §8): http or https only, no credentials, path, query, fragment or wildcard. The host is lowercased (and
 * punycoded), the default port dropped and a lone trailing slash ignored, so two spellings of one site compare equal.
 */
export function normalizeOrigin(input: string): string | undefined {
	const value = input.trim();
	if (value.length > MAX_ORIGIN_LENGTH || /[?#*]/.test(value) || !URL.canParse(value)) return undefined;
	const url = new URL(value);
	const allowed =
		(url.protocol === "https:" || url.protocol === "http:") &&
		url.hostname !== "" &&
		url.username === "" &&
		url.password === "" &&
		url.pathname === "/";
	return allowed ? url.origin : undefined;
}
