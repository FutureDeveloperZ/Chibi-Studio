import type {
	ExportAspect,
	ExportFormat,
	ExportSettings,
	GifColors,
	GifDither,
	GifQuality,
	TimelineState,
	ViewportMetrics,
} from "../types/studio";

export interface CropRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface OutputSize {
	width: number;
	height: number;
	fps: number;
}

export interface ClipTimingSpec {
	startSec: number;
	endSec: number;
	/** Timeline seconds one run through covers. */
	clipSpanSec: number;
	durationSec: number;
	fps: number;
	frames: number;
	stepSec: number;
	durationCs: number;
}

export interface WorkerProgress {
	phase: "capturing" | "encoding";
	current: number;
	total: number;
	percent: number;
}

export interface GifInitMessage {
	type: "init";
	width: number;
	height: number;
	total: number;
	durationCs: number;
	transparent: boolean;
	alphaCutoff: number;
	quality: GifQuality;
	colors: GifColors;
	dither: GifDither;
	plays: number;
}

export type GifWorkerMessage =
	| GifInitMessage
	| { type: "sample" | "frame"; rgba: Uint8ClampedArray }
	| { type: "finish" | "cancel" };

export type PngWorkerMessage =
	| { type: "frame"; png: Uint8Array; total: number }
	| { type: "finish" | "cancel" };

export type ExportWorkerReply =
	| { type: "ready" }
	| { type: "progress"; progress: WorkerProgress }
	| { type: "done"; bytes: Uint8Array<ArrayBuffer> }
	| { type: "error"; message?: string };

export const ASPECT_PRESETS: readonly ExportAspect[] = [
	"1:1",
	"4:3",
	"4:5",
	"16:9",
	"9:16",
	"free",
	"custom",
];

export const RESOLUTION_PRESETS: readonly ("original" | number)[] = [
	"original",
	240,
	360,
	480,
	720,
	1080,
	1440,
	2160,
];

/**
 * Returns the numeric width/height aspect ratio for the active export settings,
 * or `null` when aspect is `"free"`.
 */
export function parseAspectRatio(
	settings: Pick<ExportSettings, "aspect" | "customWidth" | "customHeight">,
): number | null {
	switch (settings.aspect) {
		case "free":
			return null;
		case "1:1":
			return 1;
		case "4:3":
			return 4 / 3;
		case "4:5":
			return 4 / 5;
		case "16:9":
			return 16 / 9;
		case "9:16":
			return 9 / 16;
		case "custom": {
			const w = Math.max(1, Number.isFinite(settings.customWidth) ? settings.customWidth : 1080);
			const h = Math.max(1, Number.isFinite(settings.customHeight) ? settings.customHeight : 1080);
			return w / h;
		}
	}
}

export function formatAspectLabel(
	aspect: ExportAspect,
	customWidth?: number,
	customHeight?: number,
): string {
	if (aspect === "free") return "Free";
	if (aspect === "custom") {
		if (customWidth && customHeight) return `${Math.round(customWidth)}×${Math.round(customHeight)}`;
		return "Custom";
	}
	return aspect;
}

/**
 * Browsers clamp GIF frame delays shorter than 20 ms (2 cs) up to 100 ms,
 * so GIF exports are capped at 50 FPS.
 */
export function exportFps(format: ExportFormat, requestedFps: number): number {
	const safe = Math.max(1, Number.isFinite(requestedFps) ? requestedFps : 30);
	return format === "gif" ? Math.min(safe, 50) : safe;
}

/**
 * Ensures an even pixel dimension (>= 2) required by YUV420 H.264 and VP8/VP9 encoders.
 */
export function evenDimension(value: number): number {
	const rounded = Math.max(2, Math.round(value));
	return rounded % 2 === 0 ? rounded : rounded + 1;
}

/**
 * Computes the centered crop rectangle in CSS pixels inside the viewport,
 * used both by the viewfinder `CropOverlay` and the offscreen export pipeline.
 */
export function computeCropRect(
	viewportW: number,
	viewportH: number,
	settings: Pick<ExportSettings, "aspect" | "customWidth" | "customHeight">,
	safeBox?: Partial<CropRect>,
): CropRect {
	if (viewportW <= 0 || viewportH <= 0) {
		return { x: 0, y: 0, width: 0, height: 0 };
	}
	const boxX = safeBox?.x ?? 0;
	const boxY = safeBox?.y ?? 0;
	const boxW = Math.max(0, safeBox?.width ?? viewportW);
	const boxH = Math.max(0, safeBox?.height ?? viewportH);
	if (boxW <= 0 || boxH <= 0) {
		return { x: boxX, y: boxY, width: 0, height: 0 };
	}

	const ratio = parseAspectRatio(settings);
	if (ratio === null) {
		return { x: boxX, y: boxY, width: boxW, height: boxH };
	}

	const width = Math.min(boxW, boxH * ratio);
	const height = width / ratio;
	return {
		x: boxX + (boxW - width) / 2,
		y: boxY + (boxH - height) / 2,
		width,
		height,
	};
}

/**
 * Computes output pixel dimensions and effective FPS for a given format.
 * Enforces even width/height for `mp4` and `webm`, caps GIF FPS at 50,
 * and respects `resolution: "original" | number` as well as `aspect: "custom"`.
 */
export function computeOutputSize(
	viewport: ViewportMetrics,
	settings: ExportSettings,
	format: ExportFormat = "mp4",
): OutputSize {
	const fps = exportFps(format, settings.fps);
	const dpr = Math.max(1, Number.isFinite(viewport.dpr) ? viewport.dpr : 1);

	let width: number;
	let height: number;

	if (settings.aspect === "custom") {
		width = Math.max(16, Math.min(8192, Math.round(settings.customWidth || 1080)));
		height = Math.max(16, Math.min(8192, Math.round(settings.customHeight || 1080)));
	} else {
		const safeW = Math.max(1, viewport.width || 1280);
		const safeH = Math.max(1, viewport.height || 720);
		const crop = computeCropRect(safeW, safeH, settings);
		const cropW = Math.max(1, crop.width);
		const cropH = Math.max(1, crop.height);

		if (settings.resolution === "original") {
			width = Math.max(1, Math.round(cropW * dpr));
			height = Math.max(1, Math.round(cropH * dpr));
		} else {
			const shortEdge = Math.max(16, Math.min(4320, Math.round(settings.resolution)));
			const scale = Math.min(shortEdge / Math.min(cropW, cropH), 8192 / Math.max(cropW, cropH));
			width = Math.max(1, Math.round(cropW * scale));
			height = Math.max(1, Math.round(cropH * scale));
		}
	}

	if (format === "mp4" || format === "webm") {
		width = evenDimension(width);
		height = evenDimension(height);
	}

	return { width, height, fps };
}

export function gifDurationCs(seconds: number): number {
	return Math.max(2, Math.round(seconds * 100));
}

export function gifPaletteFrames(frames: number): number {
	return Math.min(Math.max(1, frames), 5);
}

/**
 * Computes deterministic frame count, timing window, and per-frame timeline step
 * from ENIKK's timeline state (`trimStart`, `trimEnd`, `duration` are in seconds).
 */
export function computeClipTiming(
	timeline: Pick<TimelineState, "duration" | "trimStart" | "trimEnd" | "speed">,
	requestedFps: number,
	format: ExportFormat,
	loops = 1,
): ClipTimingSpec {
	const fps = exportFps(format, requestedFps);
	const rawDuration =
		Number.isFinite(timeline.duration) && timeline.duration > 0 ? timeline.duration : 1.2;
	const startSec = Math.max(
		0,
		Math.min(rawDuration, Number.isFinite(timeline.trimStart) ? timeline.trimStart : 0),
	);
	const rawEnd =
		Number.isFinite(timeline.trimEnd) && timeline.trimEnd > startSec
			? timeline.trimEnd
			: rawDuration;
	const endSec = Math.max(startSec, Math.min(rawDuration, rawEnd));
	const clipSpanSec = Math.max(0.05, endSec - startSec);
	const speed = Number.isFinite(timeline.speed) && timeline.speed > 0 ? timeline.speed : 1;
	const durationSec = (clipSpanSec * loops) / speed;
	const durationCs = gifDurationCs(durationSec);

	if (format === "still") {
		return {
			startSec,
			endSec,
			clipSpanSec,
			durationSec: 0,
			fps,
			frames: 1,
			stepSec: 0,
			durationCs: 2,
		};
	}

	const exact = durationSec * fps;
	const tolerance = Math.min(0.001, Math.max(1, exact) * 2 ** -23);

	if (format === "gif") {
		const frames = Math.min(Math.floor(durationCs / 2), Math.max(1, Math.round(exact)));
		return {
			startSec,
			endSec,
			clipSpanSec,
			durationSec,
			fps,
			frames,
			stepSec: (clipSpanSec * loops) / frames,
			durationCs,
		};
	}

	const frames = Math.max(1, Math.ceil(exact - tolerance));
	return {
		startSec,
		endSec,
		clipSpanSec,
		durationSec,
		fps,
		frames,
		stepSec: speed / fps,
		durationCs,
	};
}

export function exportExtension(format: ExportFormat): string {
	switch (format) {
		case "still":
			return "png";
		case "gif":
			return "gif";
		case "png":
			return "zip";
		case "mp4":
			return "mp4";
		case "webm":
			return "webm";
		case "wav":
			return "wav";
	}
}

export function exportMimeType(format: ExportFormat): string {
	switch (format) {
		case "still":
			return "image/png";
		case "gif":
			return "image/gif";
		case "png":
			return "application/zip";
		case "mp4":
			return "video/mp4";
		case "webm":
			return "video/webm";
		case "wav":
			return "audio/wav";
	}
}

export function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${Math.round(bytes)} B`;
	if (bytes < 1024 * 1024) {
		const kb = bytes / 1024;
		return `${kb.toFixed(kb < 10 ? 2 : 1)} KB`;
	}
	if (bytes < 1024 * 1024 * 1024) {
		return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
	}
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function slugSegment(raw: string, fallback: string): string {
	const cleaned = raw
		.normalize("NFKD")
		.replace(/[\u0300-\u036f]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return cleaned || fallback;
}

export function buildExportFilename(
	actorName: string,
	clip: string,
	format: ExportFormat,
): string {
	const actorSlug = slugSegment(actorName, "nikke");
	const clipSlug = slugSegment(clip, "pose");
	const ext = exportExtension(format);
	return `enikk-${actorSlug}-${clipSlug}.${ext}`;
}

/** A typed name as a safe file name, or `null` if nothing usable was typed. */
export function customFilename(name: string, format: ExportFormat): string | null {
	const cleaned = name
		.replace(/[\\/:*?"<>|]/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/^\.+|\.+$/g, "")
		.slice(0, 120);
	return cleaned ? `${cleaned}.${exportExtension(format)}` : null;
}
