/** Where the management API lives; the Vite dev server proxies it to the hub (vite.config.ts). */
export const API_BASE = "/api/v1";

/**
 * Header carrying the session's CSRF token on every write, as the session-cookie writes require (spec §7.2).
 * The hub gives the token in the body of the sign-in and setup answers.
 */
export const CSRF_HEADER = "X-CSRF-Token";

/** Code used when an error answer has no `{ code, message }` body (a proxy page, a crash). */
export const UNEXPECTED_RESPONSE = "hub_unexpected_response";

/** A refused request: the HTTP status and the hub's `{ code, message }`. */
export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		/** The seconds of the answer's `Retry-After` (a lockout's time left), null without one. */
		readonly retryAfterSeconds: number | null = null,
	) {
		super(message);
		this.name = "ApiError";
	}
}

export interface ApiClient {
	get<T>(path: string): Promise<T>;
	post<T>(path: string, body?: unknown): Promise<T>;
	patch<T>(path: string, body?: unknown): Promise<T>;
	put<T>(path: string, body?: unknown): Promise<T>;
	delete<T = void>(path: string, body?: unknown): Promise<T>;
	/** A POST whose answer is a file (a reporter's export), for the browser to save. */
	postForBlob(path: string, body: unknown): Promise<Blob>;
	/** Remembers the session's CSRF token for the next writes; `null` forgets it (signed out). */
	setCsrfToken(token: string | null): void;
}

/** A typed JSON client for the management API, authenticated by the session cookie. */
export function createApiClient(fetchFn: typeof fetch = fetch, base = API_BASE): ApiClient {
	let csrfToken: string | null = null;

	async function send(method: string, path: string, body?: unknown): Promise<Response> {
		const headers = new Headers({ Accept: "application/json" });
		if (body !== undefined) headers.set("Content-Type", "application/json");
		if (method !== "GET" && csrfToken) headers.set(CSRF_HEADER, csrfToken);

		const response = await fetchFn(`${base}${path}`, {
			method,
			headers,
			credentials: "same-origin",
			body: body === undefined ? undefined : JSON.stringify(body),
		});

		if (!response.ok) throw await toApiError(response);
		return response;
	}

	async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
		const response = await send(method, path, body);
		// 204, and a 202 that only says the request was taken (an e-mailed link), carry no body.
		const text = await response.text();
		return (text ? JSON.parse(text) : undefined) as T;
	}

	return {
		get: (path) => request("GET", path),
		post: (path, body) => request("POST", path, body),
		patch: (path, body) => request("PATCH", path, body),
		put: (path, body) => request("PUT", path, body),
		delete: (path, body) => request("DELETE", path, body),
		postForBlob: async (path, body) => (await send("POST", path, body)).blob(),
		setCsrfToken: (token) => {
			csrfToken = token;
		},
	};
}

async function toApiError(response: Response): Promise<ApiError> {
	const body: unknown = await response.json().catch(() => null);
	const retryAfter = Number.parseInt(response.headers.get("retry-after") ?? "", 10);
	if (isErrorBody(body)) {
		return new ApiError(response.status, body.code, body.message, Number.isNaN(retryAfter) ? null : retryAfter);
	}
	return new ApiError(response.status, UNEXPECTED_RESPONSE, response.statusText || `HTTP ${response.status}`);
}

function isErrorBody(body: unknown): body is { code: string; message: string } {
	return (
		typeof body === "object" &&
		body !== null &&
		typeof (body as { code?: unknown }).code === "string" &&
		typeof (body as { message?: unknown }).message === "string"
	);
}

/** The dashboard's client. */
export const api = createApiClient();
