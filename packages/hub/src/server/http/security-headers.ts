import { createMiddleware } from "hono/factory";

// Spec §9: no inline script anywhere, nothing framed, nothing sent to other sites.
const HEADERS = {
	"content-security-policy":
		"default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
	"x-content-type-options": "nosniff",
	"referrer-policy": "same-origin",
	"permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
};

/** Adds the security headers of spec §9 to every answer, the dashboard's pages as the API's. */
export const securityHeaders = createMiddleware(async (c, next) => {
	await next();
	for (const [name, value] of Object.entries(HEADERS)) c.res.headers.set(name, value);
});
