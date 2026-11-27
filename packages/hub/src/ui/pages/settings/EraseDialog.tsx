import { useId, useState } from "react";
import { type ErasureMode, erasureModes } from "../../../shared/privacy.js";
import { CancelButton, Dialog } from "../../Dialog.js";
import { FormAlert } from "../../FormAlert.js";
import { messages } from "../../messages.js";
import { useReporterErase } from "../../privacy-queries.js";

const text = messages.privacySettings;

/**
 * Erase… (spec §11.3): Delete (the default) or Anonymise, what each removes, and the number of reports typed to
 * confirm. `onErased` gets how many the hub erased.
 */
export function EraseDialog({
	email,
	reportIds,
	onClose,
	onErased,
}: {
	email: string;
	reportIds: number[];
	onClose: () => void;
	onErased: (count: number) => void;
}) {
	const id = useId();
	const erase = useReporterErase();
	const [mode, setMode] = useState<ErasureMode>("delete");
	const [typed, setTyped] = useState("");
	const count = reportIds.length;

	return (
		<Dialog title={text.eraseTitle(count)} onClose={onClose}>
			<fieldset className="choices">
				<legend>{text.mode}</legend>
				{erasureModes.map((choice) => (
					<label key={choice}>
						<input
							type="radio"
							name={`${id}-mode`}
							value={choice}
							checked={mode === choice}
							onChange={() => setMode(choice)}
						/>
						<span>
							{text.modes[choice].label}
							<span className="hint">{text.modes[choice].hint}</span>
						</span>
					</label>
				))}
			</fieldset>
			<p className="warning">{text.eraseWarning}</p>
			<label>
				{text.confirm(count)}
				<input
					inputMode="numeric"
					autoComplete="off"
					value={typed}
					onChange={(event) => setTyped(event.currentTarget.value)}
				/>
			</label>
			<FormAlert error={erase.error} />
			<div className="actions">
				<button
					type="button"
					className="btn danger"
					disabled={typed.trim() !== String(count) || erase.isPending}
					onClick={() => erase.mutate({ email, reportIds, mode }, { onSuccess: ({ erased }) => onErased(erased) })}
				>
					{erase.isPending ? text.erasing : text.eraseSubmit(count)}
				</button>
				<CancelButton onClick={onClose} />
			</div>
		</Dialog>
	);
}
