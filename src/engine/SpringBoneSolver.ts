import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";
import type { SpringSettings } from "../types/studio";
import { canonicalBoneKey, isSecondarySpringBone } from "./canonicalBones";

const FIXED_DT = 1 / 120;
const MAX_SUBSTEPS = 8;

type SpringCategory = "hair" | "skirt" | "wing" | "ribbon" | "chest" | "acc";

interface BodyCollider {
	node: THREE.Object3D;
	localOffset: THREE.Vector3;
	baseRadius: number;
	worldCenter: THREE.Vector3;
	worldRadius: number;
}

interface SpringParticle {
	path: string;
	node: THREE.Object3D;
	hub: THREE.Object3D;
	category: SpringCategory;
	depth: number;
	phaseOffset: number;
	restTipLocal: THREE.Vector3;
	restAxisLocal: THREE.Vector3;
	boneLength: number;
	maxSwingRad: number;
	windScale: number;
	gravityScale: number;
	stiffnessMul: number;
	/** Per-collider bind-pose safe radius so rest poses never pop outward */
	colliderLimits: Float32Array;

	// Dynamic state
	baseQuat: THREE.Quaternion;
	swingQuat: THREE.Quaternion;
	prevSwingQuat: THREE.Quaternion;
	currentTip: THREE.Vector3;
	previousTip: THREE.Vector3;
	prevHubPos: THREE.Vector3;
	prevHubQuat: THREE.Quaternion;
}

function classifySpringCategory(path: string): SpringCategory {
	const lower = path.toLowerCase();
	if (/hair|bang|pony|twin|braid|ahoge|curl|lock|strand/.test(lower)) return "hair";
	if (/skirt|frill|lace|dress|cloth|hem|coat|cape|cloak|mantle|apron/.test(lower)) return "skirt";
	if (/wing|feather/.test(lower)) return "wing";
	if (/ribbon|bow|tie|scarf|muffler|belt|sash|tassel|strap|cord|sleeve|tail/.test(lower)) {
		return "ribbon";
	}
	if (/chest|bust|breast|boob|oppai|mune/.test(lower)) return "chest";
	if (lower.includes("head")) return "hair";
	if (lower.includes("pelvis") || lower.includes("spine")) return "skirt";
	return "acc";
}

function getCategoryParams(cat: SpringCategory): {
	maxSwingRad: number;
	windScale: number;
	gravityScale: number;
	stiffnessMul: number;
} {
	switch (cat) {
		case "hair":
			return { maxSwingRad: 0.34, windScale: 0.75, gravityScale: 0.32, stiffnessMul: 1.15 };
		case "skirt":
			return { maxSwingRad: 0.28, windScale: 0.55, gravityScale: 0.28, stiffnessMul: 1.25 };
		case "ribbon":
			return { maxSwingRad: 0.42, windScale: 1.0, gravityScale: 0.4, stiffnessMul: 0.95 };
		case "wing":
			return { maxSwingRad: 0.22, windScale: 0.25, gravityScale: 0.1, stiffnessMul: 1.5 };
		case "chest":
			return { maxSwingRad: 0.16, windScale: 0.08, gravityScale: 0.15, stiffnessMul: 1.7 };
		default:
			return { maxSwingRad: 0.28, windScale: 0.6, gravityScale: 0.28, stiffnessMul: 1.2 };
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
	private readonly particles: SpringParticle[] = [];
	private readonly colliders: BodyCollider[] = [];
	private excludedPaths: ReadonlySet<string> = new Set();
	private animatedPaths: ReadonlySet<string> = new Set();
	private settings: SpringSettings;

	private initialized = false;
	private applied = false;
	private remainder = 0;
	private phase = 0;

	// Scratch math objects
	private readonly vOrigin = new THREE.Vector3();
	private readonly vGoal = new THREE.Vector3();
	private readonly vNext = new THREE.Vector3();
	private readonly vVel = new THREE.Vector3();
	private readonly vDirCur = new THREE.Vector3();
	private readonly vDirBase = new THREE.Vector3();
	private readonly vDiff = new THREE.Vector3();
	private readonly vHubPos = new THREE.Vector3();
	private readonly vHubScale = new THREE.Vector3();
	private readonly qHubRot = new THREE.Quaternion();
	private readonly qHubDelta = new THREE.Quaternion();
	private readonly qWorldSwing = new THREE.Quaternion();
	private readonly qParentWorld = new THREE.Quaternion();
	private readonly qParentInv = new THREE.Quaternion();
	private readonly qLocalSwing = new THREE.Quaternion();
	private readonly qIdentity = new THREE.Quaternion();
	private readonly invBoneMatrix = new THREE.Matrix4();

	constructor(instance: ParsedChibiInstance, settings: SpringSettings) {
		this.instance = instance;
		this.settings = { ...settings };
		this.buildColliders();
		this.buildChains();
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

	private buildColliders(): void {
		this.instance.scene.updateWorldMatrix(true, true);

		const canonMap = new Map<string, THREE.Object3D>();
		for (const path of this.instance.bonePaths) {
			const node = this.instance.boneMap[path];
			if (!node) continue;
			const key = canonicalBoneKey(path);
			if (key && !canonMap.has(key)) canonMap.set(key, node);
		}

		const s = Math.max(0.5, Math.min(2.0, (this.instance.hipsRestHeight || 0.76) / 0.76));
		const pA = new THREE.Vector3();
		const pB = new THREE.Vector3();
		const worldCenter = new THREE.Vector3();
		const invMat = new THREE.Matrix4();

		const addSegmentCollider = (
			nodeKey: string,
			targetKey: string | null,
			t: number,
			fallbackWorldOffset: [number, number, number],
			radius: number,
		) => {
			const node = canonMap.get(nodeKey);
			if (!node) return;
			node.updateWorldMatrix(true, false);
			pA.setFromMatrixPosition(node.matrixWorld);
			const target = targetKey ? canonMap.get(targetKey) : undefined;
			if (target) {
				target.updateWorldMatrix(true, false);
				pB.setFromMatrixPosition(target.matrixWorld);
				worldCenter.lerpVectors(pA, pB, t);
			} else {
				worldCenter.copy(pA).add(
					new THREE.Vector3(
						fallbackWorldOffset[0] * s,
						fallbackWorldOffset[1] * s,
						fallbackWorldOffset[2] * s,
					),
				);
			}
			invMat.copy(node.matrixWorld).invert();
			const localOffset = worldCenter.clone().applyMatrix4(invMat);
			this.colliders.push({
				node,
				localOffset,
				baseRadius: radius * s,
				worldCenter: worldCenter.clone(),
				worldRadius: radius * s,
			});
		};

		// Coordinate-system-invariant colliders computed from real bone segment midpoints
		// (immune to 3ds Max Biped's +X-along-bone / +Y-forward local conventions).
		addSegmentCollider("bip001 head", "bip001 headnub", 0.42, [0, 0.32, 0], 0.30);
		addSegmentCollider("bip001 spine1", "bip001 neck", 0.45, [0, 0.12, 0], 0.20);
		addSegmentCollider("bip001 pelvis", "bip001 spine", 0.5, [0, 0.04, 0], 0.21);
		addSegmentCollider("bip001 l thigh", "bip001 l calf", 0.5, [0, -0.14, 0], 0.12);
		addSegmentCollider("bip001 r thigh", "bip001 r calf", 0.5, [0, -0.14, 0], 0.12);

		this.updateColliders();
	}

	private updateColliders(): void {
		for (const col of this.colliders) {
			col.node.updateWorldMatrix(true, false);
			col.worldCenter.copy(col.localOffset).applyMatrix4(col.node.matrixWorld);
			const scale = col.node.matrixWorld.getMaxScaleOnAxis() || 1;
			col.worldRadius = col.baseRadius * scale;
		}
	}

	private buildChains(): void {
		this.instance.scene.updateWorldMatrix(true, true);

		const springPathSet = new Set<string>();
		const nodeToPath = new Map<THREE.Object3D, string>();

		for (const path of this.instance.bonePaths) {
			const node = this.instance.boneMap[path];
			if (!node) continue;
			nodeToPath.set(node, path);
			if (isSecondarySpringBone(path)) {
				springPathSet.add(path);
			}
		}

		const candidates: { path: string; node: THREE.Object3D; treeDepth: number }[] = [];
		for (const path of springPathSet) {
			const node = this.instance.boneMap[path];
			if (!node) continue;
			const leaf = path.slice(path.lastIndexOf("/") + 1);
			// For generic numbered bones (`Bone004`, `Bone005`), require an actual multi-bone chain
			// so single rigid collar/hip/pouch helper bones are never bent as spring cloth.
			if (/^bone_?\d{2,3}(?:_[lr])?$/i.test(leaf)) {
				const parentPath = node.parent ? nodeToPath.get(node.parent) : undefined;
				const hasSpringParent = Boolean(parentPath && springPathSet.has(parentPath));
				const hasSpringChild = node.children.some((c) => {
					const cp = nodeToPath.get(c);
					return Boolean(cp && springPathSet.has(cp));
				});
				if (!hasSpringParent && !hasSpringChild) continue;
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
		const originW = new THREE.Vector3();
		const parentW = new THREE.Vector3();
		const tipW = new THREE.Vector3();
		const localTip = new THREE.Vector3();

		for (const { path, node } of candidates) {
			// Find nearest non-spring ancestor hub
			let hub: THREE.Object3D = node.parent ?? this.instance.root;
			let chainDepth = 0;
			while (hub && hub !== this.instance.root) {
				const hp = nodeToPath.get(hub);
				if (!hp || !springPathSet.has(hp)) break;
				chainDepth++;
				hub = hub.parent ?? this.instance.root;
			}
			if (!hubPhases.has(hub)) {
				hubPhases.set(hub, hubPhases.size * 2.39996);
			}

			// Determine rest tip in bone local coordinates
			const childNodes = node.children.filter((c) => {
				const cp = nodeToPath.get(c);
				return cp !== undefined || c.children.length > 0;
			});

			localTip.set(0, 0, 0);
			if (childNodes.length > 0) {
				for (const c of childNodes) {
					localTip.add(c.position);
				}
				localTip.divideScalar(childNodes.length);
			}

			let boneLength = localTip.length();
			if (boneLength < 1e-3) {
				// Extrapolate along parent -> bone direction for leaf tips
				originW.setFromMatrixPosition(node.matrixWorld);
				if (node.parent) {
					parentW.setFromMatrixPosition(node.parent.matrixWorld);
					tipW.subVectors(originW, parentW);
				} else {
					tipW.set(0, -1, 0);
				}
				const incomingLen = tipW.length();
				const targetLen =
					incomingLen > 1e-4 ? Math.max(0.08, Math.min(0.24, incomingLen * 0.72)) : 0.14;
				if (incomingLen > 1e-4) {
					tipW.normalize().multiplyScalar(targetLen).add(originW);
				} else {
					tipW.copy(originW).add(new THREE.Vector3(0, -targetLen, 0));
				}
				this.invBoneMatrix.copy(node.matrixWorld).invert();
				localTip.copy(tipW).applyMatrix4(this.invBoneMatrix);
				boneLength = localTip.length();
			}

			if (boneLength < 1e-4) continue;

			const restAxisLocal = localTip.clone().normalize();
			const restTipWorld = localTip.clone().applyMatrix4(node.matrixWorld);

			// Compute bind-pose safe collider clearances so rest poses stay clean
			const colliderLimits = new Float32Array(this.colliders.length);
			for (let c = 0; c < this.colliders.length; c++) {
				const col = this.colliders[c];
				const bindDist = restTipWorld.distanceTo(col.worldCenter);
				colliderLimits[c] = Math.min(col.baseRadius, Math.max(0.01, bindDist * 0.96));
			}

			const category = classifySpringCategory(path);
			const params = getCategoryParams(category);

			this.particles.push({
				path,
				node,
				hub,
				category,
				depth: chainDepth,
				phaseOffset: hubPhases.get(hub)! + candidates.length * 0.17 + chainDepth * 0.55,
				restTipLocal: localTip.clone(),
				restAxisLocal,
				boneLength,
				maxSwingRad: params.maxSwingRad,
				windScale: params.windScale,
				gravityScale: params.gravityScale,
				stiffnessMul: params.stiffnessMul,
				colliderLimits,

				baseQuat: node.quaternion.clone(),
				swingQuat: new THREE.Quaternion(),
				prevSwingQuat: new THREE.Quaternion(),
				currentTip: restTipWorld.clone(),
				previousTip: restTipWorld.clone(),
				prevHubPos: new THREE.Vector3().setFromMatrixPosition(hub.matrixWorld),
				prevHubQuat: new THREE.Quaternion(),
			});
		}
	}

	/**
	 * Restores the underlying animated base quaternions before re-sampling a frame.
	 */
	restoreBasePose(): void {
		if (!this.applied) return;
		for (const p of this.particles) {
			p.node.quaternion.copy(p.baseQuat);
		}
		this.applied = false;
	}

	/**
	 * Resets all spring bone particle states cleanly to the current animated pose.
	 */
	reset(): void {
		this.restoreBasePose();
		this.initialized = false;
		this.remainder = 0;
		this.phase = 0;

		this.instance.scene.updateWorldMatrix(true, true);
		for (const p of this.particles) {
			p.baseQuat.copy(p.node.quaternion);
			p.swingQuat.identity();
			p.prevSwingQuat.identity();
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
	warmup(ticks = 24): void {
		this.reset();
		if (!this.settings.enabled || this.particles.length === 0) return;

		this.captureBasePose();
		this.updateColliders();
		this.initialized = true;

		for (let i = 0; i < ticks; i++) {
			this.phase += FIXED_DT;
			this.substep();
		}
		this.applySwings(1);
	}

	private captureBasePose(): void {
		this.instance.scene.updateWorldMatrix(true, true);
		for (const p of this.particles) {
			p.baseQuat.copy(p.node.quaternion);
		}
		this.applied = true;
	}

	/**
	 * Advances the 120 Hz fixed-timestep Verlet/PBD angular spring simulation.
	 */
	step(dtSec: number): void {
		if (!this.settings.enabled || this.particles.length === 0) {
			if (this.applied) this.reset();
			return;
		}

		// Snapshot the newly evaluated animated quaternions before applying spring swing
		this.captureBasePose();
		this.updateColliders();

		if (!this.initialized) {
			for (const p of this.particles) {
				p.currentTip.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
				p.previousTip.copy(p.currentTip);
				p.swingQuat.identity();
				p.prevSwingQuat.identity();
				p.hub.matrixWorld.decompose(p.prevHubPos, p.prevHubQuat, this.vHubScale);
				p.prevHubQuat.normalize();
			}
			this.initialized = true;
		}

		const clampedDt = Number.isFinite(dtSec) ? Math.min(0.1, Math.max(0, dtSec)) : 0;
		this.remainder += clampedDt;

		let steps = Math.floor((this.remainder + 1e-10) / FIXED_DT);
		if (steps > MAX_SUBSTEPS) {
			steps = MAX_SUBSTEPS;
			this.remainder = 0;
		} else {
			this.remainder = Math.max(0, this.remainder - steps * FIXED_DT);
		}

		for (let i = 0; i < steps; i++) {
			for (const p of this.particles) {
				p.prevSwingQuat.copy(p.swingQuat);
			}
			this.phase += FIXED_DT;
			this.substep();
		}

		const alpha = steps > 0 ? Math.min(1, Math.max(0, this.remainder / FIXED_DT)) : 1;
		this.applySwings(alpha);
	}

	private substep(): void {
		const stiffNorm = Math.min(1, Math.max(0, this.settings.stiffness / 100));
		const dampNorm = Math.min(1, Math.max(0, this.settings.damping / 100));
		const windNorm = Math.min(1, Math.max(0, this.settings.wind / 100));

		// Map user sliders (0..100) to responsive, always-stable 120 Hz coefficients
		const baseElasticity = 0.04 + 0.24 * stiffNorm;
		const retention = 0.94 - 0.18 * dampNorm;

		for (let i = 0; i < this.particles.length; i++) {
			const p = this.particles[i];

			if (this.excludedPaths.has(p.path) || this.animatedPaths.has(p.path)) {
				p.swingQuat.identity();
				p.node.quaternion.copy(p.baseQuat);
				p.node.updateWorldMatrix(true, false);
				p.currentTip.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
				p.previousTip.copy(p.currentTip);
				p.hub.matrixWorld.decompose(p.prevHubPos, p.prevHubQuat, this.vHubScale);
				p.prevHubQuat.normalize();
				continue;
			}

			// Evaluate bone's animated base world frame (including solved parent springs)
			p.node.quaternion.copy(p.baseQuat);
			p.node.updateWorldMatrix(true, false);

			this.vOrigin.setFromMatrixPosition(p.node.matrixWorld);
			this.vGoal.copy(p.restTipLocal).applyMatrix4(p.node.matrixWorld);
			const worldLen = this.vGoal.distanceTo(this.vOrigin);
			if (worldLen < 1e-5) continue;

			// Transport inertia smoothly across root teleports / loop jumps
			p.hub.matrixWorld.decompose(this.vHubPos, this.qHubRot, this.vHubScale);
			this.qHubRot.normalize();
			const hubScale = Math.max(0.2, this.vHubScale.length() / Math.sqrt(3));
			const maxStepMove = 0.02 * hubScale;

			// Carry particle with excessive hub jumps so loop wraps don't explode hair
			this.vDiff.subVectors(this.vHubPos, p.prevHubPos);
			const jumpDist = this.vDiff.length();
			if (jumpDist > maxStepMove) {
				const carry = 1 - maxStepMove / jumpDist;
				p.currentTip.addScaledVector(this.vDiff, carry);
				p.previousTip.addScaledVector(this.vDiff, carry);
			}

			this.qHubDelta.copy(this.qHubRot).multiply(p.prevHubQuat.clone().invert());
			const hubTurnAngle = this.qIdentity.angleTo(this.qHubDelta);
			if (hubTurnAngle > 0.12) {
				// Large snap rotation (e.g. facing change): transport particle cleanly
				p.currentTip.sub(this.vHubPos).applyQuaternion(this.qHubDelta).add(this.vHubPos);
				p.previousTip.sub(this.vHubPos).applyQuaternion(this.qHubDelta).add(this.vHubPos);
			}

			// Verlet velocity with safe clamp
			this.vVel.subVectors(p.currentTip, p.previousTip).clampLength(0, maxStepMove);

			// Spring pull toward animated base goal
			const elasticity = Math.min(0.85, baseElasticity * p.stiffnessMul);
			this.vNext
				.copy(p.currentTip)
				.addScaledVector(this.vVel, retention)
				.addScaledVector(this.vDiff.subVectors(this.vGoal, p.currentTip), elasticity);

			// Gentle gravity
			const gravAccel = 1.15 * p.gravityScale * (1 - 0.55 * stiffNorm) * hubScale;
			this.vNext.y -= gravAccel * FIXED_DT * FIXED_DT;

			// Multi-frequency breeze / wind force
			if (windNorm > 0.001) {
				const gust =
					Math.sin(2.1 * this.phase + p.phaseOffset) +
					0.45 * Math.sin(4.3 * this.phase + p.phaseOffset * 1.7);
				const sway = Math.cos(2.8 * this.phase + p.phaseOffset * 0.9) * 0.55;
				const windForce = windNorm * p.windScale * 7.5 * hubScale * FIXED_DT * FIXED_DT;
				this.vNext.x += gust * windForce;
				this.vNext.z += sway * windForce;
			}

			// Sphere body collision projection (head, torso, pelvis, thighs)
			for (let c = 0; c < this.colliders.length; c++) {
				const col = this.colliders[c];
				const colScale = col.baseRadius > 1e-4 ? col.worldRadius / col.baseRadius : 1;
				const effR = p.colliderLimits[c] * colScale;
				this.vDiff.subVectors(this.vNext, col.worldCenter);
				const distSq = this.vDiff.lengthSq();
				if (distSq < effR * effR && distSq > 1e-10) {
					const dist = Math.sqrt(distSq);
					this.vNext.copy(col.worldCenter).addScaledVector(this.vDiff, effR / dist);
				}
			}

			// Distance constraint (exact bone length)
			this.vDirCur.subVectors(this.vNext, this.vOrigin);
			if (this.vDirCur.lengthSq() < 1e-10) {
				this.vDirCur.subVectors(this.vGoal, this.vOrigin);
			}
			this.vDirCur.normalize();

			this.vDirBase.subVectors(this.vGoal, this.vOrigin).normalize();

			// Angular cone clamp relative to animated base pose so chains never invert
			this.qWorldSwing.setFromUnitVectors(this.vDirBase, this.vDirCur);
			const swingAngle = this.qIdentity.angleTo(this.qWorldSwing);
			if (swingAngle > p.maxSwingRad && swingAngle > 1e-5) {
				this.qWorldSwing.slerp(this.qIdentity, 1 - p.maxSwingRad / swingAngle);
				this.vDirCur.copy(this.vDirBase).applyQuaternion(this.qWorldSwing).normalize();
			}

			// Store constrained tip position
			p.previousTip.copy(p.currentTip);
			p.currentTip.copy(this.vOrigin).addScaledVector(this.vDirCur, worldLen);

			p.prevHubPos.copy(this.vHubPos);
			p.prevHubQuat.copy(this.qHubRot);

			// Convert world-space swing rotation to bone-local swing rotation
			if (p.node.parent) {
				p.node.parent.getWorldQuaternion(this.qParentWorld);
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

			// Apply immediately so child particles in this chain see updated parent transform
			p.node.quaternion.copy(p.swingQuat).multiply(p.baseQuat).normalize();
			p.node.updateWorldMatrix(true, false);
		}
	}

	private applySwings(alpha: number): void {
		for (let i = 0; i < this.particles.length; i++) {
			const p = this.particles[i];
			if (this.excludedPaths.has(p.path) || this.animatedPaths.has(p.path)) {
				p.node.quaternion.copy(p.baseQuat);
			} else if (alpha < 0.999) {
				this.qLocalSwing.slerpQuaternions(p.prevSwingQuat, p.swingQuat, alpha);
				p.node.quaternion.copy(this.qLocalSwing).multiply(p.baseQuat).normalize();
			} else {
				p.node.quaternion.copy(p.swingQuat).multiply(p.baseQuat).normalize();
			}
			p.node.updateWorldMatrix(true, false);
		}
	}

	dispose(): void {
		this.restoreBasePose();
		this.particles.length = 0;
		this.colliders.length = 0;
	}
}
