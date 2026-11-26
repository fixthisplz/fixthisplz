// Every text of the hub's e-mails and webhook messages. English for now; French comes as a second object of the same `EmailMessages`
// shape with step 7, as for the dashboard's `messages` (spec §10.1).
const en = {
	openReport: "Open the report",
	/** The author of a change whose account is gone. */
	formerMember: "A former member",
	page: (url: string) => `Page: ${url}`,
	signature: (hubName: string) => `Sent by ${hubName}`,
	teamFooter: "You get this e-mail because of your notification settings. Change them here:",
	invitation: {
		// The subject already starts with the hub's name (`compose()`).
		subject: (inviter: string | null) =>
			inviter ? `${inviter} invited you to join the team` : "You are invited to join the team",
		body: (inviter: string | null, hubName: string, role: "admin" | "member") =>
			`${inviter ? `${inviter} invited you` : "You are invited"} to join ${hubName}, where your team triages the bugs people report on its sites, as ${role === "admin" ? "an admin" : "a member"}.`,
		action: "Accept the invitation",
		expires: (date: string) => `The link works until ${date}. If you did not expect this e-mail, ignore it.`,
	},
	passwordChanged: {
		subject: "Your password was changed",
		body: (name: string, hubName: string) =>
			`Hello ${name}, the password of your account on ${hubName} was just changed, and every other session ended.`,
		warning: "If you did not change it, ask an admin of the hub to secure your account at once.",
		action: "Sign in",
	},
	/** How long an e-mailed link works: "30 minutes", "2 hours". */
	duration: (minutes: number) =>
		minutes % 60 === 0
			? `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`
			: `${minutes} ${minutes === 1 ? "minute" : "minutes"}`,
	passwordReset: {
		subject: "Reset your password",
		body: (name: string, hubName: string) =>
			`Hello ${name}, someone asked to reset the password of your account on ${hubName}. Choose a new one here:`,
		action: "Choose a new password",
		expires: (duration: string) =>
			`The link works once, for ${duration} unless an admin changes the hub's link lifetime. If you did not ask for it, ignore this e-mail: your password stays as it is.`,
	},
	signInLink: {
		subject: "Your sign-in link",
		body: (name: string, hubName: string) => `Hello ${name}, here is the link you asked for to sign in to ${hubName}:`,
		action: "Sign in",
		expires: (duration: string) =>
			`The link works once, for ${duration} unless an admin changes the hub's link lifetime. If you did not ask for it, ignore this e-mail: nobody can sign in without it.`,
	},
	test: {
		subject: "Test e-mail",
		body: (hubName: string) => `This test e-mail shows that ${hubName} can send e-mails.`,
		action: "Open the hub",
	},
	newReport: {
		subject: (number: number, project: string) => `New report #${number} · ${project}`,
		body: (number: number, project: string) => `A visitor reported a problem on ${project}: report #${number}.`,
	},
	assigned: {
		subject: (actor: string, numbers: number[], project: string) =>
			numbers.length === 1
				? `${actor} assigned you report #${numbers[0]} · ${project}`
				: `${actor} assigned you ${numbers.length} reports · ${project}`,
		body: (actor: string, count: number, project: string) =>
			count === 1
				? `${actor} assigned you a report of ${project}.`
				: `${actor} assigned you ${count} reports of ${project}.`,
		report: (number: number) => `Report #${number}`,
	},
	statusChanged: {
		subject: (actor: string, numbers: number[], status: string, project: string) =>
			numbers.length === 1
				? `${actor} moved report #${numbers[0]} to ${status} · ${project}`
				: `${actor} moved ${numbers.length} of your reports to ${status} · ${project}`,
		body: (actor: string, numbers: number[], status: string, project: string) =>
			numbers.length === 1
				? `${actor} moved report #${numbers[0]}, assigned to you, to ${status} on ${project}.`
				: `${actor} moved ${numbers.length} reports assigned to you to ${status} on ${project}.`,
	},
	/** The dashboard's names of the default statuses and priorities, for a label left to the dashboard (null). */
	statuses: {
		new: "New",
		seen: "Seen",
		confirmed: "Confirmed",
		in_progress: "In progress",
		fixed: "Fixed",
		wont_fix: "Won't fix",
		duplicate: "Duplicate",
	} as Record<string, string>,
	priorities: { low: "Low", normal: "Normal", high: "High", critical: "Critical" } as Record<string, string>,
	/** The chat messages of the Slack, Discord and Teams webhooks (ported from the plugin's `Webhook_Payload`). */
	webhook: {
		report: (number: number) => `Report #${number}`,
		created: (title: string) => `New report: ${title}`,
		statusChanged: (title: string) => `Status changed: ${title}`,
		assigned: (title: string) => `Report assigned: ${title}`,
		test: (hubName: string) => `Test message from ${hubName}. The webhook works.`,
		bulkStatus: (count: number, status: string) => `${count} reports: status → ${status}`,
		bulkAssigned: (count: number, name: string) => `${count} reports assigned to ${name}`,
		change: (field: string, from: string, to: string) => `${field}: ${from} → ${to}`,
		project: "Project",
		description: "Description",
		page: "Page",
		status: "Status",
		priority: "Priority",
		assignee: "Assigned to",
		unassigned: "Unassigned",
		changed: "Change",
		by: "By",
		openReport: "Open the report",
		openList: "Open the list",
	},
	mentioned: {
		subject: (actor: string, number: number, project: string) =>
			`${actor} mentioned you on report #${number} · ${project}`,
		body: (actor: string, number: number, project: string) =>
			`${actor} mentioned you in a note on report #${number} of ${project}.`,
	},
};

export type EmailMessages = typeof en;

/** The texts of the e-mails and webhook messages. */
export const emailMessages: EmailMessages = en;
