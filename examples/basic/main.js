// The widget on a plain page. With ?mode=endpoint the reports go to the local protocol v1 endpoint (endpoint.js);
// otherwise onSubmit receives them and this page shows what it got. ?capture=dom always uses the page reconstruction.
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

FixThisPlz.init({
	...(params.get("mode") === "endpoint" ? { endpoint: "/api/reports" } : { onSubmit: show }),
	dialog: {
		askEmail: true,
		captureMethod: params.get("capture") === "dom" ? "dom" : "tab",
		instructions: "This is a demo: nothing leaves your computer.",
	},
	metadata: { example: "basic" },
});

// For the browser console and the end-to-end tests (FixThisPlz.destroy(), FixThisPlz.open()).
window.FixThisPlz = FixThisPlz;
