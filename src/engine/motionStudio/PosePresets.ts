import {
	cloneMotionPose,
	createEmptyMotionPose,
	MOTION_BONE_META,
	MOTION_BONE_ROLES,
	type MotionPose,
	type PosePresetId,
} from "../../types/motionStudio";

/**
 * Angles are parent-relative XYZ degrees in the character's own axes: +X is their left, +Y up, +Z
 * forward. So +Z lifts the left arm and -Z the right one, +X leans the torso or head forward, and
 * -X swings a leg forward. Chibi arms hang about 32° below horizontal at rest.
 */
export const POSE_PRESETS: {
	id: PosePresetId;
	label: string;
	description: string;
	pose: MotionPose;
}[] = [
	{
		id: "rest",
		label: "Rest",
		description: "Neutral bind pose with every joint at zero",
		pose: createEmptyMotionPose(),
	},
	{
		id: "aPose",
		label: "A-Pose",
		description: "Straight arms angled 45° down",
		pose: {
			rotations: {
				lUpperArm: [0, 0, -13],
				rUpperArm: [0, 0, 13],
			},
			hipsOffset: [0, 0, 0],
		},
	},
	{
		id: "tPose",
		label: "T-Pose",
		description: "Arms straight out to the sides",
		pose: {
			rotations: {
				lUpperArm: [0, 0, 32],
				rUpperArm: [0, 0, -32],
			},
			hipsOffset: [0, 0, 0],
		},
	},
	{
		id: "idle",
		label: "Idle",
		description: "Relaxed stance with soft elbows and a slight head tilt",
		pose: {
			rotations: {
				spine: [2, 0, -1],
				spine1: [1, 3, -1],
				neck: [0, 2, 1],
				head: [3, 4, 4],
				lUpperArm: [0, 6, -34],
				lForearm: [0, -24, -4],
				lHand: [0, -6, -6],
				rUpperArm: [0, -4, 32],
				rForearm: [0, 30, 4],
				rHand: [0, 6, 6],
				lThigh: [-3, 0, 2],
				lCalf: [5, 0, 0],
				lFoot: [-2, 6, -2],
				rThigh: [-1, 0, -2],
				rCalf: [2, 0, 0],
				rFoot: [-1, -6, 2],
			},
			hipsOffset: [0, -0.004, 0],
		},
	},
	{
		id: "wave",
		label: "Wave",
		description: "Right arm raised in a friendly hello",
		pose: {
			rotations: {
				spine: [0, 0, 3],
				spine1: [-2, 4, 4],
				neck: [0, 0, -3],
				head: [2, -4, -9],
				rClavicle: [0, 0, -8],
				rUpperArm: [0, 14, -34],
				rForearm: [0, 12, -62],
				rHand: [0, 0, 14],
				lUpperArm: [0, 8, -32],
				lForearm: [0, -28, -4],
				lThigh: [-5, 0, 2],
				lCalf: [9, 0, 0],
				lFoot: [-4, 8, -2],
			},
			hipsOffset: [0, -0.003, 0],
		},
	},
	{
		id: "peace",
		label: "Peace",
		description: "Hand up beside the face, other hand on the hip",
		pose: {
			rotations: {
				hips: [0, 0, -3],
				spine: [0, 0, 3],
				spine1: [0, -6, 4],
				neck: [0, 2, -2],
				head: [4, 6, -12],
				rUpperArm: [0, 34, 4],
				rForearm: [0, 42, -84],
				rHand: [0, 0, -6],
				lUpperArm: [0, 26, -22],
				lForearm: [0, 6, -92],
				lHand: [0, 0, 20],
				lThigh: [-8, 0, 5],
				lCalf: [16, 0, 0],
				lFoot: [-8, 10, -2],
				rThigh: [0, 0, 3],
				rFoot: [0, -4, 0],
			},
			hipsOffset: [-0.015, -0.004, 0],
		},
	},
	{
		id: "handsUp",
		label: "Hands Up",
		description: "Both arms thrown up in a cheer",
		pose: {
			rotations: {
				spine: [-3, 0, 0],
				spine1: [-5, 0, 0],
				head: [-9, 0, 0],
				lClavicle: [0, 0, 12],
				lUpperArm: [0, -8, 50],
				lForearm: [0, -10, 38],
				lHand: [0, 0, 8],
				rClavicle: [0, 0, -12],
				rUpperArm: [0, 8, -50],
				rForearm: [0, 10, -38],
				rHand: [0, 0, -8],
				lThigh: [0, 0, 4],
				lFoot: [0, 8, -4],
				rThigh: [0, 0, -4],
				rFoot: [0, -8, 4],
			},
			hipsOffset: [0, 0, 0],
		},
	},
	{
		id: "crouch",
		label: "Crouch",
		description: "Knees bent low with arms out for balance",
		pose: {
			rotations: {
				spine: [14, 0, 0],
				spine1: [10, 0, 0],
				neck: [-6, 0, 0],
				head: [-12, 0, 0],
				lUpperArm: [0, -22, 4],
				lForearm: [0, -50, 14],
				rUpperArm: [0, 22, -4],
				rForearm: [0, 50, -14],
				lThigh: [-42, 0, 8],
				lCalf: [84, 0, 0],
				lFoot: [-42, 0, -8],
				rThigh: [-42, 0, -8],
				rCalf: [84, 0, 0],
				rFoot: [-42, 0, 8],
			},
			hipsOffset: [0, -0.2, 0],
		},
	},
	{
		id: "jump",
		label: "Jump",
		description: "Airborne leap with one knee tucked",
		pose: {
			rotations: {
				hips: [-4, 0, 0],
				spine: [4, 0, 0],
				spine1: [-4, 0, 0],
				head: [-8, 0, 4],
				lClavicle: [0, 0, 8],
				lUpperArm: [0, -8, 58],
				lForearm: [0, -14, 24],
				rClavicle: [0, 0, -8],
				rUpperArm: [0, 12, -46],
				rForearm: [0, 18, -36],
				lThigh: [-52, 0, 5],
				lCalf: [88, 0, 0],
				lFoot: [26, 0, 0],
				lToe: [10, 0, 0],
				rThigh: [10, 0, -5],
				rCalf: [34, 0, 0],
				rFoot: [32, 0, 0],
				rToe: [12, 0, 0],
			},
			hipsOffset: [0, 0.24, 0],
		},
	},
];

export function getPosePreset(id: PosePresetId): MotionPose {
	const preset = POSE_PRESETS.find((p) => p.id === id);
	return preset ? cloneMotionPose(preset.pose) : createEmptyMotionPose();
}

/** Avoids `-0`, which serializes and compares oddly. */
function negate(n: number): number {
	return n === 0 ? 0 : -n;
}

/** Reflects a pose across the character's left-right midline. */
export function mirrorMotionPose(pose: MotionPose): MotionPose {
	const mirrored = createEmptyMotionPose();
	for (const role of MOTION_BONE_ROLES) {
		const deg = pose.rotations[role];
		if (deg) {
			mirrored.rotations[MOTION_BONE_META[role].mirror] = [deg[0], negate(deg[1]), negate(deg[2])];
		}
	}
	const [x, y, z] = pose.hipsOffset;
	mirrored.hipsOffset = [negate(x), y, z];
	return mirrored;
}
