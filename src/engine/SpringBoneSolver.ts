import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";
import type { SpringSettings } from "../types/studio";
import {
	BodyColliders,
	COLLISION_MASKS,
	ColliderGroup,
	type ClothCategory,
	type PointContactOptions,
} from "./BodyColliders";
import { canonicalBoneKey, isChestBone, isSecondarySpringBone } from "./canonicalBones";

const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = 8;
const DEG2RAD = Math.PI / 180;

const LEG_ENV_SIDES = 16;
const LEG_ENV_BINS = 32;
const LEG_ENV_NORMALS: THREE.Vector3[] = Array.from(
	{ length: LEG_ENV_SIDES },
	(_, i) =>
		new THREE.Vector3(
			Math.cos((i * 2 * Math.PI) / LEG_ENV_SIDES),
			0,
			Math.sin((i * 2 * Math.PI) / LEG_ENV_SIDES),
		),
);

interface SkinProbeEntry {
	local: THREE.Vector3;
	bindRadii: Float32Array;
}

interface SpringParticle {
	path: string;
	node: THREE.Object3D;
	hub: THREE.Object3D;
	/** Bones between this one and the nearest simulated bone above it, top-down. Usually empty. */
	between: THREE.Object3D[];
	category: ClothCategory;
	depth: number;
	attachment: boolean;
	phaseOffset: number;
	restTipLocal: THREE.Vector3;
	boneLength: number;
	windScale: number;
	stiffnessMul: number;
	bindScale: number;
	bindUpLocal: THREE.Vector3;
	restOutwardLocal: THREE.Vector3 | null;
	bindRadii: Float32Array;
	bindRadiiMid: Float32Array | null;
	probes: SkinProbeEntry[] | null;

	// Dynamic state
	baseQuat: THREE.Quaternion;
	basePos: THREE.Vector3;
	swingQuat: THREE.Quaternion;
	priorSwingQuat: THREE.Quaternion;
	prevStepSwingQuat: THREE.Quaternion;
	currentTip: THREE.Vector3;
	previousTip: THREE.Vector3;
	prevHubPos: THREE.Vector3;
	prevHubQuat: THREE.Quaternion;
	outwardWorld: THREE.Vector3 | null;
	gravityFactor: number;
	contactLegElevation: number;
	scale: number;
}

interface ClearancePanel {
	bone: THREE.Object3D;
	probes: { local: THREE.Vector3; side: number; gap: number }[];
	basePos: THREE.Vector3;
}

class LegEnvelope {
	private readonly extent = new Float32Array(LEG_ENV_BINS * LEG_ENV_SIDES);

	constructor(
		private readonly bottom: number,
		private readonly spacing: number,
	) {
		this.clear();
	}

	clear(): void {
		this.extent.fill(-Infinity);
	}

	include(p: THREE.Vector3): void {
		const height = (p.y - this.bottom) / this.spacing;
		const lo = Math.max(0, Math.ceil(height - 1.5));
		const hi = Math.min(LEG_ENV_BINS - 1, Math.floor(height + 1.5));
		for (let i = 0; i < LEG_ENV_SIDES; i++) {
			const support = p.dot(LEG_ENV_NORMALS[i]);
			for (let j = lo; j <= hi; j++) {
				const idx = j * LEG_ENV_SIDES + i;
				if (support > this.extent[idx]) this.extent[idx] = support;
			}
		}
	}

	at(y: number, side: number): number {
		const height = (y - this.bottom) / this.spacing;
		if (height < 0 || height >= LEG_ENV_BINS - 1) return -Infinity;
		const row = Math.floor(height);
		const a = this.extent[row * LEG_ENV_SIDES + side];
		const b = this.extent[(row + 1) * LEG_ENV_SIDES + side];
		if (!Number.isFinite(a) || !Number.isFinite(b)) return Math.max(a, b);
		return a + (b - a) * (height - row);
	}
}

function clamp01(v: number): number {
	return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0;
}

function classifyClothCategory(path: string, hubCanon: string, bindDy: number): ClothCategory {
	const lower = path.toLowerCase();
	const leaf = lower.slice(lower.lastIndexOf("/") + 1);
	if (/bang|front_?hair|hair_?f(?:_|\d|$)/.test(leaf)) return "bangs";
	if (/hair|pony|twin|braid|ahoge|curl|lock|strand/.test(lower)) return "hair";
	if (/wing|feather/.test(lower)) return "wing";
	if (
		/skirt|frill|lace|dress|apron|hem/.test(lower) ||
		(hubCanon === "bip001 pelvis" && !/tail/.test(lower)) ||
		(/coat|jacket|cloth/.test(lower) && bindDy <= 0.01 && hubCanon.includes("pelvis"))
	) {
		return "skirt";
	}
	if (hubCanon === "bip001 head") return "hair";
	return "cloth";
}

function getCategoryParams(cat: ClothCategory): {
	windScale: number;
	stiffnessMul: number;
} {
	switch (cat) {
		case "bangs":
			return { windScale: 0.35, stiffnessMul: 1.55 };
		case "hair":
			return { windScale: 0.85, stiffnessMul: 1.1 };
		case "skirt":
			return { windScale: 0.55, stiffnessMul: 1.25 };
		case "wing":
			return { windScale: 0.2, stiffnessMul: 1.55 };
		default:
			return { windScale: 0.45, stiffnessMul: 1.35 };
	}
}

function getNodeDepth(node: THREE.Object3D, stopAt: THREE.Object3D): number {
	let depth = 0;
	let cur: THREE.Object3D | null = node;
	while (cur && cur !== stopAt) {
		depth++;
		cur = cur.parent;
	}
	return depth;
}

export class SpringBoneSolver {
	private readonly instance: ParsedChibiInstance;
	readonly colliders: BodyColliders;
	private readonly particles: SpringParticle[] = [];
	private excludedPaths: ReadonlySet<string> = new Set();
	private animatedPaths: ReadonlySet<string> = new Set();
	private settings: SpringSettings;

	// Pelvis-relative leg-envelope clearance for skirts & lower coats on sharp leg bends
	private pelvisNode: THREE.Object3D | null = null;
	private readonly pelvisBindMatrix = new THREE.Matrix4();
	private legEnvelope: LegEnvelope | null = null;
	private readonly legPoints: { bone: THREE.Object3D; points: THREE.Vector3[] }[] = [];
	private readonly clearancePanels: ClearancePanel[] = [];
	private clearanceApplied = false;

	private initialized = false;
	private staticInitialized = false;
	private applied = false;
	private remainder = 0;
	private phase = 0;

	// Reusable scratch math objects (zero per-frame heap churn)
	private readonly vOrigin = new THREE.Vector3();
	private readonly vGoal = new THREE.Vector3();
	private readonly vNext = new THREE.Vector3();
	private readonly vVel = new THREE.Vector3();
	private readonly vDirCur = new THREE.Vector3();
	private readonly vDirBase = new THREE.Vector3();
	private readonly vDiff = new THREE.Vector3();
	private readonly vRadial = new THREE.Vector3();
	private readonly vNormal = new THREE.Vector3();
	private readonly vMid = new THREE.Vector3();
	private readonly vProbe = new THREE.Vector3();
	private readonly vProbeTarget = new THREE.Vector3();
	private readonly vHubPos = new THREE.Vector3();
	private readonly vHubScale = new THREE.Vector3();
	private readonly vParentScale = new THREE.Vector3();
	private readonly vShift = new THREE.Vector3();
	private readonly vTmp = new THREE.Vector3();
	private readonly qHubRot = new THREE.Quaternion();
	private readonly qHubDelta = new THREE.Quaternion();
	private readonly qWorldSwing = new THREE.Quaternion();
	private readonly qParentWorld = new THREE.Quaternion();
	private readonly qParentInv = new THREE.Quaternion();
	private readonly qLocalSwing = new THREE.Quaternion();
	private readonly qProbeTurn = new THREE.Quaternion();
	private readonly qTurn = new THREE.Quaternion();
	private readonly qIdentity = new THREE.Quaternion();
	private readonly invBoneMatrix = new THREE.Matrix4();
	private readonly mFrame = new THREE.Matrix4();
	private readonly mTransform = new THREE.Matrix4();
	private readonly mParentInv = new THREE.Matrix4();
	private readonly contactOpts: PointContactOptions = {};

	constructor(
		instance: ParsedChibiInstance,
		settings: SpringSettings,
		sharedColliders?: BodyColliders,
	) {
		this.instance = instance;
		this.settings = { ...settings };
		this.colliders = sharedColliders ?? new BodyColliders(instance);
		this.buildChains();
		this.buildLegEnvelopeClearance();
	}

	get count(): number {
		return this.particles.length;
	}

	updateSettings(settings: SpringSettings): void {
		const wasEnabled = this.settings.enabled;
		this.settings = { ...settings };
		if (wasEnabled && !settings.enabled) {
			this.reset();
		}
	}

	setExcluded(mutedPaths: ReadonlySet<string>): void {
		this.excludedPaths = mutedPaths;
	}

	/**
	 * Marks bones that are already actively keyframe-animated by the active clip
	 * so synthetic spring physics never double-drives or flings authored hair/cloth.
	 */
	setAnimatedPaths(paths: ReadonlySet<string>): void {
		this.animatedPaths = paths;
	}

	private buildChains(): void {
		const springPathSet = new Set<string>();
		const nodeToPath = new Map<THREE.Object3D, string>();

		for (const path of this.instance.bonePaths) {
			const node = this.instance.boneMap[path];
			if (!node) continue;
			nodeToPath.set(node, path);
			if (!isSecondarySpringBone(path)) continue;

			// Skip unweighted helper/dummy nodes when skinning data exists
			if (this.colliders.hasSkin && !this.colliders.relevantBones.has(node)) continue;

			// Skip stowed/shrunk accessory subtrees (e.g. bindScale = 0.10)
			const bind = this.colliders.bindFrames.get(node);
			if (bind) {
				const maxS = Math.max(
					Math.abs(bind.scale.x),
					Math.abs(bind.scale.y),
					Math.abs(bind.scale.z),
				);
				if (maxS < 0.25) continue;
			}

			springPathSet.add(path);
		}

		const candidates: { path: string; node: THREE.Object3D; treeDepth: number }[] = [];
		for (const path of springPathSet) {
			const node = this.instance.boneMap[path];
			if (!node) continue;
			const leaf = path.slice(path.lastIndexOf("/") + 1);
			const parentPath = node.parent ? nodeToPath.get(node.parent) : undefined;
			const hasSpringParent = Boolean(parentPath && springPathSet.has(parentPath));
			const hasSpringChild = node.children.some((c) => {
				const cp = nodeToPath.get(c);
				return Boolean(cp && springPathSet.has(cp));
			});

			// For generic numbered bones (`Bone004`, `Bone005`), require an actual multi-bone chain
			// so single rigid collar/hip/pouch helper bones are never bent as spring cloth.
			if (/^bone_?\d{2,3}(?:_[lr])?$/i.test(leaf) && !hasSpringParent && !hasSpringChild) {
				continue;
			}

			// Skip isolated single-bone lapel/tab attachments parented directly to chest/bust bones
			// (e.g. Sora's Bone_Chest_01/B_jacket_18 & Bone_Chest_03/B_jacket_17).
			if (!hasSpringChild && !hasSpringParent && parentPath && isChestBone(parentPath)) {
				continue;
			}

			candidates.push({
				path,
				node,
				treeDepth: getNodeDepth(node, this.instance.root),
			});
		}

		// Sort shallowest first so parent spring bones are always solved before children
		candidates.sort((a, b) => a.treeDepth - b.treeDepth);

		const hubPhases = new Map<THREE.Object3D, number>();
		const localTip = new THREE.Vector3();
		const invQuat = new THREE.Quaternion();
		const thickness = this.colliders.thickness;

		for (const { path, node } of candidates) {
			const bind = this.colliders.bindFrames.get(node);
			if (!bind) continue;

			// Find nearest non-spring ancestor hub
			let hub: THREE.Object3D = node.parent ?? this.instance.root;
			let chainDepth = 0;
			while (hub && hub !== this.instance.root) {
				const hp = nodeToPath.get(hub);
				if (!hp || !springPathSet.has(hp)) break;
				chainDepth++;
				hub = hub.parent ?? this.instance.root;
			}
			const hubBind = this.colliders.bindFrames.get(hub);
			if (!hubBind) continue;

			if (!hubPhases.has(hub)) {
				hubPhases.set(hub, hubPhases.size * 2.39996);
			}

			// Determine rest tip in bone-local coordinates
			const springChildren = node.children.filter((c) => {
				const cp = nodeToPath.get(c);
				return Boolean(cp && springPathSet.has(cp));
			});
			const childNodes =
				springChildren.length > 0
					? springChildren
					: node.children.filter((c) => {
							const cp = nodeToPath.get(c);
							return cp !== undefined || c.children.length > 0;
						});

			localTip.set(0, 0, 0);
			if (childNodes.length > 0) {
				for (const c of childNodes) {
					const cb = this.colliders.bindFrames.get(c);
					if (cb) {
						this.invBoneMatrix.copy(bind.matrix).invert();
						localTip.add(this.vTmp.copy(cb.pos).applyMatrix4(this.invBoneMatrix));
					} else {
						localTip.add(c.position);
					}
				}
				localTip.divideScalar(childNodes.length);
			}

			// For leaf bones without children, prefer real mesh-fitted distal tip from BodyColliders
			if (localTip.lengthSq() < 1e-6) {
				const meshTip = this.colliders.leafTips.get(node);
				if (meshTip && meshTip.lengthSq() > 1e-6) {
					localTip.copy(meshTip);
				}
			}

			let boneLength = localTip.length();
			if (boneLength < 1e-3) {
				// Extrapolate smoothly along parent -> bone direction for leaf tips
				const parentBind = node.parent ? this.colliders.bindFrames.get(node.parent) : undefined;
				if (parentBind) {
					this.vDiff.subVectors(bind.pos, parentBind.pos);
				} else {
					this.vDiff.set(0, -1, 0);
				}
				const incomingLen = this.vDiff.length();
				const targetLen =
					incomingLen > 1e-4
						? Math.max(0.05 * this.colliders.hipsHeight, Math.min(0.28 * this.colliders.hipsHeight, incomingLen * 0.65))
						: 0.14 * this.colliders.hipsHeight;
				if (incomingLen > 1e-4) {
					this.vDiff.normalize().multiplyScalar(targetLen).add(bind.pos);
				} else {
					this.vDiff.copy(bind.pos).add(this.vTmp.set(0, -targetLen, 0));
				}
				this.invBoneMatrix.copy(bind.matrix).invert();
				localTip.copy(this.vDiff).applyMatrix4(this.invBoneMatrix);
				boneLength = localTip.length();
			}

			if (boneLength < 1e-4) continue;

			const restTipWorld = localTip.clone().applyMatrix4(bind.matrix);
			const hubPath = nodeToPath.get(hub) ?? hub.name;
			const hubCanon = canonicalBoneKey(hubPath);
			const bindDy = restTipWorld.y - bind.pos.y;
			const category = classifyClothCategory(path, hubCanon, bindDy);
			const params = getCategoryParams(category);
			const mask = COLLISION_MASKS[category];

			// Shared multi-branch garment root anchors (e.g. a jacket collar carrying both
			// a lapel chain and a nametag badge) stay anchored while child panels flex & collide.
			const isMultiBranchRoot =
				chainDepth === 0 &&
				(category === "cloth" || category === "skirt") &&
				node.children.length > 1;

			// Compute bind-pose vertical vector in hub local frame for tilt-aware gravity
			const bindUpLocal = new THREE.Vector3(0, 1, 0);
			invQuat.copy(hubBind.quat).invert();
			bindUpLocal.applyQuaternion(invQuat);
			if (
				Math.abs(hubBind.scale.x) > 1e-6 &&
				Math.abs(hubBind.scale.y) > 1e-6 &&
				Math.abs(hubBind.scale.z) > 1e-6
			) {
				bindUpLocal.divide(hubBind.scale);
			}
			bindUpLocal.normalize();

			// Compute horizontal outward direction from hub toward rest tip in hub local frame
			let restOutwardLocal: THREE.Vector3 | null = null;
			if (category === "hair" || category === "cloth" || category === "skirt") {
				const fromHub = restTipWorld.clone().sub(hubBind.pos);
				const horiz = fromHub.clone().setY(0);
				if (horiz.lengthSq() < 1e-8) horiz.copy(fromHub);
				horiz.applyQuaternion(invQuat);
				if (
					Math.abs(hubBind.scale.x) > 1e-6 &&
					Math.abs(hubBind.scale.y) > 1e-6 &&
					Math.abs(hubBind.scale.z) > 1e-6
				) {
					horiz.divide(hubBind.scale);
				}
				if (horiz.lengthSq() > 1e-8) {
					restOutwardLocal = horiz.normalize();
				}
			}

			// Compute per-capsule bind clearance radii for tip, midpoint, and skin probes
			const bindRadii = this.colliders.bindRadii(restTipWorld, thickness, mask);
			const restMidWorld = bind.pos.clone().lerp(restTipWorld, 0.5);
			const bindRadiiMid =
				isMultiBranchRoot || category === "wing"
					? null
					: this.colliders.bindRadii(restMidWorld, thickness, mask);

			const rawProbes =
				!isMultiBranchRoot && (category === "skirt" || category === "cloth")
					? this.colliders.skinProbes.get(node)
					: undefined;
			const probeMask =
				category === "skirt"
					? ColliderGroup.legs | ColliderGroup.torso
					: ColliderGroup.legs | ColliderGroup.arms | ColliderGroup.torso;
			const probes: SkinProbeEntry[] | null = rawProbes?.length
				? rawProbes.map((local) => {
						const ptBind = local.clone().applyMatrix4(bind.matrix);
						return {
							local,
							bindRadii: this.colliders.bindRadii(ptBind, thickness, probeMask),
						};
					})
				: null;

			const bindScale = Math.max(
				1e-6,
				Math.abs(hubBind.scale.x),
				Math.abs(hubBind.scale.y),
				Math.abs(hubBind.scale.z),
			);

			this.particles.push({
				path,
				node,
				hub,
				between: [],
				category,
				depth: chainDepth,
				attachment: isMultiBranchRoot,
				phaseOffset: hubPhases.get(hub)! + candidates.length * 0.17 + chainDepth * 0.55,
				restTipLocal: localTip.clone(),
				boneLength,
				windScale: params.windScale,
				stiffnessMul: params.stiffnessMul,
				bindScale,
				bindUpLocal,
				restOutwardLocal,
				bindRadii,
				bindRadiiMid,
				probes,

				baseQuat: node.quaternion.clone(),
				basePos: node.position.clone(),
				swingQuat: new THREE.Quaternion(),
				priorSwingQuat: new THREE.Quaternion(),
				prevStepSwingQuat: new THREE.Quaternion(),
				currentTip: restTipWorld.clone(),
				previousTip: restTipWorld.clone(),
				prevHubPos: hubBind.pos.clone(),
				prevHubQuat: hubBind.quat.clone(),
				outwardWorld: restOutwardLocal ? new THREE.Vector3() : null,
				gravityFactor: 0,
				contactLegElevation: 0,
				scale: 1,
			});
		}

		const simulated = new Set(this.particles.map((p) => p.node));
		for (const p of this.particles) {
			const between: THREE.Object3D[] = [];
			let cur = p.node.parent;
			while (cur && !simulated.has(cur)) {
				between.push(cur);
				cur = cur.parent;
			}
			// With no simulated bone above, nothing up there moves during a solve.
			if (cur) p.between = between.reverse();
		}
	}

	/**
	 * Refreshes one bone's world matrix without walking up to the scene root.
	 * `prepare()` brings the whole scene up to date, after which only simulated bones move.
	 * They are solved parents first, so everything above `p.between` is already current.
	 */
	private refreshWorld(p: SpringParticle): void {
		for (const node of p.between) node.updateWorldMatrix(false, false);
		p.node.updateWorldMatrix(false, false);
	}

	private buildLegEnvelopeClearance(): void {
		if (this.colliders.legSurface.size === 0) return;

		for (const path of this.instance.bonePaths) {
			if (canonicalBoneKey(path) === "bip001 pelvis") {
				this.pelvisNode = this.instance.boneMap[path] ?? null;
				break;
			}
		}
		if (!this.pelvisNode) return;
		const pelvisBind = this.colliders.bindFrames.get(this.pelvisNode);
		if (!pelvisBind) return;
		this.pelvisBindMatrix.copy(pelvisBind.matrix);

		const H = this.colliders.hipsHeight;
		const center = pelvisBind.pos;
		const envelope = new LegEnvelope(center.y - H * 1.2, (H * 1.85) / (LEG_ENV_BINS - 1));

		for (const [legBone, pts] of this.colliders.legSurface) {
			const legBind = this.colliders.bindFrames.get(legBone);
			if (!legBind) continue;
			const inv = legBind.matrix.clone().invert();
			for (const p of pts) envelope.include(p);
			this.legPoints.push({
				bone: legBone,
				points: pts.map((p) => p.clone().applyMatrix4(inv)),
			});
		}

		// Register lower-body skirt & lower-hem coat/jacket panels (below waist height)
		const waistCutoffY = center.y + H * 0.25;
		for (const p of this.particles) {
			if (p.attachment) continue;
			if (p.category !== "skirt" && p.category !== "cloth") continue;
			const bind = this.colliders.bindFrames.get(p.node);
			if (!bind) continue;
			if (p.category === "cloth" && bind.pos.y > waistCutoffY) continue;

			const rawProbes = this.colliders.skinProbes.get(p.node);
			if (!rawProbes?.length) continue;

			const probes = rawProbes.map((local) => {
				const pt = local.clone().applyMatrix4(bind.matrix);
				const angle = Math.atan2(pt.z - center.z, pt.x - center.x);
				const side =
					(Math.round((angle * LEG_ENV_SIDES) / (2 * Math.PI)) + LEG_ENV_SIDES) %
					LEG_ENV_SIDES;
				const gap = pt.dot(LEG_ENV_NORMALS[side]) - envelope.at(pt.y, side);
				return {
					local,
					side,
					gap: Number.isFinite(gap) ? Math.min(0.08 * H, Math.max(0, gap)) : 0,
				};
			});
			this.clearancePanels.push({
				bone: p.node,
				probes,
				basePos: new THREE.Vector3(),
			});
		}

		if (this.clearancePanels.length > 0) {
			this.legEnvelope = envelope;
		}
	}

	private restoreLegEnvelopeClearance(): void {
		if (!this.clearanceApplied) return;
		for (const panel of this.clearancePanels) {
			panel.bone.position.copy(panel.basePos);
			panel.bone.updateWorldMatrix(false, true);
		}
		this.clearanceApplied = false;
	}

	/**
	 * Projects skirt & lower-coat panels outside the current cross-sectional leg envelope
	 * so sharp leg kicks / squats (e.g. 90°–120° thigh bends) never pierce front/side skirts.
	 * Runs right after a solve, which leaves every panel bone's world matrix current.
	 */
	private applyLegEnvelopeClearance(): void {
		this.restoreLegEnvelopeClearance();
		if (!this.legEnvelope || !this.pelvisNode) return;
		this.pelvisNode.updateWorldMatrix(true, false);
		if (Math.abs(this.pelvisNode.matrixWorld.determinant()) < 1e-12) return;

		this.legEnvelope.clear();
		this.mFrame.copy(this.pelvisNode.matrixWorld).invert().premultiply(this.pelvisBindMatrix);

		for (const leg of this.legPoints) {
			leg.bone.updateWorldMatrix(true, false);
			this.mTransform.multiplyMatrices(this.mFrame, leg.bone.matrixWorld);
			for (const pt of leg.points) {
				this.legEnvelope.include(this.vTmp.copy(pt).applyMatrix4(this.mTransform));
			}
		}

		for (const panel of this.clearancePanels) {
			const bone = panel.bone;
			panel.basePos.copy(bone.position);
			if (!bone.parent) continue;
			this.mTransform.multiplyMatrices(this.mFrame, bone.matrixWorld);
			this.vShift.set(0, 0, 0);

			for (const { local, side, gap } of panel.probes) {
				this.vTmp.copy(local).applyMatrix4(this.mTransform).add(this.vShift);
				const normal = LEG_ENV_NORMALS[side];
				const envLimit = this.legEnvelope.at(this.vTmp.y, side);
				if (!Number.isFinite(envLimit)) continue;
				const depth = envLimit + gap - this.vTmp.dot(normal);
				if (depth > 1e-4) {
					this.vShift.addScaledVector(normal, depth);
				}
			}

			if (this.vShift.lengthSq() < 1e-10) continue;
			// Cap shift to avoid extreme distortion on deeply folded poses
			const maxShift = 0.24 * this.colliders.hipsHeight;
			if (this.vShift.length() > maxShift) {
				this.vShift.setLength(maxShift);
			}

			this.mParentInv.multiplyMatrices(this.mFrame, bone.parent.matrixWorld).invert();
			this.vTmp.setFromMatrixPosition(this.mParentInv);
			bone.position.add(this.vShift.applyMatrix4(this.mParentInv).sub(this.vTmp));
			bone.updateWorldMatrix(false, true);
		}

		this.clearanceApplied = true;
	}

	/**
	 * Restores the underlying animated base pose before re-sampling a frame.
	 */
	restoreBasePose(): void {
		this.restoreLegEnvelopeClearance();
		if (!this.applied) return;
		for (const p of this.particles) {
			p.node.quaternion.copy(p.baseQuat);
			p.node.position.copy(p.basePos);
		}
		this.applied = false;
	}

	/**
	 * Resets all spring bone particle states cleanly to the current animated pose.
	 */
	reset(): void {
		this.restoreBasePose();
		this.initialized = false;
		this.staticInitialized = false;
		this.remainder = 0;
		this.phase = 0;

		this.instance.scene.updateWorldMatrix(true, true);
		for (const p of this.particles) {
			p.baseQuat.copy(p.node.quaternion);
			p.basePos.copy(p.node.position);
			p.swingQuat.identity();
			p.priorSwingQuat.identity();
			p.prevStepSwingQuat.identity();
			p.currentTip.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
			p.previousTip.copy(p.currentTip);
			p.hub.matrixWorld.decompose(p.prevHubPos, p.prevHubQuat, this.vHubScale);
			p.prevHubQuat.normalize();
		}
	}

	/**
	 * Runs `ticks` deterministic 120 Hz substeps from a clean reset so timeline
	 * seeks and captured export frames settle reproducibly with zero snap.
	 */
	warmup(ticks = 20, applyCrossClearance = false): void {
		this.reset();
		if (this.particles.length === 0) return;

		if (!this.settings.enabled) {
			if (applyCrossClearance) {
				this.solveStaticCollisions(0);
				this.applyLegEnvelopeClearance();
			}
			return;
		}

		this.prepare(false);
		this.initialized = true;

		// Initialize cleanly at base pose + immediate collision clearance
		this.substep(false, 0);
		for (const p of this.particles) p.prevStepSwingQuat.copy(p.swingQuat);

		for (let i = 0; i < ticks; i++) {
			this.phase += FIXED_DT;
			this.substep(true, FIXED_DT);
		}
		this.applySwings(1);
		if (applyCrossClearance) {
			this.applyLegEnvelopeClearance();
		}
	}

	private prepare(transportBase: boolean): void {
		this.restoreBasePose();
		this.colliders.update();

		const up = this.colliders.up;
		for (const p of this.particles) {
			if (p.restOutwardLocal && p.outwardWorld) {
				p.outwardWorld.copy(p.restOutwardLocal).transformDirection(p.hub.matrixWorld).normalize();
			}

			// Compute tilt of this bone's hub relative to its upright bind pose.
			// Upright garments already include authored gravity in their bind pose, so
			// gravity only engages as the character leans/bends away from vertical!
			const curUpDot = this.vTmp.copy(p.bindUpLocal).transformDirection(p.hub.matrixWorld).dot(up);
			const tilt = clamp01(1 - curUpDot);
			if (p.category === "skirt" || p.category === "cloth") {
				p.gravityFactor = Math.sqrt(tilt);
			} else if (p.category === "bangs" || p.category === "wing") {
				p.gravityFactor = 0.25 * tilt;
			} else {
				p.gravityFactor = 0.15 + 0.85 * Math.sqrt(tilt);
			}

			if (transportBase && !p.attachment && !p.baseQuat.equals(p.node.quaternion)) {
				this.qTurn.copy(p.node.quaternion).normalize().invert().premultiply(p.baseQuat).normalize();
				p.swingQuat.multiply(this.qTurn).normalize();
				p.prevStepSwingQuat.multiply(this.qTurn).normalize();
			}

			p.baseQuat.copy(p.node.quaternion);
			p.basePos.copy(p.node.position);
			p.scale = (p.hub.matrixWorld.getMaxScaleOnAxis() || 1) / p.bindScale;
		}
		this.applied = true;
	}

	/**
	 * Static zero-inertia, zero-wind collision pass used when spring dynamics are off
	 * during cross-character retargeting so clothes still clear limbs & torso cleanly.
	 */
	solveStaticCollisions(dtSec = 0): void {
		if (this.particles.length === 0) return;
		this.prepare(false);
		const slewDt = this.staticInitialized && dtSec > 0 ? Math.min(0.1, dtSec) : 0;
		this.substep(false, slewDt);
		for (const p of this.particles) {
			p.priorSwingQuat.copy(p.swingQuat);
			p.prevStepSwingQuat.copy(p.swingQuat);
		}
		this.staticInitialized = true;
		this.initialized = false;
		this.phase = 0;
		this.remainder = 0;
	}

	/**
	 * Advances the 120 Hz fixed-timestep Verlet/PBD angular spring simulation.
	 */
	step(dtSec: number, applyCrossClearance = false): void {
		if (this.particles.length === 0) return;

		if (!this.settings.enabled) {
			if (applyCrossClearance) {
				this.solveStaticCollisions(dtSec);
				this.applyLegEnvelopeClearance();
			} else if (this.applied) {
				this.reset();
			}
			return;
		}

		this.staticInitialized = false;
		this.prepare(this.initialized && dtSec > 0);

		const clampedDt = Number.isFinite(dtSec) ? Math.min(0.1, Math.max(0, dtSec)) : 0;
		this.remainder += clampedDt;

		let steps = Math.floor((this.remainder + 1e-10) / FIXED_DT);
		if (steps > MAX_SUBSTEPS) {
			steps = MAX_SUBSTEPS;
			this.remainder = 0;
		} else {
			this.remainder = Math.max(0, this.remainder - steps * FIXED_DT);
		}

		if (!this.initialized) {
			this.substep(false, 0);
			for (const p of this.particles) p.prevStepSwingQuat.copy(p.swingQuat);
			this.initialized = true;
		}

		for (let i = 0; i < steps; i++) {
			for (const p of this.particles) {
				p.prevStepSwingQuat.copy(p.swingQuat);
			}
			this.phase += FIXED_DT;
			this.substep(true, FIXED_DT);
		}

		const alpha = steps > 0 ? Math.min(1, Math.max(0, this.remainder / FIXED_DT)) : 1;
		this.applySwings(alpha);

		if (applyCrossClearance) {
			this.applyLegEnvelopeClearance();
		}
	}

	private frameParticle(p: SpringParticle): number {
		p.node.quaternion.copy(p.baseQuat);
		this.refreshWorld(p);
		this.vOrigin.setFromMatrixPosition(p.node.matrixWorld);
		this.vGoal.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
		this.vDirBase.subVectors(this.vGoal, this.vOrigin);
		const len = this.vDirBase.length();

		// Compute horizontal radial outward vector from hub toward bone origin/tip
		this.vRadial.setFromMatrixPosition(p.hub.matrixWorld);
		this.vRadial.subVectors(this.vOrigin, this.vRadial);
		const up = this.colliders.up;
		this.vRadial.addScaledVector(up, -this.vRadial.dot(up));
		if (this.vRadial.lengthSq() < 1e-8 && p.outwardWorld) {
			this.vRadial.copy(p.outwardWorld);
			this.vRadial.addScaledVector(up, -this.vRadial.dot(up));
		}
		if (this.vRadial.lengthSq() > 1e-8) {
			this.vRadial.normalize();
		} else {
			this.vRadial.set(0, 0, 1);
		}
		return len;
	}

	private resolvePointForParticle(
		p: SpringParticle,
		point: THREE.Vector3,
		mask: number,
		radii: Float32Array | undefined,
		panelScale?: number,
	): boolean {
		const opts = this.contactOpts;
		opts.bindRadii = radii;
		opts.panelScale = panelScale;
		opts.skirtOutward = p.category === "skirt" ? this.vRadial : undefined;
		opts.outward = p.outwardWorld ?? this.vRadial;
		opts.legElevation = p.category === "skirt" || p.category === "cloth" ? p.contactLegElevation : undefined;

		const hit = this.colliders.resolvePoint(
			point,
			this.colliders.thickness * p.scale,
			mask,
			this.vNormal,
			this.vOrigin,
			opts,
		);
		if (hit && opts.legElevation !== undefined) {
			p.contactLegElevation = Math.max(p.contactLegElevation, opts.legElevation);
		}
		return hit;
	}

	private constrainAndApply(p: SpringParticle, worldLen: number, slewDt: number): void {
		if (p.attachment || worldLen < 1e-6) {
			p.swingQuat.identity();
			p.node.quaternion.copy(p.baseQuat);
			this.refreshWorld(p);
			this.vNext.copy(this.vGoal);
			return;
		}

		const mask = COLLISION_MASKS[p.category];

		// 1. Midpoint collision check (catches limbs piercing the middle of a long panel/strand)
		if (p.bindRadiiMid) {
			this.vMid.copy(this.vOrigin).lerp(this.vNext, 0.5);
			if (this.resolvePointForParticle(p, this.vMid, mask, p.bindRadiiMid)) {
				this.vNext.subVectors(this.vMid, this.vOrigin).multiplyScalar(2).add(this.vOrigin);
			}
		}

		// 2. Tip collision check against mesh-fitted capsules + floor
		this.resolvePointForParticle(p, this.vNext, mask, p.bindRadii);

		// 3. Exact bone length + asymmetric inward/outward cone clamp
		this.vDirCur.subVectors(this.vNext, this.vOrigin);
		if (this.vDirCur.lengthSq() < 1e-10) {
			this.vDirCur.copy(this.vDirBase);
		}
		this.vDirCur.normalize();

		const baseDirNorm = this.vTmp.copy(this.vDirBase).divideScalar(worldLen);
		this.qWorldSwing.setFromUnitVectors(baseDirNorm, this.vDirCur);

		// Determine if swing is folding INWARD toward the body vs flexing OUTWARD away from body
		const isInward = this.vDiff.subVectors(this.vDirCur, baseDirNorm).dot(this.vRadial) < 0;
		let maxDeg: number;
		if (p.category === "bangs") {
			maxDeg = isInward ? 7 : 19;
		} else if (p.category === "wing") {
			maxDeg = isInward ? 12 : 24;
		} else if (p.category === "skirt") {
			if (isInward) {
				maxDeg = 6;
			} else {
				const base = p.depth === 0 ? 40 : 52;
				const t = clamp01((p.contactLegElevation / DEG2RAD - 30) / 55);
				maxDeg = base + ((p.depth === 0 ? 74 : 80) - base) * t * t * (3 - 2 * t);
			}
		} else if (p.category === "cloth") {
			if (isInward) {
				maxDeg = 6;
			} else {
				const base = p.depth === 0 ? 34 : 44;
				const t = clamp01((p.contactLegElevation / DEG2RAD - 30) / 55);
				maxDeg = base + (66 - base) * t * t * (3 - 2 * t);
			}
		} else {
			// hair
			maxDeg = isInward ? 14 : 38;
		}

		const maxRad = maxDeg * DEG2RAD;
		const swingAngle = this.qIdentity.angleTo(this.qWorldSwing);
		if (swingAngle > maxRad && swingAngle > 1e-5) {
			this.qWorldSwing.slerp(this.qIdentity, 1 - maxRad / swingAngle);
			this.vDirCur.copy(baseDirNorm).applyQuaternion(this.qWorldSwing).normalize();
		}

		this.vNext.copy(this.vOrigin).addScaledVector(this.vDirCur, worldLen);

		// Convert world swing into bone-local swing
		if (p.node.parent) {
			p.node.parent.matrixWorld.decompose(this.vTmp, this.qParentWorld, this.vParentScale);
			this.qParentInv.copy(this.qParentWorld).invert();
			this.qLocalSwing
				.copy(this.qParentInv)
				.multiply(this.qWorldSwing)
				.multiply(this.qParentWorld)
				.normalize();
		} else {
			this.qLocalSwing.copy(this.qWorldSwing);
		}

		p.swingQuat.copy(this.qLocalSwing);

		// Smooth slew limit to eliminate sudden single-frame snapping
		if (slewDt > 0) {
			const rateDeg = p.category === "skirt" || p.category === "cloth" ? 380 : 450;
			p.swingQuat.copy(
				this.qTurn.copy(p.priorSwingQuat).rotateTowards(p.swingQuat, rateDeg * DEG2RAD * slewDt),
			);
		}

		// Apply immediately so child bones and skin probes see the solved transform
		p.node.quaternion.copy(p.swingQuat).multiply(p.baseQuat).normalize();
		this.refreshWorld(p);
	}

	private clearPanelProbes(p: SpringParticle, worldLen: number, slewDt: number): void {
		if (!p.probes || p.attachment) return;
		const probeMask =
			p.category === "skirt"
				? ColliderGroup.legs | ColliderGroup.torso
				: ColliderGroup.legs | ColliderGroup.arms | ColliderGroup.torso;

		let largestDispSq = 0;
		for (let i = 0; i < p.probes.length; i++) {
			const pr = p.probes[i];
			this.vProbe.copy(pr.local).applyMatrix4(p.node.matrixWorld);
			this.vProbeTarget.copy(this.vProbe);
			if (!this.resolvePointForParticle(p, this.vProbeTarget, probeMask, pr.bindRadii, p.scale)) {
				continue;
			}
			const dispSq = this.vProbeTarget.distanceToSquared(this.vProbe);
			if (dispSq <= largestDispSq) continue;
			largestDispSq = dispSq;
			const fromDir = this.vProbe.sub(this.vOrigin);
			const toDir = this.vProbeTarget.sub(this.vOrigin);
			if (fromDir.lengthSq() > 1e-10 && toDir.lengthSq() > 1e-10) {
				this.qProbeTurn.setFromUnitVectors(fromDir.normalize(), toDir.normalize());
			}
		}

		if (largestDispSq <= 1e-10) return;
		this.vNext.sub(this.vOrigin).applyQuaternion(this.qProbeTurn).add(this.vOrigin);
		// Re-project with updated tip so constraints & parent-space swing stay exact
		const freshLen = this.frameParticle(p);
		this.constrainAndApply(p, freshLen || worldLen, slewDt);
	}

	private substep(dynamic: boolean, slewDt: number): void {
		const stiffNorm = clamp01(this.settings.stiffness / 100);
		const dampNorm = clamp01(this.settings.damping / 100);
		const windNorm = clamp01(this.settings.wind / 100);

		const baseElasticity = 0.045 + 0.24 * stiffNorm;
		const retention = 0.93 - 0.18 * dampNorm;
		const gravStrength = 1.15 * (1 - 0.55 * stiffNorm);

		for (let i = 0; i < this.particles.length; i++) {
			const p = this.particles[i];
			p.priorSwingQuat.copy(p.swingQuat);
			p.contactLegElevation = 0;

			if (this.excludedPaths.has(p.path) || this.animatedPaths.has(p.path)) {
				p.swingQuat.identity();
				p.node.quaternion.copy(p.baseQuat);
				this.refreshWorld(p);
				p.currentTip.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
				p.previousTip.copy(p.currentTip);
				p.hub.matrixWorld.decompose(p.prevHubPos, p.prevHubQuat, this.vHubScale);
				p.prevHubQuat.normalize();
				continue;
			}

			const worldLen = this.frameParticle(p);
			if (worldLen < 1e-5) continue;

			p.hub.matrixWorld.decompose(this.vHubPos, this.qHubRot, this.vHubScale);
			this.qHubRot.normalize();
			const hubScale = Math.max(0.2, p.scale);
			const maxStepMove = 0.018 * this.colliders.hipsHeight * hubScale;

			if (dynamic && !p.attachment) {
				// Transport inertia cleanly across root jumps or loop wraps
				this.vDiff.subVectors(this.vHubPos, p.prevHubPos);
				const jumpDist = this.vDiff.length();
				if (jumpDist > maxStepMove) {
					const carry = 1 - maxStepMove / jumpDist;
					p.currentTip.addScaledVector(this.vDiff, carry);
					p.previousTip.addScaledVector(this.vDiff, carry);
				}

				this.qHubDelta.copy(this.qHubRot).multiply(this.qTurn.copy(p.prevHubQuat).invert());
				const hubTurnAngle = this.qIdentity.angleTo(this.qHubDelta);
				if (hubTurnAngle > 0.1) {
					p.currentTip.sub(this.vHubPos).applyQuaternion(this.qHubDelta).add(this.vHubPos);
					p.previousTip.sub(this.vHubPos).applyQuaternion(this.qHubDelta).add(this.vHubPos);
				}

				// Verlet integration + pull toward animated goal
				this.vVel.subVectors(p.currentTip, p.previousTip).clampLength(0, maxStepMove);
				const elasticity = Math.min(0.85, baseElasticity * p.stiffnessMul);
				this.vNext
					.copy(p.currentTip)
					.addScaledVector(this.vVel, retention)
					.addScaledVector(this.vDiff.subVectors(this.vGoal, p.currentTip), elasticity);

				// Tilt-aware gravity (0 when garment hub is upright so fitted jackets/skirts
				// never collapse inward into the chest/body!)
				const gravAccel = gravStrength * p.gravityFactor * hubScale;
				this.vNext.y -= gravAccel * FIXED_DT * FIXED_DT;
				if (p.category === "hair") {
					this.vTmp.copy(p.bindUpLocal).transformDirection(p.hub.matrixWorld);
					this.vNext.addScaledVector(this.vTmp, 0.15 * gravStrength * hubScale * FIXED_DT * FIXED_DT);
				}

				// Multi-frequency wind breeze
				if (windNorm > 0.001) {
					const gust =
						Math.sin(2.1 * this.phase + p.phaseOffset) +
						0.45 * Math.sin(4.3 * this.phase + p.phaseOffset * 1.7);
					const sway = Math.cos(2.8 * this.phase + p.phaseOffset * 0.9) * 0.55;
					const windForce = windNorm * p.windScale * 6.5 * hubScale * FIXED_DT * FIXED_DT;
					this.vNext.x += gust * windForce;
					this.vNext.z += sway * windForce;
				}
			} else {
				this.vNext.copy(this.vGoal);
			}

			p.prevHubPos.copy(this.vHubPos);
			p.prevHubQuat.copy(this.qHubRot);

			this.constrainAndApply(p, worldLen, slewDt);
			this.clearPanelProbes(p, worldLen, slewDt);

			// Commit actual drawn tip position back into Verlet history
			this.vNext.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
			const vel = this.vDiff.subVectors(this.vNext, p.currentTip).clampLength(0, maxStepMove);
			p.previousTip.copy(this.vNext);
			if (dynamic) p.previousTip.sub(vel);
			p.currentTip.copy(this.vNext);
		}
	}

	private applySwings(alpha: number): void {
		for (let i = 0; i < this.particles.length; i++) {
			const p = this.particles[i];
			if (this.excludedPaths.has(p.path) || this.animatedPaths.has(p.path) || p.attachment) {
				p.node.quaternion.copy(p.baseQuat);
			} else if (alpha < 0.999) {
				this.qLocalSwing.slerpQuaternions(p.prevStepSwingQuat, p.swingQuat, alpha);
				p.node.quaternion.copy(this.qLocalSwing).multiply(p.baseQuat).normalize();
			} else {
				p.node.quaternion.copy(p.swingQuat).multiply(p.baseQuat).normalize();
			}
			this.refreshWorld(p);
		}
	}

	dispose(): void {
		this.restoreBasePose();
		this.particles.length = 0;
		this.clearancePanels.length = 0;
		this.legPoints.length = 0;
		this.legEnvelope = null;
	}
}
