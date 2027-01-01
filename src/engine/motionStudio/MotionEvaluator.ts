import * as THREE from "three";
import {
	cloneMotionPose,
	createEmptyMotionPose,
	MOTION_BONE_META,
	MOTION_BONE_ROLES,
	type MotionBaseMode,
	type MotionBoneRole,
	type MotionEasing,
	type MotionKeyframe,
	type MotionPose,
	type MotionProject,
} from "../../types/motionStudio";
import type { ParsedChibiInstance } from "../../types/sdp";
import type { Vec3 } from "../../types/studio";
import { computeBindWorldFrames } from "../BodyColliders";
import { canonicalBoneKey } from "../canonicalBones";
import { buildCanonicalBasis, ROLE_TO_BIPED_CANON } from "../DanceRetargeter";
import { isCompanionBone } from "../primaryRig";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
/** Keys this close to the playhead count as being under it. */
const KEY_EPSILON = 1e-3;

const _euler = new THREE.Euler();
const _qa = new THREE.Quaternion();
const _qb = new THREE.Quaternion();
const _offset = new THREE.Vector3();

export function quaternionFromDegrees(deg: Vec3 | undefined, out: THREE.Quaternion): THREE.Quaternion {
	if (!deg) return out.identity();
	return out.setFromEuler(
		_euler.set(deg[0] * DEG2RAD, deg[1] * DEG2RAD, deg[2] * DEG2RAD, "XYZ"),
	);
}

export function degreesFromQuaternion(q: THREE.Quaternion): Vec3 {
	_euler.setFromQuaternion(q, "XYZ");
	return [_euler.x * RAD2DEG, _euler.y * RAD2DEG, _euler.z * RAD2DEG];
}

// ── Keyframe interpolation ────────────────────────────────────────────────────

export function applyEasing(t: number, easing: MotionEasing): number {
	const x = Math.max(0, Math.min(1, t));
	switch (easing) {
		case "linear":
			return x;
		case "easeInOut":
			return x * x * (3 - 2 * x);
		case "easeOut":
			return 1 - (1 - x) ** 2;
		case "easeIn":
			return x * x;
		case "snappy":
			return x < 0.5 ? 16 * x ** 5 : 1 - (2 - 2 * x) ** 5 / 2;
		case "step":
			return x < 1 ? 0 : 1;
		default: {
			const _exhaustive: never = easing;
			return _exhaustive;
		}
	}
}

/**
 * The pose at `time`. A keyframe's easing shapes the move from it to the next one. The first and last
 * keys hold outside their range. With `loop`, times beyond the duration wrap around.
 */
export function evaluateMotionPose(project: MotionProject, time: number, loop = false): MotionPose {
	const { duration, keyframes } = project;
	let t = Number.isFinite(time) ? time : 0;
	// The last frame stays reachable: only wrap once the playhead is past it.
	if (loop && duration > 0 && (t < 0 || t > duration)) t = ((t % duration) + duration) % duration;
	t = Math.max(0, Math.min(duration, t));

	let from: MotionKeyframe | null = null;
	let to: MotionKeyframe | null = null;
	for (const key of keyframes) {
		if (key.time <= t) {
			if (!from || key.time >= from.time) from = key;
		} else if (!to || key.time < to.time) {
			to = key;
		}
	}
	if (!from || !to) {
		const held = from ?? to;
		return held ? cloneMotionPose(held.pose) : createEmptyMotionPose();
	}

	const mix = applyEasing((t - from.time) / (to.time - from.time), from.easing);
	if (mix <= 0) return cloneMotionPose(from.pose);

	const pose = createEmptyMotionPose();
	for (const role of MOTION_BONE_ROLES) {
		const a = from.pose.rotations[role];
		const b = to.pose.rotations[role];
		if (!a && !b) continue;
		quaternionFromDegrees(a, _qa).slerp(quaternionFromDegrees(b, _qb), mix);
		pose.rotations[role] = degreesFromQuaternion(_qa);
	}
	const a = from.pose.hipsOffset;
	const b = to.pose.hipsOffset;
	pose.hipsOffset = [
		a[0] + (b[0] - a[0]) * mix,
		a[1] + (b[1] - a[1]) * mix,
		a[2] + (b[2] - a[2]) * mix,
	];
	return pose;
}

/** The nearest keys strictly before and after `time`, skipping one right under the playhead. */
export function findAdjacentKeyframes(
	project: MotionProject,
	time: number,
): { prev: MotionKeyframe | null; next: MotionKeyframe | null } {
	let prev: MotionKeyframe | null = null;
	let next: MotionKeyframe | null = null;
	for (const key of project.keyframes) {
		if (key.time < time - KEY_EPSILON) {
			if (!prev || key.time > prev.time) prev = key;
		} else if (key.time > time + KEY_EPSILON) {
			if (!next || key.time < next.time) next = key;
		}
	}
	return { prev, next };
}

// ── Rig binding ───────────────────────────────────────────────────────────────

/** The character's own body bones by role. Companion rigs are left out, as in `DanceRetargeter`. */
export function resolveInstanceRoleMap(
	instance: ParsedChibiInstance,
): Map<MotionBoneRole, { path: string; node: THREE.Object3D }> {
	const pathByCanon = new Map<string, string>();
	for (const path of instance.bonePaths) {
		if (isCompanionBone(path, instance.pack?.hdr.hips)) continue;
		const canon = canonicalBoneKey(path);
		if (canon && !pathByCanon.has(canon)) pathByCanon.set(canon, path);
	}
	const roles = new Map<MotionBoneRole, { path: string; node: THREE.Object3D }>();
	for (const role of MOTION_BONE_ROLES) {
		const path = pathByCanon.get(ROLE_TO_BIPED_CANON[role]);
		const node = path ? instance.boneMap[path] : undefined;
		if (path && node) roles.set(role, { path, node });
	}
	return roles;
}

export interface MotionRigBone {
	role: MotionBoneRole;
	path: string;
	node: THREE.Object3D;
	/** The nearest posed bone above this one in the real hierarchy, which can differ from the role's. */
	ancestor: MotionBoneRole | null;
	/** Unposed nodes between `ancestor` and this bone, topmost first. */
	between: THREE.Object3D[];
	/** Turns the bone's parent space at rest into the character's own axes. */
	toCanon: THREE.Quaternion;
	fromCanon: THREE.Quaternion;
	/** Turns a move in the character's own axes into the bone's parent space. */
	offsetToParent: THREE.Matrix3;
}

export interface MotionRig {
	/** Parents before children. */
	bones: MotionRigBone[];
	byRole: Map<MotionBoneRole, MotionRigBone>;
	/** Turns the character's own axes into the model's. */
	canonToModel: THREE.Quaternion;
	/** Each bone's rest position from its role's parent, in the character's own axes. */
	restOffsets: Partial<Record<MotionBoneRole, Vec3>>;
}

const rigCache = new WeakMap<ParsedChibiInstance, MotionRig>();

export function getMotionRig(instance: ParsedChibiInstance): MotionRig {
	const cached = rigCache.get(instance);
	if (cached) return cached;

	const roles = resolveInstanceRoleMap(instance);
	const bind = computeBindWorldFrames(instance);
	const bindPos = (fallback: THREE.Vector3, ...candidates: MotionBoneRole[]): THREE.Vector3 => {
		for (const role of candidates) {
			const node = roles.get(role)?.node;
			const pos = node && bind.get(node)?.pos;
			if (pos) return pos;
		}
		return fallback;
	};
	// Same basis as DanceRetargeter, so a saved motion plays back along the axes it was posed in.
	const modelToCanon = buildCanonicalBasis(
		bindPos(new THREE.Vector3(0, 0.76, 0), "hips"),
		bindPos(new THREE.Vector3(0, 1.35, 0), "head", "neck", "spine1"),
		bindPos(new THREE.Vector3(-0.13, 0.73, 0), "lThigh"),
		bindPos(new THREE.Vector3(0.13, 0.73, 0), "rThigh"),
	);
	const canonToModel = modelToCanon.clone().invert();

	const roleByNode = new Map<THREE.Object3D, MotionBoneRole>();
	for (const [role, { node }] of roles) roleByNode.set(node, role);

	const restOffsets: MotionRig["restOffsets"] = {};
	for (const [role, { node }] of roles) {
		const parent = MOTION_BONE_META[role].parent;
		const parentNode = parent && roles.get(parent)?.node;
		const pos = bind.get(node)?.pos;
		const parentPos = parentNode && bind.get(parentNode)?.pos;
		if (pos && parentPos) {
			const offset = pos.clone().sub(parentPos).applyQuaternion(modelToCanon);
			restOffsets[role] = [offset.x, offset.y, offset.z];
		}
	}

	const bones: MotionRigBone[] = [];
	for (const [role, { path, node }] of roles) {
		const between: THREE.Object3D[] = [];
		let above = node.parent;
		while (above && !roleByNode.has(above)) {
			between.unshift(above);
			above = above.parent;
		}
		const ancestor = above ? (roleByNode.get(above) ?? null) : null;
		const parentBind = node.parent ? bind.get(node.parent) : undefined;
		const toCanon = modelToCanon.clone();
		const offsetToParent = new THREE.Matrix3();
		if (parentBind) {
			toCanon.multiply(parentBind.quat).normalize();
			offsetToParent.setFromMatrix4(parentBind.matrix).invert();
		}
		offsetToParent.multiply(
			new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(canonToModel)),
		);
		bones.push({
			role,
			path,
			node,
			ancestor,
			between: ancestor ? between : [],
			toCanon,
			fromCanon: toCanon.clone().invert(),
			offsetToParent,
		});
	}

	const rig = { bones, byRole: new Map(bones.map((b) => [b.role, b])), canonToModel, restOffsets };
	rigCache.set(instance, rig);
	return rig;
}

/**
 * A pose worked out for one rig. Rotations follow the 21-role hierarchy, and `carry` makes up for
 * rigs that parent a bone elsewhere (a clavicle on the neck, say), so a pose looks the same on all.
 */
export class PoseSolution {
	/** Every role's turn away from rest in the character's axes, parents included. */
	readonly turns = new Map<MotionBoneRole, THREE.Quaternion>();
	private readonly carries = new Map<MotionBoneRole, THREE.Quaternion>();

	constructor() {
		for (const role of MOTION_BONE_ROLES) {
			this.turns.set(role, new THREE.Quaternion());
			this.carries.set(role, new THREE.Quaternion());
		}
	}

	solve(rig: MotionRig, pose: MotionPose): this {
		for (const role of MOTION_BONE_ROLES) {
			const turn = quaternionFromDegrees(pose.rotations[role], this.turn(role));
			const parent = MOTION_BONE_META[role].parent;
			if (parent) turn.premultiply(this.turn(parent));
		}
		for (const { role, ancestor } of rig.bones) {
			const parent = MOTION_BONE_META[role].parent;
			const carry = this.carry(role).identity();
			if (ancestor === parent) continue;
			if (ancestor) carry.copy(this.turn(ancestor)).invert();
			if (parent) carry.multiply(this.turn(parent));
		}
		return this;
	}

	turn(role: MotionBoneRole): THREE.Quaternion {
		return this.turns.get(role)!;
	}

	carry(role: MotionBoneRole): THREE.Quaternion {
		return this.carries.get(role)!;
	}
}

/** The turn to put in front of a bone's base quaternion to pose it. */
export function parentSpaceDelta(
	bone: MotionRigBone,
	pose: MotionPose,
	solution: PoseSolution,
	out: THREE.Quaternion,
): THREE.Quaternion {
	return quaternionFromDegrees(pose.rotations[bone.role], out)
		.premultiply(solution.carry(bone.role))
		.premultiply(bone.fromCanon)
		.multiply(bone.toCanon);
}

const sharedSolution = new PoseSolution();
const _delta = new THREE.Quaternion();

/**
 * Poses a chibi. `"rest"` first puts back every bone listed in the rest maps; `"additive"` builds on
 * whatever the bones hold now, so call it once per freshly sampled frame.
 */
export function applyMotionPoseToInstance(
	instance: ParsedChibiInstance,
	pose: MotionPose,
	baseMode: MotionBaseMode,
	restLocalQuats: Map<string, THREE.Quaternion>,
	restLocalPos: Map<string, THREE.Vector3>,
): void {
	if (baseMode === "rest") {
		for (const [path, quat] of restLocalQuats) instance.boneMap[path]?.quaternion.copy(quat);
		for (const [path, pos] of restLocalPos) instance.boneMap[path]?.position.copy(pos);
	}

	const rig = getMotionRig(instance);
	sharedSolution.solve(rig, pose);
	for (const bone of rig.bones) {
		parentSpaceDelta(bone, pose, sharedSolution, _delta);
		bone.node.quaternion.premultiply(_delta).normalize();
	}
	const hips = rig.byRole.get("hips");
	if (hips) {
		hips.node.position.add(_offset.fromArray(pose.hipsOffset).applyMatrix3(hips.offsetToParent));
	}
	instance.scene.updateWorldMatrix(true, true);
}
