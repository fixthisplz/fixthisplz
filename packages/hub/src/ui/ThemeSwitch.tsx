import { messages } from "./messages.js";
import { useTheme } from "./theme.js";

/** Switches between the light and dark themes; shows the theme it switches to, as in the mockup. */
export function ThemeSwitch() {
	const { theme, toggle } = useTheme();
	const toDark = theme === "light";
	return (
		<button
			type="button"
			className="theme"
			aria-label={toDark ? messages.theme.toDark : messages.theme.toLight}
			onClick={toggle}
		>
			{toDark ? messages.theme.dark : messages.theme.light}
		</button>
	);
}
