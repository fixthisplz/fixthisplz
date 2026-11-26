import { DeliveryValuesForm } from "../DeliveryValuesForm.js";
import { messages } from "../messages.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { DELIVERY_SECTIONS } from "../settings-form.js";

/** Spec §9: Settings → Webhooks (admin), the values every project's webhooks follow. */
export function WebhookSettingsPage() {
	const { title, intro } = messages.settings.webhooks;
	return (
		<AdminSettingsPane title={title} intro={intro}>
			<DeliveryValuesForm fields={DELIVERY_SECTIONS.webhooks} />
		</AdminSettingsPane>
	);
}
