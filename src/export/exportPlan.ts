import { itemEnd } from "../engine/DirectorEngine";
import { isMediaItem } from "../engine/MediaPlayback";
import type { StudioStore } from "../store/useStudioStore";
import type { ExportFormat } from "../types/studio";
import {
	buildExportFilename,
	type ClipTimingSpec,
	computeClipTiming,
	computeOutputSize,
	customFilename,
	exportExtension,
} from "./exportSpec";
import { mp4Size } from "./mp4";

export type ExportPlanSource = Pick<
	StudioStore,
	| "exportSettings"
	| "exportSubject"
	| "viewport"
	| "timeline"
	| "slots"
	| "activeId"
	| "variantMap"
	| "localModels"
>;

export interface ExportPlan {
	format: ExportFormat;
	width: number;
	height: number;
	timing: ClipTimingSpec;
	/** With its extension. */
	filename: string;
}

/** What an export with the current settings will produce. */
export function exportPlan(s: ExportPlanSource, format = s.exportSettings.format): ExportPlan {
	const viewport = {
		width: Math.max(1, s.viewport.width || 1280),
		height: Math.max(1, s.viewport.height || 720),
		dpr: Math.max(1, s.viewport.dpr || 1),
	};
	const size = computeOutputSize(viewport, s.exportSettings, format);
	const { width, height } = format === "mp4" ? mp4Size(size.width, size.height) : size;
	const loops = s.exportSubject === "character" && format !== "gif" ? s.exportSettings.loops : 1;
	const slot = s.slots.find((x) => x.id === s.activeId) ?? s.slots[0];
	const name = s.variantMap[slot.actor]?.name ?? s.localModels[slot.actor]?.name ?? slot.actor;
	const automatic =
		s.exportSubject === "director"
			? `enikk-director-scene.${exportExtension(format)}`
			: buildExportFilename(name, slot.clip || "pose", format);
	return {
		format,
		width,
		height,
		timing: computeClipTiming(s.timeline, s.exportSettings.fps, format, loops),
		filename: customFilename(s.exportSettings.fileName, format) ?? automatic,
	};
}

/**
 * Bits each pixel of a video frame takes at 1080p, and how much more that gets as the picture shrinks.
 * Measured on exported dances.
 */
const VIDEO_BITS = {
	mp4: { perPixel: 0.085, small: 0.12 },
	webm: { perPixel: 0.02, small: 0.36 },
	transparentWebm: { perPixel: 0.145, small: 0.36 },
};

/** A rough guess at the finished size. `frameBytes` comes from `renderExportPreview`. */
export function estimateExportBytes(
	plan: ExportPlan,
	s: Pick<StudioStore, "exportSettings" | "stage">,
	frameBytes: number,
): number {
	const { frames, durationSec } = plan.timing;
	const { background, includeAudio } = s.exportSettings;
	switch (plan.format) {
		case "still":
			return frameBytes;
		case "png":
		case "gif":
			return frameBytes * frames;
		case "mp4":
		case "webm": {
			const seeThrough = (background === "stage" ? s.stage.background : background) === "transparent";
			const bits = VIDEO_BITS[plan.format === "webm" && seeThrough ? "transparentWebm" : plan.format];
			const pixels = plan.width * plan.height;
			const perPixel = bits.perPixel * ((1920 * 1080) / pixels) ** bits.small;
			return (pixels * frames * perPixel) / 8 + (includeAudio ? durationSec * 20_000 : 0);
		}
		case "wav":
			return 44 + durationSec * 48_000 * 4;
	}
}

/** Whether a Director scene has anything of its own that makes sound. */
export function sceneHasSound(s: Pick<StudioStore, "director" | "timeline">): boolean {
	const { trimStart, trimEnd } = s.timeline;
	return s.director.items.some(
		(i) =>
			i.visible &&
			isMediaItem(i) &&
			i.kind !== "image" &&
			!(i.kind === "screen" && i.media === "image") &&
			i.startSec < trimEnd &&
			itemEnd(i, trimEnd) > trimStart,
	);
}
