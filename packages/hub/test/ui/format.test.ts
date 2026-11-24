import { describe, expect, it } from "vitest";
import { describeDevice, initials } from "../../src/ui/format.js";

const FIREFOX_LINUX = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
const CHROME_WINDOWS =
	"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const EDGE_WINDOWS = `${CHROME_WINDOWS} Edg/141.0.0.0`;
const SAFARI_IPHONE =
	"Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const SAFARI_MAC =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";
const CHROME_ANDROID =
	"Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36";

describe("describeDevice", () => {
	it.each([
		[FIREFOX_LINUX, "Firefox on Linux"],
		[CHROME_WINDOWS, "Chrome on Windows"],
		[EDGE_WINDOWS, "Edge on Windows"],
		[SAFARI_IPHONE, "Safari on iOS"],
		[SAFARI_MAC, "Safari on macOS"],
		[CHROME_ANDROID, "Chrome on Android"],
	])("names the browser and the system of %s", (userAgent, device) => {
		expect(describeDevice(userAgent)).toBe(device);
	});

	it("names what it recognises when only part is known", () => {
		expect(describeDevice("curl/8.5.0")).toBe("Unknown browser");
		expect(describeDevice("Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0 SomeBot")).toBe("Firefox on Linux");
	});

	it("says the device is unknown without a user agent", () => {
		expect(describeDevice(null)).toBe("Unknown browser");
	});
});

describe("initials", () => {
	it("takes the first letter of the first two words, in capitals", () => {
		expect(initials("ada  de lovelace")).toBe("AD");
		expect(initials("Inès")).toBe("I");
	});
});
