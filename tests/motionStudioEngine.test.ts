import { expect, test } from "bun:test";
import * as THREE from "three";
import { BVHLoader } from "three/examples/jsm/loaders/BVHLoader.js";
import { loadDanceSource, retargetDanceToInstance } from "../src/engine/DanceRetargeter";
import {
	exportMotionProjectToBvh,
	saveMotionProjectToDanceLibrary,
	setPosedSkeleton,
} from "../src/engine/motionStudio/BvhExporter";
import {
	applyEasing,
	applyMotionPoseToInstance,
	evaluateMotionPose,
	findAdjacentKeyframes,
	getMotionRig,
	resolveInstanceRoleMap,
} from "../src/engine/motionStudio/MotionEvaluator";
import { getPosePreset, mirrorMotionPose, POSE_PRESETS } from "../src/engine/motionStudio/PosePresets";
import { useStudioStore } from "../src/store/useStudioStore";
import {
	createEmptyMotionPose,
	MOTION_BONE_ROLES,
	type MotionBoneRole,
	type MotionEasing,
	type MotionPose,
	type MotionProject,
} from "../src/types/motionStudio";
import type { BoneRestPose, ParsedChibiInstance } from "../src/types/sdp";

/** Model space faces -Z, like a NIKKE pack. */
const JOINTS: Record<MotionBoneRole, [name: string, parent: string, x: number, y: number, z: number]> = {
	hips: ["Pelvis", "", 0, 0.74, 0],
	spine: ["Spine", "Pelvis", 0, 0.822, 0],
	spine1: ["Spine1", "Spine", 0, 0.962, 0],
	neck: ["Neck", "Spine1", 0, 1.28, 0],
	head: ["Head", "Neck", 0, 1.37, 0],
	// 3ds Max hangs clavicles off the neck on some rigs, unlike the 21-role hierarchy.
	lClavicle: ["L Clavicle", "Neck", -0.04, 1.205, 0],
	lUpperArm: ["L UpperArm", "L Clavicle", -0.15, 1.2, 0],
	lForearm: ["L Forearm", "L UpperArm", -0.355, 1.075, -0.006],
	lHand: ["L Hand", "L Forearm", -0.523, 0.97, -0.024],
	rClavicle: ["R Clavicle", "Neck", 0.04, 1.205, 0],
	rUpperArm: ["R UpperArm", "R Clavicle", 0.15, 1.2, 0],
	rForearm: ["R Forearm", "R UpperArm", 0.355, 1.075, -0.006],
	rHand: ["R Hand", "R Forearm", 0.523, 0.97, -0.024],
	lThigh: ["L Thigh", "Pelvis", -0.132, 0.74, 0],
	lCalf: ["L Calf", "L Thigh", -0.116, 0.38, 0.008],
	lFoot: ["L Foot", "L Calf", -0.101, 0.07, 0.053],
	lToe: ["L Toe0", "L Foot", -0.101, 0.002, -0.054],
	rThigh: ["R Thigh", "Pelvis", 0.132, 0.74, 0],
	rCalf: ["R Calf", "R Thigh", 0.116, 0.38, 0.008],
	rFoot: ["R Foot", "R Calf", 0.101, 0.07, 0.053],
	rToe: ["R Toe0", "R Foot", 0.101, 0.002, -0.054],
};

/** Every bone gets its own arbitrary local axes, as real biped bones do. */
function makeInstance(shift: Partial<Record<MotionBoneRole, number>> = {}): ParsedChibiInstance {
	const scene = new THREE.Group();
	const root = new THREE.Bone();
	root.name = "Bip001";
	root.rotation.set(-Math.PI / 2, 0, 0.4);
	scene.add(root);
	const byName = new Map<string, THREE.Object3D>([["", root]]);
	const boneMap: Record<string, THREE.Object3D> = { Bip001: root };
	MOTION_BONE_ROLES.forEach((role, i) => {
		const [name, parentName, x, y, restZ] = JOINTS[role];
		const z = restZ + (shift[role] ?? 0);
		const parent = byName.get(parentName)!;
		const bone = new THREE.Bone();
		bone.name = `Bip001 ${name}`;
		parent.add(bone);
		const world = new THREE.Matrix4().compose(
			new THREE.Vector3(x, y, z),
			new THREE.Quaternion().setFromEuler(new THREE.Euler(i * 0.7, i * 1.3, i * 0.4)),
			new THREE.Vector3(1, 1, 1),
		);
		parent.updateWorldMatrix(true, false);
		world.premultiply(parent.matrixWorld.clone().invert());
		world.decompose(bone.position, bone.quaternion, bone.scale);
		byName.set(name, bone);
		boneMap[`Bip001/${bone.name}`] = bone;
	});
	const restPoses: BoneRestPose[] = Object.entries(boneMap).map(([path, node]) => ({
		path,
		node,
		position: node.position.clone(),
		quaternion: node.quaternion.clone(),
		scale: node.scale.clone(),
	}));
	scene.updateMatrixWorld(true);
	return {
		variantId: "test",
		scene,
		root,
		hipsNode: boneMap["Bip001/Bip001 Pelvis"],
		hipsRestHeight: 0.74,
		boneMap,
		bonePaths: Object.keys(boneMap),
		restPoses,
		skinnedMeshes: [],
		allMeshes: [],
		meshRoles: [],
		frontYaw: 0,
		pack: null,
		glbAnimations: [],
		dispose: () => {},
	};
}

function restMaps(instance: ParsedChibiInstance) {
	return {
		quats: new Map(instance.restPoses.map((r) => [r.path, r.quaternion])),
		positions: new Map(instance.restPoses.map((r) => [r.path, r.position])),
	};
}

/** Joint positions in the character's own axes: +X left, +Y up, +Z forward. */
function joints(instance: ParsedChibiInstance): Map<MotionBoneRole, THREE.Vector3> {
	instance.scene.updateMatrixWorld(true);
	const out = new Map<MotionBoneRole, THREE.Vector3>();
	for (const [role, { node }] of resolveInstanceRoleMap(instance)) {
		const p = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
		out.set(role, p.set(-p.x, p.y, -p.z));
	}
	return out;
}

function posed(pose: MotionPose, instance = makeInstance()): Map<MotionBoneRole, THREE.Vector3> {
	const rest = restMaps(instance);
	applyMotionPoseToInstance(instance, pose, "rest", rest.quats, rest.positions);
	return joints(instance);
}

function project(
	keys: [time: number, pose: MotionPose, easing?: MotionEasing][],
	duration = 2,
): MotionProject {
	return {
		schemaVersion: 1,
		id: "p",
		name: "Test Motion",
		duration,
		fps: 30,
		bpm: 120,
		baseMode: "rest",
		keyframes: keys.map(([time, pose, easing = "linear"], i) => ({ id: `k${i}`, time, easing, pose })),
	};
}

const turn = (role: MotionBoneRole, x: number, y: number, z: number): MotionPose => ({
	rotations: { [role]: [x, y, z] },
	hipsOffset: [0, 0, 0],
});

test("easings start at 0, end at 1 and never run backwards", () => {
	for (const easing of ["linear", "easeInOut", "easeOut", "easeIn", "snappy", "step"] as const) {
		expect(applyEasing(-1, easing)).toBe(0);
		expect(applyEasing(0, easing)).toBe(0);
		expect(applyEasing(1, easing)).toBe(1);
		let last = 0;
		for (let t = 0; t <= 1; t += 0.05) {
			expect(applyEasing(t, easing)).toBeGreaterThanOrEqual(last);
			last = applyEasing(t, easing);
		}
	}
	expect(applyEasing(0.99, "step")).toBe(0);
});

test("keyframes interpolate, hold at the ends and wrap when looping", () => {
	expect(evaluateMotionPose(project([]), 1)).toEqual(createEmptyMotionPose());
	expect(evaluateMotionPose(project([[1, turn("head", 10, 0, 0)]]), 0).rotations.head).toEqual([10, 0, 0]);

	const end = turn("head", 0, 80, 0);
	end.hipsOffset = [0, 0.2, 0];
	const p = project([[2, end], [0, turn("lHand", 0, 0, 40)]]); // out of order on purpose
	const mid = evaluateMotionPose(p, 1);
	expect(mid.rotations.head![1]).toBeCloseTo(40, 4);
	expect(mid.rotations.lHand![2]).toBeCloseTo(20, 4);
	expect(mid.hipsOffset[1]).toBeCloseTo(0.1, 6);
	expect(evaluateMotionPose(p, 2, true).rotations.head).toEqual([0, 80, 0]);
	expect(evaluateMotionPose(p, 3, true).rotations.head![1]).toBeCloseTo(40, 4);
	expect(evaluateMotionPose(p, 9).rotations.head).toEqual([0, 80, 0]);

	// 350° and 0° are 10° apart, not most of a turn.
	const short = project([[0, turn("head", 0, 350, 0)], [2, turn("head", 0, 0, 0)]]);
	expect(evaluateMotionPose(short, 1).rotations.head![1]).toBeCloseTo(-5, 4);
});

test("adjacent keyframes skip the one under the playhead", () => {
	const p = project([[0, createEmptyMotionPose()], [1, createEmptyMotionPose()], [2, createEmptyMotionPose()]]);
	const at = findAdjacentKeyframes(p, 1);
	expect([at.prev?.id, at.next?.id]).toEqual(["k0", "k2"]);
	expect(findAdjacentKeyframes(p, 0).prev).toBeNull();
});

test("pose angles follow the character's axes whatever the bones' own axes are", () => {
	const rest = posed(createEmptyMotionPose());
	expect(rest.get("lHand")!.distanceTo(new THREE.Vector3(0.523, 0.97, 0.024))).toBeLessThan(1e-4);

	const raised = posed(getPosePreset("tPose"));
	for (const side of ["l", "r"] as const) {
		expect(raised.get(`${side}Hand`)!.y).toBeCloseTo(raised.get(`${side}UpperArm`)!.y, 1);
	}
	expect(posed(turn("lThigh", -45, 0, 0)).get("lCalf")!.z).toBeGreaterThan(0.2);
	expect(posed(turn("spine", 30, 0, 0)).get("head")!.z).toBeGreaterThan(0.2);

	const moved = posed({ rotations: {}, hipsOffset: [0.1, -0.05, 0.2] });
	const shift = moved.get("rFoot")!.clone().sub(rest.get("rFoot")!);
	expect(shift.distanceTo(new THREE.Vector3(0.1, -0.05, 0.2))).toBeLessThan(1e-4);
});

test("turning the neck leaves the arms alone even when clavicles hang off it", () => {
	const rest = posed(createEmptyMotionPose());
	const turned = posed(turn("neck", 0, 40, 0));
	// The joint itself rides on the neck bone; the arm must keep its direction.
	const arm = (j: typeof rest) => j.get("lHand")!.clone().sub(j.get("lUpperArm")!);
	expect(arm(turned).distanceTo(arm(rest))).toBeLessThan(1e-4);
});

test("additive poses build on the sampled clip", () => {
	const instance = makeInstance();
	const { lUpperArm } = Object.fromEntries(resolveInstanceRoleMap(instance));
	const rest = restMaps(instance);
	applyMotionPoseToInstance(instance, turn("lUpperArm", 0, 0, 20), "rest", rest.quats, rest.positions);
	applyMotionPoseToInstance(instance, turn("lUpperArm", 0, 0, 15), "additive", rest.quats, rest.positions);
	const added = lUpperArm.node.quaternion.clone();
	posed(turn("lUpperArm", 0, 0, 35), instance);
	expect(added.angleTo(lUpperArm.node.quaternion)).toBeLessThan(1e-4);
});

test("mirroring reflects every preset, and twice is a no-op", () => {
	expect(POSE_PRESETS).toHaveLength(9);
	for (const { id, pose } of POSE_PRESETS) {
		const mirrored = mirrorMotionPose(pose);
		expect(mirrorMotionPose(mirrored)).toEqual(pose);
		const a = posed(pose);
		const b = posed(mirrored);
		for (const [l, r] of [["lHand", "rHand"], ["lFoot", "rFoot"], ["head", "head"]] as const) {
			const flipped = a.get(l)!.clone().setX(-a.get(l)!.x);
			expect(flipped.distanceTo(b.get(r)!), `${id} ${l}`).toBeLessThan(1e-4);
		}
	}
	getPosePreset("wave").rotations.head![0] = 999;
	expect(getPosePreset("wave").rotations.head![0]).not.toBe(999);
});

test("BVH parses with 21 joints and keeps the pose", () => {
	const text = exportMotionProjectToBvh(project([[0, createEmptyMotionPose()], [2, getPosePreset("crouch")]]));
	expect(text).toContain("Frames: 61");
	const { skeleton, clip } = new BVHLoader().parse(text);
	expect(skeleton.bones.filter((b) => b.name !== "ENDSITE")).toHaveLength(21);
	expect(clip.duration).toBeCloseTo(2, 4);
	const track = clip.tracks.find((t) => t.name === "LeftUpLeg.quaternion")!;
	const last = new THREE.Quaternion().fromArray(track.values, track.values.length - 4);
	const want = new THREE.Quaternion().setFromEuler(
		new THREE.Euler(...getPosePreset("crouch").rotations.lThigh!.map((d) => (d * Math.PI) / 180) as [number, number, number]),
	);
	expect(last.angleTo(want)).toBeLessThan(1e-3);
	expect(exportMotionProjectToBvh(project([]), { sampleFps: 60 })).toContain("Frames: 121");
});

test("a saved motion retargets back to the pose it was made in", async () => {
	for (const preset of POSE_PRESETS) {
		const meta = await saveMotionProjectToDanceLibrary(project([[0, preset.pose]], 1));
		expect(meta).toMatchObject({ category: "imported", format: "bvh", bpm: 120, duration: 1, energy: 0.6 });
		expect(meta.id).toMatch(/^dance:user:[0-9a-f]{12}$/);
		expect(useStudioStore.getState().userDances[0].id).toBe(meta.id);

		const source = (await loadDanceSource(meta.id))!;
		expect([...source.roles.keys()].sort()).toEqual([...MOTION_BONE_ROLES].sort());

		const instance = makeInstance();
		for (const track of retargetDanceToInstance(source, instance).tracks) {
			const node = instance.boneMap[track.targetPath];
			node.quaternion.fromArray(track.quats);
			if (track.positions) node.position.fromArray(track.positions);
		}
		const played = joints(instance);
		const made = posed(preset.pose);
		// Imports are recentred on stage, and get ~8° of arm clearance, so compare legs and head from the hips.
		for (const role of ["lCalf", "lFoot", "rCalf", "rFoot", "head"] as const) {
			const a = played.get(role)!.clone().sub(played.get("hips")!);
			const b = made.get(role)!.clone().sub(made.get("hips")!);
			expect(a.distanceTo(b), `${preset.id} ${role}`).toBeLessThan(0.01);
		}
		expect(played.get("hips")!.y, preset.id).toBeCloseTo(made.get("hips")!.y, 2);
	}
});

test("a dance saved on a chibi whose head sits off-centre keeps its legs where they were posed", async () => {
	const leaning = () => makeInstance({ neck: 0.02, head: 0.11 });
	setPosedSkeleton(getMotionRig(leaning()).restOffsets);
	const meta = await saveMotionProjectToDanceLibrary(project([[0, getPosePreset("crouch")]], 1));
	setPosedSkeleton({});

	const instance = leaning();
	for (const track of retargetDanceToInstance((await loadDanceSource(meta.id))!, instance).tracks) {
		const node = instance.boneMap[track.targetPath];
		node.quaternion.fromArray(track.quats);
		if (track.positions) node.position.fromArray(track.positions);
	}
	const played = joints(instance);
	const made = posed(getPosePreset("crouch"), leaning());
	for (const role of ["hips", "head", "lFoot", "rFoot"] as const) {
		expect(played.get(role)!.distanceTo(made.get(role)!), role).toBeLessThan(0.005);
	}
});
