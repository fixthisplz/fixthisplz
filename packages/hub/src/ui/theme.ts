import { useState, useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/** localStorage key of the theme the user chose; absent means "follow the system". */
export const THEME_STORAGE_KEY = "fixthisplz-theme";

const systemDark = () => matchMedia("(prefers-color-scheme: dark)");

/** A stored value as a theme, or `null` (no choice) for anything else. */
export function parseTheme(value: string | null): Theme | null {
	return value === "light" || value === "dark" ? value : null;
}

/** The theme shown: the user's choice, else the system's. */
export function effectiveTheme(chosen: Theme | null, isSystemDark: boolean): Theme {
	return chosen ?? (isSystemDark ? "dark" : "light");
}

/** The stored choice; storage can be blocked (private windows), which counts as no choice. */
export function storedTheme(): Theme | null {
	try {
		return parseTheme(localStorage.getItem(THEME_STORAGE_KEY));
	} catch {
		return null;
	}
}

/** Sets `data-theme` on `<html>`, which overrides `prefers-color-scheme` in styles.css. */
export function applyTheme(theme: Theme | null): void {
	if (theme) document.documentElement.dataset.theme = theme;
	else delete document.documentElement.dataset.theme;
}

/** The theme shown and a switch to the other one, remembered in this browser. */
export function useTheme(): { theme: Theme; toggle: () => void } {
	const [chosen, setChosen] = useState(storedTheme);
	const isSystemDark = useSyncExternalStore(
		(onChange) => {
			const query = systemDark();
			query.addEventListener("change", onChange);
			return () => query.removeEventListener("change", onChange);
		},
		() => systemDark().matches,
	);
	const theme = effectiveTheme(chosen, isSystemDark);

	function toggle(): void {
		const next: Theme = theme === "dark" ? "light" : "dark";
		applyTheme(next);
		try {
			localStorage.setItem(THEME_STORAGE_KEY, next);
		} catch {
			// Storage blocked: the switch still works for this page.
		}
		setChosen(next);
	}

	return { theme, toggle };
}
