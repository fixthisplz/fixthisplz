import { describe, expect, it } from "vitest";
import { movedKeys } from "../../src/ui/tracker.js";

describe("movedKeys", () => {
	const keys = ["new", "seen", "fixed"];

	it("swaps a key with the one before or after it, in a new array", () => {
		expect(movedKeys(keys, "fixed", -1)).toEqual(["new", "fixed", "seen"]);
		expect(movedKeys(keys, "new", 1)).toEqual(["seen", "new", "fixed"]);
		expect(keys).toEqual(["new", "seen", "fixed"]);
	});

	it("gives null past either end or for a key not in the list", () => {
		expect(movedKeys(keys, "new", -1)).toBeNull();
		expect(movedKeys(keys, "fixed", 1)).toBeNull();
		expect(movedKeys(keys, "gone", 1)).toBeNull();
	});
});
