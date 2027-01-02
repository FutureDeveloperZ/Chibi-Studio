import { expect, spyOn, test } from "bun:test";
import * as THREE from "three";
import { FloorIndex, isWalkableMesh } from "../src/engine/FloorIndex";
import { prepareExportMaterials } from "../src/engine/ShadingPipeline";
import { StageManager } from "../src/engine/StageManager";
import { StageParticleSystem, type StageParticleSpec } from "../src/engine/StageParticleSystem";
import * as library from "../src/services/chibiLibrary";
import type { Stage3DSettings } from "../src/types/studio";

/** Uses every module, so that a determinism check covers all of them. */
const BUSY: StageParticleSpec = {
	seed: 7, duration: 2, looping: true, maxParticles: 64,
	startLifetime: { min: 0.5, max: 1.5 }, startSpeed: { min: 1, max: 2 }, startSize: { min: 0.1, max: 0.3 },
	startRotation: { min: 0, max: 3 }, startColor: { min: [1, 0, 0, 1], max: [0, 1, 0, 0.5] },
	gravityModifier: { min: 0.1, max: 0.2 },
	emission: { rateOverTime: 20, bursts: [{ time: 0.5, count: { min: 2, max: 6 }, cycles: 2, interval: 0.25 }] },
	shape: { type: "cone", angle: 30, radius: 0.5, position: [0, 1, 0], rotation: [0, Math.SQRT1_2, 0, Math.SQRT1_2] },
	velocityOverLifetime: { min: [0, 1, 0], max: [1, 2, 0], space: "world" },
	forceOverLifetime: { min: [0, 0, 1], max: [0, 0, 1], space: "local" },
	noise: { strength: 0.5, frequency: 0.8, scrollSpeed: 0.3, damping: true },
	colorOverLifetime: [{ t: 0, r: 1, g: 1, b: 1, a: 0 }, { t: 0.5, r: 1, g: 1, b: 1, a: 1 }, { t: 1, r: 1, g: 0, b: 0, a: 0 }],
	sizeOverLifetime: [{ t: 0, v: 0.5 }, { t: 1, v: 1 }],
	rotationOverLifetime: { min: -1, max: 1 },
	textureSheet: { tilesX: 4, tilesY: 2, cycles: 1, startFrame: { min: 0, max: 0.9 } },
};

/** One particle per second-long lifetime that sits still at the emitter. */
const STILL: StageParticleSpec = {
	duration: 1, maxParticles: 1, startLifetime: 1, startSpeed: 0, startSize: 1, emission: { rateOverTime: 1 },
};

function emitterNode(spec: unknown, name = "Emitter"): THREE.Object3D {
	const node = new THREE.Object3D();
	node.name = name;
	node.userData.stageParticles = spec;
	return node;
}

async function build(spec: unknown) {
	const root = new THREE.Group();
	const node = emitterNode(spec);
	root.add(node);
	const system = (await StageParticleSystem.fromScene(root))!;
	return { root, node, system, mesh: system.meshes[0] };
}

const count = (mesh: THREE.Mesh) => (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount;

/** Everything the GPU would draw. */
function snapshot(mesh: THREE.Mesh) {
	const read = (name: string) => {
		const attr = mesh.geometry.getAttribute(name);
		return Array.from(attr.array.slice(0, count(mesh) * attr.itemSize));
	};
	return {
		visible: mesh.visible, count: count(mesh), posRot: read("iPosRot"), size: read("iSizeTile"),
		velocity: read("iVelocity"), color: read("iColor"),
	};
}

test("emitters are found anywhere in the scene, one or several per node", async () => {
	const root = new THREE.Group();
	const child = emitterNode([STILL, { ...STILL, blendMode: "additive", textureIndex: 3 }], "Pair");
	const deep = emitterNode({ ...STILL, name: "Dust", textureIndex: 3 });
	root.add(child, new THREE.Mesh());
	child.add(deep);
	const source = new THREE.Texture();
	const asked: [string, number][] = [];
	const system = (await StageParticleSystem.fromScene(root, {
		getDependency: async (type, index) => {
			asked.push([type, index]);
			return source;
		},
	}))!;
	expect(system.meshes.map((m) => m.name)).toEqual(["Pair particles", "Pair particles", "Dust particles"]);
	expect(asked).toEqual([["texture", 3]]);
	const maps = system.meshes.map((m) => m.material.uniforms.map.value as THREE.Texture | null);
	expect(maps[0]).toBeNull();
	expect(maps[1]).toBe(maps[2]!);
	expect(maps[1]!.colorSpace).toBe(THREE.SRGBColorSpace);
	// The stage's own copy is left as its materials need it
	expect(maps[1]).not.toBe(source);
	expect(source.colorSpace).toBe(THREE.NoColorSpace);
	// Still readable, but not written to an exported GLB where the texture index would be wrong
	expect(deep.userData.stageParticles.name).toBe("Dust");
	expect(JSON.stringify(deep.userData)).toBe("{}");
	expect(await StageParticleSystem.fromScene(new THREE.Group())).toBeNull();
	system.dispose();
});

test("a missing texture falls back to the soft dot", async () => {
	const root = emitterNode({ ...STILL, textureIndex: 9 });
	const system = (await StageParticleSystem.fromScene(root, {
		getDependency: () => Promise.reject(new Error("gone")),
	}))!;
	expect(system.meshes[0].material.defines.HAS_MAP).toBeUndefined();
	system.dispose();
});

test("any time gives the same particles whatever was shown before", async () => {
	for (const extra of [{}, { prewarm: true }, { looping: false }, { simulationSpeed: 0.7, startDelay: 0.3 }]) {
		const { system, mesh } = await build({ ...BUSY, ...extra });
		const fresh = new Map<number, ReturnType<typeof snapshot>>();
		for (const t of [0, 0.4, 1.3, 2.5, 7.75, 1000.5]) {
			const other = await build({ ...BUSY, ...extra });
			other.system.update(t);
			fresh.set(t, snapshot(other.mesh));
			other.system.dispose();
		}
		for (const t of [2.5, 1000.5, 0.4, 2.5, 0, 7.75, 1.3, 1.3, 0.4, 2.5]) {
			system.update(t);
			expect(snapshot(mesh)).toEqual(fresh.get(t)!);
		}
		expect(fresh.get(2.5)!.count).toBeGreaterThan(1);
		expect(fresh.get(2.5)!.posRot.every(Number.isFinite)).toBe(true);
		system.dispose();
	}
});

test("motion is smooth, so nothing jumps between frames", async () => {
	const { system, mesh } = await build({
		...STILL, startLifetime: 4, duration: 4, emission: { bursts: [{ time: 0, count: 1 }] },
		noise: BUSY.noise, startSpeed: 1, gravityModifier: 0.5,
	});
	const dt = 1e-3;
	for (const t of [0.5, 1.7, 3.1]) {
		system.update(t);
		const a = snapshot(mesh);
		system.update(t + dt);
		const b = snapshot(mesh);
		// The velocity used for streaks is the slope of the position
		for (let c = 0; c < 3; c++) {
			expect((b.posRot[c] - a.posRot[c]) / dt).toBeCloseTo((a.velocity[c] + b.velocity[c]) / 2, 1);
		}
	}
	system.dispose();
});

test("looping, one-shot, delayed and prewarmed emitters", async () => {
	const at = async (spec: Partial<StageParticleSpec>, times: number[]) => {
		const { system, mesh } = await build({ ...STILL, maxParticles: 100, duration: 2, ...spec });
		const counts = times.map((t) => {
			system.update(t);
			expect(mesh.visible).toBe(count(mesh) > 0);
			return count(mesh);
		});
		system.dispose();
		return counts;
	};
	const rate = { rateOverTime: 10 };
	expect(await at({ emission: rate }, [-1, 0.05, 0.45, 1.55, 100.05])).toEqual([0, 1, 5, 10, 10]);
	expect(await at({ emission: rate, prewarm: true }, [0.05, 0.45])).toEqual([10, 10]);
	expect(await at({ emission: rate, looping: false }, [0.45, 1.55, 2.55, 3.05])).toEqual([5, 10, 4, 0]);
	// Unity ignores prewarm on an emitter that doesn't loop
	expect(await at({ emission: rate, looping: false, prewarm: true }, [0.05])).toEqual([1]);
	expect(await at({ emission: rate, startDelay: 1 }, [0.9, 1.05])).toEqual([0, 1]);
	const bursts = { bursts: [{ time: 0.5, count: 3, cycles: 2, interval: 0.25 }] };
	expect(await at({ emission: bursts }, [0.4, 0.6, 0.8, 1.6, 1.8, 2.4, 2.8])).toEqual([0, 3, 6, 3, 0, 0, 6]);
	expect(await at({ emission: bursts, looping: false }, [0.8, 2.8])).toEqual([6, 0]);
	// Bursts outliving their cycle overlap
	expect(await at({ emission: { bursts: [{ time: 0, count: 1 }] }, duration: 1, startLifetime: 3 }, [0.5, 1.5, 9.5]))
		.toEqual([1, 2, 3]);
	expect(await at({ emission: { bursts: [{ time: 0, count: 0 }] }, duration: 0.01, startLifetime: 1e5 }, [1])).toEqual([0]);
	// A full emitter replaces a particle as soon as it dies, even if it lives for ages
	expect(await at({ emission: rate, maxParticles: 1, startLifetime: 5 }, [0, 4.9, 5, 77])).toEqual([1, 1, 1, 1]);
	expect(await at({ emission: rate, maxParticles: 20, startLifetime: 1e5 }, [1.05, 50])).toEqual([11, 20]);
});

test("colour, size, rotation, flipbook and gravity over lifetime", async () => {
	const { system, mesh } = await build({
		...STILL, startSize: 2, startSizeY: 4, startRotation: 1, rotationOverLifetime: 2, gravityModifier: 1,
		startColor: { min: [1, 0.5, 1, 1], max: [1, 0.5, 1, 1] },
		colorOverLifetime: [{ t: 0, r: 1, g: 1, b: 0, a: 1 }, { t: 1, r: 1, g: 1, b: 1, a: 0 }],
		sizeOverLifetime: [{ t: 0, v: 0 }, { t: 1, v: 1 }],
		textureSheet: { tilesX: 4, tilesY: 2, cycles: 1 },
	});
	system.update(0.25);
	let s = snapshot(mesh);
	expect(s.posRot[1]).toBeCloseTo((-9.81 * 0.25 ** 2) / 2);
	expect(s.velocity[1]).toBeCloseTo(-9.81 * 0.25);
	expect(s.posRot[3]).toBeCloseTo(1.5);
	expect(s.size).toEqual([0.5, 1, 2, 0]);
	const linear = new THREE.Color().setRGB(1, 0.5, 0.25, THREE.SRGBColorSpace);
	expect(s.color[1]).toBeCloseTo(linear.g, 5);
	expect(s.color[2]).toBeCloseTo(linear.b, 5);
	expect(s.color[3]).toBeCloseTo(0.75);
	system.update(0.75);
	s = snapshot(mesh);
	expect(s.size).toEqual([1.5, 3, 2, 1]);
	system.dispose();

	const row = await build({
		...STILL, textureSheet: { tilesX: 4, tilesY: 3, animationType: "singleRow", rowIndex: 2, frameRange: 0.5, cycles: 1 },
	});
	for (const t of [0.1, 0.9]) {
		row.system.update(t);
		expect(snapshot(row.mesh).size.slice(2)).toEqual([2, 2]);
	}
	row.system.dispose();
});

test("shapes place particles in Unity's volumes", async () => {
	const inside: Record<NonNullable<StageParticleSpec["shape"]>["type"], (p: THREE.Vector3, v: THREE.Vector3) => boolean> = {
		sphere: (p, v) => p.length() <= 2.001 && p.dot(v) > 0,
		hemisphere: (p, v) => p.length() <= 2.001 && p.z >= 0 && v.z >= 0,
		cone: (p, v) => Math.hypot(p.x, p.y) <= 2.001 && p.z === 0 && v.angleTo(new THREE.Vector3(0, 0, 1)) <= Math.PI / 6 + 1e-3,
		box: (p, v) => Math.abs(p.x) <= 2 && Math.abs(p.y) <= 0.5 && Math.abs(p.z) <= 0.5 && v.z > 0.99,
		circle: (p, v) => p.length() <= 2.001 && p.z === 0 && v.z === 0 && p.dot(v) > 0,
		edge: (p, v) => Math.abs(p.x) <= 2 && p.y === 0 && v.y > 0.99,
	};
	for (const [type, check] of Object.entries(inside)) {
		const { system, mesh } = await build({
			...STILL, maxParticles: 50, startSpeed: 1, startLifetime: 1e6,
			emission: { bursts: [{ time: 0, count: 50 }] },
			shape: { type, radius: 2, angle: 30, ...(type === "box" && { scale: [4, 1, 1] }) },
		});
		system.update(0);
		const s = snapshot(mesh);
		expect(s.count).toBe(50);
		const places = Array.from({ length: 50 }, (_, i) => new THREE.Vector3().fromArray(s.posRot, i * 4));
		places.forEach((p, i) => {
			const v = new THREE.Vector3().fromArray(s.velocity, i * 3);
			expect({ type, p, ok: check(p, v) }).toMatchObject({ ok: true });
			expect(v.length()).toBeCloseTo(1, 4);
		});
		expect(Math.max(...places.map((p) => p.x)) - Math.min(...places.map((p) => p.x))).toBeGreaterThan(2);
		system.dispose();
	}
});

test("particles follow their emitter's world transform and scaling mode", async () => {
	const spec = { ...STILL, shape: { type: "box", scale: [0, 0, 0], position: [1, 0, 0] } };
	const expected = { hierarchy: [6, 6], local: [3, 3], shape: [6, 2] };
	for (const [scalingMode, [offset, size]] of Object.entries(expected)) {
		const { root, node, system, mesh } = await build({ ...spec, scalingMode });
		const between = new THREE.Group();
		root.scale.setScalar(2);
		between.scale.setScalar(2);
		between.add(node);
		root.add(between);
		node.scale.setScalar(1.5);
		node.position.y = 1;
		system.update(0);
		const s = snapshot(mesh);
		expect(s.posRot[0]).toBeCloseTo(scalingMode === "local" ? 3 : offset);
		expect(s.posRot[1]).toBeCloseTo(4);
		expect(s.size[0]).toBeCloseTo(size);
		// Never stale: an animated emitter is read at the time of the update
		node.rotation.z = Math.PI / 2;
		system.update(0);
		expect(snapshot(mesh).posRot[0]).toBeCloseTo(0);
		between.scale.setScalar(0);
		system.update(0);
		expect(mesh.visible).toBe(false);
		system.dispose();
	}
});

test("a hidden ancestor hides particles, and showing it brings back the same ones", async () => {
	const { root, node, system, mesh } = await build({ ...BUSY, prewarm: true });
	system.update(1);
	const shown = snapshot(mesh);
	expect(shown.visible).toBe(true);
	for (const obj of [root, node]) {
		obj.visible = false;
		system.update(1);
		expect(snapshot(mesh)).toMatchObject({ visible: false, count: 0 });
		obj.visible = true;
		system.update(1);
		expect(snapshot(mesh)).toEqual(shown);
	}
	system.dispose();
});

test("materials match the blend and render modes", async () => {
	const modes = { billboard: undefined, stretchedBillboard: "STRETCHED", horizontalBillboard: "HORIZONTAL", verticalBillboard: "VERTICAL" };
	for (const [renderMode, define] of Object.entries(modes)) {
		for (const blendMode of ["alpha", "additive"]) {
			const { system, mesh } = await build({ ...STILL, renderMode, blendMode, lengthScale: -2, velocityScale: 0.5 });
			const mat = mesh.material;
			expect(mat).toMatchObject({ transparent: true, depthWrite: false });
			expect(mat.blending).toBe(blendMode === "additive" ? THREE.AdditiveBlending : THREE.NormalBlending);
			expect(Object.keys(mat.defines)).toEqual([
				...(define ? [define] : []), ...(blendMode === "additive" ? ["ADDITIVE"] : []),
			]);
			expect(mat.uniforms.stretch.value.toArray()).toEqual([2, 0.5]);
			system.dispose();
		}
	}
});

test("streaks get the particle's world velocity", async () => {
	const { node, system, mesh } = await build({ ...STILL, startSpeed: 3, renderMode: "stretchedBillboard" });
	node.rotation.y = Math.PI / 2; // emits along +X instead of +Z
	system.update(0.5);
	const s = snapshot(mesh);
	[3, 0, 0].forEach((v, c) => expect(s.velocity[c]).toBeCloseTo(v));
	expect(s.posRot[0]).toBeCloseTo(1.5);
	system.dispose();
});

test("particles are never floor, clickable or exported", async () => {
	const { system, mesh } = await build(STILL);
	system.update(0);
	expect(mesh.userData.ignoreGround).toBe(true);
	expect(isWalkableMesh(mesh)).toBe(false);
	const floor = new FloorIndex();
	floor.update(system.group);
	expect(floor.triangleCount).toBe(0);
	const ray = new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1));
	expect(ray.intersectObject(system.group, true)).toEqual([]);
	const restore = prepareExportMaterials([system.group]);
	expect(system.group.visible).toBe(false);
	restore();
	expect(system.group.visible).toBe(true);
	system.dispose();
});

test("dispose frees geometry, materials, textures and images once", async () => {
	const root = new THREE.Group();
	root.add(emitterNode([{ ...STILL, textureIndex: 0 }, { ...STILL, textureIndex: 0 }]));
	let closed = 0;
	const source = new THREE.Texture({ width: 1, height: 1, close: () => closed++ } as unknown as HTMLImageElement);
	const system = (await StageParticleSystem.fromScene(root, { getDependency: async () => source }))!;
	const scene = new THREE.Scene();
	scene.add(system.group);
	const freed: string[] = [];
	for (const mesh of system.meshes) {
		mesh.geometry.addEventListener("dispose", () => freed.push("geometry"));
		mesh.material.addEventListener("dispose", () => freed.push("material"));
	}
	const map = system.meshes[0].material.uniforms.map.value as THREE.Texture;
	map.addEventListener("dispose", () => freed.push("texture"));
	system.dispose();
	system.dispose();
	expect(freed.sort()).toEqual(["geometry", "geometry", "material", "material", "texture"]);
	expect(closed).toBe(1);
	expect(scene.children).toEqual([]);
	system.update(1); // harmless after the stage is gone
});

test("StageManager mounts, plays, hides and clears the emitters of a loaded GLB", async () => {
	const settings: Stage3DSettings = {
		activeId: null, activeSpawnId: null, status: "idle", scale: 1, rotationY: 0,
		floorOffset: 0, exposure: 1, fogEnabled: false, fogDensity: 0, fogColor: "#000000",
	};
	const data = new Float32Array([-2, 0, -2, 0, 0, 2, 2, 0, -2]);
	const json = new TextEncoder().encode(JSON.stringify({
		asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }],
		buffers: [{ byteLength: 36 }], bufferViews: [{ buffer: 0, byteLength: 36 }],
		accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3", min: [-2, 0, -2], max: [2, 0, 2] }],
		meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
		nodes: [
			{ name: "Deck", mesh: 0, children: [1] },
			{ name: "Sparks", translation: [0, 3, 0], extras: { stageParticles: { ...STILL, maxParticles: 100, emission: { rateOverTime: 10 } } } },
		],
	}));
	const padded = Math.ceil(json.length / 4) * 4;
	const glb = new ArrayBuffer(28 + padded + 36);
	new Uint32Array(glb, 0, 5).set([0x46546c67, 2, glb.byteLength, padded, 0x4e4f534a]);
	new Uint8Array(glb, 20, padded).fill(32).set(json);
	new Uint32Array(glb, 20 + padded, 2).set([36, 0x004e4942]);
	new Float32Array(glb, 28 + padded).set(data);

	const manager = new StageManager();
	const scene = new THREE.Scene();
	scene.add(manager.group);
	const id = library.libraryStageId("particles");
	const entry = { id, name: "Test", game: "Test", file: "test.glb", bytes: glb.byteLength };
	const fetchStage = spyOn(library, "fetchLibraryStage").mockResolvedValue({ entry, glb });
	const find = () => scene.getObjectByName("Sparks particles") as THREE.Mesh | undefined;
	try {
		let elementId = "";
		await manager.loadStage(id, settings, scene, (patch) => {
			elementId = patch.discoveredElements?.[0]?.id ?? elementId;
		});
		const mesh = find()!;
		manager.update(0.45, 0);
		expect(count(mesh)).toBe(5);
		expect(mesh.geometry.getAttribute("iPosRot").getY(0)).toBeCloseTo(3);
		expect(manager.groundAt(0, 0)).toBeCloseTo(0);
		manager.applyElementOverrides({ ...settings, animSpeed: 2 });
		manager.update(0.175, 0);
		expect(count(mesh)).toBe(4);
		manager.applyElementOverrides({ ...settings, animPlaying: false });
		manager.update(0.45, 0);
		expect(count(mesh)).toBe(1);
		const override = { visible: false, paused: false, speed: 1, timeOffset: 0, clipName: null, position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
		manager.applyElementOverrides({ ...settings, elements: { [elementId]: override } } as Stage3DSettings);
		manager.update(0.45, 0);
		expect(mesh.visible).toBe(false);
		let freed = 0;
		mesh.geometry.addEventListener("dispose", () => freed++);
		manager.clearStage(scene);
		expect(freed).toBe(1);
		expect(find()).toBeUndefined();
	} finally {
		fetchStage.mockRestore();
		manager.dispose(scene);
	}
});
