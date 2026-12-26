import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";

interface OutlineRecord {
	hulls: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[];
	enabled: boolean;
	widthPct: number;
	colorHex: string;
}

const outlineStore = new WeakMap<THREE.Object3D, OutlineRecord>();

const OUTLINE_VERTEX_SHADER = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

attribute vec3 aSmoothNormal;

uniform float uWidth;
uniform float uRestScale;

float medianAxisScale(mat3 m) {
	float a = length(m[0]);
	float b = length(m[1]);
	float c = length(m[2]);
	return max(min(a, b), min(max(a, b), c));
}

void main() {
	vec3 objectNormal = aSmoothNormal;
	#include <skinbase_vertex>
	#include <skinnormal_vertex>

	vec3 transformed = position;
	#include <morphtarget_vertex>
	#include <skinning_vertex>

	vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);

	float shrink = medianAxisScale(mat3(modelMatrix)) / max(uRestScale, 1e-4);
	#ifdef USE_SKINNING
		shrink *= medianAxisScale(mat3(skinMatrix));
	#endif
	shrink = smoothstep(0.05, 0.16, shrink);

	vec3 viewNormal = shrink > 1e-5 && dot(objectNormal, objectNormal) > 1e-8
		? normalize(normalMatrix * objectNormal)
		: vec3(0.0);

	float distComp = clamp(-mvPosition.z, 0.35, 16.0);
	float extrude = uWidth * shrink * distComp;
	mvPosition.xy += viewNormal.xy * extrude;
	// Push slightly back in view space so inverted hulls never poke through thin bangs/hair cards
	mvPosition.z -= extrude * 0.55;

	gl_Position = projectionMatrix * mvPosition;
}
`;

const OUTLINE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uColor;

void main() {
	gl_FragColor = vec4(uColor, 1.0);
	#include <colorspace_fragment>
}
`;

function resolveRoot(target: ParsedChibiInstance | THREE.Object3D): THREE.Object3D {
	return target instanceof THREE.Object3D ? target : target.scene;
}

function getAxisScale(matrix: THREE.Matrix4): number {
	const e = matrix.elements;
	const axes = [
		Math.hypot(e[0], e[1], e[2]),
		Math.hypot(e[4], e[5], e[6]),
		Math.hypot(e[8], e[9], e[10]),
	];
	axes.sort((a, b) => a - b);
	return axes[1] || 1;
}

/**
 * Computes welded area-weighted smooth normals per quantized spatial position
 * (`1e-4` precision) so UV seams and hard crease edges never split open during
 * inverted-hull extrusion. Stored as the `aSmoothNormal` vertex attribute.
 */
export function computeSmoothNormals(geometry: THREE.BufferGeometry): void {
	if (geometry.hasAttribute("aSmoothNormal")) return;

	const position = geometry.getAttribute("position");
	if (!position) return;
	const normal = geometry.getAttribute("normal");

	const vertexCount = position.count;
	const sums = new Map<string, Float64Array>();
	const groups: Float64Array[] = new Array(vertexCount);
	const local = new Float32Array(vertexCount * 4);

	for (let i = 0; i < vertexCount; i++) {
		const key = `${Math.round(position.getX(i) * 1e4)},${Math.round(
			position.getY(i) * 1e4,
		)},${Math.round(position.getZ(i) * 1e4)}`;
		let group = sums.get(key);
		if (!group) {
			group = new Float64Array(4);
			sums.set(key, group);
		}
		groups[i] = group;
	}

	const index = geometry.index;
	const triVertCount = index ? index.count : vertexCount;
	const a = new THREE.Vector3();
	const b = new THREE.Vector3();
	const c = new THREE.Vector3();

	for (let i = 0; i + 2 < triVertCount; i += 3) {
		const ia = index ? index.getX(i) : i;
		const ib = index ? index.getX(i + 1) : i + 1;
		const ic = index ? index.getX(i + 2) : i + 2;

		a.fromBufferAttribute(position, ia);
		b.fromBufferAttribute(position, ib).sub(a);
		c.fromBufferAttribute(position, ic).sub(a);
		b.cross(c);
		const area = b.length();

		const verts = [ia, ib, ic];
		for (let k = 0; k < 3; k++) {
			const idx = verts[k];
			const group = groups[idx];
			group[0] += b.x;
			group[1] += b.y;
			group[2] += b.z;
			group[3] += area;

			const base = idx * 4;
			local[base] += b.x;
			local[base + 1] += b.y;
			local[base + 2] += b.z;
			local[base + 3] += area;
		}
	}

	const output = new Float32Array(vertexCount * 3);
	for (let i = 0; i < vertexCount; i++) {
		const group = groups[i];
		a.set(group[0], group[1], group[2]);
		if (a.length() < 0.001 * group[3]) {
			if (normal) {
				a.fromBufferAttribute(normal, i);
			} else {
				const base = i * 4;
				a.set(local[base], local[base + 1], local[base + 2]);
				if (a.length() < 0.001 * local[base + 3]) {
					a.set(0, 0, 0);
				}
			}
		}
		if (a.lengthSq() > 1e-12) {
			a.normalize();
		}
		output[i * 3] = a.x;
		output[i * 3 + 1] = a.y;
		output[i * 3 + 2] = a.z;
	}

	geometry.setAttribute("aSmoothNormal", new THREE.BufferAttribute(output, 3));
}

function isEligibleForOutline(mesh: THREE.Mesh): boolean {
	if (mesh.userData?.isOutline || mesh.userData?.isWireframeOverlay) return false;
	if (mesh.userData?.disabled || mesh.userData?.inactive) return false;
	if (/(?:^|[\s_-])outline\d*(?:[\s_-]|$)/i.test(mesh.name)) return false;

	const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
	for (const mat of mats) {
		if (!mat) continue;
		if (mat.transparent && mat.opacity < 0.99) return false;
	}
	return true;
}

/**
 * Attaches welded smooth-normal inverted-hull outline meshes to every eligible
 * `SkinnedMesh` / `Mesh` in the target chibi instance or prop group.
 */
export function attachOutlines(target: ParsedChibiInstance | THREE.Object3D): void {
	const root = resolveRoot(target);
	if (outlineStore.has(root)) return;

	root.updateMatrixWorld(true);
	const meshes: THREE.Mesh[] = [];
	root.traverse((obj) => {
		if (obj instanceof THREE.Mesh && isEligibleForOutline(obj)) {
			meshes.push(obj);
		}
	});

	const hulls: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>[] = [];
	const rootScale = getAxisScale(root.matrixWorld);

	for (const mesh of meshes) {
		computeSmoothNormals(mesh.geometry);
		if (!mesh.geometry.hasAttribute("aSmoothNormal")) continue;

		const restScale = getAxisScale(mesh.matrixWorld) || rootScale || 1;
		const material = new THREE.ShaderMaterial({
			side: THREE.BackSide,
			depthWrite: true,
			depthTest: true,
			polygonOffset: true,
			polygonOffsetFactor: 3,
			polygonOffsetUnits: 4,
			vertexShader: OUTLINE_VERTEX_SHADER,
			fragmentShader: OUTLINE_FRAGMENT_SHADER,
			uniforms: {
				uWidth: { value: 0.0018 },
				uColor: { value: new THREE.Color("#1b1424") },
				uRestScale: { value: restScale },
			},
		});

		let hull: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
		if (mesh instanceof THREE.SkinnedMesh) {
			const skinnedHull = new THREE.SkinnedMesh(mesh.geometry, material);
			skinnedHull.bindMode = mesh.bindMode;
			skinnedHull.bind(mesh.skeleton, mesh.bindMatrix);
			hull = skinnedHull;
		} else {
			hull = new THREE.Mesh(mesh.geometry, material);
		}

		hull.name = `${mesh.name}__outline`;
		hull.userData.isOutline = true;
		hull.frustumCulled = false;
		hull.castShadow = false;
		hull.receiveShadow = false;
		hull.renderOrder = -1;
		hull.morphTargetInfluences = mesh.morphTargetInfluences;
		hull.morphTargetDictionary = mesh.morphTargetDictionary;
		hull.visible = false;

		mesh.add(hull);
		hulls.push(hull);
	}

	outlineStore.set(root, {
		hulls,
		enabled: false,
		widthPct: 26,
		colorHex: "#1b1424",
	});
}

/**
 * Updates visibility, camera-compensated thickness (`widthPct` in 0..100),
 * and outline ink color on an attached instance or prop group.
 */
export function updateOutlines(
	target: ParsedChibiInstance | THREE.Object3D,
	enabled: boolean,
	widthPct: number,
	colorHex: string,
): void {
	const root = resolveRoot(target);
	let record = outlineStore.get(root);
	if (!record) {
		attachOutlines(root);
		record = outlineStore.get(root);
		if (!record) return;
	}

	const show = enabled && widthPct > 0;
	const worldWidth = (Math.max(0, widthPct) / 100) * 0.0042;
	record.enabled = show;
	record.widthPct = widthPct;
	record.colorHex = colorHex;

	for (const hull of record.hulls) {
		hull.visible = show;
		hull.material.uniforms.uWidth.value = worldWidth;
		(hull.material.uniforms.uColor.value as THREE.Color).set(colorHex);
	}
}

/**
 * Removes and disposes all outline hull meshes attached to the target.
 */
export function detachOutlines(target: ParsedChibiInstance | THREE.Object3D): void {
	const root = resolveRoot(target);
	const record = outlineStore.get(root);
	if (!record) return;

	for (const hull of record.hulls) {
		hull.removeFromParent();
		hull.material.dispose();
	}
	record.hulls.length = 0;
	outlineStore.delete(root);
}
