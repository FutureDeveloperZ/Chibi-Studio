import { expect, test } from "bun:test";
import * as THREE from "three";
import { classifyBodyRegion, findCanonicalBone, resolveMixerRegion } from "../src/engine/canonicalBones";
import { groundSlotFeet } from "../src/engine/FootIK";
import { SpringBoneSolver } from "../src/engine/SpringBoneSolver";
import type { ParsedChibiInstance } from "../src/types/sdp";

type Joint = [name: string, parent: string, x: number, y: number, z: number];

const JOINTS: Joint[] = [
	["Bip001", "", 0, 0, 0],
	["Bip001 Pelvis", "Bip001", 0, 0.76, 0],
	["Bip001 Spine1", "Bip001 Pelvis", 0, 0.25, 0],
	["Bip001 Head", "Bip001 Spine1", 0, 0.35, 0],
	["Bip001 L Thigh", "Bip001 Pelvis", -0.12, -0.02, 0],
	["Bip001 L Calf", "Bip001 L Thigh", 0, -0.36, 0.02],
	["Bip001 L Foot", "Bip001 L Calf", 0, -0.34, -0.02],
	["Bip001 R Thigh", "Bip001 Pelvis", 0.12, -0.02, 0],
	["Bip001 R Calf", "Bip001 R Thigh", 0, -0.36, 0.02],
	["Bip001 R Foot", "Bip001 R Calf", 0, -0.34, -0.02],
	["hair_01", "Bip001 Head", 0, 0.05, -0.12],
	["hair_02", "hair_01", 0.01, -0.12, -0.03],
	// Not simulated itself, but it rides on hair_02 and carries hair_03.
	["Dummy_clip", "hair_02", 0, -0.1, 0],
	["hair_03", "Dummy_clip", 0, -0.05, 0.01],
	["hair_04", "hair_03", 0, -0.1, 0],
	["skirt_01", "Bip001 Pelvis", 0, -0.05, 0.14],
	["skirt_02", "skirt_01", 0, -0.14, 0.03],
];

function makeInstance(): ParsedChibiInstance {
	const scene = new THREE.Group();
	const boneMap: Record<string, THREE.Object3D> = {};
	const paths = new Map<string, string>();
	for (const [name, parent, x, y, z] of JOINTS) {
		const bone = new THREE.Bone();
		bone.name = name;
		bone.position.set(x, y, z);
		const path = parent ? `${paths.get(parent)}/${name}` : name;
		(parent ? boneMap[paths.get(parent)!] : scene).add(bone);
		paths.set(name, path);
		boneMap[path] = bone;
	}
	new THREE.Group().add(scene);
	scene.updateWorldMatrix(true, true);
	return {
		scene,
		root: scene.children[0],
		hipsRestHeight: 0.76,
		boneMap,
		bonePaths: Object.keys(boneMap),
		restPoses: Object.entries(boneMap).map(([path, node]) => ({
			path,
			node,
			position: node.position.clone(),
			quaternion: node.quaternion.clone(),
			scale: node.scale.clone(),
		})),
		skinnedMeshes: [],
		allMeshes: [],
	} as unknown as ParsedChibiInstance;
}

test("mixer regions are the same on first and repeated lookups", () => {
	const expected = {
		"Bip001/Bip001 Head": "head",
		"Bip001/Bip001 Head/eyeL": "face",
		"Bip001/Bip001 Head/hair_01": "head",
		"Bip002/Bip002 Pelvis/skirt_01": "torso",
		"Bip001/Bip001 L UpperArm/sleeve_01": "leftArm",
		"Bip001/Bip001 R Hand": "rightArm",
		"Bip001/Bip001 L Thigh/ribbon_01": "legs",
		"Bip001/Bip001 Prop1/strap_01": "weapon",
		"": "torso",
	} as const;
	for (let pass = 0; pass < 2; pass++) {
		for (const [path, region] of Object.entries(expected)) {
			expect(resolveMixerRegion(path)).toBe(region);
			const direct = classifyBodyRegion(path);
			if (direct !== "secondary") expect(resolveMixerRegion(path)).toBe(direct);
		}
	}
});

test("canonical bones are resolved once per instance and never leak between models", () => {
	const first = makeInstance();
	const second = makeInstance();
	const head = (i: ParsedChibiInstance) => i.scene.getObjectByName("Bip001 Head");
	expect(findCanonicalBone(first, "bip001 head")).toBe(head(first)!);
	expect(findCanonicalBone(second, "bip001 head")).toBe(head(second)!);
	expect(findCanonicalBone(first, "bip001 tail")).toBeUndefined();

	Object.defineProperty(first, "bonePaths", {
		get: () => {
			throw new Error("searched the bones again");
		},
	});
	expect(findCanonicalBone(first, "bip001 head")).toBe(head(first)!);
	groundSlotFeet(first, () => 0.1);
	const foot = new THREE.Vector3().setFromMatrixPosition(
		findCanonicalBone(first, "bip001 l foot")!.matrixWorld,
	);
	expect(foot.y).toBeGreaterThan(0.1);
});

test("spring solving keeps world matrices current without walking up to the root", () => {
	const instance = makeInstance();
	const solver = new SpringBoneSolver(instance, { enabled: true, stiffness: 30, damping: 30, wind: 60 });
	expect(solver.count).toBe(6);
	const head = findCanonicalBone(instance, "bip001 head")!;
	const sprung = instance.bonePaths.filter((p) => /(?:hair|skirt)_\d+$/.test(p));
	solver.warmup();

	let headUpdates = 0;
	const update = head.updateWorldMatrix;
	head.updateWorldMatrix = function (...args) {
		headUpdates++;
		update.apply(this, args);
	};
	for (let frame = 1; frame <= 30; frame++) {
		solver.restoreBasePose();
		head.rotation.set(Math.sin(frame / 4) * 0.5, frame * 0.05, 0);
		instance.scene.position.x = frame * 0.01;
		headUpdates = 0;
		solver.step(1 / 30);
		expect(headUpdates).toBe(1);

		const held = sprung.map((p) => instance.boneMap[p].matrixWorld.toArray());
		instance.scene.updateWorldMatrix(true, true);
		expect(sprung.map((p) => instance.boneMap[p].matrixWorld.toArray())).toEqual(held);
	}
	expect(instance.scene.getObjectByName("hair_03")!.quaternion.angleTo(new THREE.Quaternion())).toBeGreaterThan(0.01);
});
