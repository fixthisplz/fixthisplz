import { useMutation } from "@tanstack/react-query";
import { Link, NavLink, Outlet } from "react-router";
import brandIcon from "../../../../brand/svg/icons/icon-primary-dark.svg";
import { AttentionDot } from "./AttentionDot.js";
import { api } from "./api.js";
import { initials } from "./format.js";
import { unreadBadge } from "./inbox.js";
import { messages } from "./messages.js";
import { NotificationBell } from "./NotificationBell.js";
import { useUnreadCount } from "./report-queries.js";
import { useMe, useSessionActions } from "./session.js";
import { useNeedsAttention } from "./status-queries.js";
import { ThemeSwitch } from "./ThemeSwitch.js";

// Settings is for everyone: each person's own preferences, and the hub-wide sections for admins.
const navigation = [
	{ to: "/inbox", label: messages.nav.inbox },
	{ to: "/reports", label: messages.nav.reports },
	{ to: "/board", label: messages.nav.board },
	{ to: "/projects", label: messages.nav.projects },
	{ to: "/settings", label: messages.nav.settings },
];

/**
 * The app shell of the mockup: the dark rail (brand and the bell, navigation, with the warning dot on Settings for
 * an admin, the user, theme switch) and the main area; on narrow screens the rail is a top bar.
 */
export function Shell() {
	const me = useMe();
	const { signedOut } = useSessionActions();
	// A session that had already ended answers 401, which forgets the user too (query-client.ts).
	const signOut = useMutation({ mutationFn: () => api.post("/sign-out"), onSuccess: signedOut });
	const unread = useUnreadCount().data ?? 0;
	const attention = useNeedsAttention();

	return (
		<div className="app">
			<a className="skip" href="#main">
				{messages.skipToContent}
			</a>
			<aside className="rail">
				<div className="rail-head">
					<Link className="brand" to="/">
						<img src={brandIcon} alt="" />
						<span className="brand-name">{me.hub.name}</span>
					</Link>
					<NotificationBell />
				</div>
				<div>
					<h2 id="nav-triage">{messages.nav.triage}</h2>
					<nav aria-labelledby="nav-triage">
						{navigation.map(({ to, label }) => (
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
								{to === "/settings" && attention ? <AttentionDot /> : null}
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
