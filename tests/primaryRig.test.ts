import { expect, test } from "bun:test";
import * as THREE from "three";
import { SkeletonOverlay } from "../src/engine/SkeletonOverlay";
import {
	detectStowedPropBones,
	isCompanionBone,
	listCompanionRigs,
	resolveBodyHips,
} from "../src/engine/primaryRig";
import { getBuiltInDanceSource } from "../src/engine/BuiltInDances";
import { retargetDanceToInstance } from "../src/engine/DanceRetargeter";
import { SdpAnimator } from "../src/engine/SdpAnimator";
import type { LoadedSdpPack, ParsedChibiInstance, SdpHeader } from "../src/types/sdp";
import type { Slot } from "../src/types/studio";

const penguin = "Bip002/Bip002 Pelvis";
const body = "Bip001/Bip001 Pelvis";

function makeDualRigInstance(): ParsedChibiInstance {
	const scene = new THREE.Group();
	const boneMap: Record<string, THREE.Bone> = {};
	for (const prefix of ["Bip002", "Bip001"]) {
		for (const name of ["Pelvis", "Spine", "Head", "L Thigh", "R Thigh", "L Foot", "R Foot"]) {
			const bone = new THREE.Bone();
			bone.name = `${prefix} ${name}`;
			bone.position.set(
				(prefix === "Bip002" ? 1.2 : 0) + (name.startsWith("L") ? -0.1 : name.startsWith("R") ? 0.1 : 0),
				name === "Head" ? 1.4 : name.endsWith("Foot") ? 0.1 : 0.7,
				0,
			);
			scene.add(bone);
			boneMap[`${prefix}/${prefix} ${name}`] = bone;
		}
	}
	const penguinMesh = {
		userData: { role: "Object001" },
		visible: true,
		skeleton: { bones: [boneMap[penguin]] },
	};
	return {
		variantId: "c322_00",
		scene,
		boneMap,
		bonePaths: Object.keys(boneMap),
		restPoses: [],
		skinnedMeshes: [penguinMesh],
		allMeshes: [penguinMesh],
		pack: { hdr: { hips: body, clips: {}, bones: Object.keys(boneMap) } },
		glbAnimations: [],
	} as unknown as ParsedChibiInstance;
}

test("body joints take priority over the first rig and the header hint", () => {
	const header = { bones: [penguin, body], hips: penguin } as SdpHeader;
	const hips = resolveBodyHips(header, () => ({
		nodes: [
			{ name: "Bip002 Pelvis" },
			{ name: "Bip001 Pelvis" },
			{ skin: 0, extras: { role: "Object001" } },
			{ skin: 1, extras: { role: "skin" } },
		],
		skins: [{ joints: [0] }, { joints: [1] }],
	}));
	expect(hips).toBe(body);
	expect(isCompanionBone("Bip01/Bip01 Pelvis", hips)).toBe(true);
	expect(isCompanionBone(body, hips)).toBe(false);
	expect(isCompanionBone(penguin, penguin)).toBe(false);
});

test("dance tracks target body, companion (Penguin), or both cleanly", () => {
	const instance = makeDualRigInstance();
	const companions = listCompanionRigs(instance);
	expect(companions).toHaveLength(1);
	expect(companions[0].prefix).toBe("Bip002");
	expect(companions[0].label).toBe("Penguin");

	const source = getBuiltInDanceSource("dance:builtin:idol-bounce")!;

	const bodyClip = retargetDanceToInstance(source, instance, "body");
	expect(bodyClip.tracks.find((track) => track.isHips)?.targetPath).toBe(body);
	expect(bodyClip.tracks.length).toBe(7);
	expect(bodyClip.tracks.every((track) => track.targetPath.startsWith("Bip001/"))).toBe(true);

	const companionClip = retargetDanceToInstance(source, instance, "companion");
	expect(companionClip.tracks.find((track) => track.isHips)?.targetPath).toBe(penguin);
	expect(companionClip.tracks.length).toBe(7);
	expect(companionClip.tracks.every((track) => track.targetPath.startsWith("Bip002/"))).toBe(true);

	const bothClip = retargetDanceToInstance(source, instance, "both");
	expect(bothClip.tracks.length).toBe(14);
	expect(bothClip.tracks.some((track) => track.targetPath === body)).toBe(true);
	expect(bothClip.tracks.some((track) => track.targetPath === penguin)).toBe(true);
});

test("stowed embedded prop bones (like Cinderella plushie) auto-hide during dances and respect overrides", () => {
	const scene = new THREE.Group();
	const propBone = new THREE.Bone();
	propBone.name = "P_acc_01";
	propBone.position.set(-1.28, -1.34, 0.28);
	propBone.scale.set(1, 1, 1);
	scene.add(propBone);
	const propPath = "Bip001/Bip001 Pelvis/Bip001 L Hand/P_acc_01";

	// Build a minimal synthetic SDP float buffer with talk_idle shrinking P_acc_01 to 0.113
	const floats = new Float32Array([0.055, -0.036, 0, 0.113, 0.113, 0.113]);
	const pack = {
		variantId: "c511_03",
		baseOffset: 0,
		rawBuffer: floats.buffer,
		glbOffset: 0,
		glbLength: 0,
		hdr: {
			variant: "c511_03",
			glb: [0, 0],
			root: "root",
			hips: body,
			bones: [propPath],
			clips: {
				talk_idle: {
					fps: 30,
					frames: 1,
					duration: 1,
					loop: true,
					humanoid: true,
					off: 0,
					len: floats.byteLength,
					channels: [
						[0, 0, 1, 0],
						[0, 2, 1, 3],
					],
				},
			},
		},
	} as unknown as LoadedSdpPack;

	const instance = {
		variantId: "c511_03",
		scene,
		root: scene,
		hipsNode: null,
		hipsRestHeight: 0.76,
		boneMap: { [propPath]: propBone },
		bonePaths: [propPath],
		restPoses: [
			{
				node: propBone,
				path: propPath,
				position: propBone.position.clone(),
				quaternion: propBone.quaternion.clone(),
				scale: propBone.scale.clone(),
			},
		],
		skinnedMeshes: [],
		allMeshes: [],
		meshRoles: [],
		frontYaw: 0,
		pack,
		glbAnimations: [],
		dispose: () => {},
	} as unknown as ParsedChibiInstance;

	const stowed = detectStowedPropBones(instance);
	expect(stowed).toHaveLength(1);
	expect(stowed[0].key).toBe("bone:P_acc_01");
	expect(stowed[0].label).toBe("Commander Plushie");

	const animator = new SdpAnimator(instance, pack);
	animator.setCustomDance({
		danceId: "dance:builtin:idol-bounce",
		variantId: "c511_03",
		name: "Idol Bounce",
		bpm: 128,
		fps: 30,
		frames: 10,
		duration: 1,
		tracks: [],
	});

	const slot = {
		id: 1,
		actor: "c511_03",
		motion: "dance:builtin:idol-bounce",
		clip: "idle",
		clipChain: [],
		embedded: {},
		weapon: { source: "actorA" },
		accessory: { source: "actorA" },
		rig: {
			rootMode: "ground-scaled",
			danceRigTarget: "body",
			alignFront: "clip",
			mirror: false,
			offset: [0, 0, 0],
			armSpread: 0,
			lookAt: "off",
			lookAtStrength: 0,
			regions: {
				head: "motionB",
				face: "rest",
				leftArm: "motionB",
				rightArm: "motionB",
				torso: "motionB",
				legs: "motionB",
				weapon: "motionB",
			},
			secondaryClip: "idle",
			spring: { enabled: false, stiffness: 50, damping: 50, wind: 0 },
			overrides: {},
			selectedBone: null,
		},
	} as unknown as Slot;

	// Auto mode during dance collapses the floating Commander plushie bone
	animator.evaluate(0.2, slot, false, 0);
	expect(propBone.scale.x).toBeLessThan(0.01);

	// Explicit Show brings it back if the user wants it visible
	slot.embedded["bone:P_acc_01"] = true;
	animator.evaluate(0.2, slot, false, 0);
	expect(propBone.scale.x).toBeCloseTo(1, 3);
});

test("hiding extras preserves the body and restoring respects native clip visibility", () => {
	const allMeshes = ["skin", "Object001", "Box004", "wea001"].map((role) => ({
		userData: { role },
		visible: true,
	}));
	const animator = new SdpAnimator(
		{ allMeshes, bonePaths: [], restPoses: [], glbAnimations: [] } as unknown as ParsedChibiInstance,
		null,
	);
	const slot = {
		embedded: { Object001: false, Box004: false, wea001: false },
	} as unknown as Slot;
	animator.applyVisibility(slot, null, true);
	expect(allMeshes.map((mesh) => mesh.visible)).toEqual([true, false, false, false]);
	animator.applyVisibility(slot, "idle");
	expect(allMeshes.map((mesh) => mesh.visible)).toEqual([true, false, false, false]);
	slot.embedded = {};
	animator.applyVisibility(slot, "idle");
	expect(allMeshes.every((mesh) => mesh.visible)).toBe(true);
});

test("hidden companion joints disappear from overlay and picking, shared bones remain", () => {
	const root = new THREE.Group();
	const friend = new THREE.Bone();
	const shared = new THREE.Bone();
	shared.position.x = 0.5;
	root.add(friend, shared);
	root.updateMatrixWorld();
	const extra = { visible: true, skeleton: { bones: [friend, shared] } };
	const instance = {
		root,
		boneMap: { friend, shared },
		bonePaths: ["friend", "shared"],
		skinnedMeshes: [extra, { visible: true, skeleton: { bones: [shared] } }],
	} as unknown as ParsedChibiInstance;
	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
	const overlay = new SkeletonOverlay();
	overlay.update(instance, null);
	expect(overlay.pickBone(0, 0, camera, instance)).toBe("friend");
	extra.visible = false;
	overlay.update(instance, "friend");
	expect(overlay.pickBone(0, 0, camera, instance)).toBeNull();
	expect(overlay.pickBone(0.5, 0, camera, instance)).toBe("shared");
	overlay.dispose();
});
