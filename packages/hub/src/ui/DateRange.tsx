import { type ComponentProps, lazy, Suspense } from "react";
import type { DateField } from "./DateField.js";
import { messages } from "./messages.js";

/** A day range: the from and until days, `YYYY-MM-DD` or null. */
interface DayRange {
	from: string | null;
	to: string | null;
}

type FieldsProps = DayRange & { fromLabel: string; toLabel: string; onChange: (range: DayRange) => void };

/** In place of the fields when their chunk is gone (the hub was upgraded since the page opened): a reload brings it. */
const Stale = () => (
	<button type="button" className="btn" onClick={() => window.location.reload()}>
		{messages.dateRange.stale}
	</button>
);

// react-aria-components weighs more than the rest of the dashboard: only the screens with dates load it.
const Fields = lazy(() =>
	import("./DateField.js").then(
		({ DateField }) => ({
			default: ({ fromLabel, toLabel, from, to, onChange }: FieldsProps) => (
				<>
					<DateField
						label={fromLabel}
						hideLabel
						value={from}
						max={to}
						onChange={(day) => onChange({ from: day, to })}
					/>
					<Dash />
					<DateField label={toLabel} hideLabel value={to} min={from} onChange={(day) => onChange({ from, to: day })} />
				</>
			),
		}),
		() => ({ default: Stale }),
	),
);

const Single = lazy(() =>
	import("./DateField.js").then(
		({ DateField }) => ({ default: DateField }),
		() => ({ default: Stale }),
	),
);

/** Holds a field's place while it loads: the same group at the same size, nothing to focus. */
const Placeholder = () => (
	<span className="date-group" aria-hidden="true">
		<span className="date-button" />
	</span>
);

const Dash = () => (
	<span className="date-range-dash" aria-hidden="true">
		–
	</span>
);

/**
 * Two `DateField`s, from and until, kept together under one caption: each field is named in full for screen readers
 * (`fromLabel`, `toLabel`), so the caption is only seen. Each bounds the other. The fields load lazily; meanwhile
 * placeholders of the same size hold their place; if they cannot load, a button offers to reload the page.
 */
export function DateRange({
	label,
	fromLabel,
	toLabel,
	from,
	to,
	onChange,
}: DayRange & {
	label: string;
	fromLabel: string;
	toLabel: string;
	onChange: (range: DayRange) => void;
}) {
	return (
		<div className="date-range">
			<span className="filter-label" aria-hidden="true">
				{label}
			</span>
			<span className="date-range-fields">
				<Suspense
					fallback={
						<>
							<Placeholder />
							<Dash />
							<Placeholder />
						</>
					}
				>
					<Fields fromLabel={fromLabel} toLabel={toLabel} from={from} to={to} onChange={onChange} />
				</Suspense>
			</span>
		</div>
	);
}

/** One `DateField`, loaded lazily as the range's are, a placeholder of its size meanwhile. */
export function LazyDateField(props: ComponentProps<typeof DateField>) {
	return (
		<Suspense fallback={<Placeholder />}>
			<Single {...props} />
		</Suspense>
	);
}
