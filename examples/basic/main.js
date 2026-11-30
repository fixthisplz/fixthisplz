// The widget on a plain page. With ?mode=endpoint the reports go to the local protocol v1 endpoint (endpoint.js); with
// ?mode=hub to a hub, at the project endpoint given as ?endpoint=, reading the project's masking setting from the
// settings URL beside it; otherwise onSubmit
// receives them and this page shows what it got. ?capture=dom always uses the page reconstruction.
import { FixThisPlz } from "@fixthisplz/widget";

const params = new URLSearchParams(location.search);
let received = 0;

/** onSubmit: shows the submission on the page, as your own code would send it somewhere. */
function show(submission) {
	received += 1;
	const number = `#${received}`;
	const field = (id) => document.getElementById(`received-${id}`);
	field("number").textContent = number;
	field("description").textContent = submission.description;
	field("context").textContent = JSON.stringify(submission.context, null, 2);
	const image = field("image");
	if (image.src) URL.revokeObjectURL(image.src);
	if (submission.screenshot) {
		field("screenshot").textContent = `${submission.screenshot.type}, ${submission.screenshot.size} bytes`;
		image.src = URL.createObjectURL(submission.screenshot);
		image.hidden = false;
	} else {
		field("screenshot").textContent = "none";
		image.removeAttribute("src");
		image.hidden = true;
	}
	document.getElementById("received").hidden = false;
	return { number };
}

const local = "This is a demo: nothing leaves your computer.";

/** Where the reports go, and what the dialog tells the visitor about it. */
function target(mode) {
	if (mode === "endpoint") return { endpoint: "/api/reports", instructions: local };
	if (mode !== "hub") return { onSubmit: show, instructions: local };
	const endpoint = params.get("endpoint");
	if (!endpoint) throw new Error("Hub mode: open the page as ?mode=hub&endpoint= followed by a project's endpoint.");
	// The project's widget settings beside its endpoint: …/reports → …/widget-settings. Against this page's own
	// /api/reports it is /api/widget-settings, which does not answer settings: the widget then uses its default masking.
	const settingsUrl = endpoint.replace(/\/reports$/, "/widget-settings");
	return { endpoint, settingsUrl, instructions: "This is a demo: the report goes to your hub." };
}

const { instructions, ...destination } = target(params.get("mode"));
FixThisPlz.init({
	...destination,
	dialog: { askEmail: true, captureMethod: params.get("capture") === "dom" ? "dom" : "tab", instructions },
	metadata: { example: "basic" },
});

// For the browser console and the end-to-end tests (FixThisPlz.destroy(), FixThisPlz.open()).
window.FixThisPlz = FixThisPlz;
