import * as THREE from "three";
import { saveUserDance, sha12Hex } from "../../services/customAssetStore";
import { useStudioStore } from "../../store/useStudioStore";
import {
	MOTION_BONE_META,
	MOTION_BONE_ROLES,
	type MotionBoneRole,
	type MotionProject,
} from "../../types/motionStudio";
import type { CustomDanceEntry, Vec3 } from "../../types/studio";
import { evaluateMotionPose, type MotionRig, quaternionFromDegrees } from "./MotionEvaluator";

const RAD2DEG = 180 / Math.PI;

interface BvhJoint {
	name: string;
	/** Metres from the parent joint: +X character left, +Y up, +Z forward. */
	offset: Vec3;
	/** Tip of a joint that has no children. */
	end?: Vec3;
}

/**
 * Averaged from NIKKE chibi bind poses, so a saved motion lands on them at close to the same scale
 * and limb angles it was posed in. The elbows are "Elbow" because the dance importer's bone filter
 * rejects any name containing "ear", and "ForeArm" does.
 */
const BVH_JOINTS: Record<MotionBoneRole, BvhJoint> = {
	hips: { name: "Hips", offset: [0, 0.74, 0] },
	spine: { name: "Spine", offset: [0, 0.082, 0] },
	spine1: { name: "Spine1", offset: [0, 0.14, 0] },
	neck: { name: "Neck", offset: [0, 0.318, 0] },
	head: { name: "Head", offset: [0, 0.09, 0], end: [0, 0.42, 0] },
	lClavicle: { name: "LeftShoulder", offset: [0.04, 0.243, 0] },
	lUpperArm: { name: "LeftArm", offset: [0.11, -0.005, 0] },
	lForearm: { name: "LeftElbow", offset: [0.205, -0.125, 0.006] },
	lHand: { name: "LeftHand", offset: [0.168, -0.105, 0.018], end: [0.07, -0.044, 0.008] },
	rClavicle: { name: "RightShoulder", offset: [-0.04, 0.243, 0] },
	rUpperArm: { name: "RightArm", offset: [-0.11, -0.005, 0] },
	rForearm: { name: "RightElbow", offset: [-0.205, -0.125, 0.006] },
	rHand: { name: "RightHand", offset: [-0.168, -0.105, 0.018], end: [-0.07, -0.044, 0.008] },
	lThigh: { name: "LeftUpLeg", offset: [0.132, 0, 0] },
	lCalf: { name: "LeftLeg", offset: [-0.016, -0.36, -0.008] },
	lFoot: { name: "LeftFoot", offset: [-0.015, -0.31, -0.045] },
	lToe: { name: "LeftToeBase", offset: [0, -0.068, 0.107], end: [0, 0, 0.05] },
	rThigh: { name: "RightUpLeg", offset: [-0.132, 0, 0] },
	rCalf: { name: "RightLeg", offset: [0.016, -0.36, -0.008] },
	rFoot: { name: "RightFoot", offset: [0.015, -0.31, -0.045] },
	rToe: { name: "RightToeBase", offset: [0, -0.068, 0.107], end: [0, 0, 0.05] },
};

function num(n: number): string {
	const text = n.toFixed(6);
	return text === "-0.000000" ? "0.000000" : text;
}

type Skeleton = MotionRig["restOffsets"];

let posedSkeleton: Skeleton = {};

/**
 * Fits dances saved from now on to the chibi they're posed on. The retargeter lines limbs up with the
 * file's rest skeleton, so sharing one makes the dance play back just as it looked in the editor.
 */
export function setPosedSkeleton(offsets: Skeleton): void {
	posedSkeleton = offsets;
}

/** Writes one joint and everything below it, noting the order the motion rows must follow. */
function writeJoint(
	role: MotionBoneRole,
	depth: number,
	skeleton: Skeleton,
	lines: string[],
	order: MotionBoneRole[],
): void {
	const joint = BVH_JOINTS[role];
	const offset = skeleton[role] ?? joint.offset;
	const pad = "\t".repeat(depth);
	const inner = `${pad}\t`;
	order.push(role);
	lines.push(
		`${pad}${depth === 0 ? "ROOT" : "JOINT"} ${joint.name}`,
		`${pad}{`,
		`${inner}OFFSET ${offset.map(num).join(" ")}`,
		depth === 0
			? `${inner}CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation`
			: `${inner}CHANNELS 3 Zrotation Xrotation Yrotation`,
	);
	for (const child of MOTION_BONE_ROLES) {
		if (MOTION_BONE_META[child].parent === role) writeJoint(child, depth + 1, skeleton, lines, order);
	}
	if (joint.end) {
		lines.push(
			`${inner}End Site`,
			`${inner}{`,
			`${inner}\tOFFSET ${joint.end.map(num).join(" ")}`,
			`${inner}}`,
		);
	}
	lines.push(`${pad}}`);
}

/**
 * Bakes a project to BVH, in metres. The root's position channels are added to its OFFSET, as
 * Three.js' `BVHLoader` reads them.
 */
export function exportMotionProjectToBvh(
	project: MotionProject,
	options?: { sampleFps?: 30 | 60; skeleton?: Skeleton },
): string {
	const fps = options?.sampleFps ?? project.fps;
	const frames = Math.max(2, Math.round(project.duration * fps) + 1);

	const lines = ["HIERARCHY"];
	const order: MotionBoneRole[] = [];
	writeJoint("hips", 0, options?.skeleton ?? {}, lines, order);
	lines.push("MOTION", `Frames: ${frames}`, `Frame Time: ${(1 / fps).toFixed(8)}`);

	const quat = new THREE.Quaternion();
	const euler = new THREE.Euler();
	const previous = new Map<MotionBoneRole, Vec3>();
	for (let f = 0; f < frames; f++) {
		const pose = evaluateMotionPose(project, Math.min(f / fps, project.duration));
		const row: number[] = [...pose.hipsOffset];
		for (const role of order) {
			euler.setFromQuaternion(quaternionFromDegrees(pose.rotations[role], quat), "ZXY");
			const channels: Vec3 = [euler.z * RAD2DEG, euler.x * RAD2DEG, euler.y * RAD2DEG];
			// Carry on past ±180° instead of jumping, for apps that blend the channels one by one.
			const before = previous.get(role);
			if (before) {
				for (let i = 0; i < 3; i++) channels[i] += 360 * Math.round((before[i] - channels[i]) / 360);
			}
			previous.set(role, channels);
			row.push(...channels);
		}
		lines.push(row.map(num).join(" "));
	}
	return `${lines.join("\n")}\n`;
}

function displayName(project: MotionProject): string {
	return project.name.trim() || "Untitled Motion";
}

function bvhFileName(project: MotionProject): string {
	const safe = displayName(project)
		.replace(/[^\p{L}\p{N}]+/gu, "-")
		.replace(/^-+|-+$/g, "");
	return `${safe || "motion"}.bvh`;
}

/** Bakes a project into the dance library, where any chibi can play it. */
export async function saveMotionProjectToDanceLibrary(project: MotionProject): Promise<CustomDanceEntry> {
	const buffer = new TextEncoder().encode(
		exportMotionProjectToBvh(project, { skeleton: posedSkeleton }),
	).buffer;
	const meta: CustomDanceEntry = {
		id: `dance:user:${await sha12Hex(buffer)}`,
		name: displayName(project),
		category: "imported",
		format: "bvh",
		bpm: project.bpm,
		duration: project.duration,
		tags: ["motion-studio", "custom"],
		energy: 0.6,
		bytes: buffer.byteLength,
		createdAt: Date.now(),
	};
	await saveUserDance({ meta, buffer, fileName: bvhFileName(project) });
	useStudioStore.getState().addUserDance(meta);
	return meta;
}

export function downloadMotionProjectBvh(project: MotionProject): void {
	const url = URL.createObjectURL(
		new Blob([exportMotionProjectToBvh(project)], { type: "text/plain;charset=utf-8" }),
	);
	const link = document.createElement("a");
	link.href = url;
	link.download = bvhFileName(project);
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
