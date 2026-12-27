import { detectStowedPropBones, isCompanionBone, listCompanionRigs } from "./primaryRig";
import * as THREE from "three";
import { getAutoChainForClip, pickDefaultIdleClip } from "../services/nkasCatalog";
import { getClipFloatData } from "../services/sdpLoader";
import type { LoadedSdpPack, ParsedChibiInstance, SdpClipEntry } from "../types/sdp";
import type { CompanionRigInfo, Slot, StowedPropInfo } from "../types/studio";
import { type BodyColliders, ColliderGroup } from "./BodyColliders";
import {
	evaluateRetargetedDance,
	type RetargetedDanceClip,
} from "./DanceRetargeter";
import { groundSlotFeet } from "./FootIK";
import {
	canonicalBoneKey,
	classifyBodyRegion,
	isFaceBone,
	isHipsBone,
	mirrorBonePath,
	resolveMixerRegion,
} from "./canonicalBones";

export interface SdpEvaluateOptions {
	clipOverride?: string;
	timeScale?: number;
	lookAtWorld?: THREE.Vector3 | null;
	groundAt?: (x: number, z: number, maxY?: number) => number;
	footIk?: boolean;
}

const DEG2RAD = Math.PI / 180;
const ROLL_DELTA_CANON_RE = /^bip001 [lr] (?:toe\d*|finger\d+)$/;

interface PackBoneLookup {
	pack: LoadedSdpPack;
	byExactPath: Map<string, number>;
	byCanonical: Map<string, number>;
	bindLocalQuats: (THREE.Quaternion | null)[];
	estimatedHipsHeight: number;
}

interface ClipChannelMap {
	entry: SdpClipEntry;
	data: Float32Array;
	/** sourceBoneIdx -> [posChannel, quatChannel, scaleChannel] */
	byBoneIdx: Map<
		number,
		{
			pos?: [isConst: boolean, floatOff: number];
			quat?: [isConst: boolean, floatOff: number];
			scale?: [isConst: boolean, floatOff: number];
		}
	>;
}

interface BoundBoneMapping {
	targetPath: string;
	targetNode: THREE.Object3D;
	canonical: string;
	isHips: boolean;
	allowCrossPos: boolean;
	allowCrossScale: boolean;
	useBindDelta: boolean;
	srcBindQuatInv: THREE.Quaternion | null;
	dstRestQuat: THREE.Quaternion | null;
	sourceIdx: number;
}

interface ArmClearanceState {
	side: "l" | "r";
	upperNode: THREE.Object3D;
	foreNode: THREE.Object3D;
	handNode: THREE.Object3D;
	midBindRadii: Float32Array;
	handBindRadii: Float32Array;
	midRadius: number;
	handRadius: number;
	outwardSign: number;
	angle: number;
}

export interface ActiveClipResolution {
	clipName: string;
	localTime: number;
	clipDuration: number;
	totalDuration: number;
	sequence: string[];
	clipIndex: number;
}

const packLookupCache = new WeakMap<LoadedSdpPack, PackBoneLookup>();
const packClipChannelCache = new WeakMap<LoadedSdpPack, Map<string, ClipChannelMap>>();

function extractGlbBindLocalQuats(pack: LoadedSdpPack): (THREE.Quaternion | null)[] {
	const out: (THREE.Quaternion | null)[] = new Array(pack.hdr.bones.length).fill(null);
	try {
		const glbStart = pack.baseOffset + pack.glbOffset;
		if (glbStart + 20 > pack.rawBuffer.byteLength) return out;
		const dv = new DataView(pack.rawBuffer);
		const jsonLen = dv.getUint32(glbStart + 12, true);
		if (jsonLen === 0 || glbStart + 20 + jsonLen > pack.rawBuffer.byteLength) return out;
		const glbJson = JSON.parse(
			new TextDecoder().decode(new Uint8Array(pack.rawBuffer, glbStart + 20, jsonLen)),
		) as { nodes?: { name?: string; children?: number[]; rotation?: number[] }[] };
		const nodes = glbJson.nodes;
		if (!Array.isArray(nodes)) return out;

		const parents = new Map<number, number>();
		for (let i = 0; i < nodes.length; i++) {
			const children = nodes[i]?.children;
			if (!children) continue;
			for (const c of children) parents.set(c, i);
		}

		const byPath = new Map<string, THREE.Quaternion>();
		for (let i = 0; i < nodes.length; i++) {
			const parts: string[] = [];
			let cur: number | undefined = i;
			while (cur !== undefined) {
				const nm = nodes[cur]?.name;
				if (nm) parts.unshift(nm);
				cur = parents.get(cur);
			}
			const full = parts.join("/");
			if (!full) continue;
			const rot = nodes[i]?.rotation;
			const q =
				Array.isArray(rot) && rot.length === 4
					? new THREE.Quaternion(rot[0], rot[1], rot[2], rot[3]).normalize()
					: new THREE.Quaternion();
			byPath.set(full, q);
			const slashIdx = full.indexOf("/");
			if (slashIdx >= 0) {
				const stripped = full.slice(slashIdx + 1);
				if (!byPath.has(stripped)) byPath.set(stripped, q);
			}
		}

		for (let i = 0; i < pack.hdr.bones.length; i++) {
			const bp = pack.hdr.bones[i];
			out[i] = byPath.get(bp) ?? null;
		}
	} catch {
		// Fall back cleanly to null entries if GLB JSON cannot be parsed
	}
	return out;
}

function getPackLookup(pack: LoadedSdpPack): PackBoneLookup {
	let cached = packLookupCache.get(pack);
	if (cached) return cached;

	const byExactPath = new Map<string, number>();
	const byCanonical = new Map<string, number>();

	for (let i = 0; i < pack.hdr.bones.length; i++) {
		const bp = pack.hdr.bones[i];
		byExactPath.set(bp, i);
		if (isCompanionBone(bp, pack.hdr.hips)) continue;
		const canon = canonicalBoneKey(bp);
		if (canon && !byCanonical.has(canon)) {
			byCanonical.set(canon, i);
		}
	}

	const bindLocalQuats = extractGlbBindLocalQuats(pack);

	// Estimate pelvis height from default idle clip's hips position channel
	let estimatedHipsHeight = 0.76;
	const hipsIdx =
		(pack.hdr.hips ? byExactPath.get(pack.hdr.hips) : undefined) ??
		byCanonical.get("bip001 pelvis");
	if (hipsIdx !== undefined) {
		const clipNames = Object.keys(pack.hdr.clips);
		const idleName = pickDefaultIdleClip(pack.variantId, clipNames);
		const idleData = idleName ? getClipFloatData(pack, idleName) : null;
		if (idleData) {
			for (const [bi, prop, _cst, off] of idleData.entry.channels) {
				if (bi === hipsIdx && prop === 0) {
					const x = idleData.data[off];
					const y = idleData.data[off + 1];
					const z = idleData.data[off + 2];
					const mag = Math.hypot(x, y, z);
					if (mag > 0.15 && mag < 3.0) {
						estimatedHipsHeight = mag;
					}
					break;
				}
			}
		}
	}

	cached = { pack, byExactPath, byCanonical, bindLocalQuats, estimatedHipsHeight };
	packLookupCache.set(pack, cached);
	return cached;
}

function getClipChannelMap(pack: LoadedSdpPack, clipName: string): ClipChannelMap | null {
	let mapForPack = packClipChannelCache.get(pack);
	if (!mapForPack) {
		mapForPack = new Map();
		packClipChannelCache.set(pack, mapForPack);
	}
	const existing = mapForPack.get(clipName);
	if (existing) return existing;

	const fetched = getClipFloatData(pack, clipName);
	if (!fetched) return null;

	const byBoneIdx: ClipChannelMap["byBoneIdx"] = new Map();
	for (const [boneIdx, prop, isConst, floatOff] of fetched.entry.channels) {
		let entry = byBoneIdx.get(boneIdx);
		if (!entry) {
			entry = {};
			byBoneIdx.set(boneIdx, entry);
		}
		if (prop === 0) entry.pos = [!!isConst, floatOff];
		else if (prop === 1) entry.quat = [!!isConst, floatOff];
		else if (prop === 2) entry.scale = [!!isConst, floatOff];
	}

	const built: ClipChannelMap = {
		entry: fetched.entry,
		data: fetched.data,
		byBoneIdx,
	};
	mapForPack.set(clipName, built);
	return built;
}

function buildOverridesSignature(slot: Slot): string {
	const entries = Object.entries(slot.rig.overrides);
	if (entries.length === 0) return "";
	let sig = "";
	for (let i = 0; i < entries.length; i++) {
		const [path, ov] = entries[i];
		if (ov.source || ov.muted) {
			sig += `${path}=${ov.source ?? ""}:${ov.muted ? 1 : 0};`;
		}
	}
	return sig;
}

export class SdpAnimator {
	private readonly instance: ParsedChibiInstance;
	private readonly colliders: BodyColliders | null;
	private motionPack: LoadedSdpPack | null;
	private customDance: RetargetedDanceClip | null = null;

	private readonly targetBoneSet: Set<string>;
	private readonly targetCanonToPath = new Map<string, string>();
	private readonly targetRestQuatByPath = new Map<string, THREE.Quaternion>();
	private readonly armClearances: ArmClearanceState[] = [];
	private readonly hipsPath: string | null;
	private readonly actorEstimatedHipsHeight: number;
	private readonly companionRigs: CompanionRigInfo[];
	private readonly stowedProps: StowedPropInfo[];

	// Local GLB AnimationMixer support
	private glbMixer: THREE.AnimationMixer | null = null;
	private glbActiveClipName: string | null = null;
	private glbActiveAction: THREE.AnimationAction | null = null;

	// Cached mapping for motionB and actorA packs
	private motionMappingKey = "";
	private motionMapping: BoundBoneMapping[] = [];
	private actorMappingKey = "";
	private actorMapping: BoundBoneMapping[] = [];
	private readonly animatedBonesOut = new Set<string>();

	// Reusable scratch objects (zero per-frame heap churn)
	private readonly q0 = new THREE.Quaternion();
	private readonly q1 = new THREE.Quaternion();
	private readonly qTmp = new THREE.Quaternion();
	private readonly qOffset = new THREE.Quaternion();
	private readonly qParentWorld = new THREE.Quaternion();
	private readonly qParentInv = new THREE.Quaternion();
	private readonly qWorldDelta = new THREE.Quaternion();
	private readonly eulerTmp = new THREE.Euler(0, 0, 0, "XYZ");
	private readonly v0 = new THREE.Vector3();
	private readonly vForward = new THREE.Vector3();
	private readonly vSpine = new THREE.Vector3();
	private readonly vShoulder = new THREE.Vector3();
	private readonly vElbow = new THREE.Vector3();
	private readonly vRel = new THREE.Vector3();
	private readonly vTestPos = new THREE.Vector3();
	private readonly vTestNeg = new THREE.Vector3();
	private readonly vArmMid = new THREE.Vector3();
	private readonly vArmWrist = new THREE.Vector3();
	private readonly vArmTest = new THREE.Vector3();

	constructor(
		instance: ParsedChibiInstance,
		motionPack: LoadedSdpPack | null,
		colliders?: BodyColliders | null,
	) {
		this.instance = instance;
		this.colliders = colliders ?? null;
		this.motionPack = motionPack;
		this.targetBoneSet = new Set(instance.bonePaths);

		for (const p of instance.bonePaths) {
			if (isCompanionBone(p, instance.pack?.hdr.hips)) continue;
			const canon = canonicalBoneKey(p);
			if (canon && !this.targetCanonToPath.has(canon)) {
				this.targetCanonToPath.set(canon, p);
			}
		}

		for (const r of instance.restPoses) {
			this.targetRestQuatByPath.set(r.path, r.quaternion.clone().normalize());
		}

		this.hipsPath =
			instance.pack?.hdr.hips ??
			this.targetCanonToPath.get("bip001 pelvis") ??
			null;

		this.actorEstimatedHipsHeight = instance.pack
			? getPackLookup(instance.pack).estimatedHipsHeight
			: instance.hipsRestHeight || 0.76;

		this.companionRigs = listCompanionRigs(instance);
		this.stowedProps = detectStowedPropBones(instance);

		this.initArmClearances();

		if (!instance.pack && instance.glbAnimations.length > 0) {
			this.glbMixer = new THREE.AnimationMixer(instance.scene);
		}
	}

	private initArmClearances(): void {
		if (!this.colliders) return;
		const H = this.colliders.hipsHeight;
		const midR = 0.068 * H;
		const handR = 0.055 * H;
		const pelvisPath = this.targetCanonToPath.get("bip001 pelvis");
		const pelvisNode = pelvisPath ? this.instance.boneMap[pelvisPath] : undefined;
		const pelvisBindX = pelvisNode ? (this.colliders.bindFrames.get(pelvisNode)?.pos.x ?? 0) : 0;

		for (const side of ["l", "r"] as const) {
			const upperPath = this.targetCanonToPath.get(`bip001 ${side} upperarm`);
			const forePath = this.targetCanonToPath.get(`bip001 ${side} forearm`);
			const handPath = this.targetCanonToPath.get(`bip001 ${side} hand`);
			if (!upperPath || !forePath || !handPath) continue;
			const upperNode = this.instance.boneMap[upperPath];
			const foreNode = this.instance.boneMap[forePath];
			const handNode = this.instance.boneMap[handPath];
			if (!upperNode || !foreNode || !handNode) continue;

			const upperBind = this.colliders.bindFrames.get(upperNode);
			const foreBind = this.colliders.bindFrames.get(foreNode);
			const handBind = this.colliders.bindFrames.get(handNode);
			if (!upperBind || !foreBind || !handBind) continue;

			const midBind = foreBind.pos.clone().lerp(handBind.pos, 0.5);
			const outwardSign = Math.sign(upperBind.pos.x - pelvisBindX) || (side === "l" ? -1 : 1);

			this.armClearances.push({
				side,
				upperNode,
				foreNode,
				handNode,
				midBindRadii: this.colliders.bindRadii(midBind, midR, ColliderGroup.torso),
				handBindRadii: this.colliders.bindRadii(handBind.pos, handR, ColliderGroup.torso),
				midRadius: midR,
				handRadius: handR,
				outwardSign,
				angle: 0,
			});
		}
	}

	resetClearanceHistory(): void {
		for (const ac of this.armClearances) ac.angle = 0;
	}

	setMotionPack(motionPack: LoadedSdpPack | null): void {
		if (this.motionPack === motionPack) return;
		this.motionPack = motionPack;
		this.motionMappingKey = "";
		this.motionMapping = [];
		this.resetClearanceHistory();
	}

	getMotionPack(): LoadedSdpPack | null {
		return this.motionPack;
	}

	setCustomDance(clip: RetargetedDanceClip | null): void {
		if (this.customDance === clip) return;
		this.customDance = clip;
		this.resetClearanceHistory();
	}

	getCustomDance(): RetargetedDanceClip | null {
		return this.customDance;
	}

	getCompanionRigs(): CompanionRigInfo[] {
		return this.companionRigs;
	}

	getStowedProps(): StowedPropInfo[] {
		return this.stowedProps;
	}

	getAvailableClips(): string[] {
		if (this.motionPack) {
			return Object.keys(this.motionPack.hdr.clips);
		}
		if (this.instance.glbAnimations.length > 0) {
			return this.instance.glbAnimations.map((c) => c.name);
		}
		return [];
	}

	getClipDuration(clipName: string): number {
		if (this.motionPack) {
			const entry = this.motionPack.hdr.clips[clipName];
			if (entry) return Math.max(entry.duration, 1 / 30);
		}
		const glbClip = this.instance.glbAnimations.find((c) => c.name === clipName);
		if (glbClip) return Math.max(glbClip.duration, 1 / 30);
		return 1.2;
	}

	resolveClipSequence(slot: Slot, chainSequence: boolean): string[] {
		const available = this.getAvailableClips();
		if (available.length === 0) return [];

		if (slot.clipChain.length > 0) {
			const valid = slot.clipChain.filter((c) => available.includes(c));
			if (valid.length > 0) return valid;
		}

		const motionId = this.motionPack?.variantId ?? this.instance.variantId;
		const baseClip = available.includes(slot.clip)
			? slot.clip
			: pickDefaultIdleClip(motionId, available);

		if (!baseClip) return [available[0]];

		if (chainSequence) {
			const auto = getAutoChainForClip(baseClip, available);
			if (auto.length > 0) return auto;
		}

		return [baseClip];
	}

	getTotalDuration(slot: Slot, chainSequence: boolean): number {
		if (this.customDance) {
			return Math.max(this.customDance.duration, 1 / 30);
		}
		const seq = this.resolveClipSequence(slot, chainSequence);
		if (seq.length === 0) return 1.2;
		let total = 0;
		for (const name of seq) {
			total += this.getClipDuration(name);
		}
		return Math.max(total, 1 / 30);
	}

	resolveActiveClip(
		globalTime: number,
		slot: Slot,
		chainSequence: boolean,
	): ActiveClipResolution | null {
		const sequence = this.resolveClipSequence(slot, chainSequence);
		if (sequence.length === 0) return null;

		const durations = sequence.map((name) => this.getClipDuration(name));
		let totalDuration = 0;
		for (const d of durations) totalDuration += d;
		totalDuration = Math.max(totalDuration, 1 / 30);

		const clampedGlobal = Math.max(0, Math.min(globalTime, totalDuration));
		let acc = 0;
		for (let i = 0; i < sequence.length; i++) {
			const dur = durations[i];
			if (i === sequence.length - 1 || clampedGlobal < acc + dur) {
				return {
					clipName: sequence[i],
					localTime: Math.max(0, Math.min(clampedGlobal - acc, dur)),
					clipDuration: dur,
					totalDuration,
					sequence,
					clipIndex: i,
				};
			}
			acc += dur;
		}

		const lastIdx = sequence.length - 1;
		return {
			clipName: sequence[lastIdx],
			localTime: durations[lastIdx],
			clipDuration: durations[lastIdx],
			totalDuration,
			sequence,
			clipIndex: lastIdx,
		};
	}

	resetPose(): void {
		for (const rest of this.instance.restPoses) {
			rest.node.position.copy(rest.position);
			rest.node.quaternion.copy(rest.quaternion);
			rest.node.scale.copy(rest.scale);
		}
	}

	private buildMappingForPack(
		sourcePack: LoadedSdpPack,
		slot: Slot,
		isMotionB: boolean,
	): BoundBoneMapping[] {
		const lookup = getPackLookup(sourcePack);
		const mirror = slot.rig.mirror;
		const overrides = slot.rig.overrides;
		const isCrossPack = isMotionB && sourcePack.variantId !== this.instance.variantId;
		const actorBaseChar = this.instance.variantId.split("_")[0];
		const sourceBaseChar = sourcePack.variantId.split("_")[0];
		const sameBaseChar = Boolean(actorBaseChar && actorBaseChar === sourceBaseChar);
		const mappings: BoundBoneMapping[] = [];

		for (const targetPath of this.instance.bonePaths) {
			const targetNode = this.instance.boneMap[targetPath];
			if (!targetNode) continue;

			const ov = overrides[targetPath];
			if (ov?.muted) continue;

			const directRegion = classifyBodyRegion(targetPath);

			let sourceIdx: number | undefined;
			if (isMotionB && ov?.source) {
				sourceIdx = lookup.byExactPath.get(ov.source);
				if (sourceIdx === undefined) {
					const ovCanon = canonicalBoneKey(ov.source);
					sourceIdx = lookup.byCanonical.get(ovCanon);
				}
			}

			if (sourceIdx === undefined) {
				if (isCrossPack && isCompanionBone(targetPath, this.instance.pack?.hdr.hips)) continue;
				// During cross-character retargeting, never auto-map character-specific
				// secondary bones (chest, jacket, skirt, hair, ribbons, Bone0xx) onto
				// a different character's rig just because two names happen to coincide.
				if (isCrossPack && directRegion === "secondary" && !sameBaseChar) {
					continue;
				}

				const lookupPath = mirror
					? (mirrorBonePath(targetPath, this.targetBoneSet) ?? targetPath)
					: targetPath;

				sourceIdx = isCrossPack && isCompanionBone(lookupPath, sourcePack.hdr.hips)
					? undefined
					: lookup.byExactPath.get(lookupPath);
				if (sourceIdx === undefined) {
					const canon = canonicalBoneKey(lookupPath);
					if (canon) {
						sourceIdx = lookup.byCanonical.get(canon);
					}
				}
			}

			if (sourceIdx === undefined) continue;

			const srcBindQ = lookup.bindLocalQuats[sourceIdx] ?? null;
			const dstRestQ = this.targetRestQuatByPath.get(targetPath) ?? null;

			// Even across costumes of the same character, skip secondary bone collisions
			// when their authored bind orientations diverge substantially (> 20°).
			if (
				isCrossPack &&
				!ov?.source &&
				directRegion === "secondary" &&
				srcBindQ &&
				dstRestQ &&
				srcBindQ.angleTo(dstRestQ) > 20 * DEG2RAD
			) {
				continue;
			}

			const canonical = canonicalBoneKey(targetPath);
			const isHips = isHipsBone(targetPath, this.hipsPath);
			const allowCrossPos =
				isHips ||
				canonical === "bip001" ||
				canonical === "bip001 footsteps";
			const allowCrossScale = false;

			// Face bones and fingers/toes with rolled local axes (e.g. 70°–170° rest-axis
			// differences between characters) must transfer via parent-space bind delta
			// instead of raw local quaternion overwrite.
			const bindDiffRad = srcBindQ && dstRestQ ? srcBindQ.angleTo(dstRestQ) : 0;
			const useBindDelta =
				isCrossPack &&
				Boolean(srcBindQ && dstRestQ) &&
				(isFaceBone(targetPath) || (ROLL_DELTA_CANON_RE.test(canonical) && bindDiffRad > 25 * DEG2RAD));

			mappings.push({
				targetPath,
				targetNode,
				canonical,
				isHips,
				allowCrossPos,
				allowCrossScale,
				useBindDelta,
				srcBindQuatInv: useBindDelta && srcBindQ ? srcBindQ.clone().invert() : null,
				dstRestQuat: useBindDelta && dstRestQ ? dstRestQ.clone() : null,
				sourceIdx,
			});
		}

		return mappings;
	}

	private getCachedMapping(
		sourcePack: LoadedSdpPack,
		slot: Slot,
		isMotionB: boolean,
	): BoundBoneMapping[] {
		const key = `${sourcePack.variantId}|${slot.rig.mirror ? 1 : 0}|${buildOverridesSignature(slot)}`;
		if (isMotionB) {
			if (this.motionMappingKey !== key) {
				this.motionMapping = this.buildMappingForPack(sourcePack, slot, true);
				this.motionMappingKey = key;
			}
			return this.motionMapping;
		}
		if (this.actorMappingKey !== key) {
			this.actorMapping = this.buildMappingForPack(sourcePack, slot, false);
			this.actorMappingKey = key;
		}
		return this.actorMapping;
	}

	private applyChannelsFromClip(
		clipMap: ClipChannelMap,
		localTime: number,
		mappings: BoundBoneMapping[],
		slot: Slot,
		regionFilter: "motionB" | "actorA",
		isCrossRetarget: boolean,
		hipsPosScale: number,
	): void {
		const { entry, data: F, byBoneIdx } = clipMap;
		const maxFrame = Math.max(0, entry.frames - 1);
		const f = Math.min(Math.max(0, localTime) * entry.fps, maxFrame);
		const f0 = Math.floor(f);
		const f1 = Math.min(f0 + 1, maxFrame);
		const w = f - f0;
		const mirror = slot.rig.mirror;
		const regions = slot.rig.regions;

		for (let i = 0; i < mappings.length; i++) {
			const m = mappings[i];
			const region = resolveMixerRegion(m.targetPath);
			const chosenSource = regions[region] ?? "motionB";
			if (chosenSource !== regionFilter) continue;

			const ch = byBoneIdx.get(m.sourceIdx);
			if (!ch) continue;

			// Position (prop === 0): Unity LH -> Three.js RH (-x, +y, +z)
			if (ch.pos && (!isCrossRetarget || m.allowCrossPos)) {
				const [cst, off] = ch.pos;
				let px: number;
				let py: number;
				let pz: number;
				if (cst) {
					px = -F[off];
					py = F[off + 1];
					pz = F[off + 2];
				} else {
					const a = off + f0 * 3;
					const b = off + f1 * 3;
					px = -(F[a] + (F[b] - F[a]) * w);
					py = F[a + 1] + (F[b + 1] - F[a + 1]) * w;
					pz = F[a + 2] + (F[b + 2] - F[a + 2]) * w;
				}

				if (mirror) {
					px = -px;
				}
				if (isCrossRetarget && m.isHips && hipsPosScale !== 1) {
					px *= hipsPosScale;
					py *= hipsPosScale;
					pz *= hipsPosScale;
				}
				m.targetNode.position.set(px, py, pz);
			}

			// Quaternion (prop === 1): Unity LH -> Three.js RH (+x, -y, -z, +w)
			if (ch.quat) {
				const [cst, off] = ch.quat;
				if (cst) {
					this.qTmp.set(F[off], -F[off + 1], -F[off + 2], F[off + 3]).normalize();
				} else {
					const a = off + f0 * 4;
					const b = off + f1 * 4;
					this.q0.set(F[a], -F[a + 1], -F[a + 2], F[a + 3]).normalize();
					this.q1.set(F[b], -F[b + 1], -F[b + 2], F[b + 3]).normalize();
					this.qTmp.copy(this.q0).slerp(this.q1, w);
				}

				if (m.useBindDelta && m.srcBindQuatInv && m.dstRestQuat) {
					// Transfer parent-space delta from source bind pose onto target bind pose
					// so flipped/rolled toe, finger, or eye local axes never twist 70°–170°.
					this.qTmp.multiply(m.srcBindQuatInv).normalize();
					if (mirror) {
						this.qTmp.set(this.qTmp.x, -this.qTmp.y, -this.qTmp.z, this.qTmp.w);
					}
					this.qTmp.multiply(m.dstRestQuat).normalize();
				} else if (mirror) {
					// Reflect across sagittal YZ plane: (x, -y, -z, w)
					this.qTmp.set(this.qTmp.x, -this.qTmp.y, -this.qTmp.z, this.qTmp.w);
				}
				m.targetNode.quaternion.copy(this.qTmp);
			}

			// Scale (prop === 2): (+x, +y, +z)
			if (ch.scale && (!isCrossRetarget || m.allowCrossScale)) {
				const [cst, off] = ch.scale;
				if (cst) {
					m.targetNode.scale.set(F[off], F[off + 1], F[off + 2]);
				} else {
					const a = off + f0 * 3;
					const b = off + f1 * 3;
					m.targetNode.scale.set(
						F[a] + (F[b] - F[a]) * w,
						F[a + 1] + (F[b + 1] - F[a + 1]) * w,
						F[a + 2] + (F[b + 2] - F[a + 2]) * w,
					);
				}
			}
		}
	}

	private applyArmSpread(spreadDeg: number): void {
		if (Math.abs(spreadDeg) < 0.01) return;
		const angleRad = spreadDeg * DEG2RAD;

		const spinePath =
			this.targetCanonToPath.get("bip001 spine1") ??
			this.targetCanonToPath.get("bip001 spine") ??
			this.targetCanonToPath.get("bip001 pelvis");
		const spineNode = spinePath ? this.instance.boneMap[spinePath] : this.instance.root;

		this.instance.scene.updateWorldMatrix(true, true);
		this.vSpine.setFromMatrixPosition(spineNode.matrixWorld);

		// Character forward axis (+Z in parent/slot frame)
		this.vForward.set(0, 0, 1);
		if (this.instance.scene.parent) {
			this.instance.scene.parent.getWorldQuaternion(this.qParentWorld);
			this.vForward.applyQuaternion(this.qParentWorld).normalize();
		}

		const armPairs: [string, string][] = [
			["bip001 l upperarm", "bip001 l forearm"],
			["bip001 r upperarm", "bip001 r forearm"],
		];

		for (const [upperCanon, foreCanon] of armPairs) {
			const upperPath = this.targetCanonToPath.get(upperCanon);
			if (!upperPath) continue;
			const upperNode = this.instance.boneMap[upperPath];
			if (!upperNode || !upperNode.parent) continue;

			const forePath = this.targetCanonToPath.get(foreCanon);
			const foreNode = forePath ? this.instance.boneMap[forePath] : upperNode.children[0];

			this.vShoulder.setFromMatrixPosition(upperNode.matrixWorld);
			if (foreNode) {
				this.vElbow.setFromMatrixPosition(foreNode.matrixWorld);
			} else {
				this.vElbow.copy(this.vShoulder).add(this.v0.set(0, -0.25, 0));
			}

			this.vRel.subVectors(this.vElbow, this.vShoulder);
			if (this.vRel.lengthSq() < 1e-8) continue;

			// Test +angle vs -angle around forward axis and choose the sign that moves
			// the elbow farther horizontally from the spine midline (outward abduction)
			this.qWorldDelta.setFromAxisAngle(this.vForward, angleRad);
			this.vTestPos.copy(this.vRel).applyQuaternion(this.qWorldDelta).add(this.vShoulder);

			this.qTmp.setFromAxisAngle(this.vForward, -angleRad);
			this.vTestNeg.copy(this.vRel).applyQuaternion(this.qTmp).add(this.vShoulder);

			const distPos =
				Math.hypot(this.vTestPos.x - this.vSpine.x, this.vTestPos.z - this.vSpine.z) +
				(this.vTestPos.y - this.vSpine.y) * 0.25;
			const distNeg =
				Math.hypot(this.vTestNeg.x - this.vSpine.x, this.vTestNeg.z - this.vSpine.z) +
				(this.vTestNeg.y - this.vSpine.y) * 0.25;

			const chosenWorldDelta = distPos >= distNeg ? this.qWorldDelta : this.qTmp;

			upperNode.parent.getWorldQuaternion(this.qParentWorld);
			this.qParentInv.copy(this.qParentWorld).invert();
			// Convert world delta rotation into local parent space
			this.qOffset
				.copy(this.qParentInv)
				.multiply(chosenWorldDelta)
				.multiply(this.qParentWorld);
			upperNode.quaternion.premultiply(this.qOffset).normalize();
		}
	}

	/**
	 * Gently abducts upper arms outward during cross-character retargeting whenever
	 * the forearm or wrist penetrates the target character's mesh-fitted torso/chest capsule.
	 */
	private applyCrossArmClearance(slot: Slot, dtSec: number): void {
		if (!this.colliders || this.armClearances.length === 0) return;

		this.instance.scene.updateWorldMatrix(true, true);
		this.colliders.updateTorso();

		const sceneScale = this.instance.scene.matrixWorld.getMaxScaleOnAxis() || 1;
		const tolerance = 0.008 * this.colliders.hipsHeight * sceneScale;

		// Character forward axis in world space (+Z in scene frame, since scene.rotation.y aligns front)
		this.instance.scene.getWorldQuaternion(this.qParentWorld);
		this.vForward.set(0, 0, 1).applyQuaternion(this.qParentWorld).normalize();

		const spinePath =
			this.targetCanonToPath.get("bip001 spine1") ??
			this.targetCanonToPath.get("bip001 spine") ??
			this.targetCanonToPath.get("bip001 pelvis");
		const spineNode = spinePath ? this.instance.boneMap[spinePath] : this.instance.root;
		this.vSpine.setFromMatrixPosition(spineNode.matrixWorld);

		for (const ac of this.armClearances) {
			const region = ac.side === "l" ? "leftArm" : "rightArm";
			const upperPath = this.targetCanonToPath.get(`bip001 ${ac.side} upperarm`);
			if (
				slot.rig.regions[region] === "rest" ||
				(upperPath && slot.rig.overrides[upperPath]?.muted) ||
				!ac.upperNode.parent
			) {
				ac.angle = 0;
				continue;
			}

			this.vShoulder.setFromMatrixPosition(ac.upperNode.matrixWorld);
			this.vElbow.setFromMatrixPosition(ac.foreNode.matrixWorld);
			this.vArmWrist.setFromMatrixPosition(ac.handNode.matrixWorld);
			this.vArmMid.copy(this.vElbow).lerp(this.vArmWrist, 0.5).sub(this.vShoulder);
			this.vArmWrist.sub(this.vShoulder);

			const evalDepth = (rad: number): number => {
				this.qWorldDelta.setFromAxisAngle(this.vForward, rad);
				this.vArmTest.copy(this.vArmMid).applyQuaternion(this.qWorldDelta).add(this.vShoulder);
				const dMid = this.colliders!.torsoDepth(
					this.vArmTest,
					ac.midRadius * sceneScale,
					ac.midBindRadii,
				);
				this.vArmTest.copy(this.vArmWrist).applyQuaternion(this.qWorldDelta).add(this.vShoulder);
				const dHand = this.colliders!.torsoDepth(
					this.vArmTest,
					ac.handRadius * sceneScale,
					ac.handBindRadii,
				);
				return Math.max(dMid, dHand);
			};

			const depth0 = evalDepth(0);
			let targetAngle = 0;

			if (depth0 > tolerance) {
				// Pick the sign around vForward that swings the elbow outward away from spine midline
				const testRad = 8 * DEG2RAD;
				this.vRel.subVectors(this.vElbow, this.vShoulder);
				this.qWorldDelta.setFromAxisAngle(this.vForward, testRad);
				this.vTestPos.copy(this.vRel).applyQuaternion(this.qWorldDelta).add(this.vShoulder);
				this.qTmp.setFromAxisAngle(this.vForward, -testRad);
				this.vTestNeg.copy(this.vRel).applyQuaternion(this.qTmp).add(this.vShoulder);

				const distPos = Math.hypot(this.vTestPos.x - this.vSpine.x, this.vTestPos.z - this.vSpine.z);
				const distNeg = Math.hypot(this.vTestNeg.x - this.vSpine.x, this.vTestNeg.z - this.vSpine.z);
				const sign = distPos >= distNeg ? 1 : -1;

				const maxRad = 16 * DEG2RAD;
				const endDepth = evalDepth(sign * maxRad);
				if (endDepth < depth0) {
					let lo = 0;
					let hi = maxRad;
					const desired = Math.max(endDepth, tolerance * 0.5);
					for (let iter = 0; iter < 8; iter++) {
						const mid = (lo + hi) * 0.5;
						if (evalDepth(sign * mid) > desired) lo = mid;
						else hi = mid;
					}
					const fade = Math.min(1, (depth0 - endDepth) / Math.max(1e-5, tolerance));
					targetAngle = sign * hi * fade * fade * (3 - 2 * fade);
				}
			}

			if (dtSec > 0) {
				const maxDelta = Math.PI * dtSec;
				ac.angle += Math.max(-maxDelta, Math.min(maxDelta, targetAngle - ac.angle));
			} else {
				ac.angle = targetAngle;
			}

			if (Math.abs(ac.angle) < 1e-4) continue;

			this.qWorldDelta.setFromAxisAngle(this.vForward, ac.angle);
			ac.upperNode.parent.getWorldQuaternion(this.qParentWorld);
			this.qParentInv.copy(this.qParentWorld).invert();
			this.qOffset
				.copy(this.qParentInv)
				.multiply(this.qWorldDelta)
				.multiply(this.qParentWorld);
			ac.upperNode.quaternion.premultiply(this.qOffset).normalize();
			ac.upperNode.updateWorldMatrix(true, true);
		}
	}

	private applyBoneOverrides(slot: Slot): void {
		const overrides = slot.rig.overrides;
		for (const path in overrides) {
			const ov = overrides[path];
			if (!ov) continue;
			const node = this.instance.boneMap[path];
			if (!node) continue;

			if (ov.rotation) {
				const [rx, ry, rz] = ov.rotation;
				if (rx !== 0 || ry !== 0 || rz !== 0) {
					this.eulerTmp.set(rx * DEG2RAD, ry * DEG2RAD, rz * DEG2RAD, "XYZ");
					this.qOffset.setFromEuler(this.eulerTmp);
					node.quaternion.multiply(this.qOffset).normalize();
				}
			}
		}
	}

	/**
	 * Coordinate-system-invariant head look-at toward a world-space point (camera or
	 * another squad member's head), with smooth behind-back relaxation and chibi neck clamps.
	 */
	private applyHeadLookAt(targetWorld: THREE.Vector3, strengthNorm: number): void {
		if (strengthNorm <= 1e-3) return;
		const headPath = this.targetCanonToPath.get("bip001 head");
		if (!headPath) return;
		const headNode = this.instance.boneMap[headPath];
		if (!headNode || !headNode.parent) return;

		this.instance.scene.updateWorldMatrix(true, true);
		this.v0.setFromMatrixPosition(headNode.matrixWorld);
		this.vRel.subVectors(targetWorld, this.v0);
		if (this.vRel.lengthSq() < 1e-4) return;
		this.vRel.normalize();

		// Character world forward (+Z of slotGroup, since instance.scene rotates GLB -Z by +Math.PI)
		const facingNode = this.instance.scene.parent ?? this.instance.scene;
		facingNode.getWorldQuaternion(this.qParentWorld);
		this.vForward.set(0, 0, 1).applyQuaternion(this.qParentWorld).normalize();
		this.vSpine.set(0, 1, 0).applyQuaternion(this.qParentWorld).normalize();
		this.vShoulder.crossVectors(this.vSpine, this.vForward).normalize(); // character +X left

		const localZ = this.vRel.dot(this.vForward);
		const localX = this.vRel.dot(this.vShoulder);
		const localY = this.vRel.dot(this.vSpine);

		const rawYaw = Math.atan2(localX, localZ);
		const horiz = Math.hypot(localX, localZ);
		const rawPitch = Math.atan2(localY, Math.max(1e-4, horiz));

		// Smooth behind-back falloff so head relaxes back to posed angle when target is behind
		const absYawDeg = Math.abs(rawYaw) / DEG2RAD;
		const absPitchDeg = Math.abs(rawPitch) / DEG2RAD;
		const yawFade = 1 - Math.max(0, Math.min(1, (absYawDeg - 85) / 35));
		const pitchFade = 1 - Math.max(0, Math.min(1, (absPitchDeg - 45) / 30));
		const weight = strengthNorm * yawFade * pitchFade;
		if (weight <= 1e-3) return;

		const clampedYaw = Math.max(-62 * DEG2RAD, Math.min(62 * DEG2RAD, rawYaw)) * weight;
		const clampedPitch = Math.max(-32 * DEG2RAD, Math.min(32 * DEG2RAD, rawPitch)) * weight;

		// Build world-space yaw (around character up) then pitch (around character left)
		this.q0.setFromAxisAngle(this.vSpine, clampedYaw);
		this.q1.setFromAxisAngle(this.vShoulder, -clampedPitch);
		this.qWorldDelta.copy(this.q0).multiply(this.q1).normalize();

		headNode.parent.getWorldQuaternion(this.qParentWorld);
		this.qParentInv.copy(this.qParentWorld).invert();
		this.qOffset
			.copy(this.qParentInv)
			.multiply(this.qWorldDelta)
			.multiply(this.qParentWorld)
			.normalize();
		headNode.quaternion.premultiply(this.qOffset).normalize();
	}

	private applyStowedPropOverrides(slot: Slot, isCrossOrDance: boolean): void {
		if (this.stowedProps.length === 0) return;
		for (const sp of this.stowedProps) {
			const node = this.instance.boneMap[sp.bonePath];
			if (!node) continue;
			const override = slot.embedded?.[sp.key];
			// In Auto (undefined): auto-stow props that native hands-free clips shrink away
			// (e.g. Cinderella's Commander plushie, Crust's cakes, spoon, parfait) during dances/cross-motions.
			// In Hide (false): always hide, including detached embedded pets/props like Crust's ghost.
			const shouldHide =
				override === false ||
				(override === undefined && isCrossOrDance && sp.autoStow !== false);
			if (shouldHide) {
				node.scale.set(0.0001, 0.0001, 0.0001);
				if (sp.stowedPos) {
					node.position.set(sp.stowedPos[0], sp.stowedPos[1], sp.stowedPos[2]);
				}
			}
		}
	}

	applyVisibility(
		slot: Slot,
		activeClipName: string | null,
		isCustomDance = false,
		isCrossPack = false,
	): void {
		const clipHideSet = new Set<string>();
		if (activeClipName && this.motionPack && !isCustomDance) {
			const clipHide = this.motionPack.hdr.clips[activeClipName]?.hide;
			if (clipHide) {
				for (const role of clipHide) clipHideSet.add(role);
			}
			const hdrHide = this.motionPack.hdr.hide?.[activeClipName];
			if (hdrHide) {
				for (const role of hdrHide) clipHideSet.add(role);
			}
		}
		// During custom dances or cross-pack motions, inherit the actor's own default idle hide rules
		// so idle-hidden mesh props (e.g. Marciana's fish Box004) don't pop back in floating mid-air.
		if ((isCustomDance || isCrossPack) && this.instance.pack) {
			const actorClips = Object.keys(this.instance.pack.hdr.clips);
			const idleName = pickDefaultIdleClip(this.instance.variantId, actorClips);
			if (idleName) {
				const idleHide = this.instance.pack.hdr.clips[idleName]?.hide;
				if (idleHide) {
					for (const role of idleHide) clipHideSet.add(role);
				}
				const hdrIdleHide = this.instance.pack.hdr.hide?.[idleName];
				if (hdrIdleHide) {
					for (const role of hdrIdleHide) clipHideSet.add(role);
				}
			}
		}

		const dancingCompanion =
			isCustomDance &&
			this.companionRigs.length > 0 &&
			(slot.rig?.danceRigTarget ?? "body") !== "body";

		for (const mesh of this.instance.allMeshes) {
			if (mesh.userData?.isOutline || mesh.userData?.isWireframeOverlay) continue;
			if (mesh.userData?.disabled || mesh.userData?.inactive) {
				mesh.visible = false;
				continue;
			}

			const role = String(mesh.userData?.role || mesh.name);
			const isWeaponRole = role === "weapon_skin" || /weapon/i.test(role);
			const isAccRole = role === "acc" || /^acc(?:_|\d|$)/i.test(role);
			const isCompanionMesh =
				dancingCompanion && this.companionRigs.some((rig) => rig.meshRole === role);

			if (isWeaponRole && slot.weapon?.source && slot.weapon.source !== "actorA") {
				mesh.visible = false;
				continue;
			}
			if (isAccRole && !isCompanionMesh && slot.accessory?.source && slot.accessory.source !== "actorA") {
				mesh.visible = false;
				continue;
			}

			const embeddedOverride = slot.embedded?.[role];
			if (embeddedOverride !== undefined) {
				mesh.visible = embeddedOverride;
			} else if (isCompanionMesh) {
				mesh.visible = true;
			} else if (isCustomDance && isWeaponRole) {
				// Keep chibis hands-free during custom dances unless user explicitly toggled weapon on
				mesh.visible = false;
			} else {
				mesh.visible = !clipHideSet.has(role);
			}
		}
	}

	/**
	 * Returns target bone paths that have an active non-constant rotation channel
	 * in the current evaluated clip so SpringBoneSolver avoids fighting authored motion.
	 */
	getActivelyAnimatedBones(): ReadonlySet<string> {
		return this.animatedBonesOut;
	}

	/**
	 * Deterministically evaluates the full animation stack at `globalTime`:
	 * 1. Rest pose reset
	 * 2. Clip chain resolution + SDP1 (or local GLB) sampling with 7-region mixer
	 * 3. Cross-character ground-scaled pelvis compensation & sagittal mirroring
	 * 4. Facing alignment (+Z forward) & root offset
	 * 5. Arm spread abduction & per-bone Euler overrides
	 * 6. Per-clip & slot mesh visibility
	 */
	evaluate(
		globalTime: number,
		slot: Slot,
		chainSequence: boolean,
		dtSec = 0,
		evalOpts?: SdpEvaluateOptions,
	): ActiveClipResolution | null {
		this.resetPose();
		this.animatedBonesOut.clear();

		const timeScale = evalOpts?.timeScale ?? 1;
		const scaledTime = Math.max(0, globalTime * timeScale);
		const clipOverride = evalOpts?.clipOverride;

		let resolved: ActiveClipResolution | null = null;
		let activeEntry: SdpClipEntry | null = null;
		let isCross = false;
		let playedCustomDance = false;

		// Resolve clipOverride fuzzily for locomotion keywords ("walk" / "run" / "idle") on NIKKE packs
		let resolvedOverrideName: string | null = null;
		if (clipOverride && this.instance.pack) {
			const packClips = Object.keys(this.instance.pack.hdr.clips);
			if (this.instance.pack.hdr.clips[clipOverride]) {
				resolvedOverrideName = clipOverride;
			} else if (clipOverride === "run") {
				resolvedOverrideName =
					packClips.find((c) => /^run$/i.test(c)) ??
					packClips.find((c) => /run|dash|sprint/i.test(c)) ??
					packClips.find((c) => /walk|move/i.test(c)) ??
					pickDefaultIdleClip(this.instance.variantId, packClips);
			} else if (clipOverride === "walk") {
				resolvedOverrideName =
					packClips.find((c) => /^walk$/i.test(c)) ??
					packClips.find((c) => /walk|move/i.test(c)) ??
					packClips.find((c) => /run/i.test(c)) ??
					pickDefaultIdleClip(this.instance.variantId, packClips);
			} else if (clipOverride === "idle") {
				resolvedOverrideName = pickDefaultIdleClip(this.instance.variantId, packClips);
			}
		}

		if (resolvedOverrideName && this.instance.pack) {
			// Walk-path auto-gait or Director clip override from actor's own native pack
			const clipMap = getClipChannelMap(this.instance.pack, resolvedOverrideName);
			if (clipMap) {
				activeEntry = clipMap.entry;
				const dur = Math.max(clipMap.entry.duration, 1 / 30);
				const localTime = scaledTime % dur;
				resolved = {
					clipName: resolvedOverrideName,
					localTime,
					clipDuration: dur,
					totalDuration: dur,
					sequence: [resolvedOverrideName],
					clipIndex: 0,
				};
				const actorMappings = this.getCachedMapping(this.instance.pack, slot, false);
				for (let i = 0; i < actorMappings.length; i++) {
					const m = actorMappings[i];
					const ch = clipMap.byBoneIdx.get(m.sourceIdx);
					if (ch?.quat && !ch.quat[0]) {
						this.animatedBonesOut.add(m.targetPath);
					}
				}
				this.applyChannelsFromClip(
					clipMap,
					localTime,
					actorMappings,
					slot,
					"motionB",
					false,
					1,
				);
			}
		} else if (this.customDance) {
			// Built-in or user-imported (.vmd/.fbx/.bvh/.glb) retargeted custom dance
			playedCustomDance = true;
			isCross = true;
			const dur = Math.max(this.customDance.duration, 1 / 30);
			const localTime = scaledTime % dur;
			resolved = {
				clipName: this.customDance.name,
				localTime,
				clipDuration: dur,
				totalDuration: dur,
				sequence: [this.customDance.name],
				clipIndex: 0,
			};

			// Keep the non-dancing rig alive in native idle instead of freezing in T-pose
			const danceTarget =
				this.companionRigs.length > 0 ? (slot.rig.danceRigTarget ?? "body") : "body";
			if (this.instance.pack && danceTarget !== "both") {
				const actorClips = Object.keys(this.instance.pack.hdr.clips);
				const idleName = pickDefaultIdleClip(this.instance.variantId, actorClips);
				const idleMap = idleName ? getClipChannelMap(this.instance.pack, idleName) : null;
				if (idleMap) {
					const idleDur = Math.max(idleMap.entry.duration, 1 / 30);
					const idleTime = globalTime % idleDur;
					const actorMappings = this.getCachedMapping(this.instance.pack, slot, false);
					const passiveMappings =
						danceTarget === "companion"
							? actorMappings.filter(
									(m) => !isCompanionBone(m.targetPath, this.instance.pack?.hdr.hips),
								)
							: this.companionRigs.length > 0
								? actorMappings.filter((m) =>
										isCompanionBone(m.targetPath, this.instance.pack?.hdr.hips),
									)
								: [];
					if (passiveMappings.length > 0) {
						this.applyChannelsFromClip(
							idleMap,
							idleTime,
							passiveMappings,
							slot,
							"motionB",
							false,
							1,
						);
					}
				}
			}

			evaluateRetargetedDance(
				this.customDance,
				localTime,
				this.instance,
				slot,
				this.animatedBonesOut,
			);
		} else {
			resolved = this.resolveActiveClip(scaledTime, slot, chainSequence);
			if (this.motionPack && resolved) {
				const motionClipMap = getClipChannelMap(this.motionPack, resolved.clipName);
				if (motionClipMap) {
					activeEntry = motionClipMap.entry;
					isCross = this.motionPack.variantId !== this.instance.variantId;
					let hipsScale = 1;
					if (isCross && slot.rig.rootMode === "ground-scaled") {
						const srcHips = getPackLookup(this.motionPack).estimatedHipsHeight;
						if (srcHips > 0.05) {
							hipsScale = Math.max(
								0.65,
								Math.min(1.45, this.actorEstimatedHipsHeight / srcHips),
							);
						}
					}

					const motionMappings = this.getCachedMapping(this.motionPack, slot, true);
					for (let i = 0; i < motionMappings.length; i++) {
						const m = motionMappings[i];
						const ch = motionClipMap.byBoneIdx.get(m.sourceIdx);
						if (ch?.quat && !ch.quat[0]) {
							const region = resolveMixerRegion(m.targetPath);
							if ((slot.rig.regions[region] ?? "motionB") === "motionB") {
								this.animatedBonesOut.add(m.targetPath);
							}
						}
					}
					this.applyChannelsFromClip(
						motionClipMap,
						resolved.localTime,
						motionMappings,
						slot,
						"motionB",
						isCross,
						hipsScale,
					);
				}
			} else if (this.glbMixer && resolved) {
				const clip = this.instance.glbAnimations.find((c) => c.name === resolved!.clipName);
				if (clip) {
					if (this.glbActiveClipName !== clip.name) {
						this.glbMixer.stopAllAction();
						this.glbActiveAction = this.glbMixer.clipAction(clip);
						this.glbActiveAction.play();
						this.glbActiveClipName = clip.name;
					}
					this.glbMixer.setTime(resolved.localTime);
				}
			}
		}

		// Secondary Actor A regions (7-region body mixer + live NKAS facial expressions during custom dances)
		if (this.instance.pack) {
			let needsActorA = false;
			const regs = slot.rig.regions;
			for (const k in regs) {
				if (regs[k as keyof typeof regs] === "actorA") {
					needsActorA = true;
					break;
				}
			}

			if (needsActorA || (playedCustomDance && regs.face !== "rest")) {
				const actorClips = Object.keys(this.instance.pack.hdr.clips);
				const secName = actorClips.includes(slot.rig.secondaryClip)
					? slot.rig.secondaryClip
					: pickDefaultIdleClip(this.instance.variantId, actorClips);
				if (secName) {
					const secClipMap = getClipChannelMap(this.instance.pack, secName);
					if (secClipMap) {
						const secDur = Math.max(secClipMap.entry.duration, 1 / 30);
						const secLocalTime = globalTime % secDur;
						const actorMappings = this.getCachedMapping(this.instance.pack, slot, false);
						if (needsActorA) {
							this.applyChannelsFromClip(
								secClipMap,
								secLocalTime,
								actorMappings,
								slot,
								"actorA",
								false,
								1,
							);
						}
						if (playedCustomDance && regs.face === "motionB") {
							// Keep NIKKE blinking & facial expressions alive during custom dances
							const faceOnlyMappings = actorMappings.filter(
								(m) => resolveMixerRegion(m.targetPath) === "face",
							);
							if (faceOnlyMappings.length > 0) {
								this.applyChannelsFromClip(
									secClipMap,
									secLocalTime,
									faceOnlyMappings,
									slot,
									"motionB",
									false,
									1,
								);
							}
						}
					}
				}
			}
		}

		// Facing alignment (+Math.PI so chibis face standard Three.js +Z forward)
		// Custom dances are retargeted in pure canonical +Z space, so ignore rifle-stance frontYaw
		const baseYawDeg = playedCustomDance
			? 0
			: slot.rig.alignFront === "clip" && activeEntry?.frontYaw != null
				? activeEntry.frontYaw
				: (this.motionPack?.hdr.frontYaw ?? this.instance.frontYaw ?? 0);
		const effectiveYawDeg = slot.rig.mirror ? -baseYawDeg : baseYawDeg;
		this.instance.scene.rotation.set(0, effectiveYawDeg * DEG2RAD + Math.PI, 0);

		// Root offset inside the slot container
		this.instance.scene.position.set(
			slot.rig.offset[0],
			slot.rig.offset[1],
			slot.rig.offset[2],
		);

		// Symmetrical arm spread abduction
		if (Math.abs(slot.rig.armSpread) > 0.01) {
			this.applyArmSpread(slot.rig.armSpread);
		}

		// Automatic torso/chest clearance for cross-character & custom dance arm animations
		// (skip when only the companion rig is dancing while the NIKKE plays her own native idle)
		const bodyIsCrossDancing =
			isCross &&
			!(
				playedCustomDance &&
				this.companionRigs.length > 0 &&
				(slot.rig.danceRigTarget ?? "body") === "companion"
			);
		if (bodyIsCrossDancing) {
			this.applyCrossArmClearance(slot, dtSec);
		} else {
			this.resetClearanceHistory();
		}

		// Per-bone Euler rotation overrides
		this.applyBoneOverrides(slot);

		// Stow idle-hidden embedded prop bones (e.g. Cinderella's Commander plushie) during dances/cross-motion
		this.applyStowedPropOverrides(slot, isCross || playedCustomDance);

		// Head look-at (camera or another squad member) before spring physics so hair responds naturally
		if (evalOpts?.lookAtWorld && slot.rig.lookAt !== "off") {
			this.applyHeadLookAt(
				evalOpts.lookAtWorld,
				Math.max(0, Math.min(1, (slot.rig.lookAtStrength ?? 85) / 100)),
			);
		}

		// Optional 2-bone analytical foot grounding on 3D stages
		if (evalOpts?.footIk && evalOpts.groundAt) {
			groundSlotFeet(this.instance, evalOpts.groundAt, 0.85);
		}

		// Per-clip & slot mesh visibility
		this.applyVisibility(slot, resolved?.clipName ?? null, playedCustomDance, isCross);

		this.instance.scene.updateWorldMatrix(true, true);
		return resolved;
	}

	dispose(): void {
		if (this.glbMixer) {
			this.glbMixer.stopAllAction();
			this.glbMixer.uncacheRoot(this.instance.scene);
			this.glbMixer = null;
		}
		this.glbActiveAction = null;
		this.glbActiveClipName = null;
		this.motionMapping.length = 0;
		this.actorMapping.length = 0;
	}
}
