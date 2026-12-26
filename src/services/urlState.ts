import { isBuiltInStage3DId } from "../engine/StageManager";
import {
	createDefaultRuntime,
	createDefaultSlot,
	DEFAULT_ACTOR_ID,
	useStudioStore,
} from "../store/useStudioStore";
import type {
	ShadingMode,
	Slot,
	SlotRuntime,
	StageBackground,
	StageSettings,
	Vec3,
} from "../types/studio";

const VALID_SHADINGS = new Set<ShadingMode>(["unlit", "softLit", "animeCel", "wireframe"]);
const VALID_BACKGROUNDS = new Set<StageBackground>([
	"studio",
	"transparent",
	"solid",
	"chroma",
	"gallery",
	"stage3d",
]);

function roundCoord(n: number): string {
	const rounded = Math.round(n * 100) / 100;
	return Object.is(rounded, -0) ? "0" : String(rounded);
}

function isZeroVec3(v: Vec3): boolean {
	return Math.abs(v[0]) < 1e-3 && Math.abs(v[1]) < 1e-3 && Math.abs(v[2]) < 1e-3;
}

function encodeVec3(v: Vec3): string {
	return `${roundCoord(v[0])},${roundCoord(v[1])},${roundCoord(v[2])}`;
}

function parseVec3(raw: string | undefined, fallback: Vec3 = [0, 0, 0]): Vec3 {
	if (!raw) return [...fallback];
	const parts = raw.split(",").map((s) => Number.parseFloat(s));
	if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
		return [...fallback];
	}
	return [parts[0], parts[1], parts[2]];
}

function isShareableVariantId(id: string): boolean {
	return Boolean(id) && !id.startsWith("local:") && !id.startsWith("dance:user:");
}

function encodeSlotToken(slot: Slot): string {
	const actor = isShareableVariantId(slot.actor) ? slot.actor : DEFAULT_ACTOR_ID;
	const motion = isShareableVariantId(slot.motion) ? slot.motion : actor;
	const clip = encodeURIComponent(slot.clip || "idle");
	return `${actor}~${motion}~${clip}~${encodeVec3(slot.position)}~${encodeVec3(slot.rotation)}`;
}

function parseSlotToken(token: string, slotId: number): Slot | null {
	const parts = token.split("~");
	if (parts.length < 3) return null;

	const actor = parts[0]?.trim();
	const motion = parts[1]?.trim() || actor;
	if (!actor || !isShareableVariantId(actor)) return null;

	let clip = "idle";
	try {
		clip = decodeURIComponent(parts[2] ?? "idle") || "idle";
	} catch {
		clip = parts[2] || "idle";
	}

	const position = parseVec3(parts[3], [0, 0, 0]);
	const rotation = parseVec3(parts[4], [0, 0, 0]);

	const slot = createDefaultSlot(slotId, actor, position, clip);
	slot.motion = isShareableVariantId(motion) ? motion : actor;
	slot.rotation = rotation;
	return slot;
}

export function buildShareUrl(): string {
	const state = useStudioStore.getState();
	const { slots, activeId, stage, timeline } = state;
	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];

	const params = new URLSearchParams();

	if (activeSlot) {
		if (isShareableVariantId(activeSlot.actor)) {
			params.set("actor", activeSlot.actor);
		}
		if (isShareableVariantId(activeSlot.motion) && activeSlot.motion !== activeSlot.actor) {
			params.set("motion", activeSlot.motion);
		}
		if (activeSlot.clip) {
			params.set("clip", activeSlot.clip);
		}
	}

	const needsFullSlots =
		slots.length > 1 ||
		(activeSlot !== undefined &&
			(!isZeroVec3(activeSlot.position) || !isZeroVec3(activeSlot.rotation)));

	if (needsFullSlots && slots.length > 0) {
		params.set("slots", slots.slice(0, 5).map(encodeSlotToken).join(";"));
		if (activeSlot && activeSlot.id !== slots[0].id) {
			const activeIdx = slots.findIndex((s) => s.id === activeSlot.id);
			if (activeIdx > 0) {
				params.set("active", String(activeIdx + 1));
			}
		}
	}

	params.set("shading", stage.shading);
	params.set("bg", stage.background);
	if (stage.background === "solid" && stage.solidColor) {
		params.set("bgColor", stage.solidColor);
	}
	if (stage.background === "gallery" && stage.galleryUrl) {
		params.set("gallery", stage.galleryUrl);
	}
	if (stage.background === "stage3d" && isBuiltInStage3DId(stage.stage3d.activeId)) {
		params.set("stage3d", stage.stage3d.activeId);
	}
	params.set("outline", stage.outline ? "1" : "0");

	if (Number.isFinite(timeline.time) && timeline.time > 0.005) {
		params.set("t", roundCoord(timeline.time));
	}

	const base =
		typeof window !== "undefined"
			? `${window.location.origin}${window.location.pathname}`
			: "";
	const query = params.toString();
	return query ? `${base}?${query}` : base;
}

export function applyUrlStateToStore(): boolean {
	if (typeof window === "undefined") return false;
	const params = new URLSearchParams(window.location.search);

	const recognizedKeys = [
		"actor",
		"motion",
		"clip",
		"slots",
		"shading",
		"bg",
		"bgColor",
		"gallery",
		"stage3d",
		"outline",
		"t",
	];
	const hasAnyParam = recognizedKeys.some((k) => params.has(k));
	if (!hasAnyParam) return false;

	const rawSlotsParam = params.get("slots");
	const rawActor = params.get("actor")?.trim() ?? "";
	const rawMotion = params.get("motion")?.trim() ?? "";
	const rawClip = params.get("clip") ?? "";

	let nextSlots: Slot[] | null = null;

	if (rawSlotsParam) {
		const parsed: Slot[] = [];
		const tokens = rawSlotsParam.split(";").filter(Boolean).slice(0, 5);
		for (let i = 0; i < tokens.length; i++) {
			const slot = parseSlotToken(tokens[i], i + 1);
			if (slot) parsed.push(slot);
		}
		if (parsed.length > 0) {
			nextSlots = parsed;
		}
	}

	if (!nextSlots && (rawActor || rawMotion || rawClip)) {
		const currentFirst = useStudioStore.getState().slots[0] ?? createDefaultSlot(1);
		const actor = isShareableVariantId(rawActor) ? rawActor : currentFirst.actor;
		const motion = isShareableVariantId(rawMotion) ? rawMotion : actor;
		const clip = rawClip || currentFirst.clip || "idle";
		const slot = createDefaultSlot(1, actor, currentFirst.position, clip);
		slot.motion = motion;
		nextSlots = [slot];
	}

	const stagePatch: Partial<StageSettings> = {};
	const rawShading = params.get("shading") as ShadingMode | null;
	if (rawShading && VALID_SHADINGS.has(rawShading)) {
		stagePatch.shading = rawShading;
	}

	const rawBg = params.get("bg") as StageBackground | null;
	if (rawBg && VALID_BACKGROUNDS.has(rawBg)) {
		stagePatch.background = rawBg;
	}

	const rawBgColor = params.get("bgColor")?.trim();
	if (rawBgColor && /^#[0-9a-fA-F]{3,8}$/.test(rawBgColor)) {
		stagePatch.solidColor = rawBgColor;
	}

	const rawGallery = params.get("gallery")?.trim();
	if (rawGallery && /^https?:\/\//i.test(rawGallery)) {
		stagePatch.galleryUrl = rawGallery;
	}

	const rawStage3d = params.get("stage3d")?.trim();
	const currentStage3d = useStudioStore.getState().stage.stage3d;
	if (rawStage3d && isBuiltInStage3DId(rawStage3d)) {
		stagePatch.background = "stage3d";
		stagePatch.stage3d = {
			...currentStage3d,
			activeId: rawStage3d,
			status: "loading",
		};
	}

	const rawOutline = params.get("outline");
	if (rawOutline === "0" || rawOutline === "false") {
		stagePatch.outline = false;
	} else if (rawOutline === "1" || rawOutline === "true") {
		stagePatch.outline = true;
	}

	const rawTime = params.get("t");
	const parsedTime = rawTime !== null ? Number.parseFloat(rawTime) : Number.NaN;
	const hasValidTime = Number.isFinite(parsedTime) && parsedTime >= 0;

	const rawActive = Number.parseInt(params.get("active") ?? "1", 10);

	useStudioStore.setState((state) => {
		const updatedSlots = nextSlots ?? state.slots;
		const updatedRuntime: Record<number, SlotRuntime> = nextSlots
			? Object.fromEntries(
					nextSlots.map((slot) => [slot.id, state.runtime[slot.id] ?? createDefaultRuntime()]),
				)
			: state.runtime;

		const validActiveId =
			Number.isFinite(rawActive) && updatedSlots.some((s) => s.id === rawActive)
				? rawActive
				: updatedSlots[0]?.id ?? state.activeId;

		return {
			slots: updatedSlots,
			activeId: validActiveId,
			runtime: updatedRuntime,
			stage: { ...state.stage, ...stagePatch },
			timeline: hasValidTime
				? {
						...state.timeline,
						time: parsedTime,
						duration: Math.max(state.timeline.duration, parsedTime),
						trimEnd: Math.max(state.timeline.trimEnd, parsedTime),
						playing: parsedTime > 0 ? false : state.timeline.playing,
						seekRevision: state.timeline.seekRevision + 1,
					}
				: state.timeline,
		};
	});

	return true;
}

export function downloadJsonFile(filename: string, data: unknown): void {
	const json = JSON.stringify(data, null, 2);
	const blob = new Blob([json], { type: "application/json;charset=utf-8" });
	const url = URL.createObjectURL(blob);
	try {
		const link = document.createElement("a");
		link.href = url;
		link.download = filename.endsWith(".json") ? filename : `${filename}.json`;
		document.body.appendChild(link);
		link.click();
		document.body.removeChild(link);
	} finally {
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
}

export async function readJsonFile<T>(file: File): Promise<T> {
	const text = await file.text();
	try {
		return JSON.parse(text) as T;
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`Invalid JSON in "${file.name}": ${msg}`);
	}
}
