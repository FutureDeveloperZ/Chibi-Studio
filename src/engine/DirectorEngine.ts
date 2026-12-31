import type {
	CameraPose,
	CameraView,
	DirectorCamera,
	DirectorCameraKeyframe,
	DirectorDanceCue,
	DirectorItem,
	DirectorState,
	ItemKeyframe,
	KeyframeEase,
	PropTransformKeyframe,
	Slot,
	SlotTransformKeyframe,
	StageFxKeyframe,
	StageFxSettings,
	StageKeyframe,
	Vec3,
} from "../types/studio";
import { getWalkPathCycleDuration } from "./PathWalker";
import { evaluateVmdCamera, vmdCameraDuration } from "./VmdCamera";

export const KEYFRAME_EASES: Array<{ id: KeyframeEase; label: string }> = [
	{ id: "smooth", label: "Flowing" },
	{ id: "ease", label: "Ease In-Out" },
	{ id: "linear", label: "Linear" },
	{ id: "in", label: "Ease In" },
	{ id: "out", label: "Ease Out" },
	{ id: "hold", label: "Hold (Cut)" },
	{ id: "back", label: "Overshoot" },
	{ id: "bounce", label: "Bounce" },
	{ id: "elastic", label: "Spring" },
];

const EPS = 1e-4;

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

function bounceOut(x: number): number {
	const n = 7.5625;
	const d = 2.75;
	if (x < 1 / d) return n * x * x;
	if (x < 2 / d) {
		const t = x - 1.5 / d;
		return n * t * t + 0.75;
	}
	if (x < 2.5 / d) {
		const t = x - 2.25 / d;
		return n * t * t + 0.9375;
	}
	const t = x - 2.625 / d;
	return n * t * t + 0.984375;
}

export function evaluateEase(ease: KeyframeEase, x: number): number {
	const u = clamp(x, 0, 1);
	switch (ease) {
		case "linear":
			return u;
		case "in":
			return u * u * u;
		case "out":
			return 1 - (1 - u) ** 3;
		case "hold":
			return u >= 1 ? 1 : 0;
		case "back": {
			const c = 1.70158;
			const k = u - 1;
			return 1 + (c + 1) * k ** 3 + c * k * k;
		}
		case "bounce":
			return bounceOut(u);
		case "elastic":
			return u <= 0
				? 0
				: u >= 1
					? 1
					: 2 ** (-9 * u) * Math.sin(((u * 10 - 0.75) * 2 * Math.PI) / 3) + 1;
		case "smooth":
		case "ease":
		default:
			return u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2;
	}
}

function findKeyIndex<T extends { t: number }>(keys: T[], timeSec: number): number {
	let lo = 0;
	let hi = keys.length - 1;
	let at = -1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (keys[mid].t <= timeSec + EPS) {
			at = mid;
			lo = mid + 1;
		} else {
			hi = mid - 1;
		}
	}
	return at;
}

/**
 * Smooth Hermite / Catmull-Rom spline with zero velocity at endpoints so
 * multi-keyframe paths glide without sharp kinks.
 */
function sampleHermiteScalar<T extends { t: number }>(
	keys: T[],
	i: number,
	u: number,
	read: (k: T) => number,
): number {
	const a = keys[i];
	const b = keys[i + 1];
	const span = Math.max(b.t - a.t, 1e-5);
	const slopeAt = (idx: number) => {
		const prev = keys[idx - 1];
		const next = keys[idx + 1];
		if (!prev || !next) return 0;
		return (read(next) - read(prev)) / Math.max(next.t - prev.t, 1e-5);
	};
	const p0 = read(a);
	const p1 = read(b);
	const m0 = slopeAt(i) * span;
	const m1 = slopeAt(i + 1) * span;
	const u2 = u * u;
	const u3 = u2 * u;
	return (
		(2 * u3 - 3 * u2 + 1) * p0 +
		(u3 - 2 * u2 + u) * m0 +
		(-2 * u3 + 3 * u2) * p1 +
		(u3 - u2) * m1
	);
}

function sampleScalarTrack<T extends { t: number; ease: KeyframeEase }>(
	keys: T[],
	i: number,
	u: number,
	read: (k: T) => number,
): number {
	const a = keys[i];
	const b = keys[i + 1];
	if (a.ease === "hold") return read(a);
	if (a.ease === "smooth") return sampleHermiteScalar(keys, i, u, read);
	const k = evaluateEase(a.ease, u);
	const v0 = read(a);
	const v1 = read(b);
	return v0 + (v1 - v0) * k;
}

function sampleVec3Track<T extends { t: number; ease: KeyframeEase }>(
	keys: T[],
	i: number,
	u: number,
	read: (k: T) => Vec3,
): Vec3 {
	return [
		sampleScalarTrack(keys, i, u, (k) => read(k)[0]),
		sampleScalarTrack(keys, i, u, (k) => read(k)[1]),
		sampleScalarTrack(keys, i, u, (k) => read(k)[2]),
	];
}

export interface DirectorSlotEvaluation {
	activeCue: DirectorDanceCue | null;
	cueLocalTime: number;
	cueSpeed: number;
	cueLoop: boolean;
}

export interface EvaluatedTransform {
	position: Vec3;
	rotation: Vec3;
	scale: Vec3;
}

export interface EvaluatedPropTransform extends EvaluatedTransform {
	visible: boolean;
}

export interface EvaluatedStageOverrides {
	animeAngle: number;
	exposure: number;
	fogDensity: number;
}

/**
 * Resolves any active choreography cue for `slotId` at `timeSec`.
 */
export function evaluateDirectorForSlot(
	slotId: number,
	director: DirectorState,
	timeSec: number,
): DirectorSlotEvaluation {
	let activeCue: DirectorDanceCue | null = null;
	for (let i = 0; i < director.danceCues.length; i++) {
		const cue = director.danceCues[i];
		if (cue.slotId !== slotId) continue;
		const endSec = cue.startSec + Math.max(0.1, cue.durationSec);
		if (timeSec >= cue.startSec - EPS && timeSec < endSec) {
			activeCue = cue;
		}
	}
	if (!activeCue) {
		return { activeCue: null, cueLocalTime: timeSec, cueSpeed: 1, cueLoop: true };
	}
	const speed = Math.max(0.1, Math.min(3, activeCue.speed ?? 1));
	const offset = Math.max(0, activeCue.offsetSec ?? 0);
	return {
		activeCue,
		cueLocalTime: Math.max(0, (timeSec - activeCue.startSec) * speed + offset),
		cueSpeed: speed,
		cueLoop: activeCue.loop !== false,
	};
}

/**
 * Evaluates keyframed slot transform (position, rotation, scale) at `timeSec`.
 * Returns `null` if the slot has no transform keyframes.
 */
export function evaluateSlotTransformTrack(
	keys: SlotTransformKeyframe[] | undefined,
	timeSec: number,
): EvaluatedTransform | null {
	if (!keys || keys.length === 0) return null;
	if (keys.length === 1) {
		return {
			position: [...keys[0].position],
			rotation: [...keys[0].rotation],
			scale: [...keys[0].scale],
		};
	}
	const i = findKeyIndex(keys, timeSec);
	if (i < 0) {
		return {
			position: [...keys[0].position],
			rotation: [...keys[0].rotation],
			scale: [...keys[0].scale],
		};
	}
	if (i >= keys.length - 1) {
		const last = keys[keys.length - 1];
		return {
			position: [...last.position],
			rotation: [...last.rotation],
			scale: [...last.scale],
		};
	}
	const a = keys[i];
	const b = keys[i + 1];
	const u = clamp((timeSec - a.t) / Math.max(b.t - a.t, 1e-5), 0, 1);
	return {
		position: sampleVec3Track(keys, i, u, (k) => k.position),
		rotation: sampleVec3Track(keys, i, u, (k) => k.rotation),
		scale: sampleVec3Track(keys, i, u, (k) => k.scale),
	};
}

/**
 * Evaluates keyframed mounted prop transform & visibility at `timeSec`.
 */
export function evaluatePropTransformTrack(
	keys: PropTransformKeyframe[] | undefined,
	timeSec: number,
): EvaluatedPropTransform | null {
	if (!keys || keys.length === 0) return null;
	if (keys.length === 1) {
		return {
			position: [...keys[0].position],
			rotation: [...keys[0].rotation],
			scale: [...keys[0].scale],
			visible: keys[0].visible,
		};
	}
	const i = findKeyIndex(keys, timeSec);
	if (i < 0) {
		return {
			position: [...keys[0].position],
			rotation: [...keys[0].rotation],
			scale: [...keys[0].scale],
			visible: keys[0].visible,
		};
	}
	if (i >= keys.length - 1) {
		const last = keys[keys.length - 1];
		return {
			position: [...last.position],
			rotation: [...last.rotation],
			scale: [...last.scale],
			visible: last.visible,
		};
	}
	const a = keys[i];
	const b = keys[i + 1];
	const u = clamp((timeSec - a.t) / Math.max(b.t - a.t, 1e-5), 0, 1);
	return {
		position: sampleVec3Track(keys, i, u, (k) => k.position),
		rotation: sampleVec3Track(keys, i, u, (k) => k.rotation),
		scale: sampleVec3Track(keys, i, u, (k) => k.scale),
		visible: a.visible,
	};
}

/**
 * Evaluates one camera's keyframes (in exact timeline seconds) with per-keyframe
 * easing (`smooth`, `ease`, `linear`, `hold` instant cut, etc.).
 */
export function evaluateDirectorCameraTrack(
	keys: DirectorCameraKeyframe[],
	timeSec: number,
): CameraPose | null {
	if (keys.length === 0) return null;
	const i = findKeyIndex(keys, timeSec);
	if (i < 0 || i >= keys.length - 1) {
		const k = keys[Math.max(0, i)];
		return {
			position: [...k.position],
			target: [...k.target],
			fov: k.fov || 38,
			roll: k.roll ?? 0,
		};
	}
	const a = keys[i];
	const b = keys[i + 1];
	const u = clamp((timeSec - a.t) / Math.max(b.t - a.t, 1e-5), 0, 1);
	return {
		position: sampleVec3Track(keys, i, u, (k) => k.position),
		target: sampleVec3Track(keys, i, u, (k) => k.target),
		fov: clamp(sampleScalarTrack(keys, i, u, (k) => k.fov || 38), 12, 100),
		roll: sampleScalarTrack(keys, i, u, (k) => k.roll ?? 0),
	};
}

/** A camera that has never been placed doesn't move the view. */
export function isCameraPlaced(cam: DirectorCamera): boolean {
	return cam.pose !== null || cam.keyframes.length > 0 || cam.vmd !== null;
}

/** Turns a camera towards what it tracks. Only the scene knows where that is. */
export type FollowTrack = (cam: DirectorCamera, pose: CameraPose) => CameraPose;

export function evaluateCamera(
	cam: DirectorCamera,
	timeSec: number,
	follow?: FollowTrack,
): CameraPose | null {
	if (cam.vmd) return evaluateVmdCamera(cam.vmd, timeSec);
	const pose = evaluateDirectorCameraTrack(cam.keyframes, timeSec) ?? cam.pose;
	return pose && follow ? follow(cam, pose) : pose;
}

export interface LiveSegment {
	cutId: string | null; // null = the opening camera, before any cut
	cameraId: string;
	startSec: number;
	endSec: number;
}

/** The live picture as back-to-back stretches of one camera each. */
export function liveSegments(
	director: Pick<DirectorState, "cameras" | "cameraCuts">,
	durationSec: number,
): LiveSegment[] {
	const first = director.cameras.find(isCameraPlaced);
	if (!first) return [];
	const segments: LiveSegment[] = [];
	const cuts = director.cameraCuts;
	if (cuts.length === 0 || cuts[0].t > EPS) {
		segments.push({
			cutId: null,
			cameraId: first.id,
			startSec: 0,
			endSec: Math.min(cuts[0]?.t ?? durationSec, durationSec),
		});
	}
	cuts.forEach((c, i) => {
		if (c.t >= durationSec) return;
		segments.push({
			cutId: c.id,
			cameraId: c.cameraId,
			startSec: c.t,
			endSec: Math.min(cuts[i + 1]?.t ?? durationSec, durationSec),
		});
	});
	return segments;
}

export function liveCameraAt(
	director: Pick<DirectorState, "cameras" | "cameraCuts">,
	timeSec: number,
): DirectorCamera | null {
	const i = findKeyIndex(director.cameraCuts, timeSec);
	const cutTo = i >= 0 ? director.cameraCuts[i].cameraId : null;
	return (
		director.cameras.find((c) => c.id === cutTo) ?? director.cameras.find(isCameraPlaced) ?? null
	);
}

function mixPose(a: CameraPose, b: CameraPose, k: number): CameraPose {
	const mix = (x: number, y: number) => x + (y - x) * k;
	const mixVec = (x: Vec3, y: Vec3): Vec3 => [mix(x[0], y[0]), mix(x[1], y[1]), mix(x[2], y[2])];
	return {
		position: mixVec(a.position, b.position),
		target: mixVec(a.target, b.target),
		fov: mix(a.fov, b.fov),
		roll: mix(a.roll ?? 0, b.roll ?? 0),
	};
}

export function evaluateLiveCamera(
	director: Pick<DirectorState, "cameras" | "cameraCuts" | "cameraTrackEnabled">,
	timeSec: number,
	follow?: FollowTrack,
): CameraPose | null {
	if (!director.cameraTrackEnabled) return null;
	const cam = liveCameraAt(director, timeSec);
	const pose = cam && evaluateCamera(cam, timeSec, follow);
	if (!pose) return null;

	const cut = director.cameraCuts[findKeyIndex(director.cameraCuts, timeSec)];
	if (!cut || cut.blendSec <= 0 || timeSec >= cut.t + cut.blendSec) return pose;
	const before = liveCameraAt(director, cut.t - 1 / 240);
	const from = before && cut.t > 0 ? evaluateCamera(before, timeSec, follow) : null;
	return from ? mixPose(from, pose, evaluateEase("ease", (timeSec - cut.t) / cut.blendSec)) : pose;
}

/** Where the viewport camera should be, or `null` to leave it to the user. */
export function evaluateViewCamera(
	director: DirectorState,
	view: CameraView,
	timeSec: number,
	follow?: FollowTrack,
): CameraPose | null {
	switch (view.kind) {
		case "free":
			return null;
		case "live":
			return evaluateLiveCamera(director, timeSec, follow);
		case "camera": {
			const cam = director.cameras.find((c) => c.id === view.id);
			return cam ? evaluateCamera(cam, timeSec, follow) : null;
		}
	}
}

// ─── Lights, overlays, screens & sounds ─────────────────────────────────────

/** Samples every number in an item's pose; keyframes win over the resting pose. */
export function evaluateItemPose<P extends Record<string, number>>(
	item: { pose: P; keyframes: ItemKeyframe<P>[] },
	timeSec: number,
): P {
	const keys = item.keyframes;
	if (keys.length === 0) return item.pose;
	const i = findKeyIndex(keys, timeSec);
	if (i < 0 || i >= keys.length - 1) return keys[Math.max(0, i)].pose;
	const u = clamp((timeSec - keys[i].t) / Math.max(keys[i + 1].t - keys[i].t, 1e-5), 0, 1);
	const out: Record<string, number> = {};
	for (const name of Object.keys(item.pose)) {
		out[name] = sampleScalarTrack(keys, i, u, (k) => k.pose[name]);
	}
	return out as P;
}

export function itemEnd(item: DirectorItem, timelineEnd: number): number {
	return item.durationSec === null
		? Math.max(timelineEnd, item.startSec)
		: item.startSec + item.durationSec;
}

export function isItemOn(item: DirectorItem, timeSec: number): boolean {
	return item.visible && timeSec >= item.startSec - EPS && timeSec < itemEnd(item, Infinity) - EPS;
}

/** 0..1 for an item that fades at either end. An open-ended item has no end to fade out at. */
export function itemFade(
	item: { startSec: number; durationSec: number | null; fadeIn: number; fadeOut: number },
	timeSec: number,
): number {
	const local = timeSec - item.startSec;
	const up = item.fadeIn > 0 ? clamp(local / item.fadeIn, 0, 1) : 1;
	const down =
		item.fadeOut > 0 && item.durationSec !== null
			? clamp((item.durationSec - local) / item.fadeOut, 0, 1)
			: 1;
	return Math.min(up, down);
}

/**
 * Evaluates Stage lighting/exposure/fog keyframes at `timeSec`.
 */
export function evaluateStageTrack(
	keys: StageKeyframe[] | undefined,
	timeSec: number,
): EvaluatedStageOverrides | null {
	if (!keys || keys.length === 0) return null;
	if (keys.length === 1) {
		return {
			animeAngle: keys[0].animeAngle,
			exposure: keys[0].exposure,
			fogDensity: keys[0].fogDensity,
		};
	}
	const i = findKeyIndex(keys, timeSec);
	if (i < 0) {
		return {
			animeAngle: keys[0].animeAngle,
			exposure: keys[0].exposure,
			fogDensity: keys[0].fogDensity,
		};
	}
	if (i >= keys.length - 1) {
		const last = keys[keys.length - 1];
		return {
			animeAngle: last.animeAngle,
			exposure: last.exposure,
			fogDensity: last.fogDensity,
		};
	}
	const a = keys[i];
	const b = keys[i + 1];
	const u = clamp((timeSec - a.t) / Math.max(b.t - a.t, 1e-5), 0, 1);
	return {
		animeAngle: sampleScalarTrack(keys, i, u, (k) => k.animeAngle),
		exposure: clamp(sampleScalarTrack(keys, i, u, (k) => k.exposure), 0.25, 2.5),
		fogDensity: clamp(sampleScalarTrack(keys, i, u, (k) => k.fogDensity), 0, 100),
	};
}

/**
 * Evaluates Stage FX keyframes (stepped toggles/particles + eased intensity) at `timeSec`.
 */
export function evaluateStageFxTrack(
	keys: StageFxKeyframe[] | undefined,
	baseFx: StageFxSettings,
	timeSec: number,
): StageFxSettings {
	if (!keys || keys.length === 0) return baseFx;
	const i = findKeyIndex(keys, timeSec);
	const a = i < 0 ? keys[0] : keys[i];
	const b = i >= 0 && i < keys.length - 1 ? keys[i + 1] : null;
	let intensity = a.intensity;
	if (b && a.ease !== "hold") {
		const u = clamp((timeSec - a.t) / Math.max(b.t - a.t, 1e-5), 0, 1);
		intensity = clamp(sampleScalarTrack(keys, i, u, (k) => k.intensity), 10, 100);
	}
	return {
		...baseFx,
		spotlights: a.spotlights,
		lasers: a.lasers,
		equalizer: a.equalizer,
		beatRings: a.beatRings,
		ledFloor: a.ledFloor,
		discoBall: a.discoBall,
		particles: a.particles,
		intensity,
	};
}

/** Every moment something is authored to happen, so the timeline can be long enough for all of it. */
export function directorEndTimes(director: DirectorState): number[] {
	return [
		...director.danceCues.map((c) => c.startSec + Math.max(0.1, c.durationSec)),
		...Object.values(director.slotKeyframes).flatMap((l) => l.map((k) => k.t)),
		...Object.values(director.propKeyframes).flatMap((l) => l.map((k) => k.t)),
		...director.cameras.flatMap((c) => c.keyframes.map((k) => k.t)),
		...director.cameras.flatMap((c) => (c.vmd ? [c.vmd.startSec + vmdCameraDuration(c.vmd)] : [])),
		...director.cameraCuts.map((c) => c.t),
		...director.items.map((i) => itemEnd(i, 0)),
		...director.items.flatMap((i) => i.keyframes.map((k) => k.t)),
		...director.stageKeyframes.map((k) => k.t),
		...director.fxKeyframes.map((k) => k.t),
		...director.markers.map((m) => m.t),
	];
}

/**
 * Returns true if any Director track has cues, cameras, items or keyframes authored.
 */
export function hasDirectorContent(director: DirectorState): boolean {
	return directorEndTimes(director).length > 0 || director.cameras.some(isCameraPlaced);
}

/**
 * Computes the effective timeline duration taking into account explicit Director
 * project length, active walk paths, choreography cues, and all keyframe tracks.
 */
export function computeDirectorDuration(
	slots: Slot[],
	activeId: number,
	director: DirectorState,
	baseClipDuration: number,
): number {
	if (director.durationFixed && director.durationSec) return director.durationSec;
	let duration = Math.max(baseClipDuration, 1 / 30);

	if (
		(director.drawerOpen || hasDirectorContent(director)) &&
		director.durationSec !== null &&
		Number.isFinite(director.durationSec) &&
		director.durationSec > 0.2
	) {
		duration = Math.max(duration, director.durationSec);
	}

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	if (activeSlot?.walkPath.enabled && activeSlot.walkPath.waypoints.length >= 2) {
		const walkDur = getWalkPathCycleDuration(activeSlot.walkPath);
		if (walkDur > 0.2) {
			duration = Math.max(duration, walkDur);
		}
	}

	for (const t of directorEndTimes(director)) if (t > duration) duration = t;

	return duration;
}
