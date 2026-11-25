import { parseDate } from "@internationalized/date";
import { useRef } from "react";
import {
	Dialog as AriaDialog,
	Button,
	Calendar,
	CalendarCell,
	CalendarGrid,
	DateInput,
	DatePicker,
	DateSegment,
	Group,
	Heading,
	I18nProvider,
	Label,
	Popover,
} from "react-aria-components";
import { dateLocale } from "./format.js";
import { messages } from "./messages.js";

// The dashboard's words in the order of dates the browser's language uses.
const LOCALE = dateLocale(navigator.language);

const day = (value: string | null | undefined) => (value ? parseDate(value) : null);

/**
 * A day, `YYYY-MM-DD` or null, typed in segments (month, day, year in the user's order; arrows change a segment) or
 * chosen in a calendar popover (arrows move, Enter picks, Escape closes; the focus goes back to the button), with a
 * clear button when set, which hands the focus to the first segment as it goes. Built on react-aria-components, which nothing else imports: keyboard, screen readers and
 * the calendar's words come from it, the look from `styles.css`. `min` and `max` bound the days offered; `hideLabel`
 * keeps the label for screen readers only. Loaded lazily by `DateRange`, so react-aria stays out of the main chunk.
 */
export function DateField({
	label,
	hideLabel = false,
	value,
	min,
	max,
	onChange,
}: {
	label: string;
	hideLabel?: boolean;
	value: string | null;
	min?: string | null;
	max?: string | null;
	onChange: (value: string | null) => void;
}) {
	const input = useRef<HTMLDivElement>(null);
	return (
		<I18nProvider locale={LOCALE}>
			<DatePicker
				className="date-field"
				granularity="day"
				value={day(value)}
				minValue={day(min)}
				maxValue={day(max)}
				onChange={(date) => onChange(date ? date.toString() : null)}
			>
				<Label className={hideLabel ? "sr" : "filter-label"}>{label}</Label>
				<Group className="date-group">
					<DateInput ref={input} className="date-input">
						{(segment) => <DateSegment segment={segment} className="date-segment" />}
					</DateInput>
					{value ? (
						<button
							type="button"
							className="date-clear"
							aria-label={messages.dateField.clear(label)}
							// The group around presses its own way and cancels these keys: the button would never click.
							onKeyDown={(event) => {
								if (event.key === "Enter" || event.key === " ") event.stopPropagation();
							}}
							onClick={() => {
								onChange(null);
								// The button goes with the day: the focus would fall to the page.
								input.current?.querySelector<HTMLElement>('[role="spinbutton"]')?.focus();
							}}
						>
							<svg viewBox="0 0 12 12" aria-hidden="true">
								<path d="m3 3 6 6M9 3 3 9" />
							</svg>
						</button>
					) : null}
					<Button className="date-button">
						<svg viewBox="0 0 16 16" aria-hidden="true">
							<rect x="2" y="3" width="12" height="11" rx="2" />
							<path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" />
						</svg>
					</Button>
				</Group>
				<Popover className="date-popover" placement="bottom start">
					<AriaDialog className="date-dialog">
						<Calendar className="calendar">
							<header>
								<Button slot="previous" className="calendar-nav">
									<svg viewBox="0 0 12 12" aria-hidden="true">
										<path d="M7.5 2.5 4 6l3.5 3.5" />
									</svg>
								</Button>
								<Heading />
								<Button slot="next" className="calendar-nav">
									<svg viewBox="0 0 12 12" aria-hidden="true">
										<path d="M4.5 2.5 8 6l-3.5 3.5" />
									</svg>
								</Button>
							</header>
							<CalendarGrid>{(date) => <CalendarCell date={date} className="calendar-cell" />}</CalendarGrid>
						</Calendar>
					</AriaDialog>
				</Popover>
			</DatePicker>
		</I18nProvider>
	);
}
