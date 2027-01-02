import { expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { SceneManager } from "../src/engine/SceneManager";
import { prepareExportMaterials } from "../src/engine/ShadingPipeline";
import { STAGE_LIGHT_GLSL } from "../src/engine/StageLighting";
import { StageManager } from "../src/engine/StageManager";
import * as library from "../src/services/chibiLibrary";
import { deleteUserStageRecord, saveUserStage } from "../src/services/customAssetStore";
import { createDefaultStageElementOverride, useStudioStore } from "../src/store/useStudioStore";
import type { Stage3DSettings, StageElementInfo, StageElementOverride } from "../src/types/studio";

const settings: Stage3DSettings = {
	activeId: null, activeSpawnId: null, status: "idle", scale: 1, rotationY: 0,
	floorOffset: 0, exposure: 1, fogEnabled: false, fogDensity: 0, fogColor: "#000000",
};

// A solid triangle under two BLEND overlays, one attached to a bone and one unlit.
// Use a binary GLB so the real loader can run without a browser or network.
function stageGlb({ animated = true, baked = false, shared = false } = {}): ArrayBuffer {
	const data = new Float32Array([
		-2, 0, -2, 0, 0, 2, 2, 0, -2, // positions
		0, 2, 0, 1, // two different loop lengths
		0, 1, 0, 0, 3, 0, // translations
		1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, // weights
		0, 0, 0, // joint indices (12 bytes)
	]);
	const animation = (node: number, input: number) => ({
		channels: [{ sampler: 0, target: { node, path: "translation" } }],
		samplers: [{ input, output: 3 }],
	});
	const blend = { alphaMode: "BLEND", pbrMetallicRoughness: { baseColorFactor: [0.37, 1, 1, 0.35] } };
	const json = new TextEncoder().encode(JSON.stringify({
		asset: { version: "2.0" },
		extensionsUsed: ["KHR_materials_unlit"],
		buffers: [{ byteLength: data.byteLength }],
		bufferViews: [
			{ buffer: 0, byteOffset: 0, byteLength: 36 },
			{ buffer: 0, byteOffset: 36, byteLength: 40 },
			{ buffer: 0, byteOffset: 76, byteLength: 48 },
			{ buffer: 0, byteOffset: 124, byteLength: 12 },
		],
		accessors: [
			{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-2, 0, -2], max: [2, 0, 2] },
			{ bufferView: 1, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [2] },
			{ bufferView: 1, byteOffset: 8, componentType: 5126, count: 2, type: "SCALAR", min: [0], max: [1] },
			{ bufferView: 1, byteOffset: 16, componentType: 5126, count: 2, type: "VEC3" },
			{ bufferView: 2, componentType: 5126, count: 3, type: "VEC4" },
			{ bufferView: 3, componentType: 5121, count: 3, type: "VEC4" },
		],
		materials: [
			baked ? { extras: { ds: { packed: true } } } : {},
			blend,
			{ ...blend, extensions: { KHR_materials_unlit: {} } },
		],
		meshes: [
			{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] },
			{ primitives: [{ attributes: { POSITION: 0, WEIGHTS_0: 4, JOINTS_0: 5 }, material: 1 }] },
			{ primitives: [{ attributes: { POSITION: 0 }, material: 2 }] },
		],
		skins: [{ joints: [3] }],
		nodes: [
			{ name: "Deck", mesh: 0 }, { name: "Banner", mesh: 1, skin: 0 },
			{ name: "Glow", mesh: 2 }, { name: "Joint" },
			...(shared ? [{ name: "Trim", mesh: 1, skin: 0 }] : []),
		],
		animations: animated ? [animation(3, 1), animation(2, 2)] : [],
		scenes: [{ nodes: shared ? [0, 1, 2, 3, 4] : [0, 1, 2, 3] }], scene: 0,
	}));
	const padded = Math.ceil(json.length / 4) * 4;
	const buffer = new ArrayBuffer(28 + padded + data.byteLength);
	new Uint32Array(buffer, 0, 5).set([0x46546c67, 2, buffer.byteLength, padded, 0x4e4f534a]);
	new Uint8Array(buffer, 20, padded).fill(32).set(json);
	new Uint32Array(buffer, 20 + padded, 2).set([data.byteLength, 0x004e4942]);
	new Float32Array(buffer, 28 + padded).set(data);
	return buffer;
}

function mixersOf(manager: StageManager): THREE.AnimationMixer[] {
	const { stageMixer, elements } = manager as unknown as {
		stageMixer: THREE.AnimationMixer | null;
		elements: Map<string, { mixer: THREE.AnimationMixer | null }>;
	};
	return [stageMixer, ...Array.from(elements.values(), (el) => el.mixer)]
		.filter((mixer): mixer is THREE.AnimationMixer => mixer !== null);
}

for (const format of ["glb", "pack", "library"] as const) {
	test(`${format} plays every clip at absolute timeline time and releases it on clear`, async () => {
		const manager = new StageManager();
		const scene = new THREE.Scene();
		scene.add(manager.group);
		const glb = stageGlb({ baked: format === "library" });
		const id = format === "library" ? library.libraryStageId("test") : `stage3d:user:test-${format}`;
		const entry = { id, name: "Test", game: "Test", file: "test.glb", bytes: glb.byteLength };
		const fetchStage = spyOn(library, "fetchLibraryStage").mockResolvedValue({ entry, glb });
		try {
			if (format !== "library") {
				await saveUserStage({
					meta: { ...entry, format, createdAt: 0 }, fileName: entry.file, buffer: glb,
					packMeta: format === "pack" ? library.libraryStagePackMeta(entry) : undefined,
				});
			}
			await manager.loadStage(id, settings, scene);
			const mixers = mixersOf(manager);
			expect(mixers.map((m) => m.stats.actions.inUse)).toEqual([1, 1]);
			const banner = scene.getObjectByName("Banner") as THREE.SkinnedMesh;
			const glow = scene.getObjectByName("Glow") as THREE.Mesh;
			const joint = banner.skeleton.bones[0];
			expect(joint.position.y).toBe(1);
			expect(glow.position.y).toBe(1);
			expect(banner.frustumCulled).toBe(false);
			for (const t of [0.25, 1, 1.5, 2, 4.75, 4.75, 0.5, 10000.25, 0]) {
				manager.update(t, 0);
				// The same matrix and skinning refresh WebGLRenderer performs before drawing.
				scene.updateMatrixWorld();
				banner.skeleton.update();
				expect(joint.position.y).toBeCloseTo(1 + t % 2, 6);
				expect(banner.skeleton.boneMatrices![13]).toBeCloseTo(1 + t % 2, 6);
				expect(glow.matrixWorld.elements[13]).toBeCloseTo(1 + 2 * (t % 1), 6);
			}
			expect(manager.groundAt(0, 0)).toBeCloseTo(0, 6);
			const deck = scene.getObjectByName("Deck") as THREE.Mesh;
			expect(deck.receiveShadow).toBe(true);
			if (format === "library") expect(deck.material).toBeInstanceOf(THREE.RawShaderMaterial);
			expect(banner.material).toBeInstanceOf(THREE.MeshStandardMaterial);
			expect(glow.material).toBeInstanceOf(THREE.MeshBasicMaterial);
			for (const exposure of [0.5, 2, 1]) {
				manager.applySettings({ ...settings, exposure }, scene);
				for (const mesh of [banner, glow]) {
					const mat = mesh.material as THREE.MeshStandardMaterial | THREE.MeshBasicMaterial;
					expect(mat.color.r).toBeCloseTo(0.37 * exposure, 6);
					expect(mat.opacity).toBeCloseTo(0.35);
					expect(mat.transparent).toBe(true);
					expect(mat.depthWrite).toBe(false);
					expect(mesh.receiveShadow).toBe(false);
				}
			}
			banner.geometry.addEventListener("dispose", () => {
				expect(mixersOf(manager)).toEqual([]);
				for (const mixer of mixers) expect(mixer.stats.actions.total).toBe(0);
			});
			manager.clearStage(scene);
			expect(mixersOf(manager)).toEqual([]);
			for (const mixer of mixers) expect(mixer.stats.actions.total).toBe(0);
			for (const mixer of mixers) expect(mixer.stats.bindings.total).toBe(0);
			manager.update(0.5, 0);
			expect(glow.position.y).toBe(0);
		} finally {
			fetchStage.mockRestore();
			manager.dispose(scene);
			if (format !== "library") await deleteUserStageRecord(id);
		}
	});
}

test("switching to a static stage leaves no mixer or old bindings", async () => {
	const manager = new StageManager();
	const scene = new THREE.Scene();
	const id = library.libraryStageId("switch");
	const entry = { id, name: "Test", game: "Test", file: "test.glb", bytes: 0 };
	const fetchStage = spyOn(library, "fetchLibraryStage")
		.mockResolvedValueOnce({ entry, glb: stageGlb() })
		.mockResolvedValueOnce({ entry, glb: stageGlb({ animated: false }) });
	try {
		await manager.loadStage(id, settings, scene);
		const mixers = mixersOf(manager);
		manager.update(0.75, 0);
		await manager.loadStage(id, settings, scene);
		for (const mixer of mixers) expect(mixer.stats.actions.total).toBe(0);
		expect(mixersOf(manager)).toEqual([]);
		manager.update(0.75, 0);
		expect(manager.group.getObjectByName("Glow")!.position.y).toBe(0);
	} finally {
		fetchStage.mockRestore();
		manager.dispose(scene);
	}
});

test("a skin and its sibling joint are one editable element, independent of the floor and other clips", async () => {
	const scene = new THREE.Scene();
	const manager = new StageManager();
	scene.add(manager.group);
	const id = library.libraryStageId("skin");
	const entry = { id, name: "Test", game: "Test", file: "test.glb", bytes: 0 };
	const fetchStage = spyOn(library, "fetchLibraryStage").mockResolvedValue({ entry, glb: stageGlb() });
	let elements: StageElementInfo[] = [];
	try {
		await manager.loadStage(id, settings, scene, (patch) => {
			if (patch.discoveredElements) elements = patch.discoveredElements;
		});
		const find = (name: string) => elements.find((el) => el.name === name)!;
		expect(elements).toHaveLength(3);
		const banner = find("Banner");
		const glow = find("Glow");
		const deck = find("Deck");
		expect(banner).toMatchObject({ kind: "animated", skinned: true, meshCount: 1, duration: 2 });
		expect(glow).toMatchObject({ kind: "animated", skinned: false, duration: 1 });
		expect(deck).toMatchObject({ kind: "prop", animated: false, duration: 0, clipNames: [] });
		const mesh = scene.getObjectByName("Banner") as THREE.SkinnedMesh;
		const bone = mesh.skeleton.bones[0];
		expect(manager.findElementIdForObject(mesh)).toBe(banner.id);
		expect(manager.findElementIdForObject(bone)).toBe(banner.id);
		expect(manager.findElementIdForObject(scene)).toBeNull();
		const offset = manager.getElementObject(banner.id)!;
		expect(manager.findElementIdForObject(offset.parent)).toBeNull();
		const patch = (value: Partial<StageElementOverride>) => manager.applyElementOverrides({
			...settings, elements: { [banner.id]: { ...createDefaultStageElementOverride(), ...value } },
		});
		patch({ visible: false });
		expect(offset.visible).toBe(false);
		const visible: THREE.Object3D[] = [];
		scene.traverseVisible((obj) => visible.push(obj));
		expect(visible).not.toContain(mesh);
		expect(visible).not.toContain(bone);
		expect(visible).toContain(scene.getObjectByName("Glow"));
		patch({ position: [1, 2, 3], rotation: [0, 90, 0], scale: [2, 1, 1] });
		expect(offset.visible).toBe(true);
		for (const t of [0.5, 1.75, 0.1]) {
			manager.update(t, 0);
			expect(offset.position.toArray()).toEqual([1, 2, 3]);
			expect(offset.rotation.y).toBeCloseTo(Math.PI / 2);
			expect(offset.scale.toArray()).toEqual([2, 1, 1]);
			const bounds = manager.getElementWorldBounds(banner.id)!;
			expect(bounds.getCenter(new THREE.Vector3()).y).toBeCloseTo(3 + t);
			expect(bounds.getSize(new THREE.Vector3()).z).toBeCloseTo(8);
		}
		manager.applyElementOverrides(settings);
		expect(offset.position.length()).toBe(0);
		expect(offset.scale.toArray()).toEqual([1, 1, 1]);
		manager.clearStage(scene);
		expect(elements).toEqual([]);
		expect(manager.getElementObject(banner.id)).toBeNull();
		expect(manager.getElementWorldBounds(glow.id)).toBeNull();
		expect(manager.findElementIdForObject(mesh)).toBeNull();
	} finally {
		fetchStage.mockRestore();
		manager.dispose(scene);
	}
});

test("shared timelines split by element, preserve unrelated tracks and scrub deterministically", () => {
	const scene = new THREE.Scene();
	const manager = new StageManager();
	scene.add(manager.group);
	const root = new THREE.Group();
	const container = new THREE.Group();
	container.name = "timeline_interaction";
	root.add(container);
	const mesh = (name: string) => {
		const obj = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
		obj.name = name;
		return obj;
	};
	const ball = mesh("Mirror_Ball_var_01");
	const second = mesh("Mirror_Ball_baked_02");
	const group = new THREE.Group();
	group.name = "Balloon_01";
	group.add(mesh("String"), mesh("Balloon"));
	const sky = mesh("Skybox");
	const light = new THREE.PointLight();
	light.name = "Light";
	container.add(ball, second, group, sky, light);
	const track = (node: THREE.Object3D, end: number) =>
		new THREE.NumberKeyframeTrack(node.name + ".position[x]", [0, 2], [0, end]);
	const clips = [
		new THREE.AnimationClip("Dance", 2, [track(ball, 2), track(second, 4), track(light, 6)]),
		new THREE.AnimationClip("Jump", 2, [track(ball, 10)]),
		new THREE.AnimationClip("Still", 0, [new THREE.NumberKeyframeTrack(ball.name + ".position[x]", [0], [7])]),
	];
	const internals = manager as unknown as {
		mountImportedStage: (root: THREE.Group, clips: THREE.AnimationClip[]) => void;
		discoveredElements: StageElementInfo[];
	};
	try {
		internals.mountImportedStage(root, clips);
		manager.applySettings(settings, scene);
		const elements = internals.discoveredElements;
		expect(elements.map((el) => el.name)).toEqual(["Mirror Ball #1", "Mirror Ball #2", "Balloon"]);
		expect(elements[0].clipNames).toEqual(["Dance", "Jump", "Still"]);
		expect(elements[1].clipNames).toEqual(["Dance"]);
		expect(elements[2]).toMatchObject({ kind: "group", meshCount: 2, animated: false });
		expect(manager.findElementIdForObject(group.children[0])).toBe(elements[2].id);
		expect(manager.findElementIdForObject(sky)).toBeNull();
		expect(new Set(elements.map((el) => el.id)).size).toBe(3);
		const apply = (patch: Partial<StageElementOverride>, global: Partial<Stage3DSettings> = {}) =>
			manager.applyElementOverrides({
				...settings, ...global,
				elements: { [elements[0].id]: { ...createDefaultStageElementOverride(), clipName: "Dance", ...patch } },
			});
		apply({ speed: 2, timeOffset: 0.25 }, { animSpeed: 1.5 });
		for (const t of [0.25, 4.25, 0.5, 0.25]) {
			manager.update(t, 0);
			expect(ball.position.x).toBeCloseTo((t * 3 + 0.25) % 2);
			expect(second.position.x).toBeCloseTo(2 * (t * 1.5 % 2));
			expect(light.position.x).toBeCloseTo(3 * (t * 1.5 % 2));
		}
		apply({ paused: true, timeOffset: -0.5 });
		manager.update(1.25, 0);
		expect(ball.position.x).toBeCloseTo(1.5);
		expect(second.position.x).toBeCloseTo(2.5);
		apply({ clipName: "Jump", timeOffset: 0.2 }, { animPlaying: false });
		manager.update(100, 0);
		expect(ball.position.x).toBeCloseTo(1);
		expect(second.position.x).toBe(0);
		expect(light.position.x).toBe(0);
		apply({ clipName: "Still" });
		manager.update(100, 0);
		expect(ball.position.x).toBe(7);
		apply({ clipName: "__rest__" });
		manager.update(1.25, 0);
		expect(ball.position.x).toBe(0);
		apply({ clipName: null });
		manager.update(1, 0);
		expect(ball.position.x).toBeCloseTo((1 + 5 + 7) / 3);
		const mixers = mixersOf(manager);
		expect(mixers).toHaveLength(3);
		manager.clearStage(scene);
		for (const mixer of mixers) {
			expect(mixer.stats.actions.total).toBe(0);
			expect(mixer.stats.bindings.total).toBe(0);
		}
	} finally {
		manager.dispose(scene);
	}
});

test("built-in props have stable IDs, and only spatial edits rebuild the walkable floor", async () => {
	const manager = new StageManager();
	const scene = new THREE.Scene();
	let elements: StageElementInfo[] = [];
	const load = () => manager.loadStage("ark-concert", settings, scene, (patch) => {
		if (patch.discoveredElements) elements = patch.discoveredElements;
	});
	try {
		await load();
		const ids = elements.map((el) => el.id);
		expect(new Set(ids).size).toBe(ids.length);
		await load();
		expect(elements.map((el) => el.id)).toEqual(ids);
		const { id } = elements.find((el) => el.name === "Riser")!;
		const floor = (manager as unknown as { floorIndex: { buildCount: number } }).floorIndex;
		const builds = floor.buildCount;
		const apply = (patch: Partial<StageElementOverride>) => manager.applyElementOverrides({
			...settings, elements: { [id]: { ...createDefaultStageElementOverride(), ...patch } },
		});
		apply({ paused: true, timeOffset: 0.25 });
		expect(floor.buildCount).toBe(builds);
		expect(manager.groundAt(0, -3.5)).toBeCloseTo(0.32);
		apply({ visible: false });
		expect(manager.groundAt(0, -3.5)).toBeCloseTo(0);
		apply({ position: [0, 1, 0] });
		expect(manager.groundAt(0, -3.5)).toBeCloseTo(1.32);
		expect(floor.buildCount).toBe(builds + 2);
	} finally {
		manager.dispose(scene);
	}
});

test("stage edits merge, filter, reset, switch selection, and hydrate older scenes", () => {
	const store = useStudioStore.getState();
	const current = () => useStudioStore.getState().stage.stage3d;
	try {
		store.selectStage3D("first");
		const info: StageElementInfo = {
			id: "a", name: "A", kind: "animated", animated: true, duration: 1, clipNames: ["Clip"], skinned: true, meshCount: 1,
		};
		store.updateStage3D({ discoveredElements: [info, { ...info, id: "b", kind: "prop", animated: false }] });
		store.selectStageElement("a");
		store.updateStageElement("a", { position: [1, 2, 3], paused: true });
		store.updateStageElement("a", { speed: 4 });
		store.setAllStageElementsVisible(false, "animated");
		expect(current().elements).toEqual({
			a: { ...createDefaultStageElementOverride(), position: [1, 2, 3], paused: true, speed: 3, visible: false },
		});
		store.setAllStageElementsVisible(true);
		expect(current().elements?.b.visible).toBe(true);
		expect(current().elements?.a.paused).toBe(true);
		store.resetStageElement("b");
		expect(current().elements?.b).toBeUndefined();
		store.selectStage3D("first");
		expect(current().selectedElementId).toBe("a");
		expect(current().elements?.a.paused).toBe(true);
		store.setActiveId(store.activeId);
		expect(current().selectedElementId).toBeNull();
		store.selectStageElement("a");
		store.setSelectedProp("prop");
		expect(current().selectedElementId).toBeNull();
		store.selectStageElement("a");
		expect(useStudioStore.getState().selectedProp).toBeNull();
		store.setDirectorSelection({ kind: "item", id: "item" });
		expect(current().selectedElementId).toBeNull();
		store.updateStage3D({ animSpeed: 2, animPlaying: false });
		store.resetAllStageElements();
		const defaults = { elements: {}, selectedElementId: null, animPlaying: true, animSpeed: 1 };
		expect(current()).toMatchObject(defaults);
		expect(current().discoveredElements).toHaveLength(2);
		store.updateStageElement("a", { speed: 0 });
		store.selectStageElement("a");
		store.updateStage3D({ animSpeed: 2, animPlaying: false });
		const legacy = store.exportSceneJson();
		legacy.stage.stage3d = { ...settings, activeId: "first" };
		store.selectStage3D("second");
		expect(current()).toMatchObject({ ...defaults, discoveredElements: [] });
		store.importSceneJson(legacy);
		expect(current()).toMatchObject({ ...defaults, discoveredElements: [] });
	} finally {
		useStudioStore.setState(store, true);
	}
});

test("meshes sharing a bone palette are discovered once, including when separated by unrelated props", async () => {
	const manager = new StageManager();
	const scene = new THREE.Scene();
	const id = library.libraryStageId("shared");
	const entry = { id, name: "Test", game: "Test", file: "test.glb", bytes: 0 };
	const fetchStage = spyOn(library, "fetchLibraryStage").mockResolvedValue({ entry, glb: stageGlb({ shared: true }) });
	try {
		let elements: StageElementInfo[] = [];
		await manager.loadStage(id, settings, scene, (patch) => {
			if (patch.discoveredElements) elements = patch.discoveredElements;
		});
		expect(elements).toHaveLength(3);
		const skin = elements.find((el) => el.skinned)!;
		expect(skin).toMatchObject({ animated: true, meshCount: 2 });
		for (const name of ["Joint", "Trim", "Banner"]) {
			expect(manager.findElementIdForObject(manager.group.getObjectByName(name)!)).toBe(skin.id);
		}
		expect(manager.findElementIdForObject(manager.group.getObjectByName("Glow")!)).not.toBe(skin.id);
	} finally {
		fetchStage.mockRestore();
		manager.dispose(scene);
	}
});

test("stage selection drives TransformControls, writes local offsets and focuses without moving a shot", async () => {
	const initial = useStudioStore.getState();
	const stageManager = new StageManager();
	const camera = new THREE.PerspectiveCamera(38, 0.6);
	camera.position.set(0, 2, 6);
	const controls = { target: new THREE.Vector3(), resetPitch() {}, minDistance: 0.08 };
	const canvas = Object.assign(new EventTarget(), { style: {} }) as unknown as HTMLCanvasElement;
	const transformControls = new TransformControls(camera, canvas);
	const scene = new THREE.Scene();
	scene.add(stageManager.group);
	// Exercise the real SceneManager methods and Three controls without constructing WebGLRenderer.
	const viewport = Object.assign(Object.create(SceneManager.prototype), {
		camera, controls, stageManager, transformControls, transformHelper: transformControls.getHelper(),
		motionStudio: { open: false }, managedSlots: new Map(), gizmoDragging: false,
	});
	try {
		initial.selectStage3D("ark-concert");
		await stageManager.loadStage("ark-concert", settings, scene, initial.updateStage3D);
		const { id } = useStudioStore.getState().stage.stage3d.discoveredElements!.find((el) => el.name === "Riser")!;
		initial.selectStageElement(id);
		initial.setGizmo("rotate");
		viewport.syncGizmo(useStudioStore.getState());
		const offset = stageManager.getElementObject(id)!;
		expect(transformControls.object).toBe(offset);
		expect(transformControls.mode).toBe("rotate");
		offset.position.set(1, 2, 3);
		offset.rotation.y = Math.PI / 2;
		offset.scale.set(1, 0.5, 1);
		viewport.gizmoDragging = true;
		viewport.commitGizmoToStore();
		viewport.gizmoDragging = false;
		expect(useStudioStore.getState().stage.stage3d.elements![id]).toMatchObject({
			position: [1, 2, 3], rotation: [0, 90, 0], scale: [1, 0.5, 1],
		});
		initial.setCameraView({ kind: "camera", id: "shot" });
		viewport.focusStageElement(id);
		const center = stageManager.getElementWorldBounds(id)!.getCenter(new THREE.Vector3());
		viewport.stepStageFocus(0.18);
		expect(controls.target.distanceTo(center.clone().multiplyScalar(0.5))).toBeCloseTo(0);
		viewport.stepStageFocus(0.18);
		expect(controls.target.distanceTo(center)).toBeCloseTo(0);
		expect(useStudioStore.getState().cameraView.kind).toBe("free");
		expect(useStudioStore.getState().director).toBe(initial.director);
		initial.setGizmo("off");
		viewport.syncGizmo(useStudioStore.getState());
		expect(transformControls.object).toBeUndefined();
	} finally {
		transformControls.dispose();
		stageManager.dispose(scene);
		useStudioStore.setState(initial, true);
	}
});

test("extractElementForExport restores symmetric bind pose, strips ground shadows, and centers props", async () => {
	const root = new THREE.Group();
	const charRoot = new THREE.Group();
	charRoot.name = "c902_00_var";
	charRoot.position.set(4, 1.2, -7);

	const rigRoot = new THREE.Group();
	rigRoot.name = "root";
	const bip = new THREE.Group();
	bip.name = "Bip001";
	const pelvis = new THREE.Bone();
	pelvis.name = "Bip001 Pelvis";
	pelvis.position.set(0, 0.7, 0);
	const armL = new THREE.Bone();
	armL.name = "Bip001 L Hand";
	armL.position.set(-0.5, 0.4, 0);
	const armR = new THREE.Bone();
	armR.name = "Bip001 R Hand";
	armR.position.set(0.5, 0.4, 0);
	pelvis.add(armL, armR);
	bip.add(pelvis);
	rigRoot.add(bip);

	const shadowDisc = new THREE.Mesh(
		new THREE.PlaneGeometry(1, 1),
		new THREE.MeshStandardMaterial({ transparent: true, opacity: 0.5 }),
	);
	shadowDisc.name = "ground_var";
	rigRoot.add(shadowDisc);

	const geo = new THREE.BoxGeometry(0.4, 1.4, 0.4);
	geo.translate(0, 0.7, 0);
	const count = geo.attributes.position.count;
	geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
	const weights = new Float32Array(count * 4);
	for (let i = 0; i < count; i++) weights[i * 4] = 1;
	geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(weights, 4));
	const sm = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial({ color: 0xffffff }));
	sm.name = "c902_00";
	charRoot.add(sm, rigRoot);
	charRoot.updateMatrixWorld(true);
	const skel = new THREE.Skeleton([pelvis, armL, armR]);
	sm.bind(skel, sm.matrixWorld);

	// Pose character crooked after binding (like a mid-dance prefab)
	bip.rotation.set(0.4, 0.7, -0.3);
	armR.position.set(0.2, 1.5, -0.4);
	armR.rotation.z = 1.2;

	const prop = new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), new THREE.MeshStandardMaterial());
	prop.name = "Piano";
	prop.position.set(8, 3, -5);

	root.add(charRoot, prop);
	const prevFileReader = globalThis.FileReader;
	if (typeof FileReader === "undefined") {
		(globalThis as unknown as { FileReader: unknown }).FileReader = class {
			result: ArrayBuffer | null = null;
			onloadend: (() => void) | null = null;
			readAsArrayBuffer(blob: Blob) {
				void blob.arrayBuffer().then((buf) => {
					this.result = buf;
					this.onloadend?.();
				});
			}
		};
	}
	let glb: ArrayBuffer;
	try {
		glb = (await new GLTFExporter().parseAsync(root, {
			binary: true,
			animations: [
				new THREE.AnimationClip("Show", 1, [
					new THREE.VectorKeyframeTrack("Bip001 R Hand.position", [0, 1], [0.2, 1.5, -0.4, 0.6, 1.1, 0]),
				]),
			],
		})) as ArrayBuffer;
	} finally {
		(globalThis as unknown as { FileReader: unknown }).FileReader = prevFileReader;
	}

	const stageId = library.libraryStageId("extract-test");
	const fetchStage = spyOn(library, "fetchLibraryStage").mockResolvedValue({
		glb,
		entry: {
			id: stageId, name: "Extract Test", game: "Test",
			file: "stages/extract-test.glb", bytes: glb.byteLength,
		},
	});
	const manager = new StageManager();
	const scene = new THREE.Scene();
	try {
		let discovered: StageElementInfo[] = [];
		await manager.loadStage(stageId, settings, scene, (patch) => {
			if (patch.discoveredElements) discovered = patch.discoveredElements;
		});
		manager.update(0.5, 0);

		const charInfo = discovered.find((e) => e.skinned)!;
		const extracted = manager.extractElementForExport(charInfo.id)!;
		expect(extracted).not.toBeNull();
		expect(extracted.isHumanoid).toBe(true);
		expect(extracted.fileName).toBe("c902.glb");
		// Ground shadow disc stripped from extracted character
		expect(extracted.root.getObjectByName("ground_var")).toBeUndefined();
		// Bind pose restored symmetrically for L/R hands
		extracted.root.updateMatrixWorld(true);
		const findBone = (re: RegExp): THREE.Object3D | undefined => {
			let found: THREE.Object3D | undefined;
			extracted.root.traverse((o) => {
				if (!found && re.test(String(o.userData?.name || o.name))) found = o;
			});
			return found;
		};
		const lPos = findBone(/bip001.*l.*hand/i)!.getWorldPosition(new THREE.Vector3());
		const rPos = findBone(/bip001.*r.*hand/i)!.getWorldPosition(new THREE.Vector3());
		expect(lPos.x).toBeCloseTo(-rPos.x, 3);
		expect(lPos.y).toBeCloseTo(rPos.y, 3);
		expect(lPos.z).toBeCloseTo(rPos.z, 3);
		extracted.dispose();

		// Static prop is centered at origin with min.y = 0
		const propInfo = discovered.find((e) => e.name === "Piano")!;
		const extractedProp = manager.extractElementForExport(propInfo.id)!;
		expect(extractedProp.isHumanoid).toBe(false);
		const propBox = new THREE.Box3().setFromObject(extractedProp.root);
		const propCenter = propBox.getCenter(new THREE.Vector3());
		expect(propCenter.x).toBeCloseTo(0, 3);
		expect(propBox.min.y).toBeCloseTo(0, 3);
		expect(propCenter.z).toBeCloseTo(0, 3);
		extractedProp.dispose();
	} finally {
		fetchStage.mockRestore();
		manager.dispose(scene);
	}
});

test("multi-scene timeline_interaction stages detect overlap, default to No Dupes, and switch Stage 1 / Stage 2", async () => {
	const root = new THREE.Group();
	const hub = new THREE.Group();
	hub.name = "timeline_interaction";

	const makeRig = (sceneName: string, charName: string, x: number) => {
		const sc = new THREE.Group();
		sc.name = sceneName;
		const bone = new THREE.Bone();
		bone.name = "Bip001 Pelvis";
		const geo = new THREE.BoxGeometry(0.5, 1, 0.5);
		const cnt = geo.attributes.position.count;
		geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(cnt * 4), 4));
		const w = new Float32Array(cnt * 4);
		for (let i = 0; i < cnt; i++) w[i * 4] = 1;
		geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(w, 4));
		const sm = new THREE.SkinnedMesh(geo, new THREE.MeshStandardMaterial());
		sm.name = charName;
		const wrap = new THREE.Group();
		wrap.name = `${charName}_var`;
		wrap.position.set(x, 0, 0);
		wrap.add(sm, bone);
		wrap.updateMatrixWorld(true);
		sm.bind(new THREE.Skeleton([bone]), sm.matrixWorld);
		sc.add(wrap);
		return sc;
	};

	// Two overlapping scenes both containing Brid (c073) + one independent scene with Julia (c150)
	hub.add(
		makeRig("febg_train_001_timeline_coffeetime_Brid_01", "c073_00_skin", -2),
		makeRig("febg_train_001_timeline_workingBrid_01", "c073_00_skin", 2),
		makeRig("febg_train_001_timeline_playviolin", "c150_00", 6),
	);
	root.add(hub);

	const prevFileReader = globalThis.FileReader;
	if (typeof FileReader === "undefined") {
		(globalThis as unknown as { FileReader: unknown }).FileReader = class {
			result: ArrayBuffer | null = null;
			onloadend: (() => void) | null = null;
			readAsArrayBuffer(blob: Blob) {
				void blob.arrayBuffer().then((buf) => {
					this.result = buf;
					this.onloadend?.();
				});
			}
		};
	}
	let glb: ArrayBuffer;
	try {
		glb = (await new GLTFExporter().parseAsync(root, { binary: true })) as ArrayBuffer;
	} finally {
		(globalThis as unknown as { FileReader: unknown }).FileReader = prevFileReader;
	}

	const stageId = library.libraryStageId("train-scenes-test");
	const fetchStage = spyOn(library, "fetchLibraryStage").mockResolvedValue({
		glb,
		entry: { id: stageId, name: "Train", game: "Test", file: "stages/train.glb", bytes: glb.byteLength },
	});
	const manager = new StageManager();
	const scene = new THREE.Scene();
	try {
		let patchState: Partial<Stage3DSettings> = {};
		await manager.loadStage(stageId, settings, scene, (patch) => {
			patchState = { ...patchState, ...patch };
		});
		const scenes = patchState.discoveredScenes ?? [];
		expect(scenes).toHaveLength(3);
		expect(patchState.activeSceneId).toBe("__dedup__");
		// Exactly one Brid scene + the non-overlapping Violin scene are active in No Dupes
		const dedupScenes = scenes.filter((s) => s.defaultInDedup);
		expect(dedupScenes).toHaveLength(2);

		// Isolate Stage 2 (Working Brid 01) through SceneManager.syncStageElements
		const viewport = Object.assign(Object.create(SceneManager.prototype), {
			stageManager: manager,
			lastElementSettings: { ...settings, activeSceneId: "__dedup__" },
			stageClockSec: 12.5,
		});
		const stage2 = scenes.find((s) => /Working Brid 01/i.test(s.name))!;
		viewport.syncStageElements({ ...settings, activeSceneId: stage2.id });
		expect(viewport.stageClockSec).toBe(0);
		const visibleGroups = scenes.filter((s) => {
			const elObj = manager.getElementObject(s.elementIds[0]);
			let vis = true;
			for (let o = elObj; o; o = o.parent) if (!o.visible) vis = false;
			return vis;
		});
		expect(visibleGroups.map((s) => s.id)).toEqual([stage2.id]);

		// Empty stage hides all scenes
		viewport.syncStageElements({ ...settings, activeSceneId: "__none__" });
		for (const s of scenes) {
			const elObj = manager.getElementObject(s.elementIds[0]);
			let vis = true;
			for (let o = elObj; o; o = o.parent) if (!o.visible) vis = false;
			expect(vis).toBe(false);
		}
	} finally {
		fetchStage.mockRestore();
		manager.dispose(scene);
	}
});

test("extractElementForExport preserves prop rotation/scale, normalizes int16 UVs, and wireframe export emits triangles", async () => {
	const manager = new StageManager();
	const scene = new THREE.Scene();
	try {
		await manager.loadStage("ark-concert", settings, scene);
		// 1. Ark Concert Arena Floor is a rotated 70x70 plane — must stay flat (Y ~ 0, X & Z ~ 70)
		const floorInfo = useStudioStore.getState().stage.stage3d.discoveredElements
			?.find((e) => /arena floor/i.test(e.name));
		const allInfo = (manager as unknown as { elements: Map<string, { info: StageElementInfo }> }).elements;
		const arenaEntry = floorInfo ?? Array.from(allInfo.values()).find((e) => /arena floor/i.test(e.info.name))?.info;
		expect(arenaEntry).toBeDefined();
		const extractedFloor = manager.extractElementForExport(arenaEntry!.id)!;
		const floorSize = new THREE.Box3().setFromObject(extractedFloor.root).getSize(new THREE.Vector3());
		expect(floorSize.x).toBeGreaterThan(60);
		expect(floorSize.z).toBeGreaterThan(60);
		expect(floorSize.y).toBeLessThan(0.1);
		extractedFloor.dispose();

		// 2. Wireframe mode must not export meshes with wireframe=true (GLTFExporter LINES)
		manager.applyShadingMode("wireframe");
		let wireBefore = 0;
		manager.group.traverse((o) => {
			if (o instanceof THREE.Mesh && !o.userData.isSky) {
				const mats = Array.isArray(o.material) ? o.material : [o.material];
				if (mats.some((m) => "wireframe" in m && (m as THREE.MeshStandardMaterial).wireframe)) wireBefore++;
			}
		});
		expect(wireBefore).toBeGreaterThan(0);
		const restore = prepareExportMaterials([manager.group]);
		let wireDuring = 0;
		manager.group.traverse((o) => {
			if (o instanceof THREE.Mesh && !o.userData.isSky) {
				const mats = Array.isArray(o.material) ? o.material : [o.material];
				if (mats.some((m) => "wireframe" in m && (m as THREE.MeshStandardMaterial).wireframe)) wireDuring++;
			}
		});
		expect(wireDuring).toBe(0);
		restore();
		let wireAfter = 0;
		manager.group.traverse((o) => {
			if (o instanceof THREE.Mesh && !o.userData.isSky) {
				const mats = Array.isArray(o.material) ? o.material : [o.material];
				if (mats.some((m) => "wireframe" in m && (m as THREE.MeshStandardMaterial).wireframe)) wireAfter++;
			}
		});
		expect(wireAfter).toBe(wireBefore);

		// 3. Scaled prop + int16 x 1024 baked UVs preserve scale and normalize UVs
		const propRoot = new THREE.Group();
		const tableGeo = new THREE.BoxGeometry(1, 1, 1);
		const uvCount = tableGeo.attributes.uv.count;
		const shortUvs = new Int16Array(uvCount * 2);
		for (let i = 0; i < uvCount; i++) {
			shortUvs[i * 2] = 1024;
			shortUvs[i * 2 + 1] = 512;
		}
		tableGeo.setAttribute("uv", new THREE.BufferAttribute(shortUvs, 2, false));
		const table = new THREE.Mesh(tableGeo, new THREE.MeshStandardMaterial());
		table.name = "Table";
		table.scale.set(3, 0.1, 2);
		table.position.set(5, 2, -4);
		propRoot.add(table);
		(manager as unknown as { mountImportedStage: (r: THREE.Object3D, a: THREE.AnimationClip[]) => void })
			.mountImportedStage(propRoot, []);
		const tableEl = Array.from(
			(manager as unknown as { elements: Map<string, { info: StageElementInfo }> }).elements.values(),
		).find((e) => e.info.name === "Table")!.info;
		const extractedTable = manager.extractElementForExport(tableEl.id)!;
		const tableSize = new THREE.Box3().setFromObject(extractedTable.root).getSize(new THREE.Vector3());
		expect(tableSize.x).toBeCloseTo(3, 2);
		expect(tableSize.y).toBeCloseTo(0.1, 2);
		expect(tableSize.z).toBeCloseTo(2, 2);
		let exportedUvMax = 0;
		extractedTable.root.traverse((o) => {
			if (o instanceof THREE.Mesh) {
				const uv = o.geometry.getAttribute("uv");
				expect(uv.array instanceof Float32Array).toBe(true);
				for (let i = 0; i < uv.count; i++) {
					exportedUvMax = Math.max(exportedUvMax, Math.abs(uv.getX(i)), Math.abs(uv.getY(i)));
				}
			}
		});
		expect(exportedUvMax).toBeCloseTo(1.0, 3);
		extractedTable.dispose();

		// 4. Emissive preserved in stLitStage unlit/anime paths
		expect(STAGE_LIGHT_GLSL).toContain("shaded = albedo + emissive;");
	} finally {
		manager.dispose(scene);
	}
});

test("preview and capture share continuous stage time without idle-loop resets", () => {
	const state = useStudioStore.getState();
	const viewport = Object.assign(Object.create(SceneManager.prototype), {
		stageClockSec: 42.5,
		captureStageTimeSec: 42.5,
		captureFrameCount: 0,
	});
	const normalState = {
		...state,
		director: { ...state.director, drawerOpen: false },
		timeline: { ...state.timeline, speed: 1, playing: true },
		stage: { ...state.stage, stage3d: { ...state.stage.stage3d, animPlaying: true } },
	};
	// Preview returns stageClockSec
	expect(viewport.resolveStageTime(normalState, 0.4, 0, false)).toBeCloseTo(42.5, 4);
	// First capture frame (still PNG or video frame 0) matches preview at 42.5s, NOT idle 0.4s
	expect(viewport.resolveStageTime(normalState, 0.4, 1 / 30, true)).toBeCloseTo(42.5, 4);
	// Subsequent video capture frames advance monotonically even when timelineTimeSec wraps back to 0.1s
	expect(viewport.resolveStageTime(normalState, 0.1, 1 / 30, true)).toBeCloseTo(42.5 + 1 / 30, 4);
	expect(viewport.resolveStageTime(normalState, 0.13, 1 / 30, true)).toBeCloseTo(42.5 + 2 / 30, 4);
	// Director drawer open uses exact timelineTimeSec for both preview and capture
	const directorState = { ...normalState, director: { ...state.director, drawerOpen: true } };
	expect(viewport.resolveStageTime(directorState, 9.25, 0, false)).toBeCloseTo(9.25, 4);
	expect(viewport.resolveStageTime(directorState, 9.25, 1 / 30, true)).toBeCloseTo(9.25, 4);
});
