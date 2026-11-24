/** One structured log line: a level, a fixed message, and fields that never hold passwords, keys, tokens or addresses (spec §11). */
export interface LogEntry {
	level: "info" | "warn" | "error";
	message: string;
	[field: string]: unknown;
}

/** Where the hub writes its log; tests pass a function that collects the entries. */
export type Log = (entry: LogEntry) => void;

/** Writes each entry as one JSON line on the standard output, with its time. */
export const logToStdout: Log = (entry) => {
	console.log(JSON.stringify({ time: new Date().toISOString(), ...entry }));
};
