import { describe, expect, test } from "bun:test";
import * as THREE from "three";
import { FloorIndex, isWalkableMaterial, isWalkableMesh } from "../src/engine/FloorIndex";
import { StageManager } from "../src/engine/StageManager";
import type { Stage3DSettings } from "../src/types/studio";

/**
 * The brute-force `groundAt` the index replaced, kept as the reference for parity, except that
 * slope is judged per instance (the original used the InstancedMesh's own matrix for all copies).
 */
function raycastGround(root: THREE.Object3D, x: number, z: number, maxY = 3.5): number | null {
	const raycaster = new THREE.Raycaster(
		new THREE.Vector3(x, maxY + 0.05, z),
		new THREE.Vector3(0, -1, 0),
		0,
		maxY + 6,
	);
	const normal = new THREE.Vector3();
	const world = new THREE.Matrix4();
	const normalMatrix = new THREE.Matrix3();
	let best: number | null = null;
	root.traverse((obj) => {
		if (!(obj instanceof THREE.Mesh) || !isWalkableMesh(obj)) return;
		for (const hit of raycaster.intersectObject(obj, false)) {
			if (hit.point.y > maxY + 0.02 || !hit.face) continue;
			if (Array.isArray(obj.material) && !isWalkableMaterial(obj.material[hit.face.materialIndex])) continue;
			if (obj instanceof THREE.InstancedMesh) {
				obj.getMatrixAt(hit.instanceId!, world);
				world.premultiply(obj.matrixWorld);
			} else world.copy(obj.matrixWorld);
			normalMatrix.getNormalMatrix(world);
			normal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
			if (normal.y <= 0.7) continue;
			if (best === null || hit.point.y > best) best = hit.point.y;
			break;
		}
	});
	return best;
}

function indexOf(root: THREE.Object3D): FloorIndex {
	root.updateMatrixWorld(true);
	const index = new FloorIndex();
	index.update(root);
	return index;
}

const ground = (index: FloorIndex, x: number, z: number, maxY = 3.5) =>
	index.query(x, z, -5.95, maxY + 0.02);

/** Deterministic pseudo-random numbers in [0, 1). */
function makeRandom(seed = 1): () => number {
	let s = seed;
	return () => {
		s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
		return s / 2 ** 32;
	};
}

/** Compare index and raycaster over random probes; returns how many probes found a floor. */
function expectParity(root: THREE.Object3D, extent = 4, probes = 400): number {
	const index = indexOf(root);
	const random = makeRandom();
	let found = 0;
	for (let i = 0; i < probes; i++) {
		const x = (random() * 2 - 1) * extent;
		const z = (random() * 2 - 1) * extent;
		const maxY = random() * 9 - 3;
		const expected = raycastGround(root, x, z, maxY);
		const actual = ground(index, x, z, maxY);
		if (expected === null) {
			expect(actual).toBeNull();
		} else {
			expect(actual).not.toBeNull();
			expect(actual!).toBeCloseTo(expected, 4);
			found++;
		}
	}
	return found;
}

const solid = (side: THREE.Side = THREE.FrontSide) => new THREE.MeshBasicMaterial({ side });

function floor(y = 0, size = 6, material: THREE.Material = solid()): THREE.Mesh {
	const mesh = new THREE.Mesh(new THREE.PlaneGeometry(size, size, 3, 3).rotateX(-Math.PI / 2), material);
	mesh.position.y = y;
	return mesh;
}

function groupOf(...objects: THREE.Object3D[]): THREE.Group {
	return new THREE.Group().add(...objects);
}

describe("FloorIndex parity with Raycaster", () => {
	test("flat floors, including seams and the area outside them", () => {
		const root = groupOf(floor(0.25));
		expect(expectParity(root)).toBeGreaterThan(0);
		const index = indexOf(root);
		// Vertices and shared edges of the 3x3 tessellation, and the outer rim
		for (const x of [-3, -1, 0, 1, 3]) {
			for (const z of [-3, -1, 0, 1, 3]) expect(ground(index, x, z)).toBeCloseTo(0.25, 6);
		}
		expect(ground(index, 3.01, 0)).toBeNull();
		expect(ground(index, Number.NaN, 0)).toBeNull();
	});

	test("ramps are floors below the slope limit and walls above it", () => {
		for (const [degrees, walkable] of [[20, true], [44, true], [47, false], [70, false]] as const) {
			const ramp = floor();
			ramp.rotation.x = THREE.MathUtils.degToRad(degrees);
			expect(expectParity(groupOf(ramp)) > 0).toBe(walkable);
		}
	});

	test("steps, non-indexed geometry, and floors below the probe depth", () => {
		const root = new THREE.Group();
		for (let i = 0; i < 5; i++) {
			const step = new THREE.Mesh(new THREE.BoxGeometry(4, 0.3, 1).toNonIndexed(), solid());
			step.position.set(0, i * 0.3, i - 2);
			root.add(step);
		}
		root.add(floor(-7, 20));
		expect(expectParity(root)).toBeGreaterThan(0);
		const index = indexOf(root);
		expect(ground(index, 0, 1)).toBeCloseTo(1.05, 5);
		expect(ground(index, 3.5, 0)).toBeNull();
	});

	test("the ceiling guard picks the highest floor under maxY", () => {
		const roof = new THREE.Mesh(new THREE.BoxGeometry(6, 0.2, 6), solid());
		roof.position.y = 4;
		const root = groupOf(floor(0), floor(1, 2), roof);
		expect(expectParity(root)).toBeGreaterThan(0);
		const index = indexOf(root);
		expect(ground(index, 0, 0, 3.5)).toBeCloseTo(1, 6);
		expect(ground(index, 0, 0, 0.99)).toBeCloseTo(1, 6); // within the 2 cm tolerance
		expect(ground(index, 0, 0, 0.9)).toBeCloseTo(0, 6);
		expect(ground(index, 0, 0, 5)).toBeCloseTo(4.1, 5);
		expect(ground(index, 0, 0, -1)).toBeNull();
	});

	test("tilted, mirrored, and flattened meshes for every material side", () => {
		const scales = [[1, 1, 1], [-1, 1, 1], [1, -1, 1], [-1, -2, 1], [-1, -1, -1], [1, 0.3, 2], [1, 0, 1]];
		let found = 0;
		for (const side of [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide]) {
			for (const [x, y, z] of scales) {
				for (const geometry of [
					new THREE.PlaneGeometry(4, 4).rotateX(-Math.PI / 2),
					new THREE.SphereGeometry(2, 12, 8),
				]) {
					const mesh = new THREE.Mesh(geometry, solid(side));
					mesh.rotation.set(0.3, 0.8, -0.2);
					const parent = groupOf(mesh);
					parent.scale.set(x, y, z);
					found += expectParity(groupOf(parent), 3, 120);
				}
			}
		}
		expect(found).toBeGreaterThan(0);
	});

	test("one-sided floors only count from their front", () => {
		const flipped = (side: THREE.Side) => {
			const mesh = floor(1, 6, solid(side));
			mesh.rotation.x = Math.PI;
			return groupOf(mesh);
		};
		for (const side of [THREE.FrontSide, THREE.BackSide, THREE.DoubleSide]) {
			expect(expectParity(flipped(side))).toBe(0);
		}
		expect(expectParity(groupOf(floor(0, 6, solid(THREE.BackSide))))).toBe(0);
		expect(expectParity(groupOf(floor(0, 6, solid(THREE.DoubleSide))))).toBeGreaterThan(0);
	});

	test("material groups and draw ranges", () => {
		const box = new THREE.BoxGeometry(4, 1, 4);
		const sides = [0, 1, 2, 3, 4, 5].map(() => solid());
		expect(expectParity(groupOf(new THREE.Mesh(box, sides)))).toBeGreaterThan(0);
		const backTop = sides.map((m, i) => (i === 2 ? solid(THREE.BackSide) : m));
		expect(expectParity(groupOf(new THREE.Mesh(box, backTop)))).toBe(0);

		const partial = floor();
		partial.geometry.setDrawRange(6, 24);
		expect(expectParity(groupOf(partial))).toBeGreaterThan(0);
	});

	test("only solid material groups contribute, regardless of material order", () => {
		const blended = new THREE.MeshBasicMaterial({ transparent: true });
		const masked = new THREE.MeshBasicMaterial({ alphaTest: 0.051 });
		const nonSolid = solid();
		nonSolid.userData.solid = false;
		const deck = new THREE.MeshBasicMaterial({ alphaTest: 0.05 });
		for (const mat of [blended, masked, nonSolid]) {
			expect(indexOf(floor(1, 4, mat)).triangleCount).toBe(0);
		}
		expect(indexOf(floor(1, 4, deck)).triangleCount).toBeGreaterThan(0);

		const strips = new THREE.PlaneGeometry(4, 2, 4, 1).rotateX(-Math.PI / 2);
		for (let i = 0; i < 4; i++) strips.addGroup(i * 6, 6, i);
		for (const mats of [[blended, deck, masked, nonSolid], [deck, nonSolid, blended, masked]]) {
			const mesh = new THREE.Mesh(strips, mats);
			const index = indexOf(mesh);
			expect(index.triangleCount).toBe(2);
			for (let i = 0; i < 4; i++) {
				const height = ground(index, i - 1.5, 0);
				if (mats[i] === deck) expect(height).toBeCloseTo(0, 6);
				else expect(height).toBeNull();
			}
			expectParity(mesh);
		}
	});

	test("instanced and skinned meshes", () => {
		const instanced = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.5, 1), solid(), 4);
		for (let i = 0; i < 4; i++) {
			instanced.setMatrixAt(
				i,
				new THREE.Matrix4()
					.makeRotationY(i)
					.scale(new THREE.Vector3(i === 3 ? -1 : 1, 1, 1))
					.setPosition(i * 1.5 - 2, i * 0.4, 0),
			);
		}
		expect(expectParity(groupOf(instanced))).toBeGreaterThan(0);

		const geometry = new THREE.BoxGeometry(3, 1, 3);
		const count = geometry.attributes.position.count;
		geometry.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(new Uint16Array(count * 4), 4));
		geometry.setAttribute(
			"skinWeight",
			new THREE.Float32BufferAttribute(Array.from({ length: count * 4 }, (_, i) => +(i % 4 === 0)), 4),
		);
		const bone = new THREE.Bone();
		const skinned = new THREE.SkinnedMesh(geometry, solid());
		skinned.add(bone);
		skinned.bind(new THREE.Skeleton([bone]));
		bone.position.y = 0.6;
		expect(expectParity(groupOf(skinned))).toBeGreaterThan(0);
	});

	test("slope is judged per instance, not by the instanced mesh", () => {
		const plane = () => new THREE.PlaneGeometry(2, 2);
		const lay = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
		const at = (x: number, degrees: number) =>
			new THREE.Matrix4()
				.makeRotationX(THREE.MathUtils.degToRad(degrees))
				.multiply(lay)
				.setPosition(x, 0.5, 0);
		// The source plane is a wall; only the instance matrices lay copies flat
		const mesh = new THREE.InstancedMesh(plane(), solid(), 3);
		mesh.setMatrixAt(0, at(-3, 0));
		mesh.setMatrixAt(1, at(0, 30));
		mesh.setMatrixAt(2, at(3, 60));
		const index = indexOf(groupOf(mesh));
		expect(ground(index, -3, 0)).toBeCloseTo(0.5, 6);
		expect(ground(index, 0, 0)).toBeCloseTo(0.5, 6);
		expect(ground(index, 3, 0)).toBeNull(); // too steep
		expect(expectParity(groupOf(mesh))).toBeGreaterThan(0);

		// Conversely, upright copies of a flat source are walls
		const upright = new THREE.InstancedMesh(plane().applyMatrix4(lay), solid(), 1);
		upright.setMatrixAt(0, new THREE.Matrix4().makeRotationX(THREE.MathUtils.degToRad(80)));
		expect(indexOf(groupOf(upright)).triangleCount).toBe(0);
	});

	test("huge triangles are kept in one list instead of thousands of cells", () => {
		const detail = new THREE.Mesh(
			new THREE.PlaneGeometry(4, 4, 60, 60).rotateX(-Math.PI / 2),
			solid(),
		);
		detail.position.y = 1;
		const huge = new THREE.Mesh(new THREE.PlaneGeometry(100, 100).rotateX(-Math.PI / 2), solid());
		huge.rotation.x = 0.01;
		const root = groupOf(detail, huge);
		const index = indexOf(root);
		const { large, cellTris } = index as unknown as { large: number[]; cellTris: Uint32Array };
		expect(large.length).toBe(2);
		for (const tri of large) expect(cellTris.includes(tri)).toBe(false);
		expect(cellTris.length).toBeLessThan(index.triangleCount * 16);

		expect(ground(index, 0, 0)).toBeCloseTo(1, 5);
		expect(ground(index, 0, 0, 0.5)).toBeCloseTo(0, 5); // under the detail mesh
		expect(ground(index, 40, 40)).not.toBeNull(); // a cell with no triangles of its own
		expect(expectParity(root, 55, 1000)).toBeGreaterThan(0);
		expect(expectParity(root, 3, 500)).toBeGreaterThan(0);

		index.clear();
		expect(ground(index, 40, 40)).toBeNull();
	});

	test("skipped meshes and materials never become floor", () => {
		const skip = (edit: (mesh: THREE.Mesh, material: THREE.Material) => void) => {
			const mesh = floor(1);
			edit(mesh, mesh.material as THREE.Material);
			return mesh;
		};
		const shader = new THREE.ShaderMaterial({ uniforms: { skyDistance: { value: 1400 } } });
		const root = groupOf(
			skip((_, m) => (m.transparent = true)),
			skip((_, m) => (m.alphaTest = 0.5)),
			skip((_, m) => (m.userData.solid = false)),
			skip((mesh) => (mesh.visible = false)),
			skip((mesh) => (mesh.userData.isSky = true)),
			skip((mesh) => (mesh.userData.ignoreGround = true)),
			skip((mesh) => (mesh.material = shader)),
		);
		const index = indexOf(root);
		expect(index.triangleCount).toBe(0);
		expect(ground(index, 0, 0)).toBeNull();
		root.add(floor(0));
		expect(ground(indexOf(root), 0, 0)).toBeCloseTo(0, 6);
	});

	test("random triangle soup of very different sizes", () => {
		const random = makeRandom(7);
		const positions: number[] = [];
		for (let i = 0; i < 1500; i++) {
			const size = i % 50 === 0 ? 8 : 0.6;
			const cx = random() * 8 - 4;
			const cy = random() * 8 - 4;
			const cz = random() * 8 - 4;
			for (let v = 0; v < 3; v++) {
				positions.push(
					cx + (random() - 0.5) * size,
					cy + (random() - 0.5) * size * 0.4,
					cz + (random() - 0.5) * size,
				);
			}
		}
		const geometry = new THREE.BufferGeometry();
		geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
		expect(expectParity(groupOf(new THREE.Mesh(geometry, solid())), 5, 2000)).toBeGreaterThan(500);
	});
});

describe("FloorIndex rebuilds", () => {
	test("a single group can change solidity while the rest stay walkable", () => {
		const plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
		plane.addGroup(0, 3, 0);
		plane.addGroup(3, 3, 1);
		const mesh = new THREE.Mesh(plane, [solid(), solid()]);
		const index = indexOf(mesh);
		mesh.material[1].transparent = true;
		expect(index.update(mesh)).toBe(true);
		expect(index.triangleCount).toBe(1);
		expect(index.update(mesh)).toBe(false);
		mesh.material[0].alphaTest = 0.5;
		expect(isWalkableMesh(mesh)).toBe(false);
		expect(index.update(mesh)).toBe(true);
		expect(index.triangleCount).toBe(0);
	});

	test("only when a walkable mesh changes", () => {
		const a = floor(0);
		const b = floor(1, 2);
		const root = groupOf(a, b);
		const index = indexOf(root);
		expect(index.update(root)).toBe(false);

		b.visible = false;
		expect(index.update(root)).toBe(true);
		expect(ground(index, 0, 0)).toBeCloseTo(0, 6);

		a.geometry.translate(0, 0.5, 0);
		expect(index.update(root)).toBe(true);
		expect(ground(index, 0, 0)).toBeCloseTo(0.5, 6);

		root.remove(a);
		expect(index.update(root)).toBe(true);
		expect(ground(index, 0, 0)).toBeNull();
		expect(index.update(root)).toBe(false);
	});
});

describe("FloorIndex failure", () => {
	test("a failed build leaves no floor behind and is retried", () => {
		const a = floor(1);
		const b = floor(0);
		const root = groupOf(a, b);
		const index = indexOf(root);
		expect(ground(index, 0, 0)).toBeCloseTo(1, 6);

		a.position.y = 2;
		root.updateMatrixWorld(true);
		const original = b.getVertexPosition;
		b.getVertexPosition = () => {
			throw new Error("broken geometry");
		};
		expect(() => index.update(root)).toThrow("broken geometry");
		expect(ground(index, 0, 0)).toBeNull();

		b.getVertexPosition = original;
		expect(index.update(root)).toBe(true);
		expect(ground(index, 0, 0)).toBeCloseTo(2, 6);
	});
});

describe("StageManager floor index", () => {
	const base = {
		activeId: "ark-concert",
		scale: 1,
		rotationY: 0,
		floorOffset: 0,
		exposure: 1,
		fogEnabled: true,
		fogDensity: 35,
		fogColor: "#0e121c",
	} as Stage3DSettings;
	const internals = (manager: StageManager) =>
		manager as unknown as { floorIndex: FloorIndex; stageRoot: THREE.Object3D };

	test("matches the raycaster on every built-in stage", async () => {
		const scene = new THREE.Scene();
		const manager = new StageManager();
		for (const id of ["ark-concert", "outpost-deck", "starlight-rooftop", "cyber-dome"]) {
			await manager.loadStage(id, { ...base, scale: 1.3, rotationY: 25, floorOffset: 0.2 }, scene);
			const root = internals(manager).stageRoot;
			expect(root).not.toBeNull();
			const random = makeRandom(3);
			for (let i = 0; i < 200; i++) {
				const x = random() * 16 - 8;
				const z = random() * 16 - 8;
				expect(manager.groundAt(x, z)).toBeCloseTo(raycastGround(root, x, z) ?? 0, 4);
				expect(manager.groundAt(x, z, 0.4)).toBeCloseTo(raycastGround(root, x, z, 0.4) ?? 0, 4);
			}
		}
		manager.dispose(scene);
	});

	test("rebuilds on transform changes but not on unchanged or cosmetic settings", async () => {
		const scene = new THREE.Scene();
		const manager = new StageManager();
		await manager.loadStage("ark-concert", base, scene);
		const { floorIndex } = internals(manager);
		expect(floorIndex.buildCount).toBe(1);
		const before = manager.groundAt(0, 0);

		for (let frame = 0; frame < 5; frame++) {
			manager.applySettings({ ...base, exposure: 1 + frame * 0.1, fogDensity: frame * 10 }, scene);
		}
		expect(floorIndex.buildCount).toBe(1);

		manager.applySettings({ ...base, floorOffset: 0.5 }, scene);
		expect(floorIndex.buildCount).toBe(2);
		expect(manager.groundAt(0, 0)).toBeCloseTo(before + 0.5, 5);
		manager.applySettings({ ...base, rotationY: 30 }, scene);
		expect(floorIndex.buildCount).toBe(3);
		manager.applySettings({ ...base, scale: 2 }, scene);
		expect(floorIndex.buildCount).toBe(4);
		manager.applySettings({ ...base, scale: 2 }, scene);
		expect(floorIndex.buildCount).toBe(4);

		await manager.loadStage(null, base, scene);
		expect(floorIndex.triangleCount).toBe(0);
		expect((floorIndex as unknown as { sources: unknown[] }).sources).toEqual([]);
		expect(internals(manager).stageRoot).toBeNull();
		expect(manager.groundAt(0, 0)).toBe(0);
	});
});
