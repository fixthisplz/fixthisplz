import type { ReportCapture } from "@fixthisplz/schema";
import { useState } from "react";
import { Dialog } from "./Dialog.js";
import { messages } from "./messages.js";
import { screenshotUrl } from "./report.js";

const text = messages.report;

/**
 * A report's screenshot in the brand's capture corners. The widget draws the picked element's rectangle and the
 * reporter's annotations into the JPEG itself, so the image shows them as captured. It comes from the private route
 * with the session cookie; a click on it, or on the Open full size button below, opens it full size in a dialog.
 */
export function ReportScreenshot({
	reportId,
	number,
	capture,
}: {
	reportId: number;
	number: number;
	capture: ReportCapture | undefined;
}) {
	const [enlarged, setEnlarged] = useState(false);
	const [failed, setFailed] = useState(false);
	const src = screenshotUrl(reportId);

	if (failed) return <p className="alert shot-failed">{text.screenshotFailed}</p>;
	return (
		<>
			<figure className="shot">
				<span className="c tl" aria-hidden="true" />
				<span className="c tr" aria-hidden="true" />
				<span className="c bl" aria-hidden="true" />
				<span className="c br" aria-hidden="true" />
				<button type="button" className="shot-open" onClick={() => setEnlarged(true)}>
					<img src={src} alt={text.screenshot} onError={() => setFailed(true)} />
					<span className="sr">{text.enlarge}</span>
				</button>
				<figcaption>
					{capture ? <span>{text.capture[capture.method]}</span> : null}
					{capture?.masked ? <span>{text.masked}</span> : null}
					<button type="button" className="btn shot-enlarge" onClick={() => setEnlarged(true)}>
						<svg
							width="16"
							height="16"
							viewBox="0 0 24 24"
							fill="none"
							stroke="currentColor"
							strokeWidth="2"
							strokeLinecap="round"
							strokeLinejoin="round"
							aria-hidden="true"
						>
							<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7" />
						</svg>
						{text.enlarge}
					</button>
				</figcaption>
			</figure>
			{enlarged ? (
				<Dialog title={text.screenshotTitle(number)} onClose={() => setEnlarged(false)}>
					<img className="shot-full" src={src} alt={text.screenshot} />
					<div className="actions">
						<button type="button" className="btn" onClick={() => setEnlarged(false)}>
							{text.close}
						</button>
					</div>
				</Dialog>
			) : null}
		</>
	);
}
