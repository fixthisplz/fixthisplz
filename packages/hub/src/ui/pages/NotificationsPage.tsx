import { Link, useSearchParams } from "react-router";
import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { NotificationList } from "../NotificationList.js";
import { useHubNotifications, useMarkAllNotificationsRead, useUnreadNotifications } from "../notification-queries.js";
import { Screen } from "../Screen.js";

const text = messages.bell;

/** Spec §9: the bell's full page, every notification or the unread ones (`?unread=true`), Show more, Mark all as read. */
export function NotificationsPage() {
	const [search] = useSearchParams();
	const unread = search.get("unread") === "true";
	const list = useHubNotifications({ unread });
	const markAll = useMarkAllNotificationsRead();
	const count = useUnreadNotifications().data ?? 0;

	return (
		<Screen
			title={text.title}
			actions={
				<button
					type="button"
					className="btn"
					disabled={markAll.isPending || count === 0}
					onClick={() => markAll.mutate()}
				>
					{text.markAllRead}
				</button>
			}
		>
			<p className="pane-intro">{text.intro}</p>
			<nav className="view-switch notification-filter" aria-label={text.filterLabel}>
				<Link className="view-link" to="/notifications" aria-current={unread ? undefined : "page"}>
					{text.all}
				</Link>
				<Link className="view-link" to="/notifications?unread=true" aria-current={unread ? "page" : undefined}>
					{text.unread}
				</Link>
			</nav>
			<FormAlert error={list.error ?? markAll.error} />
			{list.isPending ? <p className="muted">{messages.loading}</p> : null}
			{list.data?.length === 0 ? <p className="muted">{unread ? text.emptyUnread : text.empty}</p> : null}
			{list.data ? <NotificationList items={list.data} /> : null}
			{list.hasNextPage ? (
				<p className="actions log-more">
					<button
						type="button"
						className="btn"
						disabled={list.isFetchingNextPage}
						onClick={() => void list.fetchNextPage()}
					>
						{list.isFetchingNextPage ? messages.loading : text.showMore}
					</button>
				</p>
			) : null}
		</Screen>
	);
}
