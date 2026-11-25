import { useMutation } from "@tanstack/react-query";
import { Link, NavLink, Outlet } from "react-router";
import brandIcon from "../../../../brand/svg/icons/icon-primary-dark.svg";
import { api } from "./api.js";
import { initials } from "./format.js";
import { unreadBadge } from "./inbox.js";
import { messages } from "./messages.js";
import { useUnreadCount } from "./report-queries.js";
import { useMe, useSessionActions } from "./session.js";
import { ThemeSwitch } from "./ThemeSwitch.js";

// Settings holds only hub-wide sections, all for admins.
const navigation = [
	{ to: "/inbox", label: messages.nav.inbox, adminOnly: false },
	{ to: "/reports", label: messages.nav.reports, adminOnly: false },
	{ to: "/board", label: messages.nav.board, adminOnly: false },
	{ to: "/projects", label: messages.nav.projects, adminOnly: false },
	{ to: "/settings", label: messages.nav.settings, adminOnly: true },
];

/** The app shell of the mockup: the dark rail (brand, navigation, the user, theme switch) and the main area. */
export function Shell() {
	const me = useMe();
	const { signedOut } = useSessionActions();
	// A session that had already ended answers 401, which forgets the user too (query-client.ts).
	const signOut = useMutation({ mutationFn: () => api.post("/sign-out"), onSuccess: signedOut });
	const unread = useUnreadCount().data ?? 0;

	return (
		<div className="app">
			<a className="skip" href="#main">
				{messages.skipToContent}
			</a>
			<aside className="rail">
				<Link className="brand" to="/">
					<img src={brandIcon} alt="" />
					<span className="brand-name">{messages.brand}</span>
				</Link>
				<div>
					<h2 id="nav-triage">{messages.nav.triage}</h2>
					<nav aria-labelledby="nav-triage">
						{navigation
							.filter(({ adminOnly }) => !adminOnly || me.user.role === "admin")
							.map(({ to, label }) => (
								<NavLink key={to} to={to}>
									{label}
									{to === "/inbox" && unread > 0 ? (
										<>
											<span className="count" aria-hidden="true">
												{unreadBadge(unread)}
											</span>
											<span className="sr">{messages.nav.unread(unread)}</span>
										</>
									) : null}
								</NavLink>
							))}
					</nav>
				</div>
				<div className="me">
					<NavLink className="who" to="/profile" title={messages.nav.profile}>
						<span className="avatar" aria-hidden="true">
							{initials(me.user.name)}
						</span>
						<span className="sr">{messages.nav.profile}: </span>
						<span className="name">{me.user.name}</span>
					</NavLink>
					<ThemeSwitch />
					<button type="button" className="rail-btn" disabled={signOut.isPending} onClick={() => signOut.mutate()}>
						{messages.nav.signOut}
					</button>
				</div>
			</aside>
			<main id="main" className="main" tabIndex={-1}>
				<Outlet />
			</main>
		</div>
	);
}
