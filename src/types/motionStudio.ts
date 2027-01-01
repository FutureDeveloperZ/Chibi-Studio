import type { Vec3 } from "./studio";

/**
 * Canonical 21-bone rig roles — matches `CANON_ROLES` in `src/engine/DanceRetargeter.ts`
 * so animations authored in Motion Studio retarget 1:1 across every NIKKE chibi.
 */
export const MOTION_BONE_ROLES = [
	"hips",
	"spine",
	"spine1",
	"neck",
	"head",
	"lClavicle",
	"lUpperArm",
	"lForearm",
	"lHand",
	"rClavicle",
	"rUpperArm",
	"rForearm",
	"rHand",
	"lThigh",
	"lCalf",
	"lFoot",
	"lToe",
	"rThigh",
	"rCalf",
	"rFoot",
	"rToe",
] as const;

export type MotionBoneRole = (typeof MOTION_BONE_ROLES)[number];

export type MotionBoneGroupId =
	| "core"
	| "head"
	| "leftArm"
	| "rightArm"
	| "leftLeg"
	| "rightLeg";

export interface MotionBoneMeta {
	role: MotionBoneRole;
	label: string;
	shortLabel: string;
	group: MotionBoneGroupId;
	parent: MotionBoneRole | null;
	mirror: MotionBoneRole;
}

export const MOTION_BONE_META: Record<MotionBoneRole, MotionBoneMeta> = {
	hips: { role: "hips", label: "Hips / Pelvis", shortLabel: "Hips", group: "core", parent: null, mirror: "hips" },
	spine: { role: "spine", label: "Lower Spine", shortLabel: "Spine", group: "core", parent: "hips", mirror: "spine" },
	spine1: { role: "spine1", label: "Upper Chest", shortLabel: "Chest", group: "core", parent: "spine", mirror: "spine1" },
	neck: { role: "neck", label: "Neck", shortLabel: "Neck", group: "head", parent: "spine1", mirror: "neck" },
	head: { role: "head", label: "Head", shortLabel: "Head", group: "head", parent: "neck", mirror: "head" },
	lClavicle: { role: "lClavicle", label: "L Clavicle", shortLabel: "L Clav", group: "leftArm", parent: "spine1", mirror: "rClavicle" },
	lUpperArm: { role: "lUpperArm", label: "L Upper Arm", shortLabel: "L Arm", group: "leftArm", parent: "lClavicle", mirror: "rUpperArm" },
	lForearm: { role: "lForearm", label: "L Forearm", shortLabel: "L Elbow", group: "leftArm", parent: "lUpperArm", mirror: "rForearm" },
	lHand: { role: "lHand", label: "L Hand", shortLabel: "L Hand", group: "leftArm", parent: "lForearm", mirror: "rHand" },
	rClavicle: { role: "rClavicle", label: "R Clavicle", shortLabel: "R Clav", group: "rightArm", parent: "spine1", mirror: "lClavicle" },
	rUpperArm: { role: "rUpperArm", label: "R Upper Arm", shortLabel: "R Arm", group: "rightArm", parent: "rClavicle", mirror: "lUpperArm" },
	rForearm: { role: "rForearm", label: "R Forearm", shortLabel: "R Elbow", group: "rightArm", parent: "rUpperArm", mirror: "lForearm" },
	rHand: { role: "rHand", label: "R Hand", shortLabel: "R Hand", group: "rightArm", parent: "rForearm", mirror: "lHand" },
	lThigh: { role: "lThigh", label: "L Thigh", shortLabel: "L Thigh", group: "leftLeg", parent: "hips", mirror: "rThigh" },
	lCalf: { role: "lCalf", label: "L Calf / Knee", shortLabel: "L Knee", group: "leftLeg", parent: "lThigh", mirror: "rCalf" },
	lFoot: { role: "lFoot", label: "L Foot", shortLabel: "L Foot", group: "leftLeg", parent: "lCalf", mirror: "rFoot" },
	lToe: { role: "lToe", label: "L Toe", shortLabel: "L Toe", group: "leftLeg", parent: "lFoot", mirror: "rToe" },
	rThigh: { role: "rThigh", label: "R Thigh", shortLabel: "R Thigh", group: "rightLeg", parent: "hips", mirror: "lThigh" },
	rCalf: { role: "rCalf", label: "R Calf / Knee", shortLabel: "R Knee", group: "rightLeg", parent: "rThigh", mirror: "lCalf" },
	rFoot: { role: "rFoot", label: "R Foot", shortLabel: "R Foot", group: "rightLeg", parent: "rCalf", mirror: "lFoot" },
	rToe: { role: "rToe", label: "R Toe", shortLabel: "R Toe", group: "rightLeg", parent: "rFoot", mirror: "lToe" },
};

export const MOTION_BONE_GROUPS: { id: MotionBoneGroupId; label: string; roles: MotionBoneRole[] }[] = [
	{ id: "core", label: "Hips & Spine", roles: ["hips", "spine", "spine1"] },
	{ id: "head", label: "Head & Neck", roles: ["neck", "head"] },
	{ id: "leftArm", label: "Left Arm", roles: ["lClavicle", "lUpperArm", "lForearm", "lHand"] },
	{ id: "rightArm", label: "Right Arm", roles: ["rClavicle", "rUpperArm", "rForearm", "rHand"] },
	{ id: "leftLeg", label: "Left Leg", roles: ["lThigh", "lCalf", "lFoot", "lToe"] },
	{ id: "rightLeg", label: "Right Leg", roles: ["rThigh", "rCalf", "rFoot", "rToe"] },
];

export type MotionEasing =
	| "linear"
	| "easeInOut"
	| "easeOut"
	| "easeIn"
	| "snappy"
	| "step";

export type MotionBaseMode = "rest" | "additive";

export type MotionIkHandleId = "lHand" | "rHand" | "lFoot" | "rFoot";

export interface MotionPose {
	/** Local Euler XYZ degree offsets relative to rest pose (or additive on top of base clip). */
	rotations: Partial<Record<MotionBoneRole, Vec3>>;
	/** Hips translation offset in meters [x, y, z]. */
	hipsOffset: Vec3;
}

export interface MotionKeyframe {
	id: string;
	time: number;
	easing: MotionEasing;
	pose: MotionPose;
	label?: string;
}

export interface MotionProject {
	schemaVersion: 1;
	id: string;
	name: string;
	duration: number;
	fps: 30 | 60;
	bpm: number;
	baseMode: MotionBaseMode;
	keyframes: MotionKeyframe[];
}

export type PosePresetId =
	| "rest"
	| "aPose"
	| "tPose"
	| "idle"
	| "wave"
	| "peace"
	| "handsUp"
	| "crouch"
	| "jump";

export interface ReferenceVideoState {
	url: string | null;
	name: string;
	kind: "video" | "image";
	visible: boolean;
	opacity: number;
	scale: number;
	offsetSec: number;
	x: number;
	y: number;
}

export type MotionGizmoTool = "rotate" | "move";

export function createEmptyMotionPose(): MotionPose {
	return {
		rotations: {},
		hipsOffset: [0, 0, 0],
	};
}

export function cloneMotionPose(pose: MotionPose): MotionPose {
	const rotations: Partial<Record<MotionBoneRole, Vec3>> = {};
	for (const role of MOTION_BONE_ROLES) {
		const v = pose.rotations[role];
		if (v) {
			rotations[role] = [v[0], v[1], v[2]];
		}
	}
	return {
		rotations,
		hipsOffset: [pose.hipsOffset[0], pose.hipsOffset[1], pose.hipsOffset[2]],
	};
}
