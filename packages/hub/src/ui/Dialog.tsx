import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { messages } from "./messages.js";

/**
 * Whether a `close` event is the dialog really closing (Escape, or a caller's `close()`). The browser fires it after
 * the fact, so it can find the dialog shown again (StrictMode runs the opening effect twice in development) or
 * already off the page (its owner unmounted it): neither may close what is on screen now.
 */
export function isUserClose(dialog: { open: boolean; isConnected: boolean }): boolean {
	return !dialog.open && dialog.isConnected;
}

/**
 * A modal dialog on the native `<dialog>`: the browser traps the focus, closes it with Escape and gives the focus back
 * to the control that opened it. Rendered only while `open`; `onClose` runs when it closes while still rendered.
 * `className` adds a class beside `dialog` (`bell-dialog`: full screen).
 */
export function Dialog({
	title,
	onClose,
	className,
	children,
}: {
	title: string;
	onClose: () => void;
	className?: string;
	children: ReactNode;
}) {
	const ref = useRef<HTMLDialogElement>(null);
	const id = useId();

	// A layout effect, so the cleanup closes the dialog before React removes it: the browser gives the focus back
	// only while the dialog is on the page.
	useLayoutEffect(() => {
		const dialog = ref.current;
		dialog?.showModal();
		return () => dialog?.close();
	}, []);

	return (
		<dialog
			ref={ref}
			className={className ? `dialog ${className}` : "dialog"}
			aria-labelledby={`${id}-title`}
			onClose={(event) => {
				if (isUserClose(event.currentTarget)) onClose();
			}}
		>
			<h2 id={`${id}-title`}>{title}</h2>
			{children}
		</dialog>
	);
}

/** The dialog's way out without acting, next to its main button. */
export function CancelButton({ onClick }: { onClick: () => void }) {
	return (
		<button type="button" className="btn" onClick={onClick}>
			{messages.dialog.cancel}
		</button>
	);
}
