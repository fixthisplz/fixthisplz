import { type ProjectColor, projectColors } from "../shared/project-colors.js";
import { messages } from "./messages.js";

/** A project's colour dot; decorative, since the name always goes with it. */
export function ProjectDot({ color }: { color: ProjectColor }) {
	return <span className={`dot dot-${color}`} aria-hidden="true" />;
}

/** The palette as a group of radio buttons named `color`, each with its dot and its name. */
export function ColorField({ defaultValue }: { defaultValue: ProjectColor }) {
	return (
		<fieldset className="colors">
			<legend>{messages.colors.label}</legend>
			{projectColors.map((color) => (
				<label key={color}>
					<input type="radio" name="color" value={color} defaultChecked={color === defaultValue} />
					<ProjectDot color={color} />
					{messages.colors.names[color]}
				</label>
			))}
		</fieldset>
	);
}
