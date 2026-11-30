import { createHmac } from "node:crypto";
import { createServer, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";

/** One request a `webhookReceiver()` got. */
export interface ReceivedWebhook {
	headers: IncomingHttpHeaders;
	body: string;
}

/**
 * A local webhook receiver on 127.0.0.1 (the end-to-end hub allows local webhooks): `received` lists what it got,
 * each answered 204; `close()` stops it.
 */
export async function webhookReceiver() {
	const received: ReceivedWebhook[] = [];
	const server = createServer((request, response) => {
		let body = "";
		request.on("data", (chunk) => {
			body += chunk;
		});
		request.on("end", () => {
			received.push({ headers: request.headers, body });
			response.writeHead(204).end();
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`;
	const close = () => {
		server.closeAllConnections();
		server.close();
	};
	return { url, received, close };
}

/** The `X-FixThisPlz-Signature` a delivery of `body` carries when signed with `secret`. */
export function signatureOf(secret: string, body: string): string {
	return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}
