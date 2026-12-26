import type {
	DirectorCameraKeyframe,
	DirectorDanceCue,
	DirectorState,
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

export interface EvaluatedCameraPose {
	position: Vec3;
	target: Vec3;
	fov: number;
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
 * Evaluates Director Camera Track keyframes (in exact timeline seconds) with
 * per-keyframe easing (`smooth`, `ease`, `linear`, `hold` instant cut, etc.).
 */
export function evaluateDirectorCameraTrack(
	keys: DirectorCameraKeyframe[] | undefined,
	timeSec: number,
): EvaluatedCameraPose | null {
	if (!keys || keys.length === 0) return null;
	if (keys.length === 1) {
		return {
			position: [...keys[0].position],
			target: [...keys[0].target],
			fov: keys[0].fov || 38,
		};
	}
	const i = findKeyIndex(keys, timeSec);
	if (i < 0) {
		return {
			position: [...keys[0].position],
			target: [...keys[0].target],
			fov: keys[0].fov || 38,
		};
	}
	if (i >= keys.length - 1) {
		const last = keys[keys.length - 1];
		return {
			position: [...last.position],
			target: [...last.target],
			fov: last.fov || 38,
		};
	}
	const a = keys[i];
	const b = keys[i + 1];
	const u = clamp((timeSec - a.t) / Math.max(b.t - a.t, 1e-5), 0, 1);
	return {
		position: sampleVec3Track(keys, i, u, (k) => k.position),
		target: sampleVec3Track(keys, i, u, (k) => k.target),
		fov: clamp(sampleScalarTrack(keys, i, u, (k) => k.fov || 38), 12, 100),
	};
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

/**
 * Returns true if any Director track has cues or keyframes authored.
 */
export function hasDirectorContent(director: DirectorState): boolean {
	if (
		director.danceCues.length > 0 ||
		director.cameraKeyframes.length > 0 ||
		director.stageKeyframes.length > 0 ||
		director.fxKeyframes.length > 0 ||
		director.markers.length > 0
	) {
		return true;
	}
	for (const list of Object.values(director.slotKeyframes)) {
		if (list.length > 0) return true;
	}
	for (const list of Object.values(director.propKeyframes)) {
		if (list.length > 0) return true;
	}
	return false;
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

	for (const c of director.danceCues) {
		const endSec = c.startSec + Math.max(0.1, c.durationSec);
		if (endSec > duration) duration = endSec;
	}
	for (const list of Object.values(director.slotKeyframes)) {
		for (const k of list) if (k.t > duration) duration = k.t;
	}
	for (const list of Object.values(director.propKeyframes)) {
		for (const k of list) if (k.t > duration) duration = k.t;
	}
	for (const k of director.cameraKeyframes) if (k.t > duration) duration = k.t;
	for (const k of director.stageKeyframes) if (k.t > duration) duration = k.t;
	for (const k of director.fxKeyframes) if (k.t > duration) duration = k.t;
	for (const m of director.markers) if (m.t > duration) duration = m.t;

	return duration;
}
