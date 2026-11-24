import type { AccessArea, AccessLevel, Rights } from "../shared/access.js";
import { messages } from "./messages.js";

// The areas and levels in the order of the messages, without importing `shared/access.ts`, whose module bundles Zod.
const areas = Object.keys(messages.access.areas) as AccessArea[];
const levels = Object.keys(messages.access.choices) as AccessLevel[];

/**
 * A member’s rights in the three areas (spec §6.3), each a radio group None / Read / Read and write, titled `legend`.
 * `name` keeps the radio groups of several grids apart in one form.
 */
export function RightsMatrix({
	legend,
	name,
	rights,
	onChange,
}: {
	legend: string;
	name: string;
	rights: Rights;
	onChange: (rights: Rights) => void;
}) {
	const { access } = messages;
	return (
		<fieldset className="rights">
			<legend>{legend}</legend>
			{areas.map((area) => (
				<fieldset key={area} className="rights-area">
					<legend>{access.areas[area]}</legend>
					{levels.map((level) => (
						<label key={level}>
							<input
								type="radio"
								name={`${name}-${area}`}
								value={level}
								checked={rights[area] === level}
								onChange={() => onChange({ ...rights, [area]: level })}
							/>
							{access.choices[level]}
						</label>
					))}
				</fieldset>
			))}
		</fieldset>
	);
}
