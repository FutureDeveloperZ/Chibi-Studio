import * as THREE from "three";
import {
	fetchSdpPack,
	instantiateSdpPack,
	loadLocalGlbInstance,
} from "../services/sdpLoader";
import { useStudioStore } from "../store/useStudioStore";
import type { ParsedChibiInstance } from "../types/sdp";
import type {
	LocalModelEntry,
	MountedProp,
	NkasChibiVariant,
	PartSwapConfig,
	Slot,
	StageSettings,
} from "../types/studio";
import { canonicalBoneKey } from "./canonicalBones";
import { attachOutlines, detachOutlines, updateOutlines } from "./OutlineEffect";
import { applyShading, disposeShading, updateShadingUniforms } from "./ShadingPipeline";

const DEG2RAD = Math.PI / 180;

export interface SlotMountHost {
	slotGroup: THREE.Group;
	instance: ParsedChibiInstance | null;
}

interface ActiveDonorEntry {
	key: string; // `${donorVariantId}|${kind}`
	group: THREE.Group;
	attachParent: THREE.Object3D;
	abort: AbortController;
	loaded: boolean;
}

interface ActivePropEntry {
	id: string;
	sourceKey: string;
	rootGroup: THREE.Group;
	contentGroup: THREE.Group | null;
	abort: AbortController;
	disposeContent: (() => void) | null;
}

const WEAPON_MOUNT_CANDIDATES = [
	"bip001 prop1",
	"socket_rifle",
	"bip001 r hand",
	"bip001 spine1",
];

const ACC_MOUNT_CANDIDATES = [
	"bip001 head",
	"bip001 spine1",
	"bip001 pelvis",
];

function findMountBone(
	instance: ParsedChibiInstance,
	candidates: string[],
): THREE.Object3D {
	for (const wanted of candidates) {
		for (const path of instance.bonePaths) {
			const lowerLeaf = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
			if (lowerLeaf === wanted || canonicalBoneKey(path) === wanted) {
				const node = instance.boneMap[path];
				if (node) return node;
			}
		}
	}
	return instance.root;
}

/**
 * Bakes selected mesh(es) from a donor chibi into a self-contained static
 * `THREE.Group` expressed in the local coordinate frame of `anchorNode`,
 * applying bind/rest bone skinning so donor weapons & accessories mount cleanly
 * onto any target chibi bone with zero dangling skeleton references.
 */
function bakeDonorMeshesToGroup(
	donor: ParsedChibiInstance,
	predicate: (mesh: THREE.Mesh) => boolean,
	anchorNode: THREE.Object3D,
): THREE.Group {
	donor.scene.updateWorldMatrix(true, true);
	anchorNode.updateWorldMatrix(true, false);

	const invAnchor = new THREE.Matrix4().copy(anchorNode.matrixWorld).invert();
	const meshToAnchor = new THREE.Matrix4();
	const normalMat = new THREE.Matrix3();
	const tmpPos = new THREE.Vector3();
	const tmpNorm = new THREE.Vector3();

	const group = new THREE.Group();

	for (const mesh of donor.allMeshes) {
		if (mesh.userData?.isOutline || mesh.userData?.isWireframeOverlay) continue;
		if (mesh.userData?.disabled || mesh.userData?.inactive) continue;
		if (!predicate(mesh)) continue;

		const srcGeo = mesh.geometry;
		const srcPos = srcGeo.getAttribute("position");
		if (!srcPos) continue;

		const geo = new THREE.BufferGeometry();
		if (srcGeo.index) {
			geo.setIndex(srcGeo.index.clone());
		}

		const uv = srcGeo.getAttribute("uv");
		if (uv) geo.setAttribute("uv", uv.clone());

		const srcNorm = srcGeo.getAttribute("normal");
		const outPositions = new Float32Array(srcPos.count * 3);
		const outNormals = srcNorm ? new Float32Array(srcNorm.count * 3) : null;

		meshToAnchor.multiplyMatrices(invAnchor, mesh.matrixWorld);
		normalMat.getNormalMatrix(meshToAnchor);

		const isSkinned = mesh instanceof THREE.SkinnedMesh && mesh.skeleton;
		if (isSkinned) {
			mesh.skeleton.update();
		}

		for (let i = 0; i < srcPos.count; i++) {
			tmpPos.fromBufferAttribute(srcPos, i);
			if (isSkinned) {
				(mesh as THREE.SkinnedMesh).applyBoneTransform(i, tmpPos);
			}
			tmpPos.applyMatrix4(meshToAnchor);
			outPositions[i * 3] = tmpPos.x;
			outPositions[i * 3 + 1] = tmpPos.y;
			outPositions[i * 3 + 2] = tmpPos.z;

			if (srcNorm && outNormals) {
				tmpNorm.fromBufferAttribute(srcNorm, i).applyMatrix3(normalMat).normalize();
				outNormals[i * 3] = tmpNorm.x;
				outNormals[i * 3 + 1] = tmpNorm.y;
				outNormals[i * 3 + 2] = tmpNorm.z;
			}
		}

		geo.setAttribute("position", new THREE.BufferAttribute(outPositions, 3));
		if (outNormals) {
			geo.setAttribute("normal", new THREE.BufferAttribute(outNormals, 3));
		} else {
			geo.computeVertexNormals();
		}
		geo.computeBoundingSphere();
		geo.computeBoundingBox();

		const clonedMat = Array.isArray(mesh.material)
			? mesh.material.map((m) => m.clone())
			: mesh.material.clone();

		const bakedMesh = new THREE.Mesh(geo, clonedMat);
		bakedMesh.name = `${mesh.name}__baked`;
		bakedMesh.userData = { ...mesh.userData, skinned: false };
		group.add(bakedMesh);
	}

	return group;
}

function disposeBakedGroup(group: THREE.Group): void {
	detachOutlines(group);
	disposeShading(group);
	group.traverse((obj) => {
		if (obj instanceof THREE.Mesh) {
			obj.geometry.dispose();
			const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
			for (const m of mats) {
				const anyM = m as THREE.MeshBasicMaterial;
				anyM.map?.dispose();
				m.dispose();
			}
		}
	});
}

export class PropManager {
	private readonly worldRoot: THREE.Group;
	private readonly donorEntries = new Map<string, ActiveDonorEntry>();
	private readonly mountedProps = new Map<string, ActivePropEntry>();

	constructor(scene: THREE.Scene) {
		this.worldRoot = new THREE.Group();
		this.worldRoot.name = "EnikkWorldProps";
		scene.add(this.worldRoot);
	}

	private clearDonorEntry(mapKey: string): void {
		const existing = this.donorEntries.get(mapKey);
		if (!existing) return;
		existing.abort.abort();
		existing.group.removeFromParent();
		disposeBakedGroup(existing.group);
		this.donorEntries.delete(mapKey);
	}

	private syncOneDonorPart(
		slot: Slot,
		kind: "weapon" | "accessory",
		config: PartSwapConfig,
		targetInstance: ParsedChibiInstance,
		_stage: StageSettings,
		manifestVersion: string,
		variantMap: Record<string, NkasChibiVariant>,
	): void {
		const mapKey = `${slot.id}:${kind}`;
		const donorVariantId =
			config.source === "motionB"
				? slot.motion
				: config.source === "donorC"
					? config.donorId
					: null;

		if (
			!donorVariantId ||
			donorVariantId.startsWith("local:") ||
			config.source === "actorA" ||
			config.source === "hidden"
		) {
			this.clearDonorEntry(mapKey);
			return;
		}

		const mountCandidates =
			kind === "weapon" ? WEAPON_MOUNT_CANDIDATES : ACC_MOUNT_CANDIDATES;
		const targetBone = findMountBone(targetInstance, mountCandidates);
		const desiredKey = `${donorVariantId}|${kind}|${targetInstance.variantId}`;
		const existing = this.donorEntries.get(mapKey);

		if (existing && existing.key === desiredKey) {
			if (existing.group.parent !== targetBone) {
				targetBone.add(existing.group);
				existing.attachParent = targetBone;
			}
			this.applyDonorTransform(existing.group, config);
			return;
		}

		this.clearDonorEntry(mapKey);

		const variant = variantMap[donorVariantId];
		if (!variant) return;

		const group = new THREE.Group();
		group.name = `Donor_${slot.id}_${kind}_${donorVariantId}`;
		this.applyDonorTransform(group, config);
		targetBone.add(group);

		const abort = new AbortController();
		const entry: ActiveDonorEntry = {
			key: desiredKey,
			group,
			attachParent: targetBone,
			abort,
			loaded: false,
		};
		this.donorEntries.set(mapKey, entry);

		void (async () => {
			try {
				const pack = await fetchSdpPack(
					donorVariantId,
					variant.pack,
					manifestVersion,
					undefined,
					abort.signal,
				);
				if (abort.signal.aborted) return;

				const donorInstance = await instantiateSdpPack(pack);
				if (abort.signal.aborted) {
					donorInstance.dispose();
					return;
				}

				const isTargetRole = (mesh: THREE.Mesh) => {
					const role = String(mesh.userData?.role || mesh.name).toLowerCase();
					if (kind === "weapon") {
						return role === "weapon_skin" || role.includes("weapon");
					}
					return role === "acc" || /^acc(?:_|\d|$)/.test(role);
				};

				let matchedAny = donorInstance.allMeshes.some(
					(m) =>
						!m.userData?.disabled &&
						!m.userData?.inactive &&
						isTargetRole(m),
				);

				// Fallback: pick first non-main-skin mesh if donor names accessory differently
				const predicate = matchedAny
					? isTargetRole
					: (mesh: THREE.Mesh) => {
							const role = String(mesh.userData?.role || mesh.name).toLowerCase();
							return role !== "skin" && !role.endsWith("_skin");
						};

				// Find donor's anchor bone (prefer primary skin bone of the donor part if available)
				const firstMatch = donorInstance.allMeshes.find(predicate);
				let donorAnchor: THREE.Object3D | null = null;
				if (
					firstMatch instanceof THREE.SkinnedMesh &&
					firstMatch.skeleton &&
					firstMatch.skeleton.bones.length > 0
				) {
					donorAnchor = firstMatch.skeleton.bones[0];
				}
				if (!donorAnchor) {
					donorAnchor = findMountBone(donorInstance, mountCandidates);
				}

				const baked = bakeDonorMeshesToGroup(donorInstance, predicate, donorAnchor);
				donorInstance.dispose();

				if (abort.signal.aborted) {
					disposeBakedGroup(baked);
					return;
				}

				group.add(baked);
				entry.loaded = true;
				attachOutlines(group);
				const currentStage = useStudioStore.getState().stage;
				applyShading(group, currentStage);
				updateOutlines(
					group,
					currentStage.outline && currentStage.shading !== "wireframe",
					currentStage.outlineWidth,
					currentStage.outlineColor,
				);
			} catch (err) {
				if (!abort.signal.aborted) {
					console.warn(`[PropManager] Failed loading donor ${kind} (${donorVariantId}):`, err);
				}
			}
		})();
	}

	private applyDonorTransform(group: THREE.Group, config: PartSwapConfig): void {
		group.position.set(config.position[0], config.position[1], config.position[2]);
		group.rotation.set(
			config.rotation[0] * DEG2RAD,
			config.rotation[1] * DEG2RAD,
			config.rotation[2] * DEG2RAD,
			"XYZ",
		);
		const s = Math.max(0.05, config.scale);
		group.scale.set(s, s, s);
	}

	/**
	 * Syncs donor weapon & accessory swaps for all slots.
	 */
	syncAllSlotDonors(
		slots: Slot[],
		hosts: Map<number, SlotMountHost>,
		stage: StageSettings,
		manifestVersion: string,
		variantMap: Record<string, NkasChibiVariant>,
	): void {
		const validSlotIds = new Set(slots.map((s) => s.id));
		for (const key of [...this.donorEntries.keys()]) {
			const slotId = Number(key.split(":")[0]);
			if (!validSlotIds.has(slotId)) {
				this.clearDonorEntry(key);
			}
		}

		for (const slot of slots) {
			const host = hosts.get(slot.id);
			if (!host?.instance) {
				this.clearDonorEntry(`${slot.id}:weapon`);
				this.clearDonorEntry(`${slot.id}:accessory`);
				continue;
			}
			this.syncOneDonorPart(
				slot,
				"weapon",
				slot.weapon,
				host.instance,
				stage,
				manifestVersion,
				variantMap,
			);
			this.syncOneDonorPart(
				slot,
				"accessory",
				slot.accessory,
				host.instance,
				stage,
				manifestVersion,
				variantMap,
			);
		}
	}

	private resolvePropParent(
		prop: MountedProp,
		hosts: Map<number, SlotMountHost>,
	): THREE.Object3D {
		if (prop.slotId === null) return this.worldRoot;
		const host = hosts.get(prop.slotId);
		if (!host) return this.worldRoot;
		if (prop.bone && host.instance) {
			const boneNode = host.instance.boneMap[prop.bone];
			if (boneNode) return boneNode;
		}
		return host.slotGroup;
	}

	private removePropEntry(id: string): void {
		const entry = this.mountedProps.get(id);
		if (!entry) return;
		entry.abort.abort();
		entry.rootGroup.removeFromParent();
		if (entry.disposeContent) {
			entry.disposeContent();
		} else if (entry.contentGroup) {
			disposeBakedGroup(entry.contentGroup);
		}
		this.mountedProps.delete(id);
	}

	/**
	 * Syncs standalone mounted props (`MountedProp[]`) from the store onto world
	 * origin or any slot + bone target.
	 */
	syncMountedProps(
		props: MountedProp[],
		hosts: Map<number, SlotMountHost>,
		localModels: Record<string, LocalModelEntry>,
		manifestVersion: string,
		variantMap: Record<string, NkasChibiVariant>,
	): void {
		const activeIds = new Set(props.map((p) => p.id));
		for (const id of [...this.mountedProps.keys()]) {
			if (!activeIds.has(id)) {
				this.removePropEntry(id);
			}
		}

		for (const prop of props) {
			const parent = this.resolvePropParent(prop, hosts);
			const sourceKey =
				prop.sourceType === "nkas"
					? `nkas:${prop.variantId ?? ""}:${prop.meshRole ?? "all"}`
					: `local:${prop.localFileId ?? ""}`;

			let entry = this.mountedProps.get(prop.id);
			if (entry && entry.sourceKey !== sourceKey) {
				this.removePropEntry(prop.id);
				entry = undefined;
			}

			if (!entry) {
				const rootGroup = new THREE.Group();
				rootGroup.name = `MountedProp_${prop.id}`;
				rootGroup.userData.propId = prop.id;
				parent.add(rootGroup);

				const abort = new AbortController();
				entry = {
					id: prop.id,
					sourceKey,
					rootGroup,
					contentGroup: null,
					abort,
					disposeContent: null,
				};
				this.mountedProps.set(prop.id, entry);
				this.loadPropContent(entry, prop, localModels, manifestVersion, variantMap);
			} else if (entry.rootGroup.parent !== parent) {
				parent.add(entry.rootGroup);
			}

			entry.rootGroup.visible = prop.visible;
			entry.rootGroup.position.set(
				prop.transform.position[0],
				prop.transform.position[1],
				prop.transform.position[2],
			);
			entry.rootGroup.rotation.set(
				prop.transform.rotation[0] * DEG2RAD,
				prop.transform.rotation[1] * DEG2RAD,
				prop.transform.rotation[2] * DEG2RAD,
				"XYZ",
			);
			entry.rootGroup.scale.set(
				prop.transform.scale[0],
				prop.transform.scale[1],
				prop.transform.scale[2],
			);
		}
	}

	private loadPropContent(
		entry: ActivePropEntry,
		prop: MountedProp,
		localModels: Record<string, LocalModelEntry>,
		manifestVersion: string,
		variantMap: Record<string, NkasChibiVariant>,
	): void {
		const { signal } = entry.abort;

		void (async () => {
			try {
				if (prop.sourceType === "nkas") {
					const variantId = prop.variantId;
					const variant = variantId ? variantMap[variantId] : undefined;
					if (!variantId || !variant) {
						throw new Error(`Unknown NKAS prop donor: ${variantId ?? "(none)"}`);
					}

					const pack = await fetchSdpPack(
						variantId,
						variant.pack,
						manifestVersion,
						undefined,
						signal,
					);
					if (signal.aborted) return;

					const donor = await instantiateSdpPack(pack);
					if (signal.aborted) {
						donor.dispose();
						return;
					}

					const wantedRole = prop.meshRole || "all";
					const predicate = (mesh: THREE.Mesh) => {
						if (wantedRole === "all") return true;
						const role = String(mesh.userData?.role || "");
						return role === wantedRole || mesh.name === wantedRole;
					};

					const firstMatch = donor.allMeshes.find(
						(m) => !m.userData?.disabled && !m.userData?.inactive && predicate(m),
					);
					let anchor: THREE.Object3D = donor.scene;
					if (
						wantedRole !== "all" &&
						firstMatch instanceof THREE.SkinnedMesh &&
						firstMatch.skeleton &&
						firstMatch.skeleton.bones.length > 0
					) {
						anchor = firstMatch.skeleton.bones[0];
					}

					const baked = bakeDonorMeshesToGroup(donor, predicate, anchor);
					donor.dispose();
					if (signal.aborted) {
						disposeBakedGroup(baked);
						return;
					}

					// If extracting full chibi ("all") to world, face +Z cleanly
					if (wantedRole === "all") {
						baked.rotation.y = ((pack.hdr.frontYaw ?? 0) * DEG2RAD) + Math.PI;
					}

					entry.contentGroup = baked;
					entry.disposeContent = () => disposeBakedGroup(baked);
					entry.rootGroup.add(baked);
				} else {
					const localEntry = prop.localFileId
						? localModels[prop.localFileId]
						: undefined;
					if (!localEntry) {
						throw new Error(`Local model not found: ${prop.localFileId ?? "(none)"}`);
					}

					const parsed = await loadLocalGlbInstance(localEntry.file);
					if (signal.aborted) {
						parsed.dispose();
						return;
					}

					entry.contentGroup = parsed.scene;
					entry.disposeContent = () => {
						detachOutlines(parsed.scene);
						disposeShading(parsed.scene);
						parsed.dispose();
					};
					entry.rootGroup.add(parsed.scene);
				}

				if (signal.aborted) return;

				const currentStage = useStudioStore.getState().stage;
				attachOutlines(entry.rootGroup);
				applyShading(entry.rootGroup, currentStage);
				updateOutlines(
					entry.rootGroup,
					currentStage.outline && currentStage.shading !== "wireframe",
					currentStage.outlineWidth,
					currentStage.outlineColor,
				);
				useStudioStore.getState().updateProp(prop.id, { status: "ready", error: undefined });
			} catch (err) {
				if (signal.aborted) return;
				const message = err instanceof Error ? err.message : String(err);
				useStudioStore.getState().updateProp(prop.id, { status: "error", error: message });
			}
		})();
	}

	/**
	 * Re-applies stage shading and outlines to all active donor parts and props.
	 */
	applyStageToAll(stage: StageSettings, shadingModeChanged: boolean): void {
		const showOutline = stage.outline && stage.shading !== "wireframe";

		for (const entry of this.donorEntries.values()) {
			if (!entry.loaded) continue;
			if (shadingModeChanged) applyShading(entry.group, stage);
			else updateShadingUniforms(entry.group, stage);
			updateOutlines(entry.group, showOutline, stage.outlineWidth, stage.outlineColor);
		}

		for (const entry of this.mountedProps.values()) {
			if (!entry.contentGroup) continue;
			if (shadingModeChanged) applyShading(entry.rootGroup, stage);
			else updateShadingUniforms(entry.rootGroup, stage);
			updateOutlines(entry.rootGroup, showOutline, stage.outlineWidth, stage.outlineColor);
		}
	}

	getPropObject(id: string): THREE.Object3D | null {
		return this.mountedProps.get(id)?.rootGroup ?? null;
	}

	getWorldRoot(): THREE.Group {
		return this.worldRoot;
	}

	dispose(): void {
		for (const key of [...this.donorEntries.keys()]) {
			this.clearDonorEntry(key);
		}
		for (const id of [...this.mountedProps.keys()]) {
			this.removePropEntry(id);
		}
		this.worldRoot.removeFromParent();
	}
}
