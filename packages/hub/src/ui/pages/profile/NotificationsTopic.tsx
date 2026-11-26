import { type NotificationChannel, type NotificationPrefs, notificationEvents } from "../../../shared/notifications.js";
import { Checkbox } from "../../Checkbox.js";
import { ProjectDot } from "../../ColorField.js";
import { FormAlert } from "../../FormAlert.js";
import { messages } from "../../messages.js";
import { useChangeNotificationPrefs, useNotificationPrefs } from "../../notification-prefs.js";
import { Section } from "../../Section.js";
import { Select } from "../../Select.js";

const text = messages.profile.notifications;
const channels: NotificationChannel[] = ["hub", "email"];

// A project's "new reports" on one channel: its own choice, or none to follow the hub-wide one.
const projectOptions = [
	{ value: "", label: text.follow },
	{ value: "on", label: text.on },
	{ value: "off", label: text.off },
];
const toValue = (choice: boolean | null) => (choice === null ? "" : choice ? "on" : "off");
const fromValue = (value: string) => (value === "" ? null : value === "on");

/**
 * Profile → Notifications (spec §9): a table of the events, each in the hub (the bell) and by e-mail, saved as soon as
 * one changes; "new reports" per project on both channels, for the projects whose reports the person reads. Without
 * a mail server the e-mail column is disabled, with a note; the hub column works without it.
 */
export function NotificationsTopic() {
	const prefs = useNotificationPrefs();
	const change = useChangeNotificationPrefs();
	const save = (next: NotificationPrefs) => change.mutate(next);

	return (
		<>
			<p className="pane-intro">{text.intro}</p>
			{prefs.isPending ? <p className="muted">{messages.loading}</p> : null}
			<FormAlert error={prefs.error ?? change.error} />
			{prefs.data ? <Choices prefs={prefs.data} onChange={save} /> : null}
		</>
	);
}

function Choices({ prefs, onChange }: { prefs: NotificationPrefs; onChange: (prefs: NotificationPrefs) => void }) {
	const off = (channel: NotificationChannel) => channel === "email" && !prefs.emailEnabled;
	return (
		<>
			{prefs.emailEnabled ? null : <p className="warning">{text.emailOff}</p>}
			<div className="table-wrap">
				<table className="notification-prefs">
					<caption className="sr">{text.tableLabel}</caption>
					<thead>
						<tr>
							<th scope="col">{text.event}</th>
							{channels.map((channel) => (
								<th key={channel} scope="col">
									{text[channel]}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{notificationEvents.map((event) => (
							<tr key={event}>
								<th scope="row">
									<span className="setting-name">{text.events[event]}</span>
									<span className="hint">{text.hints[event]}</span>
								</th>
								{channels.map((channel) => (
									<td key={channel}>
										<Checkbox
											label={text[channel]}
											name={text.choiceLabel(text.events[event], text[channel])}
											checked={prefs.choices[event][channel]}
											disabled={off(channel)}
											onChange={(checked) =>
												onChange({
													...prefs,
													choices: { ...prefs.choices, [event]: { ...prefs.choices[event], [channel]: checked } },
												})
											}
										/>
									</td>
								))}
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<Section title={text.projectsTitle}>
				<p className="hint">{text.projectsHint}</p>
				{prefs.projects.length === 0 ? (
					<p className="muted">{text.noProjects}</p>
				) : (
					<div className="table-wrap">
						<table className="notification-prefs per-project">
							<thead>
								<tr>
									<th scope="col">{text.project}</th>
									{channels.map((channel) => (
										<th key={channel} scope="col">
											{text[channel]}
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{prefs.projects.map((project) => (
									<tr key={project.projectId}>
										<th scope="row">
											<span className="notification-project">
												<ProjectDot color={project.color} />
												{project.name}
											</span>
										</th>
										{channels.map((channel) => (
											<td key={channel}>
												<Select
													label={text.projectLabel(project.name, text[channel])}
													hideLabel
													value={toValue(project[channel])}
													options={projectOptions}
													disabled={off(channel)}
													onChange={(value) =>
														onChange({
															...prefs,
															projects: prefs.projects.map((entry) =>
																entry.projectId === project.projectId
																	? { ...entry, [channel]: fromValue(value) }
																	: entry,
															),
														})
													}
												/>
											</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
				)}
			</Section>
		</>
	);
}
