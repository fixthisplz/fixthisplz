import { encode } from "uqr";

// The light margin QR readers need around the code, in modules (ISO/IEC 18004).
const QUIET_ZONE = 4;
// Pixels a module is drawn with: a whole number, so no seam shows between modules.
const MODULE_PX = 4;

/**
 * A QR code drawn as one SVG path of its dark modules (spec §6.2): no `data:` image and no injected markup, so the
 * CSP needs nothing more. Dark on light whatever the theme, as readers expect; named by `label` for screen readers.
 */
export function QrCode({ value, label }: { value: string; label: string }) {
	const { data } = encode(value, { border: 0, ecc: "M" });
	const size = data.length + 2 * QUIET_ZONE;
	// One rectangle per run of dark modules in a row.
	const d = data
		.flatMap((row, y) =>
			row.flatMap((dark, x) => {
				if (!dark || row[x - 1]) return [];
				const run = row.slice(x).findIndex((next) => !next);
				const length = run === -1 ? row.length - x : run;
				return [`M${x + QUIET_ZONE} ${y + QUIET_ZONE}h${length}v1h-${length}z`];
			}),
		)
		.join("");
	return (
		<svg
			className="qr"
			width={size * MODULE_PX}
			height={size * MODULE_PX}
			viewBox={`0 0 ${size} ${size}`}
			role="img"
			aria-label={label}
			shapeRendering="crispEdges"
		>
			<path d={d} />
		</svg>
	);
}
