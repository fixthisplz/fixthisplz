import { DEFAULT_APPEARANCE } from "@fixthisplz/schema";
import { useId } from "react";
import { bestTextColor } from "../../../shared/contrast.js";
import type { WidgetDisplay } from "../../../shared/widget-display.js";
import { messages } from "../../messages.js";
import { WidgetIcon } from "../../WidgetIcon.js";
import { WIDGET_PALETTES } from "../../widget-palettes.js";

const text = messages.projects;

type Appearance = WidgetDisplay["appearance"];
type Palette = keyof typeof WIDGET_PALETTES;

/**
 * The widget as the settings draw it, with React only (no markup or image from elsewhere, so the CSP stays): the
 * button at its place, size and colour on a small page, and the report dialog in the light and dark palettes, the one
 * the theme leaves out dimmed. Decorative: the values are the fields'.
 */
export function WidgetPreview({ appearance, title }: { appearance: Appearance; title: string }) {
	const { position, buttonSize, buttonColor, icon, theme } = appearance;
	const id = useId();
	return (
		<figure className="widget-preview" aria-labelledby={id}>
			<figcaption>
				<span id={id} className="setting-name">
					{text.preview}
				</span>
				<span className="hint">{text.previewHint}</span>
			</figcaption>
			<div className="preview-stage" aria-hidden="true">
				<div className="preview-page">
					<span className="preview-line" />
					<span className="preview-line" />
					<span className="preview-line short" />
					<span
						className="preview-button"
						data-position={position}
						style={{
							width: buttonSize,
							height: buttonSize,
							background: buttonColor,
							color: bestTextColor(buttonColor),
						}}
					>
						<WidgetIcon name={icon} />
					</span>
				</div>
				<div className="preview-dialogs">
					{(["light", "dark"] as const).map((palette) => (
						<PreviewDialog
							key={palette}
							palette={palette}
							appearance={appearance}
							title={title}
							unused={theme !== "auto" && theme !== palette}
						/>
					))}
				</div>
			</div>
		</figure>
	);
}

function PreviewDialog({
	palette,
	appearance,
	title,
	unused,
}: {
	palette: Palette;
	appearance: Appearance;
	title: string;
	unused: boolean;
}) {
	const colors = WIDGET_PALETTES[palette];
	// The default accent is not sent to the widget, so each palette keeps its own; any other applies to both.
	const custom = appearance.accentColor !== DEFAULT_APPEARANCE.accentColor;
	const accent = custom ? appearance.accentColor : colors.accent;
	const onAccent = custom ? bestTextColor(accent) : colors["accent-fg"];
	return (
		<div className="preview-dialog-box" data-palette={palette} data-unused={unused || undefined}>
			<span className="hint">
				{palette === "light" ? text.previewLight : text.previewDark}
				{unused ? ` · ${text.previewUnused}` : null}
			</span>
			<div
				className="preview-dialog"
				style={{
					background: colors.bg,
					color: colors.fg,
					borderColor: colors.border,
					borderRadius: appearance.radius,
				}}
			>
				<strong>{title}</strong>
				<span className="preview-field" style={{ borderColor: colors.border, color: colors.muted }}>
					{text.previewDescription}
				</span>
				<span className="preview-link" style={{ color: accent }}>
					{text.previewAnnotate}
				</span>
				<span className="preview-actions">
					<span className="preview-btn" style={{ borderColor: colors.border }}>
						{text.previewCancel}
					</span>
					<span className="preview-btn primary" style={{ background: accent, borderColor: accent, color: onAccent }}>
						{text.previewSend}
					</span>
				</span>
			</div>
		</div>
	);
}
