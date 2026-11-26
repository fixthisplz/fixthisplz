import { FormAlert } from "../FormAlert.js";
import { messages } from "../messages.js";
import { AdminSettingsPane } from "../SettingsScreen.js";
import { useDeliverySettings, useEmailStatus } from "../settings-queries.js";
import { EmailSettingsForm } from "./settings/EmailSettingsForm.js";

/** Spec §9, §10.1: Settings → E-mail (admin), the mail server and the values e-mails follow, in one form. */
export function EmailSettingsPage() {
	const { title, intro } = messages.settings.email;
	return (
		<AdminSettingsPane title={title} intro={intro}>
			<EmailSettings />
		</AdminSettingsPane>
	);
}

function EmailSettings() {
	const status = useEmailStatus();
	const values = useDeliverySettings();
	if (status.isPending || values.isPending) return <p className="muted">{messages.loading}</p>;
	if (!status.data || !values.data) return <FormAlert error={status.error ?? values.error} />;
	return <EmailSettingsForm status={status.data} values={values.data} />;
}
