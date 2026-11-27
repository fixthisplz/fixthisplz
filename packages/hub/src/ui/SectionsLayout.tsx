import { type ReactNode, useEffect, useRef } from "react";
import { NavLink, useLocation } from "react-router";
import { AttentionDot } from "./AttentionDot.js";

/**
 * The mockup's second sidebar: a nav of sections, each its own route, beside the pane of the current one. Below
 * 860px the nav becomes a row of tabs that scrolls sideways above the pane (styles.css), the current one kept in view.
 */
export function SectionsLayout({
	label,
	links,
	children,
}: {
	/** Names the nav for assistive technology ("Settings sections"). */
	label: string;
	/** `attention` shows the warning dot on the link. */
	links: { to: string; label: string; attention?: boolean }[];
	children: ReactNode;
}) {
	const nav = useRef<HTMLElement>(null);
	const { pathname } = useLocation();

	// A tab further along the row would otherwise open hidden past its edge. "nearest" leaves a visible tab, and
	// the vertical sidebar, where they are.
	// biome-ignore lint/correctness/useExhaustiveDependencies: the current link changes with the path, read from the DOM.
	useEffect(() => {
		const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
		nav.current?.querySelector('[aria-current="page"]')?.scrollIntoView({
			behavior: reduce ? "auto" : "smooth",
			block: "nearest",
			inline: "nearest",
		});
	}, [pathname]);

	return (
		<div className="sections">
			<nav ref={nav} aria-label={label}>
				{links.map(({ to, label: text, attention }) => (
					<NavLink key={to} to={to}>
						{text}
						{attention ? <AttentionDot /> : null}
					</NavLink>
				))}
			</nav>
			<div className="pane">{children}</div>
		</div>
	);
}
