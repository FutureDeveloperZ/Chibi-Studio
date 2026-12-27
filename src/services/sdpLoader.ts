import { resolveBodyHips, isCompanionBone } from "../engine/primaryRig";
import * as THREE from "three";
import { type GLTF, GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import type {
	BoneRestPose,
	LoadedSdpPack,
	ParsedChibiInstance,
	SdpClipEntry,
	SdpHeader,
} from "../types/sdp";
import type { MeshRoleInfo } from "../types/studio";
import { getCachedPack, isValidSdp1Buffer, putCachedPack } from "./modelCache";
import { CHIBI_BASE } from "./nkasCatalog";

const MAX_MEMORY_PACKS = 32;
const DEFAULT_HIPS_HEIGHT = 0.76;

type ProgressCallback = (loaded: number, total: number) => void;

interface InFlightDownload {
	promise: Promise<LoadedSdpPack>;
	progressListeners: Set<ProgressCallback>;
	waiters: number;
	controller: AbortController;
}

const memoryPackCache = new Map<string, LoadedSdpPack>();
const inFlightDownloads = new Map<string, InFlightDownload>();
const clipFloatCache = new WeakMap<
	LoadedSdpPack,
	Map<string, { entry: SdpClipEntry; data: Float32Array }>
>();

const sharedGltfLoader = new GLTFLoader();

function touchMemoryPack(key: string, pack: LoadedSdpPack): void {
	if (memoryPackCache.has(key)) {
		memoryPackCache.delete(key);
	}
	memoryPackCache.set(key, pack);
	while (memoryPackCache.size > MAX_MEMORY_PACKS) {
		const oldestKey = memoryPackCache.keys().next().value;
		if (oldestKey === undefined) break;
		memoryPackCache.delete(oldestKey);
	}
}

function getMemoryPack(key: string): LoadedSdpPack | null {
	const hit = memoryPackCache.get(key);
	if (!hit) return null;
	// Refresh LRU order
	memoryPackCache.delete(key);
	memoryPackCache.set(key, hit);
	return hit;
}

function parseSdpBuffer(variantId: string, buf: ArrayBuffer): LoadedSdpPack {
	if (!isValidSdp1Buffer(buf)) {
		throw new Error(`Invalid SDP1 magic bytes for ${variantId}`);
	}

	const dv = new DataView(buf);
	const hl = dv.getUint32(4, true);
	const baseOffset = 8 + hl;

	if (hl === 0 || baseOffset > buf.byteLength) {
		throw new Error(`Corrupt SDP1 header length (${hl}) for ${variantId}`);
	}

	const headerBytes = new Uint8Array(buf, 8, hl);
	const hdr = JSON.parse(new TextDecoder().decode(headerBytes)) as SdpHeader;

	if (!hdr || !Array.isArray(hdr.glb) || hdr.glb.length !== 2) {
		throw new Error(`Missing or malformed glb descriptor in SDP1 header for ${variantId}`);
	}

	const [glbOffset, glbLength] = hdr.glb;
	if (
		glbOffset < 0 ||
		glbLength <= 0 ||
		baseOffset + glbOffset + glbLength > buf.byteLength
	) {
		throw new Error(`SDP1 embedded GLB range out of bounds for ${variantId}`);
	}

	hdr.hips = resolveBodyHips(hdr, () => {
		const start = baseOffset + glbOffset;
		const length = dv.getUint32(start + 12, true);
		if (length > glbLength - 20) throw new Error("Invalid GLB metadata length");
		return JSON.parse(new TextDecoder().decode(new Uint8Array(buf, start + 20, length)));
	});

	return {
		variantId,
		hdr,
		baseOffset,
		rawBuffer: buf,
		glbOffset,
		glbLength,
	};
}

function createAbortError(): Error {
	if (typeof DOMException !== "undefined") {
		return new DOMException("The operation was aborted.", "AbortError");
	}
	const err = new Error("The operation was aborted.");
	err.name = "AbortError";
	return err;
}

async function downloadSdpBuffer(
	url: string,
	onProgress: ProgressCallback,
	signal: AbortSignal,
): Promise<ArrayBuffer> {
	// CRITICAL NKAS CORS RULE: plain GET with zero custom headers (OPTIONS returns HTTP 405).
	const res = await fetch(url, { signal });
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} downloading ${url}`);
	}

	const ct = res.headers.get("content-type") ?? "";
	if (ct.includes("text/html")) {
		throw new Error(`Received HTML fallback instead of SDP1 pack from ${url}`);
	}

	const contentLength = Number.parseInt(res.headers.get("content-length") ?? "0", 10);
	const total = Number.isFinite(contentLength) && contentLength > 0 ? contentLength : 0;

	if (!res.body) {
		const buf = await res.arrayBuffer();
		onProgress(buf.byteLength, total || buf.byteLength);
		return buf;
	}

	const reader = res.body.getReader();
	const chunks: Uint8Array[] = [];
	let loaded = 0;

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value && value.byteLength > 0) {
				chunks.push(value);
				loaded += value.byteLength;
				onProgress(loaded, total);
			}
		}
	} finally {
		reader.releaseLock();
	}

	if (chunks.length === 1 && chunks[0].byteOffset === 0 && chunks[0].byteLength === chunks[0].buffer.byteLength) {
		return chunks[0].buffer as ArrayBuffer;
	}

	const merged = new Uint8Array(loaded);
	let offset = 0;
	for (const chunk of chunks) {
		merged.set(chunk, offset);
		offset += chunk.byteLength;
	}
	onProgress(loaded, total || loaded);
	return merged.buffer;
}

function waitWithSignal(
	cacheKey: string,
	entry: InFlightDownload,
	onProgress?: ProgressCallback,
	signal?: AbortSignal,
): Promise<LoadedSdpPack> {
	if (signal?.aborted) {
		return Promise.reject(createAbortError());
	}

	entry.waiters++;
	if (onProgress) {
		entry.progressListeners.add(onProgress);
	}

	return new Promise<LoadedSdpPack>((resolve, reject) => {
		let settled = false;

		const cleanup = () => {
			if (onProgress) {
				entry.progressListeners.delete(onProgress);
			}
			if (signal) {
				signal.removeEventListener("abort", handleAbort);
			}
		};

		const handleAbort = () => {
			if (settled) return;
			settled = true;
			cleanup();
			entry.waiters = Math.max(0, entry.waiters - 1);
			if (entry.waiters === 0) {
				if (inFlightDownloads.get(cacheKey) === entry) {
					inFlightDownloads.delete(cacheKey);
				}
				entry.controller.abort();
			}
			reject(createAbortError());
		};

		if (signal) {
			signal.addEventListener("abort", handleAbort, { once: true });
		}

		entry.promise.then(
			(pack) => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve(pack);
			},
			(err) => {
				if (settled) return;
				settled = true;
				cleanup();
				reject(err);
			},
		);
	});
}

export async function fetchSdpPack(
	variantId: string,
	packPath: string,
	manifestVersion: string,
	onProgress?: (loaded: number, total: number) => void,
	signal?: AbortSignal,
): Promise<LoadedSdpPack> {
	if (signal?.aborted) {
		throw createAbortError();
	}

	const cacheKey = `${variantId}@${manifestVersion}`;

	// 1. In-memory LRU cache
	const memHit = getMemoryPack(cacheKey);
	if (memHit) {
		const size = memHit.rawBuffer.byteLength;
		onProgress?.(size, size);
		return memHit;
	}

	// 2. Deduplicate if already in-flight and not aborting
	const existing = inFlightDownloads.get(cacheKey);
	if (existing && !existing.controller.signal.aborted) {
		return waitWithSignal(cacheKey, existing, onProgress, signal);
	}

	// 3. Create shared in-flight pipeline (checks IndexedDB first, then network)
	const controller = new AbortController();
	const progressListeners = new Set<ProgressCallback>();

	const emitProgress: ProgressCallback = (loaded, total) => {
		for (const listener of progressListeners) {
			listener(loaded, total);
		}
	};

	const pipelinePromise = (async (): Promise<LoadedSdpPack> => {
		try {
			const cachedBuf = await getCachedPack(cacheKey);
			if (controller.signal.aborted) {
				throw createAbortError();
			}
			if (cachedBuf) {
				const pack = parseSdpBuffer(variantId, cachedBuf);
				touchMemoryPack(cacheKey, pack);
				emitProgress(cachedBuf.byteLength, cachedBuf.byteLength);
				return pack;
			}

			const normalizedPath = packPath.replace(/^\/+/, "");
			const versionQuery = manifestVersion ? `?v=${encodeURIComponent(manifestVersion)}` : "";
			const url = `${CHIBI_BASE}${normalizedPath}${versionQuery}`;

			const rawBuf = await downloadSdpBuffer(url, emitProgress, controller.signal);
			const pack = parseSdpBuffer(variantId, rawBuf);

			touchMemoryPack(cacheKey, pack);
			void putCachedPack(cacheKey, rawBuf);

			return pack;
		} finally {
			if (inFlightDownloads.get(cacheKey)?.controller === controller) {
				inFlightDownloads.delete(cacheKey);
			}
		}
	})();

	const flightEntry: InFlightDownload = {
		promise: pipelinePromise,
		progressListeners,
		waiters: 0,
		controller,
	};
	inFlightDownloads.set(cacheKey, flightEntry);

	return waitWithSignal(cacheKey, flightEntry, onProgress, signal);
}

function getNodeName(node: THREE.Object3D): string {
	const udName = node.userData?.name;
	return typeof udName === "string" && udName.length > 0 ? udName : node.name;
}

function hasDescendantMatching(node: THREE.Object3D, pattern: RegExp): boolean {
	for (const child of node.children) {
		if (pattern.test(getNodeName(child)) || hasDescendantMatching(child, pattern)) {
			return true;
		}
	}
	return false;
}

function hasBoneDescendant(node: THREE.Object3D): boolean {
	for (const child of node.children) {
		if ((child as THREE.Bone).isBone || hasBoneDescendant(child)) {
			return true;
		}
	}
	return false;
}

function findSkeletonRoot(scene: THREE.Group, preferredRootName?: string): THREE.Object3D {
	if (preferredRootName) {
		const exact = scene.children.find((c) => getNodeName(c) === preferredRootName);
		if (exact) return exact;
	}

	const bipChild = scene.children.find(
		(c) => /bip001/i.test(getNodeName(c)) || hasDescendantMatching(c, /^bip001/i),
	);
	if (bipChild) return bipChild;

	const boneChild = scene.children.find(
		(c) => (c as THREE.Bone).isBone || hasBoneDescendant(c),
	);
	if (boneChild) return boneChild;

	return scene;
}

function collectBoneHierarchy(root: THREE.Object3D): {
	boneMap: Record<string, THREE.Object3D>;
	bonePaths: string[];
	restPoses: BoneRestPose[];
} {
	const boneMap: Record<string, THREE.Object3D> = {};
	const bonePaths: string[] = [];
	const restPoses: BoneRestPose[] = [];

	const walk = (node: THREE.Object3D, prefix: string) => {
		for (const child of node.children) {
			const seg = getNodeName(child);
			const path = prefix ? `${prefix}/${seg}` : seg;
			if (path && !(path in boneMap)) {
				boneMap[path] = child;
				bonePaths.push(path);
				restPoses.push({
					node: child,
					path,
					position: child.position.clone(),
					quaternion: child.quaternion.clone(),
					scale: child.scale.clone(),
				});
			}
			walk(child, path);
		}
	};

	walk(root, "");
	return { boneMap, bonePaths, restPoses };
}

function resolveHipsNode(
	boneMap: Record<string, THREE.Object3D>,
	bonePaths: string[],
	preferredHipsPath?: string | null,
): THREE.Object3D | null {
	if (preferredHipsPath && boneMap[preferredHipsPath]) {
		return boneMap[preferredHipsPath];
	}

	const pelvisPath = bonePaths.find((p) => /pelvis/i.test(p));
	if (pelvisPath) return boneMap[pelvisPath];

	const hipsPath = bonePaths.find((p) => /\bhips\b|mixamorig.*hips/i.test(p));
	if (hipsPath) return boneMap[hipsPath];

	const firstBonePath = bonePaths.find((p) => (boneMap[p] as THREE.Bone).isBone);
	return firstBonePath ? boneMap[firstBonePath] : null;
}

function computeHipsRestHeight(
	scene: THREE.Group,
	hipsNode: THREE.Object3D | null,
): number {
	if (!hipsNode) return DEFAULT_HIPS_HEIGHT;
	scene.updateMatrixWorld(true);
	const worldPos = new THREE.Vector3();
	hipsNode.getWorldPosition(worldPos);
	if (!Number.isFinite(worldPos.y) || worldPos.y <= 0.01) {
		return DEFAULT_HIPS_HEIGHT;
	}
	return worldPos.y;
}

const TEXTURE_MATERIAL_KEYS = [
	"map",
	"normalMap",
	"roughnessMap",
	"metalnessMap",
	"emissiveMap",
	"aoMap",
	"alphaMap",
	"bumpMap",
	"lightMap",
	"specularMap",
	"envMap",
	"gradientMap",
] as const;

function prepareMeshes(scene: THREE.Group): {
	skinnedMeshes: THREE.SkinnedMesh[];
	allMeshes: THREE.Mesh[];
	meshRoles: MeshRoleInfo[];
} {
	const skinnedMeshes: THREE.SkinnedMesh[] = [];
	const allMeshes: THREE.Mesh[] = [];
	const meshRoles: MeshRoleInfo[] = [];

	scene.traverse((child) => {
		if (child.userData?.disabled || child.userData?.inactive) {
			child.visible = false;
		}

		if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
			const sm = child as THREE.SkinnedMesh;
			sm.frustumCulled = false;
			skinnedMeshes.push(sm);
		}

		if ((child as THREE.Mesh).isMesh) {
			const mesh = child as THREE.Mesh;
			allMeshes.push(mesh);

			const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
			for (const mat of materials) {
				if (!mat) continue;
				if ("map" in mat && mat.map && (mat.map as THREE.Texture).isTexture) {
					const tex = mat.map as THREE.Texture;
					if (tex.colorSpace !== THREE.SRGBColorSpace) {
						tex.colorSpace = THREE.SRGBColorSpace;
						tex.needsUpdate = true;
					}
				}
				if ((mat as THREE.MeshBasicMaterial).isMeshBasicMaterial) {
					mat.toneMapped = false;
				}
			}

			const geom = mesh.geometry;
			const verts = geom?.attributes?.position?.count ?? 0;
			const tris = geom?.index ? Math.floor(geom.index.count / 3) : Math.floor(verts / 3);
			const nodeName = getNodeName(mesh);
			const role =
				typeof mesh.userData?.role === "string" && mesh.userData.role.length > 0
					? mesh.userData.role
					: nodeName;

			meshRoles.push({
				name: nodeName,
				role,
				verts,
				tris,
			});
		}
	});

	return { skinnedMeshes, allMeshes, meshRoles };
}

function createSceneDisposer(scene: THREE.Group): () => void {
	let disposed = false;
	return () => {
		if (disposed) return;
		disposed = true;

		const geometries = new Set<THREE.BufferGeometry>();
		const materials = new Set<THREE.Material>();
		const textures = new Set<THREE.Texture>();
		const skeletons = new Set<THREE.Skeleton>();

		scene.traverse((child) => {
			if ((child as THREE.SkinnedMesh).isSkinnedMesh) {
				const skel = (child as THREE.SkinnedMesh).skeleton;
				if (skel) skeletons.add(skel);
			}
			if ((child as THREE.Mesh).isMesh) {
				const mesh = child as THREE.Mesh;
				if (mesh.geometry) {
					geometries.add(mesh.geometry);
				}
				const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
				for (const mat of mats) {
					if (!mat) continue;
					materials.add(mat);
					const record = mat as unknown as Record<string, unknown>;
					for (const key of TEXTURE_MATERIAL_KEYS) {
						const val = record[key];
						if (val && (val as THREE.Texture).isTexture) {
							textures.add(val as THREE.Texture);
						}
					}
				}
			}
		});

		for (const skel of skeletons) {
			skel.dispose();
		}
		for (const tex of textures) {
			tex.dispose();
		}
		for (const mat of materials) {
			mat.dispose();
		}
		for (const geo of geometries) {
			geo.dispose();
		}
	};
}

function parseGltfBuffer(glbBuffer: ArrayBuffer): Promise<GLTF> {
	return new Promise<GLTF>((resolve, reject) => {
		sharedGltfLoader.parse(glbBuffer, "", resolve, reject);
	});
}

export async function instantiateSdpPack(pack: LoadedSdpPack): Promise<ParsedChibiInstance> {
	const glbSlice = pack.rawBuffer.slice(
		pack.baseOffset + pack.glbOffset,
		pack.baseOffset + pack.glbOffset + pack.glbLength,
	);
	const gltf = await parseGltfBuffer(glbSlice);

	const root = findSkeletonRoot(gltf.scene, pack.hdr.root);
	const { boneMap, bonePaths, restPoses } = collectBoneHierarchy(root);
	// First-match lookups (IK, camera, sockets) must prefer the body hierarchy.
	const companions = new Set(bonePaths.filter((path) => isCompanionBone(path, pack.hdr.hips)));
	if (companions.size) bonePaths.sort((a, b) => Number(companions.has(a)) - Number(companions.has(b)));
	const hipsNode = resolveHipsNode(boneMap, bonePaths, pack.hdr.hips);
	const hipsRestHeight = computeHipsRestHeight(gltf.scene, hipsNode);
	const { skinnedMeshes, allMeshes, meshRoles } = prepareMeshes(gltf.scene);

	return {
		variantId: pack.variantId,
		scene: gltf.scene,
		root,
		hipsNode,
		hipsRestHeight,
		boneMap,
		bonePaths,
		restPoses,
		skinnedMeshes,
		allMeshes,
		meshRoles,
		frontYaw: typeof pack.hdr.frontYaw === "number" ? pack.hdr.frontYaw : 0,
		pack,
		glbAnimations: gltf.animations ?? [],
		dispose: createSceneDisposer(gltf.scene),
	};
}

export async function loadLocalGlbInstance(file: File): Promise<ParsedChibiInstance> {
	const buffer = await file.arrayBuffer();
	const gltf = await parseGltfBuffer(buffer);

	const root = findSkeletonRoot(gltf.scene);
	const { boneMap, bonePaths, restPoses } = collectBoneHierarchy(root);
	const hipsNode = resolveHipsNode(boneMap, bonePaths, null);
	const hipsRestHeight = computeHipsRestHeight(gltf.scene, hipsNode);
	const { skinnedMeshes, allMeshes, meshRoles } = prepareMeshes(gltf.scene);

	return {
		variantId: file.name,
		scene: gltf.scene,
		root,
		hipsNode,
		hipsRestHeight,
		boneMap,
		bonePaths,
		restPoses,
		skinnedMeshes,
		allMeshes,
		meshRoles,
		frontYaw: 0,
		pack: null,
		glbAnimations: gltf.animations ?? [],
		dispose: createSceneDisposer(gltf.scene),
	};
}

export function getClipFloatData(
	pack: LoadedSdpPack,
	clipName: string,
): { entry: SdpClipEntry; data: Float32Array } | null {
	const entry = pack.hdr.clips?.[clipName];
	if (!entry) return null;

	let perPackMap = clipFloatCache.get(pack);
	if (!perPackMap) {
		perPackMap = new Map();
		clipFloatCache.set(pack, perPackMap);
	}

	const cached = perPackMap.get(clipName);
	if (cached) return cached;

	const start = pack.baseOffset + entry.off;
	const end = start + entry.len;
	if (start < 0 || entry.len < 0 || end > pack.rawBuffer.byteLength) {
		return null;
	}

	// Slice guarantees 4-byte alignment even when JSON header byte length isn't a multiple of 4
	const data = new Float32Array(pack.rawBuffer.slice(start, end));
	const decoded = { entry, data };
	perPackMap.set(clipName, decoded);
	return decoded;
}

export function getMemoryPackCount(): number {
	return memoryPackCache.size;
}

export function clearMemoryPackCache(): void {
	memoryPackCache.clear();
}
