import type { ReportContext } from "@fixthisplz/schema";
import { describeDevice } from "./format.js";
import { messages } from "./messages.js";
import { describeElement, formatViewport, pageHref } from "./report.js";

const text = messages.report;

/**
 * Where a report happened, from its context: page (a link only for http and https, never opened with the hub as
 * referrer), page title, element, browser, viewport, language and time zone, widget version, then the site's
 * metadata. An anonymised report keeps only its page's origin and the widget version: its banner says the rest was
 * removed. Every value is reporter-supplied text, rendered as text.
 */
export function ReportFacts({
	context,
	pageUrl,
	anonymised = false,
}: {
	context: ReportContext;
	pageUrl: string;
	anonymised?: boolean;
}) {
	const href = pageHref(pageUrl);
	const metadata = Object.entries(context.metadata ?? {});
	const widget = (
		<div>
			<dt>{text.facts.widget}</dt>
			<dd>{context.widget_version}</dd>
		</div>
	);
	const page = (
		<div>
			<dt>{text.facts.page}</dt>
			<dd>
				{href ? (
					<a href={href} target="_blank" rel="noopener noreferrer">
						{pageUrl}
					</a>
				) : (
					<span className="mono">{pageUrl}</span>
				)}
			</dd>
		</div>
	);
	if (anonymised)
		return (
			<dl className="facts">
				{page}
				{widget}
			</dl>
		);
	return (
		<>
			<dl className="facts">
				{page}
				{context.title ? (
					<div>
						<dt>{text.facts.pageTitle}</dt>
						<dd>{context.title}</dd>
					</div>
				) : null}
				<div>
					<dt>{text.facts.element}</dt>
					<dd>
						{context.element ? (
							<>
								{describeElement(context.element)} · <code>{context.element.selector}</code>
							</>
						) : (
							text.facts.wholePage
						)}
					</dd>
				</div>
				<div>
					<dt>{text.facts.browser}</dt>
					<dd title={context.user_agent}>{describeDevice(context.user_agent)}</dd>
				</div>
				<div>
					<dt>{text.facts.viewport}</dt>
					<dd>{formatViewport(context.viewport)}</dd>
				</div>
				<div>
					<dt>{text.facts.locale}</dt>
					<dd>{[context.locale, context.timezone].filter(Boolean).join(", ")}</dd>
				</div>
				{widget}
			</dl>
			{metadata.length > 0 ? (
				<section className="report-section" aria-labelledby="report-metadata">
					<h3 id="report-metadata">{text.metadata}</h3>
					<dl className="facts">
						{metadata.map(([key, value]) => (
							<div key={key}>
								<dt>{key}</dt>
								<dd>{value}</dd>
							</div>
						))}
					</dl>
				</section>
			) : null}
		</>
	);
}

/** The console entries and failed requests, each list collapsible, then the raw context as JSON (collapsed). */
export function BrowserLog({ context }: { context: ReportContext }) {
	const { console: entries, network } = context;
	return (
		<section className="report-section" aria-labelledby="report-log">
			<h3 id="report-log">{text.browserLog}</h3>
			{entries.length === 0 && network.length === 0 ? <p className="muted">{text.nothingLogged}</p> : null}
			{entries.length > 0 ? (
				<details className="log-group" open>
					<summary>{text.console(entries.length)}</summary>
					<ul className="log">
						{entries.map((entry, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list sent once, oldest first, without ids.
							<li key={index} className="log-line">
								<span className={`lvl ${entry.level}`}>{entry.level}</span>
								<span className="log-text">{entry.message}</span>
							</li>
						))}
					</ul>
				</details>
			) : null}
			{network.length > 0 ? (
				<details className="log-group" open>
					<summary>{text.network(network.length)}</summary>
					<ul className="log">
						{network.map((entry, index) => (
							// biome-ignore lint/suspicious/noArrayIndexKey: a fixed list sent once, oldest first, without ids.
							<li key={index} className="log-line">
								<span className="lvl net">
									{entry.method} {entry.status === 0 ? text.networkFailure : entry.status}
								</span>
								<span className="log-text">{entry.url}</span>
							</li>
						))}
					</ul>
				</details>
			) : null}
			<details className="log-group">
				<summary>{text.rawContext}</summary>
				<pre className="raw">{JSON.stringify(context, null, 2)}</pre>
			</details>
		</section>
	);
}
