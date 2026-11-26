import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { HUB_PORT, HUB_URL, SETUP_CODE_VARIABLE } from "./hub.js";

const main = fileURLToPath(new URL("../dist/server/main.js", import.meta.url));

/**
 * Starts the built hub on a temporary data folder, with local webhooks allowed so it posts to the tests' receivers,
 * and waits for its setup code and "listening". The returned teardown stops it and deletes the folder.
 */
export default async function startHub(): Promise<() => Promise<void>> {
	if (!existsSync(main)) throw new Error(`${main} is missing: run pnpm build first.`);
	const dataDir = mkdtempSync(join(tmpdir(), "fixthisplz-hub-e2e-"));
	const hub = spawn(process.execPath, [main], {
		env: {
			...process.env,
			FIXTHISPLZ_SECRET: randomBytes(32).toString("base64"),
			FIXTHISPLZ_URL: HUB_URL,
			FIXTHISPLZ_DATA_DIR: dataDir,
			FIXTHISPLZ_ALLOW_LOCAL_WEBHOOKS: "true",
			PORT: String(HUB_PORT),
		},
		stdio: ["ignore", "pipe", "inherit"],
	});
	const exited = new Promise<void>((done) => hub.once("exit", () => done()));

	await new Promise<void>((ready, fail) => {
		hub.once("exit", (code) => fail(new Error(`The hub exited with code ${code} before listening.`)));
		createInterface({ input: hub.stdout }).on("line", (line) => {
			const entry = JSON.parse(line) as { message: string; setupCode?: string };
			if (entry.setupCode) process.env[SETUP_CODE_VARIABLE] = entry.setupCode;
			if (entry.message === "listening") ready();
		});
	});

	return async () => {
		hub.kill("SIGTERM");
		await exited;
		rmSync(dataDir, { recursive: true, force: true });
	};
}
