import * as THREE from "three";
import type { CustomDanceEntry } from "../types/studio";
import {
	CANON_ROLES,
	type CanonRole,
	type ParsedDanceSource,
	buildCanonicalRestSkeleton,
} from "./DanceRetargeter";

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const FPS = 30;

export const BUILT_IN_DANCES: CustomDanceEntry[] = [
	{
		id: "dance:builtin:idol-bounce",
		name: "Idol Bounce",
		category: "builtin",
		format: "builtin",
		bpm: 128,
		duration: 7.5,
		tags: ["idol", "cute", "bounce"],
		energy: 0.72,
	},
	{
		id: "dance:builtin:starlight-step",
		name: "Starlight Step",
		category: "builtin",
		format: "builtin",
		bpm: 124,
		duration: (16 * 60) / 124,
		tags: ["pop", "idol", "step"],
		energy: 0.78,
	},
	{
		id: "dance:builtin:cheer-pom",
		name: "Cheerleader Pom",
		category: "builtin",
		format: "builtin",
		bpm: 136,
		duration: (16 * 60) / 136,
		tags: ["cheer", "energetic", "jump"],
		energy: 0.9,
	},
	{
		id: "dance:builtin:victory-spin",
		name: "Victory Spin",
		category: "builtin",
		format: "builtin",
		bpm: 120,
		duration: 8.0,
		tags: ["spin", "celebrate", "cute"],
		energy: 0.8,
	},
	{
		id: "dance:builtin:caramel-groove",
		name: "Caramel Groove",
		category: "builtin",
		format: "builtin",
		bpm: 165,
		duration: (16 * 60) / 165,
		tags: ["meme", "fast", "cute"],
		energy: 0.95,
	},
	{
		id: "dance:builtin:tactical-shuffle",
		name: "Tactical Shuffle",
		category: "builtin",
		format: "builtin",
		bpm: 126,
		duration: (16 * 60) / 126,
		tags: ["shuffle", "groove", "footwork"],
		energy: 0.84,
	},
	{
		id: "dance:builtin:wave-sway",
		name: "Wave & Sway",
		category: "builtin",
		format: "builtin",
		bpm: 110,
		duration: (16 * 60) / 110,
		tags: ["chill", "wave", "smooth"],
		energy: 0.48,
	},
	{
		id: "dance:builtin:hyper-jump",
		name: "Hyper Concert Jump",
		category: "builtin",
		format: "builtin",
		bpm: 145,
		duration: (16 * 60) / 145,
		tags: ["concert", "jump", "hype"],
		energy: 0.96,
	},
	{
		id: "dance:builtin:heart-groove",
		name: "Heart Pose Groove",
		category: "builtin",
		format: "builtin",
		bpm: 118,
		duration: (16 * 60) / 118,
		tags: ["cute", "heart", "idol"],
		energy: 0.64,
	},
	{
		id: "dance:builtin:robot-pop",
		name: "Robot Pop",
		category: "builtin",
		format: "builtin",
		bpm: 116,
		duration: (16 * 60) / 116,
		tags: ["robot", "popping", "funk"],
		energy: 0.76,
	},
];

interface ProceduralPose {
	/** Root hip translation offset in canonical space (+X left, +Y up, +Z forward) */
	hipOffset: [number, number, number];
	/** Local Euler XYZ degrees relative to canonical standing A-pose for each bone */
	rotDeg: Partial<Record<CanonRole, [number, number, number]>>;
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
	const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
	return t * t * (3 - 2 * t);
}

/** Periodic stepped snap wave for popping/cheer rhythms */
function snapWave(phase: number, sharpness = 4): number {
	return Math.tanh(Math.sin(phase) * sharpness) / Math.tanh(sharpness);
}

/**
 * Evaluates a canonical humanoid dance pose at musical beat `b` in `[0, 16)`.
 * Canonical frame: +X = actor's left, +Y = up, +Z = forward.
 * Rest posture: upright standing, arms hanging ~32° down from T-pose (cute A-pose).
 * Euler XYZ (right-hand rule):
 *  - Legs (-Y): -X swings forward (+Z); +X bends knee backward (-Z)
 *  - Left arm (+X): +Z raises UP (+Y); -Y swings/bends FORWARD (+Z)
 *  - Right arm (-X): -Z raises UP (+Y); +Y swings/bends FORWARD (+Z)
 */
function sampleRoutine(slug: string, b: number): ProceduralPose {
	const t1 = TAU * (b / 1); // 1-beat cycle
	const t2 = TAU * (b / 2); // 2-beat cycle
	const t4 = TAU * (b / 4); // 1-bar cycle
	const t8 = TAU * (b / 8); // 2-bar cycle

	const bounce = Math.abs(Math.sin(Math.PI * b)); // 0 at beat hit, 1 at off-beat
	const dip = -0.055 * (1 - bounce);

	switch (slug) {
		case "idol-bounce": {
			const sway = Math.sin(t2);
			const alt = Math.sin(t4);
			const lUp = Math.max(0, alt);
			const rUp = Math.max(0, -alt);
			const lLegLift = Math.max(0, Math.sin(t2)) * 28;
			const rLegLift = Math.max(0, -Math.sin(t2)) * 28;
			return {
				hipOffset: [0.09 * sway, dip, 0.02 * Math.cos(t4)],
				rotDeg: {
					hips: [4 * bounce, 10 * sway, -6 * sway],
					spine: [-4 * bounce, -5 * sway, 8 * sway],
					spine1: [3 * Math.cos(t2), 8 * alt, 6 * sway],
					neck: [2, 6 * sway, -5 * sway],
					head: [-6 * bounce, 10 * sway, -12 * sway],
					lClavicle: [0, 0, 8 + 10 * lUp],
					rClavicle: [0, 0, -8 - 10 * rUp],
					lUpperArm: [10 * lUp, -30 - 16 * rUp, 26 + 68 * lUp],
					lForearm: [0, -56 - 24 * rUp, 28 * lUp + 12 * bounce],
					lHand: [0, 0, 22 * Math.sin(t1)],
					rUpperArm: [10 * rUp, 30 + 16 * lUp, -26 - 68 * rUp],
					rForearm: [0, 56 + 24 * lUp, -28 * rUp - 12 * bounce],
					rHand: [0, 0, -22 * Math.sin(t1)],
					lThigh: [-lLegLift - 8 * (1 - bounce), 0, 5 + 6 * sway],
					lCalf: [lLegLift * 1.45 + 16 * (1 - bounce), 0, 0],
					lFoot: [-lLegLift * 0.4, 0, 0],
					rThigh: [-rLegLift - 8 * (1 - bounce), 0, -5 + 6 * sway],
					rCalf: [rLegLift * 1.45 + 16 * (1 - bounce), 0, 0],
					rFoot: [-rLegLift * 0.4, 0, 0],
				},
			};
		}

		case "starlight-step": {
			const stepX = Math.sin(t4) * 0.16;
			const pop = snapWave(t2, 3.2);
			const starPhase = smoothstep(0.3, 0.7, Math.sin(t8) * 0.5 + 0.5);
			const lStep = Math.max(0, Math.sin(t2)) * 32;
			const rStep = Math.max(0, -Math.sin(t2)) * 32;
			return {
				hipOffset: [stepX, dip * 1.15, 0.03 * Math.sin(t4)],
				rotDeg: {
					hips: [5, 16 * pop, -8 * pop],
					spine: [-3, -10 * pop, 9 * pop],
					spine1: [-5 * starPhase, 14 * pop, 5 * Math.sin(t4)],
					head: [-8 * starPhase, -12 * pop, 10 * Math.sin(t2)],
					lUpperArm: [12 * starPhase, -36 - 16 * (1 - starPhase), 22 + 78 * starPhase + 14 * Math.sin(t1)],
					lForearm: [0, -68 + 34 * starPhase, 20 * starPhase],
					lHand: [0, -14 * Math.sin(t1), 22 * Math.cos(t1)],
					rUpperArm: [12 * (1 - starPhase), 36 + 16 * starPhase, -22 - 78 * (1 - starPhase) + 14 * Math.sin(t1)],
					rForearm: [0, 68 - 34 * (1 - starPhase), -20 * (1 - starPhase)],
					rHand: [0, 14 * Math.sin(t1), -22 * Math.cos(t1)],
					lThigh: [-lStep - 10 * (1 - bounce), 0, 10 + 8 * Math.sin(t4)],
					lCalf: [lStep * 1.5 + 18 * (1 - bounce), 0, 0],
					rThigh: [-rStep - 10 * (1 - bounce), 0, -10 + 8 * Math.sin(t4)],
					rCalf: [rStep * 1.5 + 18 * (1 - bounce), 0, 0],
				},
			};
		}

		case "cheer-pom": {
			const hit = snapWave(t2, 5.0);
			const highV = Math.max(0, hit);
			const lowV = Math.max(0, -hit);
			const hop = Math.pow(Math.max(0, Math.sin(Math.PI * b)), 1.6);
			const sideKick = Math.sin(t4);
			return {
				hipOffset: [0.06 * sideKick, 0.09 * hop - 0.04, 0],
				rotDeg: {
					hips: [-4 * hop, 10 * sideKick, -5 * sideKick],
					spine: [4 * (1 - hop), -6 * sideKick, 6 * sideKick],
					spine1: [-8 * highV + 6 * lowV, 6 * sideKick, 4 * sideKick],
					head: [-8 * highV + 6 * lowV, -8 * sideKick, 10 * hit],
					lClavicle: [0, 0, 16 * highV],
					rClavicle: [0, 0, -16 * highV],
					lUpperArm: [14 * highV, -28 - 22 * lowV, 18 + 86 * highV - 14 * lowV],
					lForearm: [0, -24 - 46 * lowV, 10 * highV],
					rUpperArm: [14 * highV, 28 + 22 * lowV, -18 - 86 * highV + 14 * lowV],
					rForearm: [0, 24 + 46 * lowV, -10 * highV],
					lThigh: [-24 * (1 - hop) - 24 * Math.max(0, sideKick), 0, 14 + 14 * hop],
					lCalf: [44 * (1 - hop) + 32 * Math.max(0, sideKick), 0, 0],
					rThigh: [-24 * (1 - hop) - 24 * Math.max(0, -sideKick), 0, -14 - 14 * hop],
					rCalf: [44 * (1 - hop) + 32 * Math.max(0, -sideKick), 0, 0],
				},
			};
		}

		case "victory-spin": {
			// Beats 0..6: joyful 360° spin; Beats 6..16: celebratory fist-pump groove
			const spinT = smoothstep(0.5, 6.5, b);
			const spinYaw = spinT * 360;
			const spinning = Math.sin(spinT * Math.PI); // 0..1..0
			const pump = (1 - spinning) * Math.sin(t1);
			const sway = (1 - spinning) * Math.sin(t2);
			return {
				hipOffset: [0.06 * sway, 0.05 * spinning + dip * (1 - spinning), 0],
				rotDeg: {
					hips: [4 * (1 - spinning), spinYaw + 10 * sway, -6 * sway],
					spine: [-6 * spinning, 6 * sway, 6 * sway],
					spine1: [-8 * spinning, 8 * sway, 5 * sway],
					head: [-8 * spinning - 5 * Math.abs(pump), -8 * sway, 10 * sway],
					lUpperArm: [12 * (1 - spinning), -26 - 16 * (1 - spinning), 58 * spinning + (54 + 34 * pump) * (1 - spinning)],
					lForearm: [0, -22 * spinning - 66 * (1 - spinning), 22 * (1 - spinning)],
					rUpperArm: [12 * (1 - spinning), 26 + 16 * (1 - spinning), -58 * spinning - (54 - 34 * pump) * (1 - spinning)],
					rForearm: [0, 22 * spinning + 66 * (1 - spinning), -22 * (1 - spinning)],
					lThigh: [-18 * spinning - 18 * Math.max(0, sway), 0, 10 + 10 * spinning],
					lCalf: [32 * spinning + 28 * Math.max(0, sway), 0, 0],
					rThigh: [-8 * spinning - 18 * Math.max(0, -sway), 0, -10 - 10 * spinning],
					rCalf: [14 * spinning + 28 * Math.max(0, -sway), 0, 0],
				},
			};
		}

		case "caramel-groove": {
			// Classic fast hip-sway + double-hand raised bunny-ear bob in front of cheeks + knee hop!
			const hipSway = Math.sin(t2);
			const handPulse = Math.sin(t1);
			const hop = Math.abs(Math.sin(Math.PI * b));
			const lKnee = Math.max(0, Math.sin(t2)) * 34;
			const rKnee = Math.max(0, -Math.sin(t2)) * 34;
			return {
				hipOffset: [0.13 * hipSway, -0.045 * (1 - hop) + 0.03 * hop, 0],
				rotDeg: {
					hips: [6, 14 * hipSway, -14 * hipSway],
					spine: [-5, -10 * hipSway, 12 * hipSway],
					spine1: [-3, 6 * hipSway, 10 * hipSway],
					head: [-5, -8 * hipSway, -14 * hipSway],
					lClavicle: [0, -8, 14],
					rClavicle: [0, 8, -14],
					// Wide raised V-arms angled FORWARD (+Z via -Y left / +Y right) outside chibi big head!
					lUpperArm: [18, -36, 74 + 14 * handPulse],
					lForearm: [0, -56 - 14 * handPulse, 36 + 14 * handPulse],
					lHand: [16 * handPulse, -12, 24],
					rUpperArm: [18, 36, -74 - 14 * handPulse],
					rForearm: [0, 56 + 14 * handPulse, -36 - 14 * handPulse],
					rHand: [16 * handPulse, 12, -24],
					lThigh: [-lKnee - 10 * (1 - hop), 0, 12 + 8 * hipSway],
					lCalf: [lKnee * 1.45 + 18 * (1 - hop), 0, 0],
					rThigh: [-rKnee - 10 * (1 - hop), 0, -12 + 8 * hipSway],
					rCalf: [rKnee * 1.45 + 18 * (1 - hop), 0, 0],
				},
			};
		}

		case "tactical-shuffle": {
			const stride = Math.sin(t2);
			const hop = Math.abs(Math.sin(Math.PI * b));
			const groove = Math.sin(t4);
			return {
				hipOffset: [0.11 * groove, -0.05 * (1 - hop) + 0.025 * hop, 0.04 * Math.cos(t2)],
				rotDeg: {
					hips: [6, -18 * stride, -6 * groove],
					spine: [-4, 14 * stride, 6 * groove],
					spine1: [4, 16 * stride, 5 * groove],
					head: [-4 * hop, -12 * stride, 8 * groove],
					lUpperArm: [0, -34 + 34 * stride, 16 + 18 * hop],
					lForearm: [0, -72 - 16 * Math.max(0, -stride), 12],
					rUpperArm: [0, 34 + 34 * stride, -16 - 18 * hop],
					rForearm: [0, 72 + 16 * Math.max(0, stride), -12],
					lThigh: [-38 * stride - 10, 0, 8 + 8 * Math.abs(stride)],
					lCalf: [Math.max(8, 52 * Math.max(0, stride) + 22 * (1 - hop)), 0, 0],
					lFoot: [-18 * stride, 0, 0],
					rThigh: [38 * stride - 10, 0, -8 - 8 * Math.abs(stride)],
					rCalf: [Math.max(8, 52 * Math.max(0, -stride) + 22 * (1 - hop)), 0, 0],
					rFoot: [18 * stride, 0, 0],
				},
			};
		}

		case "wave-sway": {
			const w0 = Math.sin(t4);
			const w1 = Math.sin(t4 - 0.7);
			const w2 = Math.sin(t4 - 1.4);
			const w3 = Math.sin(t4 - 2.1);
			return {
				hipOffset: [0.12 * w0, -0.03 * (1 - Math.cos(t2)), 0.03 * Math.sin(t2)],
				rotDeg: {
					hips: [4 * Math.sin(t2), 12 * w0, -8 * w0],
					spine: [-3 * Math.sin(t2), 10 * w1, 10 * w1],
					spine1: [4 * Math.cos(t2), 12 * w2, 10 * w2],
					neck: [3 * Math.sin(t2), 6 * w3, 5 * w3],
					head: [-4 * Math.cos(t2), -8 * w2, -12 * w3],
					lUpperArm: [8, -28 - 14 * w1, 34 + 36 * (0.5 + 0.5 * w1)],
					lForearm: [0, -44 + 18 * w2, 18 * w3],
					lHand: [0, 0, 20 * w3],
					rUpperArm: [8, 28 - 14 * w1, -34 - 36 * (0.5 - 0.5 * w1)],
					rForearm: [0, 44 + 18 * w2, -18 * w3],
					rHand: [0, 0, -20 * w3],
					lThigh: [-10 - 12 * Math.max(0, w0), 0, 8 + 5 * w0],
					lCalf: [18 + 18 * Math.max(0, w0), 0, 0],
					rThigh: [-10 - 12 * Math.max(0, -w0), 0, -8 + 5 * w0],
					rCalf: [18 + 18 * Math.max(0, -w0), 0, 0],
				},
			};
		}

		case "hyper-jump": {
			const air = Math.pow(Math.max(0, Math.sin(Math.PI * b)), 1.35);
			const alt = Math.sin(t2);
			const lPump = Math.max(0, alt);
			const rPump = Math.max(0, -alt);
			const barAlt = Math.sin(t4);
			return {
				hipOffset: [0.07 * barAlt, 0.16 * air - 0.06 * (1 - air), 0],
				rotDeg: {
					hips: [8 * (1 - air) - 6 * air, 14 * barAlt, -6 * barAlt],
					spine: [-6 * air + 5 * (1 - air), -8 * barAlt, 6 * barAlt],
					spine1: [-10 * air, 10 * alt, 5 * barAlt],
					head: [-12 * air + 8 * (1 - air), -10 * barAlt, 10 * alt],
					lClavicle: [0, 0, 14 * air],
					rClavicle: [0, 0, -14 * air],
					lUpperArm: [14 * lPump, -26 - 16 * rPump, 32 + 74 * lPump + 18 * air],
					lForearm: [0, -24 - 52 * rPump, 14],
					rUpperArm: [14 * rPump, 26 + 16 * lPump, -32 - 74 * rPump - 18 * air],
					rForearm: [0, 24 + 52 * lPump, -14],
					lThigh: [-32 * air - 18 * (1 - air), 0, 14 * air + 8],
					lCalf: [58 * air + 36 * (1 - air), 0, 0],
					rThigh: [-32 * air - 18 * (1 - air), 0, -14 * air - 8],
					rCalf: [58 * air + 36 * (1 - air), 0, 0],
				},
			};
		}

		case "heart-groove": {
			// Beats 0..8: cute step-sway; Beats 8..16: overhead heart arms with happy sway!
			const heart = smoothstep(7.0, 9.0, b) * (1 - smoothstep(14.5, 16.0, b));
			const sway = Math.sin(t2);
			const lLift = Math.max(0, sway) * 20;
			const rLift = Math.max(0, -sway) * 20;
			return {
				hipOffset: [0.08 * sway, dip * 0.9, 0],
				rotDeg: {
					hips: [4, 10 * sway * (1 - 0.5 * heart), -8 * sway],
					spine: [-3, -6 * sway, 8 * sway],
					spine1: [-5 * heart, 6 * sway, 6 * sway],
					head: [-6 * heart, -6 * sway, 14 * sway],
					lClavicle: [0, -6 * heart, 18 * heart],
					rClavicle: [0, 6 * heart, -18 * heart],
					lUpperArm: [16 * heart, -30, 24 * (1 - heart) + 96 * heart + 14 * sway * (1 - heart)],
					lForearm: [0, -58 * (1 - heart) - 24 * heart, 16 + 52 * heart],
					lHand: [0, 0, 28 * heart],
					rUpperArm: [16 * heart, 30, -24 * (1 - heart) - 96 * heart + 14 * sway * (1 - heart)],
					rForearm: [0, 58 * (1 - heart) + 24 * heart, -16 - 52 * heart],
					rHand: [0, 0, -28 * heart],
					lThigh: [-lLift - 8 * (1 - bounce), 0, 8 + 6 * sway],
					lCalf: [lLift * 1.4 + 14 * (1 - bounce), 0, 0],
					rThigh: [-rLift - 8 * (1 - bounce), 0, -8 + 6 * sway],
					rCalf: [rLift * 1.4 + 14 * (1 - bounce), 0, 0],
				},
			};
		}

		case "robot-pop":
		default: {
			const pop1 = snapWave(t2, 8.0);
			const pop2 = snapWave(t4, 8.0);
			const popHead = snapWave(t2 + Math.PI * 0.5, 9.0);
			const stepBeat = snapWave(t1, 7.0);
			return {
				hipOffset: [0.06 * pop2, -0.03 * Math.abs(stepBeat), 0.02 * pop1],
				rotDeg: {
					hips: [4 * stepBeat, 14 * pop2, -6 * pop2],
					spine: [6 * pop1, -12 * pop2, 8 * pop1],
					spine1: [-6 * pop1, 18 * pop2, -6 * pop2],
					head: [8 * stepBeat, 26 * popHead, -14 * pop1],
					lUpperArm: [8, -42 * Math.max(0, pop1) - 22, 28 + 54 * Math.max(0, pop2)],
					lForearm: [0, -82 + 24 * pop1, 18 * pop2],
					lHand: [24 * stepBeat, 0, 14 * pop1],
					rUpperArm: [8, 42 * Math.max(0, -pop1) + 22, -28 - 54 * Math.max(0, -pop2)],
					rForearm: [0, 82 - 24 * pop1, -18 * pop2],
					rHand: [-24 * stepBeat, 0, -14 * pop1],
					lThigh: [-24 * Math.max(0, pop1) - 6, 0, 10],
					lCalf: [36 * Math.max(0, pop1) + 12, 0, 0],
					rThigh: [-24 * Math.max(0, -pop1) - 6, 0, -10],
					rCalf: [36 * Math.max(0, -pop1) + 12, 0, 0],
				},
			};
		}
	}
}

const builtInCache = new Map<string, ParsedDanceSource>();

export function isBuiltInDanceId(id: string): boolean {
	return id.startsWith("dance:builtin:");
}

export function isCustomDanceId(id: string): boolean {
	return id.startsWith("dance:builtin:") || id.startsWith("dance:user:");
}

export function getBuiltInDanceMeta(danceId: string): CustomDanceEntry | null {
	return BUILT_IN_DANCES.find((d) => d.id === danceId) ?? null;
}

/**
 * Lazily bakes a built-in procedural dance into a `ParsedDanceSource` at 30 FPS
 * using the canonical humanoid rest skeleton so `DanceRetargeter` can map it cleanly
 * onto any NIKKE `Bip001` chibi rig.
 */
export function getBuiltInDanceSource(danceId: string): ParsedDanceSource | null {
	const cached = builtInCache.get(danceId);
	if (cached) return cached;

	const meta = getBuiltInDanceMeta(danceId);
	if (!meta) return null;

	const slug = danceId.slice("dance:builtin:".length);
	const totalBeats = 16;
	const duration = (totalBeats * 60) / meta.bpm;
	const frames = Math.max(30, Math.round(duration * FPS));

	const rest = buildCanonicalRestSkeleton();
	const boneCount = CANON_ROLES.length;

	const worldPositions = new Float32Array(frames * boneCount * 3);
	const worldQuats = new Float32Array(frames * boneCount * 4);

	const localPos: THREE.Vector3[] = rest.localP.map((v) => v.clone());
	const localQuat: THREE.Quaternion[] = rest.localQ.map((q) => q.clone());
	const wPos: THREE.Vector3[] = rest.worldP.map((v) => v.clone());
	const wQuat: THREE.Quaternion[] = rest.worldQ.map((q) => q.clone());
	const euler = new THREE.Euler(0, 0, 0, "XYZ");
	const qDelta = new THREE.Quaternion();
	const tmpV = new THREE.Vector3();

	for (let f = 0; f < frames; f++) {
		const beat = (f / frames) * totalBeats;
		const pose = sampleRoutine(slug, beat);

		for (let i = 0; i < boneCount; i++) {
			const role = CANON_ROLES[i];
			localPos[i].copy(rest.localP[i]);
			localQuat[i].copy(rest.localQ[i]);

			if (role === "hips") {
				localPos[i].x += pose.hipOffset[0];
				localPos[i].y += pose.hipOffset[1];
				localPos[i].z += pose.hipOffset[2];
			}

			const deg = pose.rotDeg[role];
			if (deg) {
				euler.set(deg[0] * DEG, deg[1] * DEG, deg[2] * DEG, "XYZ");
				qDelta.setFromEuler(euler);
				localQuat[i].multiply(qDelta).normalize();
			}

			const pIdx = rest.parents[i];
			if (pIdx < 0) {
				wPos[i].copy(localPos[i]);
				wQuat[i].copy(localQuat[i]);
			} else {
				tmpV.copy(localPos[i]).applyQuaternion(wQuat[pIdx]).add(wPos[pIdx]);
				wPos[i].copy(tmpV);
				wQuat[i].copy(wQuat[pIdx]).multiply(localQuat[i]).normalize();
			}

			const pOff = (f * boneCount + i) * 3;
			worldPositions[pOff] = wPos[i].x;
			worldPositions[pOff + 1] = wPos[i].y;
			worldPositions[pOff + 2] = wPos[i].z;

			const qOff = (f * boneCount + i) * 4;
			worldQuats[qOff] = wQuat[i].x;
			worldQuats[qOff + 1] = wQuat[i].y;
			worldQuats[qOff + 2] = wQuat[i].z;
			worldQuats[qOff + 3] = wQuat[i].w;
		}
	}

	const roleMap = new Map<CanonRole, number>();
	for (let i = 0; i < CANON_ROLES.length; i++) {
		roleMap.set(CANON_ROLES[i], i);
	}

	const source: ParsedDanceSource = {
		id: meta.id,
		name: meta.name,
		format: "builtin",
		bpm: meta.bpm,
		duration,
		fps: FPS,
		frames,
		boneCount,
		roles: roleMap,
		restWorldP: rest.worldP,
		restWorldQ: rest.worldQ,
		worldPositions,
		worldQuats,
	};

	builtInCache.set(danceId, source);
	return source;
}
