// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { encode } from "uqr";
import { afterEach, describe, expect, it } from "vitest";
import { QrCode } from "../../src/ui/QrCode.js";

afterEach(cleanup);

const URI = "otpauth://totp/Acme%20bugs:ada%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Acme%20bugs";

// The dark modules a path draws, as "x,y", from its `M x y h<run> v1 h-<run> z` runs of a row.
function modulesOf(d: string): Set<string> {
	return new Set(
		[...d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)].flatMap(([, x, y, run]) =>
			Array.from({ length: Number(run) }, (_, step) => `${Number(x) + step},${y}`),
		),
	);
}

describe("QrCode", () => {
	it("draws the code as one path, named for screen readers, without any markup injected", () => {
		const { container } = render(<QrCode value={URI} label="QR code of the secret" />);

		const image = screen.getByRole("img", { name: "QR code of the secret" });
		expect(container.querySelectorAll("path")).toHaveLength(1);
		expect(image.tagName.toLowerCase()).toBe("svg");
		expect(container.innerHTML).not.toContain("<script");
	});

	it("draws exactly the dark modules of the code uqr computes, inside its quiet zone", () => {
		const { container } = render(<QrCode value={URI} label="QR" />);
		const { data } = encode(URI, { border: 0, ecc: "M" });
		const expected = new Set(data.flatMap((row, y) => row.flatMap((dark, x) => (dark ? [`${x + 4},${y + 4}`] : []))));

		const drawn = modulesOf(container.querySelector("path")?.getAttribute("d") ?? "");

		expect(drawn).toEqual(expected);
		expect(container.querySelector("svg")?.getAttribute("viewBox")).toBe(`0 0 ${data.length + 8} ${data.length + 8}`);
	});
});
