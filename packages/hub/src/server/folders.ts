import { fileURLToPath } from "node:url";

/**
 * The package's folders, from the URL of `src/server/main.ts` or the built `dist/server/main.js`: both sit two levels
 * below them. `fileURLToPath` decodes the URL, so a path with spaces or accents still works.
 */
export function packageFolders(mainUrl: string): { migrations: string; ui: string; widget: string } {
	return {
		migrations: fileURLToPath(new URL("../../migrations", mainUrl)),
		/** The dashboard Vite built (`pnpm build`). */
		ui: fileURLToPath(new URL("../../dist/ui", mainUrl)),
		/** The widget's CDN build, copied by `pnpm build`, that the hub serves at `/widget/`. */
		widget: fileURLToPath(new URL("../../dist/widget", mainUrl)),
	};
}
