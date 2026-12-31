import { BUILT_IN_DANCES } from "../../engine/BuiltInDances";
import { isCameraPlaced } from "../../engine/DirectorEngine";
import { isMediaItem } from "../../engine/MediaPlayback";
import type {
	CustomDanceEntry,
	DirectorState,
	ExportAspect,
	ExportFormat,
	ExportSubject,
	GifColors,
	GifDither,
	GifQuality,
	Slot,
} from "../../types/studio";

export type ExportTabId = "video" | "gif" | "still" | "png" | "wav";
export type VideoSubtype = "mp4" | "webm";

export interface OptionItem<T> {
	value: T;
	label: string;
	hint?: string;
}

export const SHAPE_OPTIONS: readonly OptionItem<ExportAspect>[] = [
	{ value: "16:9", label: "Wide 16:9" },
	{ value: "9:16", label: "Tall 9:16" },
	{ value: "4:5", label: "Portrait 4:5" },
	{ value: "1:1", label: "Square 1:1" },
	{ value: "4:3", label: "Classic 4:3" },
	{ value: "free", label: "As on screen" },
	{ value: "custom", label: "Custom" },
];

export const RESOLUTION_OPTIONS: readonly OptionItem<"original" | number>[] = [
	{ value: 360, label: "360p" },
	{ value: 480, label: "480p" },
	{ value: 720, label: "720p" },
	{ value: 1080, label: "1080p" },
	{ value: 1440, label: "1440p" },
	{ value: 2160, label: "4K" },
	{ value: "original", label: "As on screen" },
];

export const VIDEO_FPS_OPTIONS: readonly number[] = [24, 30, 60];
export const GIF_FPS_OPTIONS: readonly number[] = [10, 12.5, 20, 25, 33, 50];
/** Used when switching format leaves a frame rate the new one doesn't offer. */
export const DEFAULT_VIDEO_FPS = 30;
export const DEFAULT_GIF_FPS = 25;

export const VIDEO_SUBTYPE_OPTIONS: readonly OptionItem<VideoSubtype>[] = [
	{ value: "mp4", label: "MP4", hint: "Plays everywhere" },
	{ value: "webm", label: "WebM", hint: "Can be transparent" },
];

export const GIF_COLOR_OPTIONS: readonly GifColors[] = [256, 128, 64, 32, 16, 8];

export const GIF_DITHER_OPTIONS: readonly OptionItem<GifDither>[] = [
	{ value: "none", label: "None" },
	{ value: "pattern", label: "Pattern" },
	{ value: "smooth", label: "Smooth" },
];

export type GifPaletteChoice = "balanced" | "crisp";

export const GIF_PALETTE_OPTIONS: readonly OptionItem<GifPaletteChoice>[] = [
	{ value: "balanced", label: "Steady", hint: "One palette, smaller file" },
	{ value: "crisp", label: "Per frame", hint: "Richer colour, bigger file" },
];

export const GIF_PLAYS_OPTIONS: readonly OptionItem<number>[] = [
	{ value: 0, label: "Forever" },
	{ value: 1, label: "Once" },
	{ value: 2, label: "Twice" },
	{ value: 3, label: "3 times" },
];

export const LOOP_OPTIONS: readonly OptionItem<number>[] = [
	{ value: 1, label: "1×" },
	{ value: 2, label: "2×" },
	{ value: 4, label: "4×" },
	{ value: 8, label: "8×" },
];

export const TAB_META: Record<ExportTabId, { label: string }> = {
	video: { label: "Video" },
	gif: { label: "GIF" },
	still: { label: "Picture" },
	png: { label: "Frames" },
	wav: { label: "Sound" },
};

export function tabsForSubject(subject: ExportSubject): readonly ExportTabId[] {
	return subject === "director"
		? ["video", "gif", "still", "png", "wav"]
		: ["gif", "still", "video", "png", "wav"];
}

export function tabFromFormat(format: ExportFormat): ExportTabId {
	if (format === "mp4" || format === "webm") return "video";
	return format;
}

export function formatFromTab(tab: ExportTabId, videoSubtype: VideoSubtype): ExportFormat {
	if (tab === "video") return videoSubtype;
	return tab;
}

export function normalizeGifQuality(quality: GifQuality): GifPaletteChoice {
	return quality === "crisp" ? "crisp" : "balanced";
}

export function exportActionLabel(format: ExportFormat): string {
	switch (format) {
		case "gif":
			return "Export GIF";
		case "mp4":
		case "webm":
			return "Export video";
		case "still":
			return "Save picture";
		case "png":
			return "Export frames";
		case "wav":
			return "Export sound";
	}
}

export function formatShortLabel(format: ExportFormat): string {
	switch (format) {
		case "mp4":
			return "MP4 video";
		case "webm":
			return "WebM video";
		case "gif":
			return "GIF";
		case "still":
			return "Picture";
		case "png":
			return "Frames ZIP";
		case "wav":
			return "Sound WAV";
	}
}

/** Formats seconds cleanly as m:ss.t (e.g. 0:01.2 or 1:05.0). */
export function formatLength(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds <= 0) return "0:00.0";
	const roundedTenths = Math.round(seconds * 10);
	const mins = Math.floor(roundedTenths / 600);
	const remTenths = roundedTenths % 600;
	const wholeSecs = Math.floor(remTenths / 10);
	const tenths = remTenths % 10;
	return `${mins}:${String(wholeSecs).padStart(2, "0")}.${tenths}`;
}

export function stripExtension(filename: string): string {
	return filename.replace(/\.[^.]+$/, "");
}

export function describeCharacterAnimation(
	slot: Slot | undefined,
	userDances: readonly CustomDanceEntry[],
	chainSequence: boolean,
): { kind: "dance" | "clip"; label: string } {
	if (!slot) return { kind: "clip", label: "Idle" };
	if (slot.motion.startsWith("dance:")) {
		const dance =
			BUILT_IN_DANCES.find((d) => d.id === slot.motion) ??
			userDances.find((d) => d.id === slot.motion);
		return { kind: "dance", label: dance?.name ?? slot.clip ?? "Dance" };
	}
	if (chainSequence && slot.clipChain.length > 1) {
		return { kind: "clip", label: `${slot.clipChain.length} chained clips` };
	}
	return { kind: "clip", label: slot.clip || "Idle" };
}

export interface DirectorSceneSummary {
	clips: number;
	placedCameras: number;
	cuts: number;
	lightsAndOverlays: number;
	sounds: number;
	usesLiveCameras: boolean;
	cameraTrackOff: boolean;
}

export function summarizeDirectorScene(
	director: DirectorState,
): DirectorSceneSummary {
	const placedCameras = director.cameras.filter(isCameraPlaced).length;
	const cuts = director.cameraCuts.length;
	let lightsAndOverlays = 0;
	let sounds = 0;
	for (const item of director.items) {
		if (!item.visible) continue;
		if (item.kind === "sound") {
			sounds++;
		} else if (
			isMediaItem(item) &&
			(item.kind === "video" || (item.kind === "screen" && item.media === "video"))
		) {
			lightsAndOverlays++;
			sounds++;
		} else {
			lightsAndOverlays++;
		}
	}
	const usesLiveCameras = director.cameraTrackEnabled && (placedCameras > 0 || cuts > 0);
	return {
		clips: director.danceCues.length,
		placedCameras,
		cuts,
		lightsAndOverlays,
		sounds,
		usesLiveCameras,
		cameraTrackOff: !director.cameraTrackEnabled,
	};
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
	return `${count} ${count === 1 ? singular : plural}`;
}

export const CHECKERBOARD_STYLE = {
	backgroundColor: "color-mix(in srgb, var(--panel-subtle) 86%, var(--ink))",
	backgroundImage:
		"linear-gradient(45deg, color-mix(in srgb, var(--card-border) 55%, transparent) 25%, transparent 25%), linear-gradient(-45deg, color-mix(in srgb, var(--card-border) 55%, transparent) 25%, transparent 25%), linear-gradient(45deg, transparent 75%, color-mix(in srgb, var(--card-border) 55%, transparent) 75%), linear-gradient(-45deg, transparent 75%, color-mix(in srgb, var(--card-border) 55%, transparent) 75%)",
	backgroundSize: "16px 16px",
	backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0",
} as const;
