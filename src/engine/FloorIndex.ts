import * as THREE from "three";

/** A floor's world-space normal must point up by more than this (~45 degrees). */
const MIN_FLOOR_NORMAL_Y = 0.7;
const MAX_CELLS = 1 << 18;
/** Triangles covering more cells than this go in one list that every lookup tests. */
const MAX_CELLS_PER_TRIANGLE = 1024;
const FLOATS_PER_TRI = 9;

/** A mesh that fed the index, with the state that would invalidate it. */
interface FloorSource {
	mesh: THREE.Mesh;
	geometry: THREE.BufferGeometry;
	material: THREE.Material | THREE.Material[];
	walkableMaterials: boolean[] | null;
	position: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined;
	positionVersion: number;
	index: THREE.BufferAttribute | null;
	instanceCount: number;
	instanceVersion: number;
	matrixWorld: THREE.Matrix4;
}

export function isWalkableMaterial(mat: THREE.Material | undefined): boolean {
	if (!mat || mat.transparent || mat.alphaTest > 0.05) return false;
	if (mat.userData.solid === false) return false;
	return !(mat as THREE.ShaderMaterial).uniforms?.skyDistance?.value;
}

/** Whether a mesh contains solid stage geometry that can be stood on. */
export function isWalkableMesh(mesh: THREE.Mesh): boolean {
	if (!mesh.visible || mesh.userData.isSky || mesh.userData.ignoreGround) return false;
	if ((mesh.layers.mask & 1) === 0) return false; // a default Raycaster only sees layer 0
	const material = mesh.material;
	if (!Array.isArray(material)) return isWalkableMaterial(material);
	return mesh.geometry.groups.some((group) => isWalkableMaterial(material[group.materialIndex ?? 0]));
}

const versionOf = (attr: FloorSource["position"]): number =>
	attr instanceof THREE.InterleavedBufferAttribute ? attr.data.version : (attr?.version ?? 0);

/**
 * World-space floor triangles bucketed into a uniform XZ grid, so a downward ground
 * probe only tests the few triangles above and below one point.
 */
export class FloorIndex {
	/** Number of times the grid has been built. */
	buildCount = 0;
	triangleCount = 0;

	private sources: FloorSource[] = [];

	/** ax ay az bx by bz cx cy cz per triangle, wound so its XZ edge functions are >= 0 inside. */
	private tris = new Float32Array(0);
	/** Triangles of cell `i` are `cellTris[cellStart[i] .. cellStart[i + 1]]`. */
	private cellStart = new Uint32Array(1);
	private cellTris = new Uint32Array(0);
	/** Triangles over MAX_CELLS_PER_TRIANGLE, kept out of the grid so its memory stays small. */
	private large: number[] = [];
	private minX = 0;
	private minZ = 0;
	private maxX = 0;
	private maxZ = 0;
	private invCell = 1;
	private cols = 0;
	private rows = 0;

	/**
	 * Re-index `root` if any walkable mesh changed since the last build. World matrices
	 * must be current. Returns whether the grid was rebuilt.
	 */
	update(root: THREE.Object3D): boolean {
		let count = 0;
		let unchanged = true;
		root.traverse((obj) => {
			if (!unchanged || !(obj instanceof THREE.Mesh) || !isWalkableMesh(obj)) return;
			unchanged = count < this.sources.length && sourceMatches(this.sources[count], obj);
			count++;
		});
		if (unchanged && count === this.sources.length) return false;

		this.build(root);
		return true;
	}

	clear(): void {
		this.sources = [];
		this.triangleCount = 0;
		this.tris = new Float32Array(0);
		this.cellStart = new Uint32Array(1);
		this.cellTris = new Uint32Array(0);
		this.large = [];
		this.cols = 0;
		this.rows = 0;
	}

	/** Height of the highest floor at `(x, z)` within `[minY, maxY]`, or null. Allocation-free. */
	query(x: number, z: number, minY: number, maxY: number): number | null {
		// Written so that NaN coordinates miss too
		if (!(x >= this.minX && x <= this.maxX && z >= this.minZ && z <= this.maxZ)) return null;
		if (this.triangleCount === 0) return null;

		const col = Math.min(this.cols - 1, Math.floor((x - this.minX) * this.invCell));
		const row = Math.min(this.rows - 1, Math.floor((z - this.minZ) * this.invCell));
		const cell = row * this.cols + col;
		const from = this.cellStart[cell];
		const inCell = this.cellStart[cell + 1] - from;
		const total = inCell + this.large.length;
		const t = this.tris;
		let best = -Infinity;

		for (let i = 0; i < total; i++) {
			const o = (i < inCell ? this.cellTris[from + i] : this.large[i - inCell]) * FLOATS_PER_TRI;
			const ax = t[o] - x;
			const az = t[o + 2] - z;
			const bx = t[o + 3] - x;
			const bz = t[o + 5] - z;
			const cx = t[o + 6] - x;
			const cz = t[o + 8] - z;
			// Edge functions negate exactly when an edge is reversed, so a point on the seam
			// between two triangles can never slip through both of them.
			const wa = bx * cz - cx * bz;
			if (wa < 0) continue;
			const wb = cx * az - ax * cz;
			if (wb < 0) continue;
			const wc = ax * bz - bx * az;
			if (wc < 0) continue;
			const area = wa + wb + wc;
			if (area === 0) continue;

			const y = (wa * t[o + 1] + wb * t[o + 4] + wc * t[o + 7]) / area;
			if (y > best && y >= minY && y <= maxY) best = y;
		}
		return best === -Infinity ? null : best;
	}

	private build(root: THREE.Object3D): void {
		// Drop the old grid first; a failed build must leave neither it nor a partial one behind
		this.clear();
		this.buildCount++;
		try {
			this.indexMeshes(root);
		} catch (err) {
			this.clear();
			throw err;
		}
	}

	private indexMeshes(root: THREE.Object3D): void {
		const out = new TriangleBuffer();
		root.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh) || !isWalkableMesh(obj)) return;
			this.sources.push(captureSource(obj));
			// Refreshes bindMatrixInverse, which updateWorldMatrix() leaves stale
			if (obj instanceof THREE.SkinnedMesh) obj.updateMatrixWorld(true);
			collectFloorTriangles(obj, out);
		});

		this.triangleCount = out.length / FLOATS_PER_TRI;
		this.tris = out.data.slice(0, out.length);
		if (this.triangleCount > 0) this.buildGrid();
	}

	private buildGrid(): void {
		const t = this.tris;
		let minX = Infinity;
		let minZ = Infinity;
		let maxX = -Infinity;
		let maxZ = -Infinity;
		for (let o = 0; o < t.length; o += 3) {
			minX = Math.min(minX, t[o]);
			maxX = Math.max(maxX, t[o]);
			minZ = Math.min(minZ, t[o + 2]);
			maxZ = Math.max(maxZ, t[o + 2]);
		}
		this.minX = minX;
		this.minZ = minZ;
		this.maxX = maxX;
		this.maxZ = maxZ;

		// Aim for about one triangle per cell, then coarsen while overlapping
		// triangles would make the cell lists disproportionately big.
		const width = maxX - minX;
		const depth = maxZ - minZ;
		const targetCells = Math.min(MAX_CELLS, Math.max(16, this.triangleCount));
		let cellSize = Math.max(
			Math.sqrt((width * depth) / targetCells),
			Math.max(width, depth) / targetCells,
			1e-6,
		);
		const maxEntries = this.triangleCount * 16 + 4096;
		for (;;) {
			this.invCell = 1 / cellSize;
			this.cols = Math.floor(width * this.invCell) + 1;
			this.rows = Math.floor(depth * this.invCell) + 1;
			let entries = 0;
			for (let i = 0; i < this.triangleCount; i++) {
				const cells =
					(this.cellCol(i, Math.max) - this.cellCol(i, Math.min) + 1) *
					(this.cellRow(i, Math.max) - this.cellRow(i, Math.min) + 1);
				entries += cells > MAX_CELLS_PER_TRIANGLE ? 1 : cells;
			}
			if (entries <= maxEntries || this.cols * this.rows === 1) break;
			cellSize *= 2;
		}

		// Counting sort: tally each cell, prefix-sum to cell ends, then fill backwards so
		// every cellStart lands on its cell's first entry.
		const start = new Uint32Array(this.cols * this.rows + 1);
		this.forEachCell((cell) => {
			start[cell]++;
		}, this.large);
		for (let c = 1; c < start.length; c++) start[c] += start[c - 1];
		const items = new Uint32Array(start[start.length - 1]);
		this.forEachCell((cell, tri) => {
			items[--start[cell]] = tri;
		});
		this.cellStart = start;
		this.cellTris = items;
	}

	private cellCol(tri: number, pick: (...v: number[]) => number): number {
		const o = tri * FLOATS_PER_TRI;
		const x = pick(this.tris[o], this.tris[o + 3], this.tris[o + 6]);
		return Math.min(this.cols - 1, Math.floor((x - this.minX) * this.invCell));
	}

	private cellRow(tri: number, pick: (...v: number[]) => number): number {
		const o = tri * FLOATS_PER_TRI + 2;
		const z = pick(this.tris[o], this.tris[o + 3], this.tris[o + 6]);
		return Math.min(this.rows - 1, Math.floor((z - this.minZ) * this.invCell));
	}

	/** Visit every cell of every gridded triangle; the oversized ones are added to `large`. */
	private forEachCell(visit: (cell: number, tri: number) => void, large?: number[]): void {
		for (let i = 0; i < this.triangleCount; i++) {
			const c0 = this.cellCol(i, Math.min);
			const c1 = this.cellCol(i, Math.max);
			const r0 = this.cellRow(i, Math.min);
			const r1 = this.cellRow(i, Math.max);
			if ((c1 - c0 + 1) * (r1 - r0 + 1) > MAX_CELLS_PER_TRIANGLE) {
				large?.push(i);
				continue;
			}
			for (let r = r0; r <= r1; r++) {
				for (let c = c0; c <= c1; c++) visit(r * this.cols + c, i);
			}
		}
	}
}

function captureSource(mesh: THREE.Mesh): FloorSource {
	const position = mesh.geometry.attributes.position;
	const instanced = mesh instanceof THREE.InstancedMesh ? mesh : null;
	return {
		mesh,
		geometry: mesh.geometry,
		material: mesh.material,
		walkableMaterials: Array.isArray(mesh.material) ? mesh.material.map(isWalkableMaterial) : null,
		position,
		positionVersion: versionOf(position),
		index: mesh.geometry.index,
		instanceCount: instanced?.count ?? 1,
		instanceVersion: instanced?.instanceMatrix.version ?? 0,
		matrixWorld: mesh.matrixWorld.clone(),
	};
}

function sourceMatches(source: FloorSource, mesh: THREE.Mesh): boolean {
	const instanced = mesh instanceof THREE.InstancedMesh ? mesh : null;
	// A group can become non-solid without changing the array or excluding the whole mesh.
	const material = mesh.material;
	if (Array.isArray(material)) {
		const previous = source.walkableMaterials;
		if (!previous || previous.length !== material.length) return false;
		for (let i = 0; i < material.length; i++) {
			if (isWalkableMaterial(material[i]) !== previous[i]) return false;
		}
	}
	return (
		source.mesh === mesh &&
		source.geometry === mesh.geometry &&
		source.material === mesh.material &&
		source.position === mesh.geometry.attributes.position &&
		source.positionVersion === versionOf(mesh.geometry.attributes.position) &&
		source.index === mesh.geometry.index &&
		source.instanceCount === (instanced?.count ?? 1) &&
		source.instanceVersion === (instanced?.instanceMatrix.version ?? 0) &&
		source.matrixWorld.equals(mesh.matrixWorld)
	);
}

class TriangleBuffer {
	data = new Float32Array(1024 * FLOATS_PER_TRI);
	length = 0;

	push(a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3): void {
		if (this.length + FLOATS_PER_TRI > this.data.length) {
			const grown = new Float32Array(this.data.length * 2);
			grown.set(this.data);
			this.data = grown;
		}
		a.toArray(this.data, this.length);
		b.toArray(this.data, this.length + 3);
		c.toArray(this.data, this.length + 6);
		this.length += FLOATS_PER_TRI;
	}
}

const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _c = new THREE.Vector3();
const _normal = new THREE.Vector3();
const _matrix = new THREE.Matrix4();
const _instanceMatrix = new THREE.Matrix4();
const _normalMatrix = new THREE.Matrix3();

/**
 * Append the triangles of `mesh` that a downward ray could hit and that are flat enough to
 * stand on. Every copy of an InstancedMesh counts, judged by its own orientation.
 */
function collectFloorTriangles(mesh: THREE.Mesh, out: TriangleBuffer): void {
	const geometry = mesh.geometry;
	const position = geometry.attributes.position;
	if (!position) return;
	const index = geometry.index;
	const material = mesh.material;
	const vertexCount = index ? index.count : position.count;
	const drawStart = Math.max(0, geometry.drawRange.start);
	const drawEnd = Math.min(vertexCount, geometry.drawRange.start + geometry.drawRange.count);

	const addRange = (side: THREE.Side, start: number, end: number): void => {
		// A floor faces up, so a downward ray never hits one that is only drawn from behind
		if (side === THREE.BackSide) return;
		for (let i = start; i + 2 < end; i += 3) {
			mesh.getVertexPosition(index ? index.getX(i) : i, _a);
			mesh.getVertexPosition(index ? index.getX(i + 1) : i + 1, _b);
			mesh.getVertexPosition(index ? index.getX(i + 2) : i + 2, _c);
			THREE.Triangle.getNormal(_a, _b, _c, _normal);
			_normal.applyMatrix3(_normalMatrix).normalize();
			// Not-greater-than also rejects degenerate faces
			if (!(_normal.y > MIN_FLOOR_NORMAL_Y)) continue;

			_a.applyMatrix4(_matrix);
			_b.applyMatrix4(_matrix);
			_c.applyMatrix4(_matrix);
			const area = (_b.x - _a.x) * (_c.z - _a.z) - (_c.x - _a.x) * (_b.z - _a.z);
			if (area > 0) out.push(_a, _b, _c);
			else if (area < 0) out.push(_a, _c, _b);
		}
	};

	const instanced = mesh instanceof THREE.InstancedMesh ? mesh : null;
	const instances = instanced ? instanced.count : 1;
	for (let i = 0; i < instances; i++) {
		_matrix.copy(mesh.matrixWorld);
		if (instanced) {
			instanced.getMatrixAt(i, _instanceMatrix);
			_matrix.multiply(_instanceMatrix);
		}
		// Inverse-transpose keeps a face's winding meaning under mirrored transforms
		_normalMatrix.getNormalMatrix(_matrix);

		if (Array.isArray(material)) {
			for (const group of geometry.groups) {
				const groupMaterial = material[group.materialIndex ?? 0];
				if (!isWalkableMaterial(groupMaterial)) continue;
				addRange(
					groupMaterial.side,
					Math.max(group.start, drawStart),
					Math.min(group.start + group.count, drawEnd),
				);
			}
		} else {
			addRange(material.side, drawStart, drawEnd);
		}
	}
}
