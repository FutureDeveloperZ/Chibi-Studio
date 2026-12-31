import type {
	DirectorCamera,
	DirectorCameraCut,
	DirectorItem,
	DirectorState,
	SavedDirectorState,
} from "../types/studio";

export const CAMERA_COLORS = ["#22b3fa", "#ff6fb5", "#4ade80", "#f59e0b", "#a78bfa", "#3ee8c8", "#fb7185", "#efcf62"];

export function newId(prefix: string): string {
	return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

/** The next free "Camera N", so deleting Camera 2 and adding another doesn't make two Camera 3s. */
export function createDirectorCamera(existing: DirectorCamera[], patch: Partial<DirectorCamera> = {}): DirectorCamera {
	const names = new Set(existing.map((c) => c.name));
	let n = existing.length + 1;
	while (names.has(`Camera ${n}`)) n++;
	const usedColors = new Set(existing.map((c) => c.color));
	return {
		id: newId("cam"),
		name: `Camera ${n}`,
		color:
			CAMERA_COLORS.find((c) => !usedColors.has(c)) ?? CAMERA_COLORS[existing.length % CAMERA_COLORS.length],
		pose: null,
		keyframes: [],
		vmd: null,
		track: null,
		rideFrom: null,
		shake: 0,
		beatShake: 0,
		...patch,
	};
}

export function createDefaultDirector(): DirectorState {
	return {
		drawerOpen: false,
		durationSec: null,
		durationFixed: false,
		autoKeyframe: false,
		snap: true,
		cameraTrackEnabled: true,
		danceCues: [],
		slotKeyframes: {},
		propKeyframes: {},
		cameras: [createDirectorCamera([], { id: "cam-1" })],
		cameraCuts: [],
		items: [],
		castLight: 1,
		stageLight: 1,
		stageKeyframes: [],
		fxKeyframes: [],
		markers: [],
	};
}

/** Fills in what a saved scene lacks. Scenes from before multiple cameras had one unnamed camera track. */
export function restoreDirector(saved: SavedDirectorState | undefined): DirectorState {
	const base = createDefaultDirector();
	if (!saved) return base;
	const { cameraKeyframes, ...rest } = saved;
	const cameras = rest.cameras?.length
		? rest.cameras.map((c) => ({ ...createDirectorCamera([]), ...c })) // fills in newer settings
		: [{ ...base.cameras[0], keyframes: cameraKeyframes ?? [] }];
	return { ...base, ...rest, cameras };
}

export function sortByTime<T extends { t: number }>(list: T[]): T[] {
	return [...list].sort((a, b) => a.t - b.t);
}

/** Puts `next` on the list, taking the place (and id) of a keyframe already at that moment. */
export function upsertByTime<T extends { id: string; t: number }>(
	list: T[],
	next: Omit<T, "id">,
	idPrefix: string,
): T[] {
	const hit = list.find((k) => Math.abs(k.t - next.t) < 1 / 60);
	const placed = { ...next, id: hit?.id ?? newId(idPrefix) } as T;
	return sortByTime([...list.filter((k) => k !== hit), placed]);
}

export function removeCamera(
	director: Pick<DirectorState, "cameras" | "cameraCuts">,
	id: string,
): { cameras: DirectorCamera[]; cameraCuts: DirectorCameraCut[] } {
	if (director.cameras.length <= 1) return { cameras: createDefaultDirector().cameras, cameraCuts: [] };
	return {
		cameras: director.cameras.filter((c) => c.id !== id),
		cameraCuts: director.cameraCuts.filter((c) => c.cameraId !== id),
	};
}

export function duplicateItem(item: DirectorItem): DirectorItem {
	const copy = structuredClone(item);
	copy.id = newId(item.kind);
	copy.name = `${item.name} copy`;
	copy.keyframes.forEach((k) => {
		k.id = newId("ikf");
	});
	return copy;
}

/** Slides an item along the timeline with its keyframes, so they stay on the same moments of it. */
export function moveItem(item: DirectorItem, startSec: number): DirectorItem {
	const delta = startSec - item.startSec;
	const moved = structuredClone(item);
	moved.startSec = startSec;
	moved.keyframes.forEach((k) => {
		k.t = Math.max(0, k.t + delta);
	});
	return moved;
}
