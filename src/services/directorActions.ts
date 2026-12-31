import { evaluateCamera, isCameraPlaced, liveCameraAt } from "../engine/DirectorEngine";
import { CAMERA_MOVES, type CameraMoveId, cameraMoveKeyframes } from "../engine/cameraPose";
import type { NewClip } from "../engine/directorClips";
import { createDirectorCamera, newId, sortByTime } from "../engine/directorDefaults";
import { mediaPlayback } from "../engine/MediaPlayback";
import { DEFAULT_VMD_CAMERA_SCALE, parseVmdCamera, vmdCameraDuration } from "../engine/VmdCamera";
import { useStudioStore } from "../store/useStudioStore";
import type { CameraPose, CameraTrackTarget, DirectorCamera, LeftMode, LightKind } from "../types/studio";

export const ACCEPT = {
	video: "video/mp4,video/webm,video/quicktime,video/*",
	image: "image/png,image/jpeg,image/webp,image/gif,image/*",
	audio: "audio/*",
	vmd: ".vmd",
} as const;

const LIGHT_NAMES: Record<LightKind, string> = { spot: "Spotlight", point: "Point light", sun: "Sun" };
const LIGHT_COLORS = ["#ffd9ec", "#9fd0ff", "#ffe3a3", "#c9b3ff"];

const store = () => useStudioStore.getState();

function openDirector(): void {
	if (!store().director.drawerOpen) store().setDirectorDrawerOpen(true);
}

function frameNow(): number {
	return Math.max(0, Math.round(store().timeline.time * 30) / 30);
}

function currentPose(): CameraPose | null {
	return store().sceneBridge?.getCameraSnapshot?.() ?? null;
}

/** Resolves `null` if the user closes the file dialog. */
export function pickFile(accept: string): Promise<File | null> {
	return new Promise((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = accept;
		input.addEventListener("change", () => resolve(input.files?.[0] ?? null));
		input.addEventListener("cancel", () => resolve(null));
		input.click();
	});
}

export function openLibrary(mode: LeftMode): void {
	if (store().ui.widen) store().setWiden(false);
	store().setLeftMode(mode);
}

/** Opens the character browser on a fresh squad slot, so picking someone adds rather than replaces. */
export function addCharacter(): void {
	if (store().addSlot() === null) {
		store().notify("error", "The stage holds up to 5 NIKKEs. Pick one to replace the selected slot.");
	}
	openLibrary("characters");
}

// ─── Motions and dances ─────────────────────────────────────────────────────

/** Where the next clip goes: after the last one, or at the playhead if the track is still untouched. */
function nextClipStart(slotId: number, seconds: number): number {
	const { director, timeline } = store();
	const ends = director.danceCues.filter((c) => c.slotId === slotId).map((c) => c.startSec + c.durationSec);
	const start = ends.length > 0 ? Math.max(...ends) : timeline.playing ? 0 : frameNow();
	const limit = director.durationFixed ? director.durationSec : null;
	// Past the end of a timeline with a set length nobody would ever see it.
	return limit !== null && start > limit - 0.1 ? Math.max(0, Math.min(frameNow(), limit - seconds)) : start;
}

/** Adds motions or dances to a character's track, one after another, and plays from the first. */
export function addClips(slotIds: number[], clips: NewClip[], atSec?: number): void {
	if (slotIds.length === 0 || clips.length === 0) return;
	const seconds = clips.reduce((sum, c) => sum + c.seconds, 0);
	// Several characters start together, so a squad dance stays in step.
	const start = atSec ?? Math.max(...slotIds.map((id) => nextClipStart(id, seconds)));
	const ids = slotIds.flatMap((id) => store().placeDirectorClips(id, clips, start).slice(0, 1));
	store().setDirectorSelection({ kind: "cue", id: ids[0] });
	if (atSec !== undefined) return;
	store().seekTimeline(start);
	store().updateTimeline({ playing: true });
}

// ─── Cameras ────────────────────────────────────────────────────────────────

export function addCameraFromView(): void {
	const pose = currentPose();
	if (!pose) return;
	openDirector();
	const { director } = store();
	// Camera 1 exists from the start but stands nowhere. Pin it to this view first, or the live
	// picture would have nothing to show whenever it isn't on the new camera.
	for (const cam of director.cameras) {
		if (!isCameraPlaced(cam)) store().updateDirectorCamera(cam.id, { pose });
	}
	const camera = createDirectorCamera(director.cameras, { pose });
	store().addDirectorCamera(camera);
	lookThrough(camera.id);
	store().notify("ok", `${camera.name} added. Move the view to aim it, then press C to cut to it.`);
}

export function lookThrough(cameraId: string): void {
	const cam = store().director.cameras.find((c) => c.id === cameraId);
	if (!cam) return;
	if (!isCameraPlaced(cam)) store().updateDirectorCamera(cameraId, { pose: currentPose() });
	store().setCameraView({ kind: "camera", id: cameraId });
}

export function keyCamera(cameraId: string, t = frameNow()): void {
	const cam = store().director.cameras.find((c) => c.id === cameraId);
	if (!cam) return;
	if (cam.vmd) {
		store().notify("error", `${cam.name} follows an MMD motion, so it can't take keyframes.`);
		return;
	}
	const pose = currentPose();
	if (!pose) return;
	store().upsertDirectorCameraKeyframe(cameraId, {
		...pose,
		t,
		label: `Shot ${cam.keyframes.length + 1}`,
		ease: "smooth",
	});
}

/** The camera a new keyframe belongs to: the one in view, else the one that's live now. */
export function cameraInUse(): DirectorCamera {
	const { cameraView, director, timeline } = store();
	const viewed = cameraView.kind === "camera" ? cameraView.id : null;
	return (
		director.cameras.find((c) => c.id === viewed) ??
		liveCameraAt(director, timeline.time) ??
		director.cameras[0]
	);
}

export function cutToCamera(cameraId: string, t = frameNow()): void {
	const cam = store().director.cameras.find((c) => c.id === cameraId);
	if (!cam) return;
	if (!isCameraPlaced(cam)) store().updateDirectorCamera(cameraId, { pose: currentPose() });
	openDirector();
	store().cutToCamera(cameraId, t);
}

export function cutToViewedCamera(): void {
	const { cameraView } = store();
	if (cameraView.kind !== "camera") {
		store().notify("error", "Look through a camera first, then press C to cut to it.");
		return;
	}
	cutToCamera(cameraView.id);
}

export async function importMmdCamera(): Promise<void> {
	const file = await pickFile(ACCEPT.vmd);
	if (!file) return;
	try {
		const frames = parseVmdCamera(await file.arrayBuffer());
		openDirector();
		const { director } = store();
		const vmd = {
			fileName: file.name,
			frames,
			startSec: 0,
			scale: DEFAULT_VMD_CAMERA_SCALE,
			offset: [0, 0, 0] as [number, number, number],
		};
		const camera = createDirectorCamera(director.cameras, {
			name: file.name.replace(/\.vmd$/i, "") || "MMD camera",
			vmd,
		});
		store().addDirectorCamera(camera);
		if (director.durationSec !== null && director.durationSec < vmdCameraDuration(vmd)) {
			store().updateDirector({ durationSec: null });
		}
		store().setCameraView({ kind: "camera", id: camera.id });
		store().notify("ok", `Loaded MMD camera "${camera.name}" (${vmdCameraDuration(vmd).toFixed(1)}s)`);
	} catch (err) {
		store().notify("error", err instanceof Error ? err.message : `Couldn't read "${file.name}".`);
	}
}

/** Where a camera is right now, for its number fields. */
export function cameraPoseNow(cam: DirectorCamera): CameraPose | null {
	return evaluateCamera(cam, store().timeline.time);
}

/** Changes part of a camera: at the playhead if it's keyframed, else for good. */
export function adjustCamera(cam: DirectorCamera, patch: Partial<CameraPose>): void {
	const now = cameraPoseNow(cam) ?? currentPose();
	if (now) store().poseDirectorCamera(cam.id, { ...now, ...patch }, frameNow());
}

/** Starts a ready-made move at the playhead, in place of any keyframes it runs over. */
export function applyCameraMove(cam: DirectorCamera, move: CameraMoveId, seconds = 3): void {
	const from = cameraPoseNow(cam) ?? currentPose();
	if (!from || cam.vmd) return;
	const start = frameNow();
	const kept = cam.keyframes.filter((k) => k.t < start - 1 / 60 || k.t > start + seconds + 1 / 60);
	const added = cameraMoveKeyframes(move, from, start, seconds).map((k) => ({ ...k, id: newId("dcam") }));
	store().updateDirectorCamera(cam.id, { keyframes: sortByTime([...kept, ...added]) });
	store().setCameraView({ kind: "camera", id: cam.id });
	store().notify("ok", `${CAMERA_MOVES[move].label} added to ${cam.name}. Press play to see it.`);
}

export function fitCast(cam: DirectorCamera): void {
	const from = cameraPoseNow(cam) ?? currentPose();
	const pose = from && store().sceneBridge?.fitCast?.(from);
	if (!pose) return;
	// It was framed from where a riding camera is now, so the ride starts over from here.
	if (cam.rideFrom) rideAlong(cam, true);
	store().poseDirectorCamera(cam.id, pose, frameNow());
}

/** `null` stops tracking. */
export function trackWith(cam: DirectorCamera, track: CameraTrackTarget | null): void {
	const rideFrom = track && cam.rideFrom ? (store().sceneBridge?.getTrackPoint?.(track) ?? null) : null;
	store().updateDirectorCamera(cam.id, { track, rideFrom });
}

/** Makes a tracking camera travel along with its target, or stay where it stands and only turn. */
export function rideAlong(cam: DirectorCamera, on: boolean): void {
	const rideFrom = on && cam.track ? (store().sceneBridge?.getTrackPoint?.(cam.track) ?? null) : null;
	store().updateDirectorCamera(cam.id, { rideFrom });
}

/** Lets the user click what a camera should track in the viewport. Calling it again cancels. */
export function toggleTether(cam: DirectorCamera): void {
	if (store().tetherCameraId === cam.id) {
		store().setTetherCamera(null);
		return;
	}
	// Through its own lens, everything it could track might be out of frame.
	if (store().cameraView.kind === "camera") store().setCameraView({ kind: "free" });
	store().setTetherCamera(cam.id);
}

// ─── Lights ─────────────────────────────────────────────────────────────────

export function addLight(light: LightKind): void {
	openDirector();
	const { director, slots, activeId } = store();
	const slot = slots.find((s) => s.id === activeId) ?? slots[0];
	const [sx, sy, sz] = slot?.position ?? [0, 0, 0];
	const count = director.items.filter((i) => i.kind === "light").length;
	const side = count % 2 === 0 ? 1 : -1;
	const place = {
		spot: { x: sx + 1.7 * side, y: sy + 3.6, z: sz + 1.9, intensity: 1.2 },
		point: { x: sx + 1.4 * side, y: sy + 1.8, z: sz + 1.2, intensity: 1.2 },
		sun: { x: sx + 2.5, y: sy + 5, z: sz + 3.5, intensity: 0.6 },
	}[light];
	store().addDirectorItem({
		id: newId("light"),
		kind: "light",
		light,
		name: LIGHT_NAMES[light],
		visible: true,
		startSec: 0,
		durationSec: null,
		color: light === "sun" ? "#ffe9c4" : LIGHT_COLORS[count % LIGHT_COLORS.length],
		range: light === "point" ? 5 : 12,
		angle: 22,
		soft: 0.5,
		beam: light === "spot" ? 0.35 : 0,
		strobe: 0,
		onCast: true,
		onStage: true,
		pose: { ...place, tx: sx, ty: sy + 1, tz: sz },
		keyframes: [],
	});
	if (light !== "sun") store().setGizmo("move");
	// Chibis are drawn at full brightness, so a light has nothing to add until they're dimmed a little.
	if (count === 0 && director.castLight === 1) {
		store().updateDirector({ castLight: 0.62 });
		store().notify("ok", "Dimmed the cast so the light shows. Change it under Cast brightness.");
	}
}

/** Points a light at the middle of the selected character. */
export function aimLightAtCharacter(itemId: string): void {
	const { slots, activeId } = store();
	const slot = slots.find((s) => s.id === activeId);
	if (!slot) return;
	const [x, y, z] = slot.position;
	store().poseDirectorItem(itemId, { tx: x, ty: y + 1, tz: z }, frameNow());
}

export function lightFromView(itemId: string): void {
	const pose = currentPose();
	if (!pose) return;
	const [x, y, z] = pose.position;
	const [tx, ty, tz] = pose.target;
	store().poseDirectorItem(itemId, { x, y, z, tx, ty, tz }, frameNow());
}

// ─── Text, pictures, videos, sounds ─────────────────────────────────────────

const OVERLAY_POSE = { x: 50, y: 50, size: 40, rotation: 0, opacity: 1 };

export function addText(): void {
	openDirector();
	store().addDirectorItem({
		id: newId("text"),
		kind: "text",
		name: "Text",
		visible: true,
		startSec: frameNow(),
		durationSec: 4,
		text: "Your text",
		font: "display",
		align: "center",
		color: "#ffffff",
		stroke: "#101112",
		strokeWidth: 0.08,
		fadeIn: 0.25,
		fadeOut: 0.25,
		pose: { ...OVERLAY_POSE, y: 80, size: 9 },
		keyframes: [],
	});
}

async function pickMedia(kind: "image" | "video" | "audio") {
	const file = await pickFile(ACCEPT[kind]);
	if (!file) return null;
	try {
		const { mediaId, asset, kept } = await mediaPlayback.add(file);
		if (asset.kind !== kind) {
			store().notify("error", `"${file.name}" isn't ${kind === "audio" ? "a sound" : `a ${kind}`} file.`);
			return null;
		}
		if (!kept) {
			store().notify("error", `No room to keep "${file.name}" in this browser. It will be gone after a reload.`);
		}
		return { mediaId, asset, name: file.name.replace(/\.[^.]+$/, "") };
	} catch (err) {
		store().notify("error", err instanceof Error ? err.message : `Couldn't open "${file.name}".`);
		return null;
	}
}

export async function addMediaOverlay(kind: "image" | "video"): Promise<void> {
	const picked = await pickMedia(kind);
	if (!picked) return;
	openDirector();
	const { mediaId, asset, name } = picked;
	const base = { name, visible: true, startSec: frameNow(), mediaId, fadeIn: 0, fadeOut: 0, keyframes: [] };
	store().addDirectorItem(
		kind === "image"
			? { ...base, id: newId("image"), kind, durationSec: null, pose: { ...OVERLAY_POSE } }
			: {
					...base,
					id: newId("video"),
					kind,
					durationSec: asset.durationSec,
					offsetSec: 0,
					loop: false,
					volume: 1,
					pose: { ...OVERLAY_POSE },
				},
	);
}

export async function addScreen(media: "image" | "video"): Promise<void> {
	const picked = await pickMedia(media);
	if (!picked) return;
	openDirector();
	const { slots, activeId } = store();
	const [x, y, z] = slots.find((s) => s.id === activeId)?.position ?? [0, 0, 0];
	store().addDirectorItem({
		id: newId("screen"),
		kind: "screen",
		media,
		name: picked.name,
		visible: true,
		mediaId: picked.mediaId,
		startSec: 0,
		durationSec: null,
		offsetSec: 0,
		loop: true,
		volume: 1,
		pose: { x, y, z: z - 1.6, rx: 0, ry: 0, rz: 0, size: 4, opacity: 1 },
		keyframes: [],
	});
	store().setGizmo("move");
}

export async function addSound(): Promise<void> {
	const picked = await pickMedia("audio");
	if (!picked) return;
	openDirector();
	store().addDirectorItem({
		id: newId("sound"),
		kind: "sound",
		name: picked.name,
		visible: true,
		mediaId: picked.mediaId,
		startSec: frameNow(),
		durationSec: picked.asset.durationSec,
		offsetSec: 0,
		loop: false,
		fadeIn: 0,
		fadeOut: 0,
		pose: { volume: 1 },
		keyframes: [],
	});
}

/** Swaps the file behind a picture, video or sound, keeping its place, timing and keyframes. */
export async function replaceMedia(itemId: string): Promise<void> {
	const item = store().director.items.find((i) => i.id === itemId);
	if (!item || item.kind === "light" || item.kind === "text") return;
	const kind = item.kind === "sound" ? "audio" : item.kind === "screen" ? item.media : item.kind;
	const picked = await pickMedia(kind);
	if (!picked) return;
	store().updateDirectorItem(itemId, (i) =>
		i.kind === "light" || i.kind === "text" ? i : { ...i, mediaId: picked.mediaId, name: picked.name },
	);
}
