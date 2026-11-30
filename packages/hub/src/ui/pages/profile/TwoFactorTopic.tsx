import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { flushSync } from "react-dom";
import type { Me } from "../../../shared/account.js";
import { api } from "../../api.js";
import { Done } from "../../Done.js";
import { FormAlert } from "../../FormAlert.js";
import { useFocusOnMount } from "../../focus-handoff.js";
import { messages } from "../../messages.js";
import { queryKeys } from "../../query-client.js";
import { Section } from "../../Section.js";
import { useMe, useSessionActions } from "../../session.js";
import { useSecuritySettings } from "../../settings-queries.js";
import { PasswordStep, RecoveryCodes, TwoFactorSetup } from "../../TwoFactorSetup.js";

const text = messages.twoFactor;

interface TwoFactorState {
	enabled: boolean;
	required: boolean;
	recoveryCodesLeft: number | null;
}

/**
 * Profile → Two-factor (spec §6.2, §9): off, what it is and its setup; on, the recovery codes left, a new set with the
 * password, and *Turn off* with the password, which an admin cannot while the hub requires it.
 */
export function TwoFactorTopic() {
	const client = useQueryClient();
	const { signedInAs } = useSessionActions();
	const [done, setDone] = useState<string | null>(null);
	// Turned on in this pane: the setup's last step held the focus, so the pane that follows takes it.
	const [turnedOn, setTurnedOn] = useState(false);
	const state = useQuery({
		queryKey: queryKeys.twoFactor,
		queryFn: () => api.get<TwoFactorState>("/me/two-factor"),
	});
	const changed = (me: Me) => {
		signedInAs(me);
		void client.invalidateQueries({ queryKey: queryKeys.twoFactor });
		void client.invalidateQueries({ queryKey: queryKeys.sessions });
	};

	if (state.isPending) return <p className="muted">{messages.loading}</p>;
	if (!state.data) return <FormAlert error={state.error} />;
	if (!state.data.enabled) {
		return (
			<>
				<Done message={done} />
				<p className="pane-intro">{text.offIntro}</p>
				<TwoFactorSetup
					onDone={(me) => {
						setTurnedOn(true);
						changed(me);
					}}
				/>
			</>
		);
	}
	return (
		<TurnedOn
			codesLeft={state.data.recoveryCodesLeft ?? 0}
			focusOnMount={turnedOn}
			onCodesSaved={() => client.invalidateQueries({ queryKey: queryKeys.twoFactor })}
			onTurnedOff={(me) => {
				changed(me);
				setDone(text.turnedOff);
			}}
		/>
	);
}

function TurnedOn({
	codesLeft,
	focusOnMount,
	onCodesSaved,
	onTurnedOff,
}: {
	codesLeft: number;
	focusOnMount: boolean;
	onCodesSaved: () => void;
	onTurnedOff: (me: Me) => void;
}) {
	const me = useMe();
	const isAdmin = me.user.role === "admin";
	const security = useSecuritySettings(isAdmin);
	const [codes, setCodes] = useState<string[] | null>(null);
	const codesLine = useFocusOnMount<HTMLParagraphElement>(focusOnMount);
	const regenerate = useMutation({
		mutationFn: (password: string) =>
			api.post<{ recoveryCodes: string[] }>("/me/two-factor/recovery-codes", { password }),
		onSuccess: (answer) => setCodes(answer.recoveryCodes),
	});
	const turnOff = useMutation({
		mutationFn: (password: string) => api.post<Me>("/me/two-factor/disable", { password }),
		onSuccess: onTurnedOff,
	});
	const required = isAdmin && security.data?.requireTwoFactorForAdmins === true;

	if (codes) {
		return (
			<RecoveryCodes
				codes={codes}
				onDone={() => {
					flushSync(() => setCodes(null));
					codesLine.current?.focus();
					onCodesSaved();
				}}
			/>
		);
	}
	return (
		<>
			<p className="pane-intro">{text.onIntro}</p>
			<p ref={codesLine} tabIndex={-1}>
				{text.codesLeft(codesLeft)}
			</p>
			<Section title={text.newCodes}>
				<PasswordStep
					hint={text.newCodesHint}
					submitLabel={text.newCodesSubmit}
					pendingLabel={text.making}
					pending={regenerate.isPending}
					error={regenerate.error}
					onSubmit={(password) => regenerate.mutate(password)}
				/>
			</Section>
			<Section title={text.turnOff}>
				{required ? (
					<p className="hint">{text.requiredNote}</p>
				) : (
					<PasswordStep
						hint={text.turnOffHint}
						submitLabel={text.turnOffSubmit}
						pendingLabel={text.turningOff}
						pending={turnOff.isPending}
						error={turnOff.error}
						danger
						onSubmit={(password) => turnOff.mutate(password)}
					/>
				)}
			</Section>
		</>
	);
}
