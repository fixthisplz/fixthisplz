import type { Language } from "../../shared/languages.js";
import { plural } from "../../shared/plural.js";

/** Who turned a person's two-factor off: themselves, an admin, or the hub at start (`FIXTHISPLZ_RESET_TWO_FACTOR`). */
export type TwoFactorDisabledBy = "self" | "admin" | "system";

// Every text of the hub's e-mails and webhook messages, in English and in French (spec §10.1); the French object has
// the same `EmailMessages` shape, so the type checker asks for every text.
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
	apiKeyCreated: {
		subject: "A new API key was created",
		body: (name: string, hubName: string, keyName: string, prefix: string) =>
			`Hello ${name}, a new API key, “${keyName}” (${prefix}), was just created on your account on ${hubName}. It has your rights.`,
		warning: "If you did not create it, revoke it in your profile and change your password at once.",
		action: "See your API keys",
	},
	twoFactorDisabled: {
		subject: "Two-factor was turned off on your account",
		body: (name: string, hubName: string, by: TwoFactorDisabledBy) =>
			`Hello ${name}, two-factor authentication was just turned off on your account on ${hubName}${
				by === "self"
					? ""
					: by === "admin"
						? " by an admin"
						: " when the hub started, at the request of whoever runs it"
			}, and every session ended. Signing in now needs your password only.`,
		warning: "If you did not expect it, change your password and turn two-factor on again in your profile at once.",
		action: "Sign in",
	},
	/** How long an e-mailed link works: "30 minutes", "2 hours". */
	duration: (minutes: number) =>
		minutes % 60 === 0
			? `${minutes / 60} ${plural("en", minutes / 60, { one: "hour", other: "hours" })}`
			: `${minutes} ${plural("en", minutes, { one: "minute", other: "minutes" })}`,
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
			plural("en", count, {
				one: `${actor} assigned you a report of ${project}.`,
				other: `${actor} assigned you ${count} reports of ${project}.`,
			}),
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

const fr: EmailMessages = {
	openReport: "Ouvrir le signalement",
	formerMember: "Un ancien membre",
	page: (url) => `Page\u202f: ${url}`,
	signature: (hubName) => `Envoyé par ${hubName}`,
	teamFooter: "Vous recevez cet e-mail selon vos réglages de notification. Modifiez-les ici\u202f:",
	invitation: {
		subject: (inviter) =>
			inviter ? `${inviter} vous invite à rejoindre l’équipe` : "Vous êtes invité à rejoindre l’équipe",
		body: (inviter, hubName, role) =>
			`${inviter ? `${inviter} vous invite` : "Vous êtes invité"} à rejoindre ${hubName}, où votre équipe trie les bugs signalés sur ses sites, en tant ${role === "admin" ? "qu’admin" : "que membre"}.`,
		action: "Accepter l’invitation",
		expires: (date) => `Le lien fonctionne jusqu’au ${date}. Si vous n’attendiez pas cet e-mail, ignorez-le.`,
	},
	passwordChanged: {
		subject: "Votre mot de passe a été modifié",
		body: (name, hubName) =>
			`Bonjour ${name}, le mot de passe de votre compte sur ${hubName} vient d’être modifié, et toutes vos autres sessions ont été fermées.`,
		warning: "Si vous ne l’avez pas modifié, demandez tout de suite à un admin du hub de sécuriser votre compte.",
		action: "Se connecter",
	},
	apiKeyCreated: {
		subject: "Une nouvelle clé d’API a été créée",
		body: (name, hubName, keyName, prefix) =>
			`Bonjour ${name}, une nouvelle clé d’API, « ${keyName} » (${prefix}), vient d’être créée sur votre compte sur ${hubName}. Elle a vos droits.`,
		warning: "Si vous ne l’avez pas créée, révoquez-la dans votre profil et changez tout de suite votre mot de passe.",
		action: "Voir vos clés d’API",
	},
	twoFactorDisabled: {
		subject: "La double authentification a été désactivée sur votre compte",
		body: (name, hubName, by) =>
			`Bonjour ${name}, la double authentification vient d’être désactivée sur votre compte sur ${hubName}${
				by === "self"
					? ""
					: by === "admin"
						? " par un admin"
						: " au démarrage du hub, à la demande de la personne qui l’héberge"
			}, et toutes vos sessions ont été fermées. Pour vous connecter, votre mot de passe suffit désormais.`,
		warning:
			"Si vous ne vous y attendiez pas, changez tout de suite votre mot de passe et réactivez la double authentification dans votre profil.",
		action: "Se connecter",
	},
	duration: (minutes) =>
		minutes % 60 === 0
			? `${minutes / 60} ${plural("fr", minutes / 60, { one: "heure", other: "heures" })}`
			: `${minutes} ${plural("fr", minutes, { one: "minute", other: "minutes" })}`,
	passwordReset: {
		subject: "Réinitialisez votre mot de passe",
		body: (name, hubName) =>
			`Bonjour ${name}, quelqu’un a demandé à réinitialiser le mot de passe de votre compte sur ${hubName}. Choisissez-en un nouveau ici\u202f:`,
		action: "Choisir un nouveau mot de passe",
		expires: (duration) =>
			`Le lien fonctionne une fois, pendant ${duration}, sauf si un admin change la durée des liens du hub. Si vous ne l’avez pas demandé, ignorez cet e-mail\u202f: votre mot de passe reste le même.`,
	},
	signInLink: {
		subject: "Votre lien de connexion",
		body: (name, hubName) => `Bonjour ${name}, voici le lien demandé pour vous connecter à ${hubName}\u202f:`,
		action: "Se connecter",
		expires: (duration) =>
			`Le lien fonctionne une fois, pendant ${duration}, sauf si un admin change la durée des liens du hub. Si vous ne l’avez pas demandé, ignorez cet e-mail\u202f: personne ne peut se connecter sans lui.`,
	},
	test: {
		subject: "E-mail de test",
		body: (hubName) => `Cet e-mail de test montre que ${hubName} peut envoyer des e-mails.`,
		action: "Ouvrir le hub",
	},
	newReport: {
		subject: (number, project) => `Nouveau signalement #${number} · ${project}`,
		body: (number, project) => `Un visiteur a signalé un problème sur ${project}\u202f: signalement #${number}.`,
	},
	assigned: {
		subject: (actor, numbers, project) =>
			numbers.length === 1
				? `${actor} vous a attribué le signalement #${numbers[0]} · ${project}`
				: `${actor} vous a attribué ${numbers.length} signalements · ${project}`,
		body: (actor, count, project) =>
			plural("fr", count, {
				one: `${actor} vous a attribué un signalement de ${project}.`,
				other: `${actor} vous a attribué ${count} signalements de ${project}.`,
			}),
		report: (number) => `Signalement #${number}`,
	},
	statusChanged: {
		subject: (actor, numbers, status, project) =>
			numbers.length === 1
				? `${actor} a passé le signalement #${numbers[0]} en ${status} · ${project}`
				: `${actor} a passé ${numbers.length} de vos signalements en ${status} · ${project}`,
		body: (actor, numbers, status, project) =>
			numbers.length === 1
				? `${actor} a passé le signalement #${numbers[0]}, qui vous est attribué, en ${status} sur ${project}.`
				: `${actor} a passé ${numbers.length} signalements qui vous sont attribués en ${status} sur ${project}.`,
	},
	statuses: {
		new: "Non vu",
		seen: "Vu",
		confirmed: "Confirmé",
		in_progress: "En cours",
		fixed: "Corrigé",
		wont_fix: "Ne sera pas corrigé",
		duplicate: "Doublon",
	},
	priorities: { low: "Basse", normal: "Normale", high: "Haute", critical: "Critique" },
	webhook: {
		report: (number) => `Signalement #${number}`,
		created: (title) => `Nouveau signalement\u202f: ${title}`,
		statusChanged: (title) => `Statut modifié\u202f: ${title}`,
		assigned: (title) => `Signalement attribué\u202f: ${title}`,
		test: (hubName) => `Message de test de ${hubName}. Le webhook fonctionne.`,
		bulkStatus: (count, status) => `${count} signalements\u202f: statut → ${status}`,
		bulkAssigned: (count, name) => `${count} signalements attribués à ${name}`,
		change: (field, from, to) => `${field}\u202f: ${from} → ${to}`,
		project: "Projet",
		description: "Description",
		page: "Page",
		status: "Statut",
		priority: "Priorité",
		assignee: "Attribué à",
		unassigned: "Non attribué",
		changed: "Modification",
		by: "Par",
		openReport: "Ouvrir le signalement",
		openList: "Ouvrir la liste",
	},
	mentioned: {
		subject: (actor, number, project) => `${actor} vous a mentionné sur le signalement #${number} · ${project}`,
		body: (actor, number, project) =>
			`${actor} vous a mentionné dans une note du signalement #${number} de ${project}.`,
	},
};

const byLanguage: Record<Language, EmailMessages> = { en, fr };

/** The texts of the e-mails and webhook messages in a language. */
export function emailMessages(language: Language): EmailMessages {
	return byLanguage[language];
}
