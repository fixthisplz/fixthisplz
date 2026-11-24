/* Real screen capture on desktop (spec 5.2): the image is the pixels on screen.
 * The visitor chooses what to share in the browser's own prompt (this tab is suggested first where supported) and
 * sees the preview before sending: any surface is accepted (tab, window, screen) and nothing is masked by default.
 * When the site enables masking (config.dialog.maskCapture), fields, [contenteditable] and sensitive zones are
 * covered on the bitmap before any export — best effort, only when a tab was shared. The plugin UI is hidden while
 * the frame is grabbed; a CaptureController keeps this page in front when another tab or window is shared.
 * Routing: the site setting config.dialog.captureMethod 'dom' always means reconstruction; otherwise real capture
 * when getDisplayMedia exists (Chrome, Edge, Firefox, Safari desktop), the device has a
 * mouse or trackpad, and the Permissions-Policy allows display-capture; otherwise the DOM reconstruction of
 * capture.js (that module and modern-screenshot are loaded lazily). The stream is always stopped: on success, on
 * error, after a 10 s deadline, and as soon as the run is abandoned (box unchecked, Retake, dialog closed). */

import { withTimeout } from "./async.js";
import { UI_ATTR } from "./dom.js";
import { encodeJpeg } from "./jpeg.js";
import {
	type ImageRect,
	listMaskTargets,
	type MaskRect,
	measureMarker,
	measureTarget,
	scaleMarker,
	scaleRects,
} from "./mask-targets.js";
import { MASK_FILL } from "./sensitive.js";

const HIDE_CLASS = "fixthisplz-capture-hide";
const STEP_TIMEOUT_MS = 5000;
const DEADLINE_MS = 10000; // whole shoot, once the permission is granted
// Hints only: browsers that do not know an option ignore it, and the visitor may still pick anything.
const DISPLAY_OPTIONS = {
	video: { displaySurface: "browser" },
	audio: false,
	preferCurrentTab: true,
	selfBrowserSurface: "include",
};

/* Screen Capture APIs that the DOM typings do not have yet (Chromium only), declared as far as they are used. */
interface CaptureControllerLike {
	setFocusBehavior(behavior: string): void;
}
interface ImageCaptureLike {
	grabFrame(): Promise<ImageBitmap>;
}
declare const CaptureController: (new () => CaptureControllerLike) | undefined;
declare const ImageCapture: (new (track: MediaStreamTrack) => ImageCaptureLike) | undefined;

/** How the screenshot was made: real capture of the shared surface, or page reconstruction. */
export type CaptureMethod = "tab" | "dom";

export interface ScreenshotOptions {
	method?: CaptureMethod;
	mask?: boolean;
	sensitiveSelectors?: unknown;
	signal?: AbortSignal | null;
	/** The element the report is about: its box on the image is returned as marker. */
	highlight?: Element | null;
}

export interface ScreenshotResult {
	blob: Blob;
	method: CaptureMethod;
	masked: boolean;
	/** The highlight element's box in image pixels; null without one, off screen, or when a whole screen or window
	 * was shared (page coordinates do not map onto it). */
	marker: ImageRect | null;
}

export class CaptureDeniedError extends Error {
	constructor() {
		super("Screen capture refused.");
		this.name = "CaptureDeniedError";
	}
}

/** The run was abandoned (box unchecked, Retake, dialog closed), replaced by a newer one, or out of time. */
class StaleCaptureError extends Error {
	constructor() {
		super("Screenshot abandoned.");
		this.name = "StaleCaptureError";
	}
}

function toCaptureError(error: unknown): unknown {
	const name = error && typeof error === "object" && "name" in error ? error.name : undefined;
	return name === "NotAllowedError" ? new CaptureDeniedError() : error;
}

/** The parts of the page environment selectMethod() reads (globalThis in the browser). */
export interface CaptureEnvironment {
	navigator?: { mediaDevices?: { getDisplayMedia?: unknown } };
	document?: object & {
		permissionsPolicy?: { allowsFeature?: (feature: string) => unknown };
		featurePolicy?: { allowsFeature?: (feature: string) => unknown };
	};
	matchMedia?: (query: string) => { matches: boolean };
}

function allowsDisplayCapture(doc: CaptureEnvironment["document"]): boolean {
	const policy = doc && (doc.permissionsPolicy || doc.featurePolicy);
	return !policy || typeof policy.allowsFeature !== "function" || policy.allowsFeature("display-capture") !== false;
}

/** 'tab' (real capture) or 'dom' (reconstruction), see Routing above. The site setting 'dom' always wins. */
export function selectMethod(env: CaptureEnvironment = globalThis, preferred: CaptureMethod = "tab"): CaptureMethod {
	if (preferred === "dom") {
		return "dom";
	}
	const devices = env.navigator?.mediaDevices;
	if (!devices || typeof devices.getDisplayMedia !== "function" || !allowsDisplayCapture(env.document)) {
		return "dom";
	}
	const query = (q: string): boolean => Boolean(typeof env.matchMedia === "function" && env.matchMedia(q).matches);
	return query("(pointer: coarse)") && !query("(any-pointer: fine)") ? "dom" : "tab";
}

/** Masks only make sense on this page: masking on, and the shared surface is reported as a tab. */
export function shouldMask(mask: unknown, track: Partial<Pick<MediaStreamTrack, "getSettings">> | undefined): boolean {
	const settings: { displaySurface?: string } =
		track && typeof track.getSettings === "function" ? track.getSettings() : {};
	return mask === true && settings.displaySurface === "browser";
}

type AssertLive = () => void;
type OnStop = (cleanup: () => void) => void;

/** The parts of a MediaStream that withStream() uses. */
export interface StreamLike<Track> {
	getTracks(): ReadonlyArray<{ stop(): void }>;
	getVideoTracks(): readonly Track[];
}

/**
 * Runs grab(videoTrack, assertLive, onStop) and always stops every track: on success, on failure, and as soon as
 * the signal aborts (the grab is then abandoned). Cleanups registered with onStop(fn) run at that same moment.
 */
export async function withStream<Track, T>(
	stream: StreamLike<Track>,
	grab: (track: Track | undefined, assertLive: AssertLive, onStop: OnStop) => T | PromiseLike<T>,
	signal: AbortSignal | null = null,
): Promise<T> {
	const cleanups: Array<() => void> = [];
	const onStop: OnStop = (fn) => cleanups.push(fn);
	const stopAll = (): void => {
		for (const track of stream.getTracks()) track.stop();
		for (const fn of cleanups.splice(0)) fn();
	};
	const assertLive = (): void => {
		if (signal?.aborted) {
			throw new StaleCaptureError();
		}
	};
	let onAbort = (): void => {};
	const aborted = new Promise<never>((_, reject) => {
		onAbort = () => {
			stopAll();
			reject(new StaleCaptureError());
		};
	});
	aborted.catch(() => {});
	try {
		assertLive();
		signal?.addEventListener("abort", onAbort);
		return await Promise.race([
			Promise.resolve().then(() => grab(stream.getVideoTracks()[0], assertLive, onStop)),
			aborted,
		]);
	} finally {
		signal?.removeEventListener("abort", onAbort);
		stopAll();
	}
}

const timedOut = (): Error => new Error("Screenshot timed out.");

const isHidden = (): boolean => document.visibilityState === "hidden";

/** count animation frames; resolves at once if the page is or becomes hidden (no frames are painted then). */
const nextFrames = (count: number): Promise<void> =>
	new Promise((resolve) => {
		const done = (): void => {
			document.removeEventListener("visibilitychange", onVisibility);
			resolve();
		};
		const onVisibility = (): void => {
			if (isHidden()) done();
		};
		if (isHidden()) {
			done();
			return;
		}
		document.addEventListener("visibilitychange", onVisibility);
		const step = (n: number): void => {
			if (n <= 0) done();
			else requestAnimationFrame(() => step(n - 1));
		};
		step(count);
	});

const FRESH_TRIES = 10;

/** A drawable frame and how to release it. */
interface Frame {
	source: CanvasImageSource;
	width: number;
	height: number;
	release: () => void;
}

type Until = <T>(promise: Promise<T>) => Promise<T>;

/**
 * A frame CAPTURED after notBefore (performance.now() clock), as a drawable { source, width, height, release() }.
 * The capture pipeline can lag several frames behind the page under load: without this check the plugin UI,
 * hidden a moment ago, could still be in the image. Each ImageCapture.grabFrame() (Chromium) forces a fresh
 * frame, so static pages deliver one too. Without requestVideoFrameCallback/captureTime (older browsers) the
 * next delivered frame is used: best effort.
 */
async function grabFreshFrame(
	track: MediaStreamTrack,
	notBefore: number,
	assertLive: AssertLive,
	until: Until,
): Promise<Frame> {
	if (isHidden() && typeof ImageCapture === "function") {
		// Another tab or window is in front: our UI is not in its pixels, and video callbacks are paused here.
		const grabbed = new ImageCapture(track).grabFrame();
		let bitmap: ImageBitmap;
		try {
			bitmap = await withTimeout(until(grabbed), STEP_TIMEOUT_MS, timedOut);
		} catch (error) {
			// Abandoned or timed out: the frame may still arrive later, and nobody would close it.
			grabbed.then(
				(late) => late.close(),
				() => {},
			);
			throw error;
		}
		return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() };
	}
	const video = document.createElement("video");
	video.muted = true;
	video.playsInline = true;
	video.srcObject = new MediaStream([track]);
	const release = (): void => {
		video.pause();
		video.srcObject = null;
	};
	const refresher = typeof ImageCapture === "function" ? new ImageCapture(track) : null;
	const nextFrame = (): Promise<VideoFrameCallbackMetadata> =>
		withTimeout(
			until(
				new Promise<VideoFrameCallbackMetadata>((resolve) => {
					video.requestVideoFrameCallback((_now, meta) => resolve(meta));
					refresher?.grabFrame().then(
						(bitmap) => bitmap.close(),
						() => {},
					);
				}),
			),
			STEP_TIMEOUT_MS,
			timedOut,
		);
	try {
		await withTimeout(until(video.play()), STEP_TIMEOUT_MS, timedOut);
		if (typeof video.requestVideoFrameCallback === "function") {
			for (let tries = 1; ; tries += 1) {
				const meta = await nextFrame();
				assertLive();
				const capturedAt = meta.captureTime ?? meta.presentationTime;
				if (capturedAt === undefined || capturedAt >= notBefore) break;
				if (tries >= FRESH_TRIES) throw new Error("No fresh frame.");
			}
		}
		if (!video.videoWidth) {
			throw new Error("No video frame.");
		}
	} catch (error) {
		release();
		throw error;
	}
	return { source: video, width: video.videoWidth, height: video.videoHeight, release };
}

interface ShootOptions {
	mask: boolean;
	sensitiveSelectors: unknown;
	/** Measure the highlight element (only when this tab was shared). */
	highlight: Element | null;
}

/** Grabs a frame with the plugin UI hidden; the mask rectangles and the marker are measured while it is hidden. */
async function grabFrameWithoutUi(
	track: MediaStreamTrack,
	{ mask, sensitiveSelectors, highlight }: ShootOptions,
	assertLive: AssertLive,
	onStop: OnStop,
): Promise<{ frame: Frame; boxes: ImageRect[]; marker: ImageRect | null }> {
	assertLive();
	const hidden = Array.from(document.querySelectorAll(`[${UI_ATTR}]`));
	const restore = (): void => {
		for (const node of hidden) node.classList.remove(HIDE_CLASS);
	};
	for (const node of hidden) node.classList.add(HIDE_CLASS);
	// Abandoned run or deadline: the UI comes back at once, and every pending wait below ends at once.
	let abandon = (): void => {};
	const abandoned = new Promise<never>((_, reject) => {
		abandon = () => reject(new StaleCaptureError());
	});
	abandoned.catch(() => {});
	onStop(() => {
		restore();
		abandon();
	});
	const until: Until = (promise) => Promise.race([promise, abandoned]);
	try {
		await until(nextFrames(3)); // the hidden state is rendered by now
		assertLive();
		const notBefore = performance.now();
		const viewport = { width: window.innerWidth, height: window.innerHeight };
		const rects: MaskRect[] = mask
			? listMaskTargets(document.documentElement, sensitiveSelectors).flatMap((t) => measureTarget(t))
			: [];
		const markerRects = measureMarker(highlight);
		const frame = await grabFreshFrame(track, notBefore, assertLive, until);
		return { frame, boxes: scaleRects(rects, frame, viewport), marker: scaleMarker(markerRects, frame, viewport) };
	} finally {
		restore();
	}
}

async function shoot(
	track: MediaStreamTrack,
	options: ShootOptions,
	assertLive: AssertLive,
	onStop: OnStop,
): Promise<ScreenshotResult> {
	const masked = shouldMask(options.mask, track);
	const tabShared = shouldMask(true, track); // page coordinates only map onto a shared tab
	const { frame, boxes, marker } = await grabFrameWithoutUi(
		track,
		{ ...options, mask: masked, highlight: tabShared ? options.highlight : null },
		assertLive,
		onStop,
	);
	const canvas = document.createElement("canvas");
	canvas.width = frame.width;
	canvas.height = frame.height;
	try {
		// A 2D context is always available on a new canvas.
		const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
		ctx.drawImage(frame.source, 0, 0, frame.width, frame.height);
		ctx.fillStyle = MASK_FILL;
		for (const b of boxes) ctx.fillRect(b.x, b.y, b.width, b.height); // before any export
	} finally {
		frame.release();
	}
	return { blob: await encodeJpeg(canvas), method: "tab", masked, marker };
}

// One browser prompt at a time: a run started while it is open (uncheck/recheck) takes it over.
let prompt: { request: Promise<MediaStream>; owner: object } | null = null;

/**
 * Must be called synchronously from the visitor's gesture (no await before): getDisplayMedia needs it.
 * @returns JPEG of the shared surface, <= 5 MB.
 */
export function captureTab({
	mask = false,
	sensitiveSelectors = [],
	signal = null,
	highlight = null,
}: Omit<ScreenshotOptions, "method"> = {}): Promise<ScreenshotResult> {
	const run = {};
	if (prompt) {
		prompt.owner = run;
	} else {
		// Sharing another tab or window must not bring it to the front: our page would stop painting.
		const controller = typeof CaptureController === "function" ? new CaptureController() : null;
		const options: DisplayMediaStreamOptions & { controller?: CaptureControllerLike } = controller
			? { ...DISPLAY_OPTIONS, controller }
			: DISPLAY_OPTIONS;
		let request: Promise<MediaStream>;
		try {
			request = Promise.resolve(navigator.mediaDevices.getDisplayMedia(options));
		} catch (error) {
			return Promise.reject(toCaptureError(error));
		}
		const opened = { request, owner: run };
		prompt = opened;
		request
			.then(
				() => {
					try {
						controller?.setFocusBehavior("no-focus-change"); // must run as soon as the promise resolves
					} catch {
						// a whole screen: nothing to keep in front
					}
				},
				() => {},
			)
			.finally(() => {
				if (prompt === opened) prompt = null;
			});
	}
	const current = prompt;
	return current.request.then(
		(stream) => {
			if (current.owner !== run) {
				throw new StaleCaptureError(); // the newer run uses this stream and stops it
			}
			const deadline = Date.now() + DEADLINE_MS;
			return withStream(
				stream,
				(track, assertLive, onStop) => {
					// A late step of a timed-out shoot (e.g. a resumed animation frame) must not hide the UI again.
					const live = (): void => {
						assertLive();
						if (Date.now() > deadline) throw new StaleCaptureError();
					};
					// A display stream always has its video track.
					const video = track as MediaStreamTrack;
					return withTimeout(
						shoot(video, { mask, sensitiveSelectors, highlight }, live, onStop),
						DEADLINE_MS,
						timedOut,
					);
				},
				signal,
			);
		},
		(error: unknown) => {
			// A refusal that reaches an abandoned or replaced run is not its business any more.
			throw current.owner !== run || signal?.aborted ? new StaleCaptureError() : toCaptureError(error);
		},
	);
}

/**
 * Entry point used by the dialog: real capture on desktop, DOM reconstruction elsewhere. The result says how the
 * image was made (method 'tab' = real capture, 'dom' = page reconstruction) and whether masks were applied.
 */
export function takeScreenshot({
	method = "tab",
	mask = false,
	sensitiveSelectors = [],
	signal = null,
	highlight = null,
}: ScreenshotOptions): Promise<ScreenshotResult> {
	if (selectMethod(globalThis, method) === "tab") {
		return captureTab({ mask, sensitiveSelectors, signal, highlight });
	}
	// The reconstruction draws the viewport at scale 1: image pixels are CSS pixels.
	const viewport = { width: window.innerWidth, height: window.innerHeight };
	const markerRects = measureMarker(highlight);
	// Loaded on first use only: the reconstruction needs no gesture, unlike getDisplayMedia above.
	return import("./capture.js")
		.then(({ captureVisible }) => captureVisible({ mask, sensitiveSelectors }))
		.then((blob) => ({
			blob,
			method: "dom" as const,
			masked: mask === true,
			marker: scaleMarker(markerRects, viewport, viewport),
		}));
}
