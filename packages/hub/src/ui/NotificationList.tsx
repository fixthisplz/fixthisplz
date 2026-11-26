import { Link } from "react-router";
import type { HubNotification, HubNotificationKind } from "../shared/hub-notifications.js";
import { formatAge } from "./format.js";
import { notificationHref, notificationText } from "./hub-notifications.js";
import { messages } from "./messages.js";
import { useMarkNotificationRead } from "./notification-queries.js";
import { useMe } from "./session.js";

const text = messages.bell;

// One small line icon per kind, drawn in the text's colour.
const ICON_PATHS: Record<HubNotificationKind, string> = {
	assigned: "M8 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm-5 6c0-2.8 2.2-4.5 5-4.5s5 1.7 5 4.5",
	mentioned: "M10.5 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm0 0v1a2 2 0 0 0 4 0V8a6.5 6.5 0 1 0-2.6 5.2",
	new_report: "M3 14V2.5h8.5l-1.5 3 1.5 3H3",
	status_changed: "M2 8h10m-3.5-3.5L12 8l-3.5 3.5",
};

/** A notification kind's icon, beside its text. */
function NotificationIcon({ kind }: { kind: HubNotificationKind }) {
	return (
		<span className="notification-icon" data-kind={kind}>
			<svg
				viewBox="0 0 16 16"
				width="16"
				height="16"
				fill="none"
				stroke="currentColor"
				strokeWidth="1.5"
				aria-hidden="true"
			>
				<path d={ICON_PATHS[kind]} strokeLinecap="round" strokeLinejoin="round" />
			</svg>
		</span>
	);
}

/**
 * The bell's rows, newest first (spec §10.2): icon, text, age and an unread dot; each a link to its report (the list
 * for a bulk change) that marks it read, then calls `onOpened` (the panel closes).
 */
export function NotificationList({ items, onOpened }: { items: HubNotification[]; onOpened?: () => void }) {
	const me = useMe();
	const markRead = useMarkNotificationRead();
	return (
		<ul className="notification-list">
			{items.map((item) => (
				<li key={item.id}>
					<Link
						className="notification-row"
						data-unread={item.readAt === null ? "" : undefined}
						to={notificationHref(item, me.user.id)}
						onClick={() => {
							if (item.readAt === null) markRead.mutate(item.id);
							onOpened?.();
						}}
					>
						<NotificationIcon kind={item.kind} />
						<span className="notification-text">{notificationText(item)}</span>
						<span className="notification-age">{formatAge(item.createdAt)}</span>
						{item.readAt === null ? (
							<span className="unread-dot">
								<span className="sr">{text.unreadDot}</span>
							</span>
						) : null}
					</Link>
				</li>
			))}
		</ul>
	);
}
