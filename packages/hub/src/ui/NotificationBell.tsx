import { type KeyboardEvent, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { Dialog } from "./Dialog.js";
import { FormAlert } from "./FormAlert.js";
import { unreadBadge } from "./inbox.js";
import { messages } from "./messages.js";
import { NotificationList } from "./NotificationList.js";
import { useHubNotifications, useMarkAllNotificationsRead, useUnreadNotifications } from "./notification-queries.js";

const text = messages.bell;

/** How many notifications the panel shows; "See all" opens the full page. */
const PANEL_SIZE = 10;

// Phones get the panel as a full-screen dialog (styles.css, `.dialog.bell-dialog`).
const PHONE = "(max-width: 640px)";
const subscribe = (onChange: () => void) => {
	const query = matchMedia(PHONE);
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
};
const isPhone = () => matchMedia(PHONE).matches;

/**
 * The bell at the top of the rail (spec §9, §10.2): the unread count, polled; a click opens a small panel of the
 * newest notifications (a full-screen dialog on phones) with Mark all as read and See all. Escape or a press outside
 * closes it, the focus back on the bell; opening a row closes it too.
 */
export function NotificationBell() {
	const id = useId();
	const [open, setOpen] = useState(false);
	const wrapper = useRef<HTMLDivElement>(null);
	const button = useRef<HTMLButtonElement>(null);
	const panel = useRef<HTMLDivElement>(null);
	const phone = useSyncExternalStore(subscribe, isPhone);
	const count = useUnreadNotifications().data ?? 0;

	useEffect(() => {
		if (!open || phone) return;
		panel.current?.focus();
		const outside = (event: PointerEvent) => {
			if (!wrapper.current?.contains(event.target as Node)) setOpen(false);
		};
		document.addEventListener("pointerdown", outside);
		return () => document.removeEventListener("pointerdown", outside);
	}, [open, phone]);

	function closeToBell(): void {
		setOpen(false);
		button.current?.focus();
	}

	function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
		if (event.key !== "Escape" || event.defaultPrevented) return;
		event.preventDefault();
		closeToBell();
	}

	const body = <BellPanel onClose={closeToBell} onOpened={() => setOpen(false)} />;

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: Escape from any control inside closes the panel.
		<div className="bell" ref={wrapper} onKeyDown={onKeyDown}>
			<button
				ref={button}
				type="button"
				className="bell-button"
				aria-label={text.label(count)}
				aria-expanded={open}
				aria-controls={open && !phone ? `${id}-panel` : undefined}
				onClick={() => setOpen(!open)}
			>
				<svg
					viewBox="0 0 16 16"
					width="18"
					height="18"
					fill="none"
					stroke="currentColor"
					strokeWidth="1.5"
					aria-hidden="true"
				>
					<path
						d="M4 6.5a4 4 0 0 1 8 0c0 3 1.5 4.5 1.5 4.5h-11S4 9.5 4 6.5Zm2.5 6.5a1.5 1.5 0 0 0 3 0"
						strokeLinecap="round"
						strokeLinejoin="round"
					/>
				</svg>
				{count > 0 ? (
					<span className="bell-count" aria-hidden="true">
						{unreadBadge(count)}
					</span>
				) : null}
			</button>
			{open && phone ? (
				<Dialog title={text.title} onClose={() => setOpen(false)} className="bell-dialog">
					{body}
				</Dialog>
			) : null}
			{open && !phone ? (
				<div
					ref={panel}
					id={`${id}-panel`}
					className="bell-panel"
					role="dialog"
					aria-labelledby={`${id}-title`}
					tabIndex={-1}
				>
					<h2 id={`${id}-title`}>{text.title}</h2>
					{body}
				</div>
			) : null}
		</div>
	);
}

/** The panel's content: its actions, then the newest notifications. */
function BellPanel({ onClose, onOpened }: { onClose: () => void; onOpened: () => void }) {
	const list = useHubNotifications({ unread: false });
	const markAll = useMarkAllNotificationsRead();
	const unread = useUnreadNotifications().data ?? 0;
	const items = list.data?.slice(0, PANEL_SIZE) ?? [];

	return (
		<>
			<div className="bell-actions">
				<button
					type="button"
					className="btn"
					disabled={markAll.isPending || unread === 0}
					onClick={() => markAll.mutate()}
				>
					{text.markAllRead}
				</button>
				<Link className="btn" to="/notifications" onClick={onOpened}>
					{text.seeAll}
				</Link>
				<button type="button" className="btn icon bell-close" aria-label={text.close} onClick={onClose}>
					<span aria-hidden="true">✕</span>
				</button>
			</div>
			<FormAlert error={list.error ?? markAll.error} />
			{list.isPending ? <p className="muted">{messages.loading}</p> : null}
			{list.data?.length === 0 ? <p className="muted">{text.empty}</p> : null}
			<NotificationList items={items} onOpened={onOpened} />
		</>
	);
}
