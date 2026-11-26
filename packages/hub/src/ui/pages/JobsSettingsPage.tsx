import { DeliveryValuesForm } from "../DeliveryValuesForm.js";
import { messages } from "../messages.js";
import { Section } from "../Section.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { DELIVERY_SECTIONS } from "../settings-form.js";
import { JobsQueue } from "./settings/JobsQueue.js";

/** Spec §9, §10.5: Settings → Jobs (admin), the queue as it is, then the values it works with. */
export function JobsSettingsPage() {
	const { title, intro } = messages.settings.jobs;
	return (
		<AdminSettingsPane title={title} intro={intro}>
			<JobsQueue />
			<Section title={messages.deliverySettings.valuesTitle}>
				<DeliveryValuesForm fields={DELIVERY_SECTIONS.jobs} />
			</Section>
		</AdminSettingsPane>
	);
}
