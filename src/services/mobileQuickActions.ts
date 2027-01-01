import { getBuiltInDanceMeta } from "../engine/BuiltInDances";
import { importDanceFile } from "../engine/DanceRetargeter";
import { idleClipOf } from "../engine/directorClips";
import { exportPlan } from "../export/exportPlan";
import { checkExportCapabilities, runStudioExport } from "../export/StudioExporter";
import { useAudioStore } from "../store/useAudioStore";
import { useExportStore } from "../store/useExportStore";
import { useScenePackageStore } from "../store/useScenePackageStore";
import { type StudioStore, useStudioStore } from "../store/useStudioStore";
import type { CustomDanceEntry, ExportFormat, Slot, StageBackground } from "../types/studio";
import { downloadCstudioBlob, exportCstudioArchive } from "./cstudioArchive";

export type MobileDanceScope = "active" | "squad";
export type MobileExportKind = "still" | "gif" | "video";
export type MobileBackdrop = Extract<StageBackground, "studio" | "transparent" | "chroma" | "solid">;

export interface MobileActiveSummary {
	slotId: number;
	actorName: string;
	/** `null` while the character plays one of their own motions. */
	dance: CustomDanceEntry | null;
	squadSize: number;
}

const store = () => useStudioStore.getState();

function activeSlotOf(s: Pick<StudioStore, "slots" | "activeId">): Slot | undefined {
	return s.slots.find((slot) => slot.id === s.activeId) ?? s.slots[0];
}

function actorNameOf(s: Pick<StudioStore, "variantMap" | "localModels">, slot: Slot): string | null {
	const variant = s.variantMap[slot.actor];
	return variant?.baseName ?? variant?.name ?? s.localModels[slot.actor]?.name ?? null;
}

// ─── Dances ─────────────────────────────────────────────────────────────────

/**
 * The characters a dance can be given to. Clips on the Director timeline win over a character's own
 * motion, so changing the motion of someone who has any would do nothing that can be seen.
 */
function freeSlots(scope: MobileDanceScope): Slot[] {
	const s = store();
	const active = activeSlotOf(s);
	const wanted = scope === "squad" ? s.slots : active ? [active] : [];
	const free = wanted.filter((slot) => !s.director.danceCues.some((c) => c.slotId === slot.id));
	const held = wanted.length - free.length;
	if (held > 0) {
		const who = held === 1 ? "1 character follows" : `${held} characters follow`;
		s.notify("error", `${who} the Director timeline. Switch to Advanced mode to change their clips.`);
	}
	return free;
}

function playFromStart(): void {
	const { timeline, exportSubject, updateTimeline } = store();
	updateTimeline({
		playing: true,
		time: 0,
		seekRevision: timeline.seekRevision + 1,
		// A trim made for the last clip would cut the new one short. In a Director scene it's the scene's.
		...(exportSubject === "character" && { trimStart: 0, trimEnd: timeline.duration }),
	});
}

export function applyMobileDance(dance: CustomDanceEntry, scope: MobileDanceScope): void {
	const slots = freeSlots(scope);
	if (slots.length === 0) return;
	for (const slot of slots) store().setSlotMotion(slot.id, dance.id, dance.name);
	playFromStart();
}

/** Puts characters back on their own idle. */
export function stopMobileDance(scope: MobileDanceScope = "active"): void {
	const slots = freeSlots(scope);
	if (slots.length === 0) return;
	for (const slot of slots) store().setSlotMotion(slot.id, slot.actor, idleClipOf(slot, store()));
	playFromStart();
}

/** Rejects with a readable message if the file can't be used. */
export async function importAndApplyMobileDance(
	file: File,
	scope: MobileDanceScope = "active",
): Promise<CustomDanceEntry> {
	const { meta } = await importDanceFile(file);
	store().addUserDance(meta);
	applyMobileDance(meta, scope);
	return meta;
}

// ─── Export ─────────────────────────────────────────────────────────────────

async function videoFormat(): Promise<ExportFormat> {
	const { width, height, timing } = exportPlan(store(), "mp4");
	const { mp4 } = await checkExportCapabilities(width, height, timing.fps);
	return mp4 ? "mp4" : "webm";
}

/** Progress, errors and the finished file all show up in the export window. */
export async function runMobileQuickExport(kind: MobileExportKind): Promise<void> {
	if (useExportStore.getState().running) return;
	try {
		const format = kind === "video" ? await videoFormat() : kind;
		// A second tap may have started one during the check, and starting another would cancel it.
		if (useExportStore.getState().running) return;
		await runStudioExport(format);
	} catch (err) {
		store().notify("error", err instanceof Error ? err.message : "Export failed.");
	}
}

// ─── Scene files ────────────────────────────────────────────────────────────

function suggestSceneName(): string {
	const s = store();
	const slot = activeSlotOf(s);
	const actor = slot ? actorNameOf(s, slot) : null;
	const stage = s.stage.stage3d.activeName;
	const track = useAudioStore.getState().activeTrack?.name;
	if (s.slots.length > 1 && stage) return `${s.slots.length} Chibis — ${stage}`;
	if (!actor) return "Enikk Studio Scene";
	const detail = stage ?? track;
	return detail ? `${actor} — ${detail}` : `${actor} Scene`;
}

/** Rejects if the scene can't be packed. Anything left out of the file is shown as a notice. */
export async function saveMobileScenePackage(): Promise<{ filename: string; bytes: number }> {
	const { blob, fileName, totalBytes, warnings } = await exportCstudioArchive({ name: suggestSceneName() });
	downloadCstudioBlob(blob, fileName);
	if (warnings.length > 0) store().notify("error", `Saved ${fileName}, but: ${warnings.join(" ")}`);
	else store().notify("ok", `Saved ${fileName}`);
	return { filename: fileName, bytes: totalBytes };
}

/** Opens the scene window on this file, where it can be looked over before it replaces the scene. */
export function openMobileSceneFile(file: File): void {
	useScenePackageStore.getState().openWithFile(file);
}

// ─── Stage ──────────────────────────────────────────────────────────────────

export function applyMobileBackdrop(preset: MobileBackdrop): void {
	store().updateStage({ background: preset });
	// Exports have a background of their own, transparent at first, which would hide this choice.
	store().updateExportSettings({ background: "stage" });
}

// ─── Reading ────────────────────────────────────────────────────────────────

/** Returns a new object each time, so call it on values already picked from the store, not as a selector. */
export function getMobileActiveSummary(
	s: Pick<StudioStore, "slots" | "activeId" | "variantMap" | "localModels" | "userDances"> = store(),
): MobileActiveSummary | null {
	const slot = activeSlotOf(s);
	if (!slot) return null;
	return {
		slotId: slot.id,
		actorName: actorNameOf(s, slot) ?? slot.actor,
		dance: getBuiltInDanceMeta(slot.motion) ?? s.userDances.find((d) => d.id === slot.motion) ?? null,
		squadSize: s.slots.length,
	};
}
