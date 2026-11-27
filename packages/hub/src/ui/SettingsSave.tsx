import { Done } from "./Done.js";
import { messages } from "./messages.js";

const text = messages.deliverySettings;

/** The one Save of a settings section's form (spec §9), "Saving…" while it runs, then "Saved." announced. */
export function SettingsSave({ pending, saved }: { pending: boolean; saved: boolean }) {
	return (
		<div className="actions setting-save">
			<button className="btn primary" type="submit" disabled={pending}>
				{pending ? text.saving : text.save}
			</button>
			<Done message={saved ? text.saved : null} />
		</div>
	);
}
