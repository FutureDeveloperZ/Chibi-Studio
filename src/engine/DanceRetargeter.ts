import { getBoneRigPrefix, isCompanionBone, listCompanionRigs } from "./primaryRig";
import * as THREE from "three";
import { BVHLoader } from "three/examples/jsm/loaders/BVHLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
	getUserDanceRecord,
	saveUserDance,
	sha12Hex,
} from "../services/customAssetStore";
import type { ParsedChibiInstance } from "../types/sdp";
import type { CustomDanceEntry, DanceFormat, DanceRigTarget, Slot } from "../types/studio";
import { computeBindWorldFrames } from "./BodyColliders";
import { getBuiltInDanceSource, isBuiltInDanceId } from "./BuiltInDances";
import { canonicalBoneKey, mirrorBonePath, resolveMixerRegion } from "./canonicalBones";

const TARGET_FPS = 30;
const MAX_DANCE_BYTES = 150 * 1024 * 1024;
const MAX_DANCE_SEC = 240;

export const CANON_ROLES = [
	"hips",
	"spine",
	"spine1",
	"neck",
	"head",
	"lClavicle",
	"lUpperArm",
	"lForearm",
	"lHand",
	"rClavicle",
	"rUpperArm",
	"rForearm",
	"rHand",
	"lThigh",
	"lCalf",
	"lFoot",
	"lToe",
	"rThigh",
	"rCalf",
	"rFoot",
	"rToe",
] as const;

export type CanonRole = (typeof CANON_ROLES)[number];

export const ROLE_TO_BIPED_CANON: Record<CanonRole, string> = {
	hips: "bip001 pelvis",
	spine: "bip001 spine",
	spine1: "bip001 spine1",
	neck: "bip001 neck",
	head: "bip001 head",
	lClavicle: "bip001 l clavicle",
	lUpperArm: "bip001 l upperarm",
	lForearm: "bip001 l forearm",
	lHand: "bip001 l hand",
	rClavicle: "bip001 r clavicle",
	rUpperArm: "bip001 r upperarm",
	rForearm: "bip001 r forearm",
	rHand: "bip001 r hand",
	lThigh: "bip001 l thigh",
	lCalf: "bip001 l calf",
	lFoot: "bip001 l foot",
	lToe: "bip001 l toe0",
	rThigh: "bip001 r thigh",
	rCalf: "bip001 r calf",
	rFoot: "bip001 r foot",
	rToe: "bip001 r toe0",
};

const ROLE_PARENT: Record<CanonRole, CanonRole | null> = {
	hips: null,
	spine: "hips",
	spine1: "spine",
	neck: "spine1",
	head: "neck",
	lClavicle: "spine1",
	lUpperArm: "lClavicle",
	lForearm: "lUpperArm",
	lHand: "lForearm",
	rClavicle: "spine1",
	rUpperArm: "rClavicle",
	rForearm: "rUpperArm",
	rHand: "rForearm",
	lThigh: "hips",
	lCalf: "lThigh",
	lFoot: "lCalf",
	lToe: "lFoot",
	rThigh: "hips",
	rCalf: "rThigh",
	rFoot: "rCalf",
	rToe: "rFoot",
};

const ROLE_CHILD_FOR_ALIGN: Partial<Record<CanonRole, CanonRole>> = {
	lUpperArm: "lForearm",
	lForearm: "lHand",
	rUpperArm: "rForearm",
	rForearm: "rHand",
	lThigh: "lCalf",
	lCalf: "lFoot",
	lFoot: "lToe",
	rThigh: "rCalf",
	rCalf: "rFoot",
	rFoot: "rToe",
};

export interface ParsedDanceSource {
	id: string;
	name: string;
	format: DanceFormat;
	bpm: number;
	duration: number;
	fps: number;
	frames: number;
	boneCount: number;
	roles: Map<CanonRole, number>;
	restWorldP: THREE.Vector3[];
	restWorldQ: THREE.Quaternion[];
	/** Packed `[frame * boneCount * 3 + bone * 3]` */
	worldPositions: Float32Array;
	/** Packed `[frame * boneCount * 4 + bone * 4]` */
	worldQuats: Float32Array;
}

export interface RetargetedDanceTrack {
	targetPath: string;
	isHips: boolean;
	/** Packed `[frame * 4]` local quaternion in target chibi bone space */
	quats: Float32Array;
	/** Optional `[frame * 3]` local position (hips only) */
	positions?: Float32Array;
}

export interface RetargetedDanceClip {
	danceId: string;
	variantId: string;
	name: string;
	bpm: number;
	fps: number;
	frames: number;
	duration: number;
	tracks: RetargetedDanceTrack[];
}

export function buildCanonicalRestSkeleton(): {
	parents: number[];
	localP: THREE.Vector3[];
	localQ: THREE.Quaternion[];
	worldP: THREE.Vector3[];
	worldQ: THREE.Quaternion[];
} {
	// Standing humanoid rest skeleton in canonical space (+X left, +Y up, +Z forward)
	// with a gentle A-pose (~32° arm drop) matching NIKKE chibis cleanly.
	const worldPMap: Record<CanonRole, [number, number, number]> = {
		hips: [0, 0.92, 0],
		spine: [0, 1.04, 0],
		spine1: [0, 1.22, 0],
		neck: [0, 1.40, 0],
		head: [0, 1.50, 0],
		lClavicle: [0.06, 1.36, 0],
		lUpperArm: [0.18, 1.34, 0],
		lForearm: [0.40, 1.20, -0.02],
		lHand: [0.60, 1.07, 0.0],
		rClavicle: [-0.06, 1.36, 0],
		rUpperArm: [-0.18, 1.34, 0],
		rForearm: [-0.40, 1.20, -0.02],
		rHand: [-0.60, 1.07, 0.0],
		lThigh: [0.11, 0.90, 0],
		lCalf: [0.11, 0.48, 0.01],
		lFoot: [0.11, 0.08, -0.02],
		lToe: [0.11, 0.02, 0.10],
		rThigh: [-0.11, 0.90, 0],
		rCalf: [-0.11, 0.48, 0.01],
		rFoot: [-0.11, 0.08, -0.02],
		rToe: [-0.11, 0.02, 0.10],
	};

	const idxOf = new Map<CanonRole, number>();
	CANON_ROLES.forEach((r, i) => idxOf.set(r, i));

	const parents: number[] = [];
	const worldP: THREE.Vector3[] = [];
	const worldQ: THREE.Quaternion[] = [];
	const localP: THREE.Vector3[] = [];
	const localQ: THREE.Quaternion[] = [];

	for (let i = 0; i < CANON_ROLES.length; i++) {
		const r = CANON_ROLES[i];
		const parentRole = ROLE_PARENT[r];
		const pIdx = parentRole ? (idxOf.get(parentRole) ?? -1) : -1;
		parents.push(pIdx);
		const wp = new THREE.Vector3(...worldPMap[r]);
		worldP.push(wp);
		worldQ.push(new THREE.Quaternion());
		localQ.push(new THREE.Quaternion());
		localP.push(pIdx >= 0 ? wp.clone().sub(worldP[pIdx]) : wp.clone());
	}

	return { parents, localP, localQ, worldP, worldQ };
}

// ── Naming-Agnostic Humanoid Bone Classifier ──────────────────────────────────

const EXCLUDE_BONE_RE =
	/(?:twist|roll|nub|helper|dummy|attach|ik|fk|jiggle|skirt|hair|tail|bust|breast|boob|weapon|prop|eye|brow|mouth|jaw|lip|tongue|cheek|ear|wing|cape|coat|jacket|ribbon|collar|cloth|socket|effect|camera|light)/i;

function normalizeImportBoneName(raw: string): string {
	return raw
		.trim()
		.replace(/^.*[:|]/, "") // strip namespaces like "mixamorig:"
		.replace(/^(?:mixamorig\d*|bip0*[12]|valvebiped|def|bn|jnt|cc_base|mmd|j_bip_c|j_bip|bone)[_\-\s.]*/i, "")
		.replace(/([a-z])([A-Z])/g, "$1_$2")
		.replace(/[\s.\-]+/g, "_")
		.toLowerCase();
}

function detectSide(raw: string, norm: string): "l" | "r" | null {
	if (/[_\-. ](?:l|left)(?:[_\-. \d]|$)/i.test(raw) || /^(?:l|left)[_\-. ]/i.test(norm)) return "l";
	if (/[_\-. ](?:r|right)(?:[_\-. \d]|$)/i.test(raw) || /^(?:r|right)[_\-. ]/i.test(norm)) return "r";
	if (/^l(?:thigh|upleg|femur|calf|shin|leg|foot|toe|shoulder|clavicle|upperarm|arm|forearm|hand)/i.test(norm)) {
		return "l";
	}
	if (/^r(?:thigh|upleg|femur|calf|shin|leg|foot|toe|shoulder|clavicle|upperarm|arm|forearm|hand)/i.test(norm)) {
		return "r";
	}
	if (/左/.test(raw)) return "l";
	if (/右/.test(raw)) return "r";
	return null;
}

function classifyImportedBone(raw: string): CanonRole | null {
	const trimmed = raw.trim();
	if (!trimmed) return null;

	// Japanese MMD standard bone names
	if (trimmed === "センター" || trimmed === "下半身" || trimmed === "腰") return "hips";
	if (trimmed === "上半身") return "spine";
	if (trimmed === "上半身2") return "spine1";
	if (trimmed === "首") return "neck";
	if (trimmed === "頭") return "head";
	if (trimmed === "左肩") return "lClavicle";
	if (trimmed === "左腕") return "lUpperArm";
	if (trimmed === "左ひじ") return "lForearm";
	if (trimmed === "左手首") return "lHand";
	if (trimmed === "右肩") return "rClavicle";
	if (trimmed === "右腕") return "rUpperArm";
	if (trimmed === "右ひじ") return "rForearm";
	if (trimmed === "右手首") return "rHand";
	if (trimmed === "左足") return "lThigh";
	if (trimmed === "左ひざ") return "lCalf";
	if (trimmed === "左足首") return "lFoot";
	if (trimmed === "左つま先") return "lToe";
	if (trimmed === "右足") return "rThigh";
	if (trimmed === "右ひざ") return "rCalf";
	if (trimmed === "右足首") return "rFoot";
	if (trimmed === "右つま先") return "rToe";

	if (EXCLUDE_BONE_RE.test(trimmed)) return null;

	const norm = normalizeImportBoneName(trimmed);
	const side = detectSide(trimmed, norm);

	if (/(?:^|_)(?:hips?|pelvis|root_hip)(?:_|$|\d)/.test(norm)) return "hips";
	if (/(?:^|_)(?:chest|upper_?chest|spine_?[123]|torso)(?:_|$)/.test(norm)) return "spine1";
	if (/(?:^|_)(?:spine_?0?|waist|abdomen)(?:_|$)/.test(norm)) return "spine";
	if (/(?:^|_)neck(?:_|$|\d)/.test(norm)) return "neck";
	if (/(?:^|_)head(?:_|$|\d)/.test(norm)) return "head";

	if (side) {
		const pre = side === "l" ? "l" : "r";
		if (/(?:clavicle|collar|shoulder)/.test(norm) && !/upper|arm/.test(norm)) {
			return `${pre}Clavicle` as CanonRole;
		}
		if (/(?:upper_?arm|up_?arm|humerus|shoulder_?arm|(?:^|_)arm(?:_|\d|$))/.test(norm)) {
			return `${pre}UpperArm` as CanonRole;
		}
		if (/(?:fore_?arm|lower_?arm|elbow|radius)/.test(norm)) {
			return `${pre}Forearm` as CanonRole;
		}
		if (/(?:^|_)(?:hand|wrist)(?:_|$|\d)/.test(norm)) {
			return `${pre}Hand` as CanonRole;
		}
		if (/(?:thigh|up_?leg|upper_?leg|femur)/.test(norm)) {
			return `${pre}Thigh` as CanonRole;
		}
		if (/(?:calf|shin|low_?leg|lower_?leg|knee|^leg$|_leg$)/.test(norm)) {
			return `${pre}Calf` as CanonRole;
		}
		if (/(?:foot|ankle)/.test(norm)) {
			return `${pre}Foot` as CanonRole;
		}
		if (/(?:toe|ball)/.test(norm)) {
			return `${pre}Toe` as CanonRole;
		}
	}

	return null;
}

// ── MMD VMD Binary Parser (Vocaloid Motion Data 0002) ─────────────────────────

interface VmdBoneKey {
	frame: number;
	pos: [number, number, number];
	quat: [number, number, number, number];
	interp: Uint8Array; // 64 bytes (4 cubic Bézier curves)
}

export function evalVmdBezier(x1b: number, y1b: number, x2b: number, y2b: number, t: number): number {
	const x1 = x1b / 127;
	const y1 = y1b / 127;
	const x2 = x2b / 127;
	const y2 = y2b / 127;
	let lo = 0;
	let hi = 1;
	for (let i = 0; i < 12; i++) {
		const u = (lo + hi) * 0.5;
		const inv = 1 - u;
		const x = 3 * inv * inv * u * x1 + 3 * inv * u * u * x2 + u * u * u;
		if (x < t) lo = u;
		else hi = u;
	}
	const u = (lo + hi) * 0.5;
	const inv = 1 - u;
	return 3 * inv * inv * u * y1 + 3 * inv * u * u * y2 + u * u * u;
}

const MMD_TDA_JOINTS: {
	name: string;
	parent: string | null;
	role?: CanonRole;
	pos: [number, number, number];
}[] = [
	{ name: "全ての親", parent: null, pos: [0, 0, 0] },
	{ name: "センター", parent: "全ての親", pos: [0, 0.80, 0] },
	{ name: "グルーブ", parent: "センター", pos: [0, 0.82, 0] },
	{ name: "腰", parent: "グルーブ", pos: [0, 0.88, 0] },
	{ name: "下半身", parent: "腰", role: "hips", pos: [0, 0.88, 0] },
	{ name: "上半身", parent: "腰", role: "spine", pos: [0, 0.96, 0] },
	{ name: "上半身2", parent: "上半身", role: "spine1", pos: [0, 1.12, 0] },
	{ name: "首", parent: "上半身2", role: "neck", pos: [0, 1.29, 0] },
	{ name: "頭", parent: "首", role: "head", pos: [0, 1.37, 0] },
	{ name: "左肩", parent: "上半身2", role: "lClavicle", pos: [0.05, 1.25, 0] },
	{ name: "左腕", parent: "左肩", role: "lUpperArm", pos: [0.14, 1.24, 0] },
	{ name: "左ひじ", parent: "左腕", role: "lForearm", pos: [0.34, 1.10, -0.02] },
	{ name: "左手首", parent: "左ひじ", role: "lHand", pos: [0.52, 0.97, 0] },
	{ name: "右肩", parent: "上半身2", role: "rClavicle", pos: [-0.05, 1.25, 0] },
	{ name: "右腕", parent: "右肩", role: "rUpperArm", pos: [-0.14, 1.24, 0] },
	{ name: "右ひじ", parent: "右腕", role: "rForearm", pos: [-0.34, 1.10, -0.02] },
	{ name: "右手首", parent: "右ひじ", role: "rHand", pos: [-0.52, 0.97, 0] },
	{ name: "左足", parent: "下半身", role: "lThigh", pos: [0.09, 0.84, 0] },
	{ name: "左ひざ", parent: "左足", role: "lCalf", pos: [0.09, 0.46, 0.01] },
	{ name: "左足首", parent: "左ひざ", role: "lFoot", pos: [0.09, 0.08, -0.02] },
	{ name: "左つま先", parent: "左足首", role: "lToe", pos: [0.09, 0.02, 0.09] },
	{ name: "右足", parent: "下半身", role: "rThigh", pos: [-0.09, 0.84, 0] },
	{ name: "右ひざ", parent: "右足", role: "rCalf", pos: [-0.09, 0.46, 0.01] },
	{ name: "右足首", parent: "右ひざ", role: "rFoot", pos: [-0.09, 0.08, -0.02] },
	{ name: "右つま先", parent: "右足首", role: "rToe", pos: [-0.09, 0.02, 0.09] },
	{ name: "左足ＩＫ", parent: "全ての親", pos: [0.09, 0.08, -0.02] },
	{ name: "右足ＩＫ", parent: "全ての親", pos: [-0.09, 0.08, -0.02] },
];

function solveAnalyticLegIk(
	pHip: THREE.Vector3,
	pKnee: THREE.Vector3,
	pAnkle: THREE.Vector3,
	qHip: THREE.Quaternion,
	qKnee: THREE.Quaternion,
	target: THREE.Vector3,
	poleForward: THREE.Vector3,
): void {
	const len1 = pHip.distanceTo(pKnee);
	const len2 = pKnee.distanceTo(pAnkle);
	if (len1 < 1e-5 || len2 < 1e-5) return;

	const toTarget = target.clone().sub(pHip);
	const maxLen = (len1 + len2) * 0.999;
	const minLen = Math.abs(len1 - len2) + 0.005;
	const dist = Math.max(minLen, Math.min(maxLen, toTarget.length()));
	const dir = toTarget.lengthSq() > 1e-10 ? toTarget.normalize() : new THREE.Vector3(0, -1, 0);

	// Bend plane perpendicular to dir, pointing along knee poleForward
	const bendNormal = poleForward.clone().addScaledVector(dir, -poleForward.dot(dir));
	if (bendNormal.lengthSq() < 1e-8) bendNormal.set(0, 0, 1);
	bendNormal.normalize();

	const cosA = Math.max(-1, Math.min(1, (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist)));
	const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
	const newKnee = pHip
		.clone()
		.addScaledVector(dir, len1 * cosA)
		.addScaledVector(bendNormal, len1 * sinA);

	const oldThighDir = pKnee.clone().sub(pHip).normalize();
	const newThighDir = newKnee.clone().sub(pHip).normalize();
	const dHip = new THREE.Quaternion().setFromUnitVectors(oldThighDir, newThighDir);
	qHip.premultiply(dHip).normalize();

	const oldCalfDir = pAnkle.clone().sub(pKnee).applyQuaternion(dHip).normalize();
	const newCalfDir = target.clone().sub(newKnee);
	if (newCalfDir.lengthSq() > 1e-10) {
		newCalfDir.normalize();
		const dKnee = new THREE.Quaternion().setFromUnitVectors(oldCalfDir, newCalfDir);
		qKnee.copy(dKnee).multiply(dHip).multiply(qKnee).normalize();
	} else {
		qKnee.premultiply(dHip).normalize();
	}

	pKnee.copy(newKnee);
	pAnkle.copy(newKnee).addScaledVector(
		target.clone().sub(newKnee).normalize(),
		len2,
	);
}

function parseVmdSource(id: string, name: string, buf: ArrayBuffer): ParsedDanceSource {
	const dv = new DataView(buf);
	const bytes = new Uint8Array(buf);
	const ascii = new TextDecoder("ascii").decode(bytes.subarray(0, 30));
	if (!ascii.startsWith("Vocaloid Motion Data")) {
		throw new Error("Invalid VMD header");
	}

	let sjis: TextDecoder;
	try {
		sjis = new TextDecoder("shift-jis");
	} catch {
		sjis = new TextDecoder("utf-8");
	}

	let off = 50; // 30 magic + 20 model name
	const keyCount = dv.getUint32(off, true);
	off += 4;

	const tracks = new Map<string, VmdBoneKey[]>();
	let maxFrame = 0;

	for (let i = 0; i < keyCount && off + 111 <= buf.byteLength; i++) {
		let end = off;
		while (end < off + 15 && bytes[end] !== 0) end++;
		const boneName = sjis.decode(bytes.subarray(off, end));
		off += 15;

		const frame = dv.getUint32(off, true);
		off += 4;
		if (frame > maxFrame) maxFrame = frame;

		// MMD LH (-Z forward, 1 unit ~ 0.08m) -> Three.js RH (+Z forward, metres)
		const MMD_SCALE = 0.08;
		const px = dv.getFloat32(off, true) * MMD_SCALE;
		const py = dv.getFloat32(off + 4, true) * MMD_SCALE;
		const pz = -dv.getFloat32(off + 8, true) * MMD_SCALE;
		off += 12;

		const qx = -dv.getFloat32(off, true);
		const qy = -dv.getFloat32(off + 4, true);
		const qz = dv.getFloat32(off + 8, true);
		const qw = dv.getFloat32(off + 12, true);
		off += 16;

		const interp = bytes.slice(off, off + 64);
		off += 64;

		let list = tracks.get(boneName);
		if (!list) {
			list = [];
			tracks.set(boneName, list);
		}
		list.push({
			frame,
			pos: [px, py, pz],
			quat: [qx, qy, qz, qw],
			interp,
		});
	}

	for (const list of tracks.values()) {
		list.sort((a, b) => a.frame - b.frame);
	}

	const frames = Math.max(2, Math.min(MAX_DANCE_SEC * TARGET_FPS, maxFrame + 1));
	const duration = Math.max(1 / TARGET_FPS, (frames - 1) / TARGET_FPS);

	const boneCount = MMD_TDA_JOINTS.length;
	const nameToIdx = new Map<string, number>();
	const roles = new Map<CanonRole, number>();
	const parents: number[] = [];
	const restWorldP: THREE.Vector3[] = [];
	const restWorldQ: THREE.Quaternion[] = [];
	const restLocalP: THREE.Vector3[] = [];

	MMD_TDA_JOINTS.forEach((j, idx) => {
		nameToIdx.set(j.name, idx);
		if (j.role) roles.set(j.role, idx);
		restWorldP.push(new THREE.Vector3(...j.pos));
		restWorldQ.push(new THREE.Quaternion());
	});

	MMD_TDA_JOINTS.forEach((j, idx) => {
		const pIdx = j.parent ? (nameToIdx.get(j.parent) ?? -1) : -1;
		parents.push(pIdx);
		restLocalP.push(
			pIdx >= 0 ? restWorldP[idx].clone().sub(restWorldP[pIdx]) : restWorldP[idx].clone(),
		);
	});

	const sampleVmdBone = (
		list: VmdBoneKey[] | undefined,
		frame: number,
		posOut: THREE.Vector3,
		quatOut: THREE.Quaternion,
	): void => {
		posOut.set(0, 0, 0);
		quatOut.identity();
		if (!list || list.length === 0) return;
		if (frame <= list[0].frame) {
			posOut.fromArray(list[0].pos);
			quatOut.fromArray(list[0].quat).normalize();
			return;
		}
		const last = list[list.length - 1];
		if (frame >= last.frame) {
			posOut.fromArray(last.pos);
			quatOut.fromArray(last.quat).normalize();
			return;
		}
		let lo = 0;
		let hi = list.length - 1;
		while (lo + 1 < hi) {
			const mid = (lo + hi) >> 1;
			if (list[mid].frame <= frame) lo = mid;
			else hi = mid;
		}
		const a = list[lo];
		const b = list[hi];
		const t = (frame - a.frame) / Math.max(1, b.frame - a.frame);
		const ip = b.interp;
		const tx = evalVmdBezier(ip[0], ip[4], ip[8], ip[12], t);
		const ty = evalVmdBezier(ip[1], ip[5], ip[9], ip[13], t);
		const tz = evalVmdBezier(ip[2], ip[6], ip[10], ip[14], t);
		const tr = evalVmdBezier(ip[3], ip[7], ip[11], ip[15], t);

		posOut.set(
			a.pos[0] + (b.pos[0] - a.pos[0]) * tx,
			a.pos[1] + (b.pos[1] - a.pos[1]) * ty,
			a.pos[2] + (b.pos[2] - a.pos[2]) * tz,
		);
		const qa = new THREE.Quaternion().fromArray(a.quat).normalize();
		const qb = new THREE.Quaternion().fromArray(b.quat).normalize();
		quatOut.slerpQuaternions(qa, qb, tr).normalize();
	};

	const hasLIk = (tracks.get("左足ＩＫ")?.length ?? 0) > 0;
	const hasRIk = (tracks.get("右足ＩＫ")?.length ?? 0) > 0;
	const worldPositions = new Float32Array(frames * boneCount * 3);
	const worldQuats = new Float32Array(frames * boneCount * 4);

	const wPos = restWorldP.map((v) => v.clone());
	const wQuat = restWorldQ.map((q) => q.clone());
	const dPos = new THREE.Vector3();
	const dQuat = new THREE.Quaternion();
	const tmpV = new THREE.Vector3();
	const poleFwd = new THREE.Vector3();

	const iHips = nameToIdx.get("下半身")!;
	const iLThigh = nameToIdx.get("左足")!;
	const iLCalf = nameToIdx.get("左ひざ")!;
	const iLFoot = nameToIdx.get("左足首")!;
	const iLToe = nameToIdx.get("左つま先")!;
	const iLIk = nameToIdx.get("左足ＩＫ")!;
	const iRThigh = nameToIdx.get("右足")!;
	const iRCalf = nameToIdx.get("右ひざ")!;
	const iRFoot = nameToIdx.get("右足首")!;
	const iRToe = nameToIdx.get("右つま先")!;
	const iRIk = nameToIdx.get("右足ＩＫ")!;

	for (let f = 0; f < frames; f++) {
		for (let i = 0; i < boneCount; i++) {
			sampleVmdBone(tracks.get(MMD_TDA_JOINTS[i].name), f, dPos, dQuat);
			const pIdx = parents[i];
			if (pIdx < 0) {
				wPos[i].copy(restLocalP[i]).add(dPos);
				wQuat[i].copy(dQuat);
			} else {
				tmpV.copy(restLocalP[i]).add(dPos).applyQuaternion(wQuat[pIdx]).add(wPos[pIdx]);
				wPos[i].copy(tmpV);
				wQuat[i].copy(wQuat[pIdx]).multiply(dQuat).normalize();
			}
		}

		// Apply 2-bone analytic leg IK when MMD IK targets are present
		poleFwd.set(0, 0, 1).applyQuaternion(wQuat[iHips]).normalize();
		if (hasLIk) {
			solveAnalyticLegIk(wPos[iLThigh], wPos[iLCalf], wPos[iLFoot], wQuat[iLThigh], wQuat[iLCalf], wPos[iLIk], poleFwd);
			wQuat[iLFoot].copy(wQuat[iLIk]);
			wPos[iLToe].copy(restLocalP[iLToe]).applyQuaternion(wQuat[iLFoot]).add(wPos[iLFoot]);
			wQuat[iLToe].copy(wQuat[iLFoot]);
		}
		if (hasRIk) {
			solveAnalyticLegIk(wPos[iRThigh], wPos[iRCalf], wPos[iRFoot], wQuat[iRThigh], wQuat[iRCalf], wPos[iRIk], poleFwd);
			wQuat[iRFoot].copy(wQuat[iRIk]);
			wPos[iRToe].copy(restLocalP[iRToe]).applyQuaternion(wQuat[iRFoot]).add(wPos[iRFoot]);
			wQuat[iRToe].copy(wQuat[iRFoot]);
		}

		for (let i = 0; i < boneCount; i++) {
			const pOff = (f * boneCount + i) * 3;
			worldPositions[pOff] = wPos[i].x;
			worldPositions[pOff + 1] = wPos[i].y;
			worldPositions[pOff + 2] = wPos[i].z;

			const qOff = (f * boneCount + i) * 4;
			worldQuats[qOff] = wQuat[i].x;
			worldQuats[qOff + 1] = wQuat[i].y;
			worldQuats[qOff + 2] = wQuat[i].z;
			worldQuats[qOff + 3] = wQuat[i].w;
		}
	}

	const bpm = estimateBpmFromHipY(worldPositions, boneCount, roles.get("hips") ?? iHips, frames, TARGET_FPS);
	return {
		id,
		name,
		format: "vmd",
		bpm,
		duration,
		fps: TARGET_FPS,
		frames,
		boneCount,
		roles,
		restWorldP,
		restWorldQ,
		worldPositions,
		worldQuats,
	};
}

// ── BVH / FBX / GLB Animation Parser ──────────────────────────────────────────

async function parseThreeAnimSource(
	id: string,
	name: string,
	format: "bvh" | "fbx" | "glb",
	buf: ArrayBuffer,
): Promise<ParsedDanceSource> {
	let root: THREE.Object3D;
	let clip: THREE.AnimationClip | null = null;

	if (format === "bvh") {
		const text = new TextDecoder("utf-8").decode(buf);
		const loader = new BVHLoader();
		const res = loader.parse(text);
		const group = new THREE.Group();
		group.add(res.skeleton.bones[0]);
		root = group;
		clip = res.clip;
	} else if (format === "fbx") {
		const loader = new FBXLoader();
		const fbx = loader.parse(buf, "");
		root = fbx;
		const anims = fbx.animations ?? [];
		clip = anims.sort((a, b) => b.duration - a.duration)[0] ?? null;
	} else {
		const loader = new GLTFLoader();
		const gltf = await new Promise<{ scene: THREE.Group; animations: THREE.AnimationClip[] }>(
			(resolve, reject) => loader.parse(buf, "", resolve, reject),
		);
		root = gltf.scene;
		clip = [...(gltf.animations ?? [])].sort((a, b) => b.duration - a.duration)[0] ?? null;
	}

	if (!clip || clip.tracks.length === 0) {
		throw new Error(`No animation tracks found in ${name}`);
	}

	const duration = Math.max(1 / TARGET_FPS, Math.min(MAX_DANCE_SEC, clip.duration || 2));
	const frames = Math.max(2, Math.round(duration * TARGET_FPS) + 1);

	// Collect bones (or fallback to all named Object3D nodes)
	const bones: THREE.Object3D[] = [];
	root.traverse((obj) => {
		if ((obj as THREE.Bone).isBone) bones.push(obj);
	});
	if (bones.length < 5) {
		bones.length = 0;
		root.traverse((obj) => {
			if (obj !== root && obj.name) bones.push(obj);
		});
	}

	const roles = new Map<CanonRole, number>();
	for (let i = 0; i < bones.length; i++) {
		const role = classifyImportedBone(bones[i].name);
		if (role && !roles.has(role)) {
			roles.set(role, i);
		}
	}

	// Structural fallback: find hips as lowest common ancestor of L & R thighs
	if (!roles.has("hips") && roles.has("lThigh") && roles.has("rThigh")) {
		const lNode = bones[roles.get("lThigh")!];
		const rNode = bones[roles.get("rThigh")!];
		const ancestors = new Set<THREE.Object3D>();
		for (let cur = lNode.parent; cur; cur = cur.parent) ancestors.add(cur);
		for (let cur = rNode.parent; cur; cur = cur.parent) {
			if (ancestors.has(cur)) {
				const idx = bones.indexOf(cur);
				if (idx >= 0) roles.set("hips", idx);
				break;
			}
		}
	}

	if (!roles.has("hips") && bones.length > 0) {
		roles.set("hips", 0);
	}

	root.updateWorldMatrix(true, true);
	const invRoot = root.matrixWorld.clone().invert();
	const matTmp = new THREE.Matrix4();
	const restWorldP: THREE.Vector3[] = [];
	const restWorldQ: THREE.Quaternion[] = [];
	const tmpS = new THREE.Vector3();

	for (let i = 0; i < bones.length; i++) {
		const p = new THREE.Vector3();
		const q = new THREE.Quaternion();
		matTmp.multiplyMatrices(invRoot, bones[i].matrixWorld);
		matTmp.decompose(p, q, tmpS);
		q.normalize();
		restWorldP.push(p);
		restWorldQ.push(q);
	}

	const mixer = new THREE.AnimationMixer(root);
	const action = mixer.clipAction(clip);
	action.clampWhenFinished = true;
	action.play();

	const boneCount = bones.length;
	const worldPositions = new Float32Array(frames * boneCount * 3);
	const worldQuats = new Float32Array(frames * boneCount * 4);
	const pTmp = new THREE.Vector3();
	const qTmp = new THREE.Quaternion();

	for (let f = 0; f < frames; f++) {
		const t = Math.min(f / TARGET_FPS, Math.max(0, duration - 1e-4));
		mixer.setTime(t);
		root.updateWorldMatrix(true, true);
		invRoot.copy(root.matrixWorld).invert();

		for (let i = 0; i < boneCount; i++) {
			matTmp.multiplyMatrices(invRoot, bones[i].matrixWorld);
			matTmp.decompose(pTmp, qTmp, tmpS);
			qTmp.normalize();

			const pOff = (f * boneCount + i) * 3;
			worldPositions[pOff] = pTmp.x;
			worldPositions[pOff + 1] = pTmp.y;
			worldPositions[pOff + 2] = pTmp.z;

			const qOff = (f * boneCount + i) * 4;
			worldQuats[qOff] = qTmp.x;
			worldQuats[qOff + 1] = qTmp.y;
			worldQuats[qOff + 2] = qTmp.z;
			worldQuats[qOff + 3] = qTmp.w;
		}
	}

	mixer.stopAllAction();
	mixer.uncacheRoot(root);

	const hipsIdx = roles.get("hips") ?? 0;
	const bpm = estimateBpmFromHipY(worldPositions, boneCount, hipsIdx, frames, TARGET_FPS);

	return {
		id,
		name,
		format,
		bpm,
		duration,
		fps: TARGET_FPS,
		frames,
		boneCount,
		roles,
		restWorldP,
		restWorldQ,
		worldPositions,
		worldQuats,
	};
}

function estimateBpmFromHipY(
	worldPositions: Float32Array,
	boneCount: number,
	hipsIdx: number,
	frames: number,
	fps: number,
): number {
	if (frames < fps * 2) return 124;
	const ys = new Float32Array(frames);
	let mean = 0;
	for (let f = 0; f < frames; f++) {
		const y = worldPositions[(f * boneCount + hipsIdx) * 3 + 1];
		ys[f] = y;
		mean += y;
	}
	mean /= frames;
	let energy = 0;
	for (let f = 0; f < frames; f++) {
		ys[f] -= mean;
		energy += ys[f] * ys[f];
	}
	if (energy < 1e-6) return 124;

	const minLag = Math.max(8, Math.floor((60 * fps) / 180));
	const maxLag = Math.min(Math.floor(frames / 2), Math.ceil((60 * fps) / 76));
	let bestLag = Math.round((60 * fps) / 124);
	let bestVal = -Infinity;

	for (let lag = minLag; lag <= maxLag; lag++) {
		let sum = 0;
		const lim = frames - lag;
		for (let i = 0; i < lim; i++) sum += ys[i] * ys[i + lag];
		const score = sum / Math.max(1, lim);
		if (score > bestVal) {
			bestVal = score;
			bestLag = lag;
		}
	}

	return Math.max(76, Math.min(180, Math.round((60 * fps) / bestLag)));
}

// ── Canonical 2-Axis Frame Retargeting onto NIKKE Bip001 ──────────────────────

export function buildCanonicalBasis(
	hipsPos: THREE.Vector3,
	headPos: THREE.Vector3,
	lThighPos: THREE.Vector3,
	rThighPos: THREE.Vector3,
	preferWorldUp = false,
): THREE.Quaternion {
	const up = headPos.clone().sub(hipsPos);
	if (up.lengthSq() < 1e-8) up.set(0, 1, 0);
	up.normalize();
	// Quadruped companions (e.g. Leona's lion or lizards) have spine/head mostly horizontal in rest pose.
	// Keep their canonical basis upright in world space so dances play upright on their legs.
	if (preferWorldUp && up.y < 0.65) {
		up.set(0, 1, 0);
	}

	const left = lThighPos.clone().sub(rThighPos);
	left.addScaledVector(up, -left.dot(up));
	if (left.lengthSq() < 1e-8) left.set(1, 0, 0);
	left.normalize();

	// Right-handed canonical basis: X = left, Y = up, Z = left × up = forward
	const fwd = new THREE.Vector3().crossVectors(left, up).normalize();
	// Re-orthogonalize left = up × fwd
	left.crossVectors(up, fwd).normalize();

	const m = new THREE.Matrix4().makeBasis(left, up, fwd);
	// Inverse maps rig world vectors into canonical (+X left, +Y up, +Z forward)
	return new THREE.Quaternion().setFromRotationMatrix(m).invert().normalize();
}

function buildOrthonormalFrame(along: THREE.Vector3, refHint: THREE.Vector3): THREE.Quaternion {
	const x = along.clone();
	if (x.lengthSq() < 1e-8) x.set(1, 0, 0);
	x.normalize();

	const y = refHint.clone().addScaledVector(x, -refHint.dot(x));
	if (y.lengthSq() < 1e-6) {
		y.set(Math.abs(x.y) < 0.9 ? 0 : 1, Math.abs(x.y) < 0.9 ? 1 : 0, 0);
		y.addScaledVector(x, -y.dot(x));
	}
	y.normalize();
	const z = new THREE.Vector3().crossVectors(x, y).normalize();
	const m = new THREE.Matrix4().makeBasis(x, y, z);
	return new THREE.Quaternion().setFromRotationMatrix(m).normalize();
}

const sourceCache = new Map<string, ParsedDanceSource>();
const retargetCache = new WeakMap<ParsedChibiInstance, Map<string, RetargetedDanceClip>>();

export interface ImportDanceOptions {
	/** Override the generated `dance:user:<hash>` id (used by the community library for stable ids). */
	id?: string;
	/** Pretty display name shown in browsers instead of the file name. */
	displayName?: string;
	/** Extra searchable tags. */
	tags?: string[];
	/** Normalized 0..1 energy hint. */
	energy?: number;
}

export async function importDanceFile(
	file: File,
	opts?: ImportDanceOptions,
): Promise<{
	meta: CustomDanceEntry;
	source: ParsedDanceSource;
}> {
	if (file.size > MAX_DANCE_BYTES) {
		throw new Error("Dance file exceeds 150 MB browser limit.");
	}
	const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
	let format: DanceFormat;
	if (ext === "vmd") format = "vmd";
	else if (ext === "bvh") format = "bvh";
	else if (ext === "fbx") format = "fbx";
	else if (ext === "glb" || ext === "gltf") format = "glb";
	else {
		throw new Error(`Unsupported dance format ".${ext}". Use .vmd, .fbx, .bvh, .glb, or .gltf.`);
	}

	const buf = await file.arrayBuffer();
	const hash = opts?.id ? "" : await sha12Hex(buf);
	const id = opts?.id ?? `dance:user:${hash}`;
	const cleanName =
		opts?.displayName?.trim() ||
		file.name.replace(/\.(vmd|bvh|fbx|glb|gltf)$/i, "").trim() ||
		"Custom Dance";

	const source =
		format === "vmd"
			? parseVmdSource(id, cleanName, buf)
			: await parseThreeAnimSource(id, cleanName, format, buf);

	const meta: CustomDanceEntry = {
		id,
		name: cleanName,
		category: "imported",
		format,
		bpm: source.bpm,
		duration: source.duration,
		tags: opts?.tags?.length ? [format.toUpperCase(), ...opts.tags] : [format.toUpperCase(), "imported"],
		energy: opts?.energy ?? 0.75,
		bytes: buf.byteLength,
		createdAt: Date.now(),
	};

	await saveUserDance({ meta, buffer: buf, fileName: file.name });
	sourceCache.set(id, source);
	return { meta, source };
}

export async function loadDanceSource(danceId: string): Promise<ParsedDanceSource | null> {
	if (isBuiltInDanceId(danceId)) {
		return getBuiltInDanceSource(danceId);
	}
	const cached = sourceCache.get(danceId);
	if (cached) return cached;

	const rec = await getUserDanceRecord(danceId);
	if (!rec) return null;

	const fmt = rec.meta.format;
	const source =
		fmt === "vmd"
			? parseVmdSource(rec.meta.id, rec.meta.name, rec.buffer)
			: fmt === "bvh" || fmt === "fbx" || fmt === "glb"
				? await parseThreeAnimSource(rec.meta.id, rec.meta.name, fmt, rec.buffer)
				: null;

	if (source) sourceCache.set(danceId, source);
	return source;
}

function retargetDanceToBoneSubset(
	source: ParsedDanceSource,
	instance: ParsedChibiInstance,
	bindFrames: Map<THREE.Object3D, { pos: THREE.Vector3; quat: THREE.Quaternion; matrix: THREE.Matrix4 }>,
	rigBonePaths: string[],
	isCompanion: boolean,
): RetargetedDanceTrack[] {
	const canonToPath = new Map<string, string>();
	for (const p of rigBonePaths) {
		const c = canonicalBoneKey(p);
		if (c && !canonToPath.has(c)) canonToPath.set(c, p);
	}

	const dstNodeOf = (role: CanonRole): { path: string; node: THREE.Object3D } | null => {
		const path = canonToPath.get(ROLE_TO_BIPED_CANON[role]);
		if (!path) return null;
		const node = instance.boneMap[path];
		return node ? { path, node } : null;
	};

	const dstHips = dstNodeOf("hips");
	if (!dstHips) return [];
	const dstHead = dstNodeOf("head") ?? dstNodeOf("neck") ?? dstNodeOf("spine1");
	const dstLThigh = dstNodeOf("lThigh");
	const dstRThigh = dstNodeOf("rThigh");
	const dstLFoot = dstNodeOf("lFoot") ?? dstNodeOf("lCalf");
	const dstRFoot = dstNodeOf("rFoot") ?? dstNodeOf("rCalf");

	const getDstBindP = (entry: { node: THREE.Object3D } | null, fallback: THREE.Vector3) =>
		(entry ? bindFrames.get(entry.node)?.pos : undefined) ?? fallback;

	const cDst = buildCanonicalBasis(
		getDstBindP(dstHips, new THREE.Vector3(0, 0.76, 0)),
		getDstBindP(dstHead, new THREE.Vector3(0, 1.35, 0)),
		getDstBindP(dstLThigh, new THREE.Vector3(-0.13, 0.73, 0)),
		getDstBindP(dstRThigh, new THREE.Vector3(0.13, 0.73, 0)),
		isCompanion,
	);
	const cDstInv = cDst.clone().invert();

	const srcIdx = (role: CanonRole): number | undefined => source.roles.get(role);
	const getSrcRestP = (role: CanonRole, fallback: THREE.Vector3): THREE.Vector3 => {
		const idx = srcIdx(role);
		return idx !== undefined ? source.restWorldP[idx] : fallback;
	};

	const cSrc = buildCanonicalBasis(
		getSrcRestP("hips", new THREE.Vector3(0, 0.9, 0)),
		getSrcRestP("head", new THREE.Vector3(0, 1.5, 0)),
		getSrcRestP("lThigh", new THREE.Vector3(0.1, 0.9, 0)),
		getSrcRestP("rThigh", new THREE.Vector3(-0.1, 0.9, 0)),
	);

	// Measure leg heights in canonical Y for hip translation scaling
	const srcHipY = getSrcRestP("hips", new THREE.Vector3(0, 0.9, 0)).clone().applyQuaternion(cSrc).y;
	const srcFootY =
		0.5 *
		(getSrcRestP("lFoot", new THREE.Vector3(0.1, 0.08, 0)).clone().applyQuaternion(cSrc).y +
			getSrcRestP("rFoot", new THREE.Vector3(-0.1, 0.08, 0)).clone().applyQuaternion(cSrc).y);
	const srcLeg = Math.max(0.15, srcHipY - srcFootY);

	const dstHipBindW = getDstBindP(dstHips, new THREE.Vector3(0, 0.76, 0));
	const dstHipY = dstHipBindW.clone().applyQuaternion(cDst).y;
	const dstFootY =
		0.5 *
		(getDstBindP(dstLFoot, new THREE.Vector3(-0.12, 0.06, 0)).clone().applyQuaternion(cDst).y +
			getDstBindP(dstRFoot, new THREE.Vector3(0.12, 0.06, 0)).clone().applyQuaternion(cDst).y);
	const dstLeg = Math.max(isCompanion ? 0.04 : 0.15, dstHipY - dstFootY);
	const legScale = Math.max(isCompanion ? 0.08 : 0.25, Math.min(2.5, dstLeg / srcLeg));

	// Compute 2-axis rest alignment quaternions in canonical space per role
	const alignCanon = new Map<CanonRole, THREE.Quaternion>();
	const limbRefHint = (role: CanonRole): THREE.Vector3 => {
		if (role.includes("Thigh") || role.includes("Calf") || role.includes("Foot")) {
			return new THREE.Vector3(1, 0, 0); // knee/ankle hinge axis in canonical space
		}
		return new THREE.Vector3(0, 0, -1); // arm bend normal hint
	};

	for (const role of CANON_ROLES) {
		const childRole = ROLE_CHILD_FOR_ALIGN[role];
		const si = srcIdx(role);
		const sci = childRole ? srcIdx(childRole) : undefined;
		const dst = dstNodeOf(role);
		const dstChild = childRole ? dstNodeOf(childRole) : null;

		if (si !== undefined && sci !== undefined && dst && dstChild) {
			const srcDir = source.restWorldP[sci]
				.clone()
				.sub(source.restWorldP[si])
				.applyQuaternion(cSrc);
			const dstP = bindFrames.get(dst.node)!.pos;
			const dstCP = bindFrames.get(dstChild.node)!.pos;
			const dstDir = dstCP.clone().sub(dstP).applyQuaternion(cDst);

			if (srcDir.lengthSq() > 1e-6 && dstDir.lengthSq() > 1e-6) {
				const hint = limbRefHint(role);
				const fSrc = buildOrthonormalFrame(srcDir, hint);
				const fDst = buildOrthonormalFrame(dstDir, hint);
				// Align target's rest limb orientation onto source's rest limb orientation before applying delta
				alignCanon.set(role, fSrc.multiply(fDst.invert()).normalize());
				continue;
			}
		}
		alignCanon.set(role, new THREE.Quaternion());
	}

	// Precompute source mean X/Z drift in canonical space to keep dances centered on stage
	const srcHipsIdx = srcIdx("hips") ?? 0;
	const srcHipsRest = source.restWorldP[srcHipsIdx];
	let meanDx = 0;
	let meanDz = 0;
	const tmpV = new THREE.Vector3();
	for (let f = 0; f < source.frames; f++) {
		const off = (f * source.boneCount + srcHipsIdx) * 3;
		tmpV
			.set(
				source.worldPositions[off] - srcHipsRest.x,
				source.worldPositions[off + 1] - srcHipsRest.y,
				source.worldPositions[off + 2] - srcHipsRest.z,
			)
			.applyQuaternion(cSrc);
		meanDx += tmpV.x;
		meanDz += tmpV.z;
	}
	meanDx /= Math.max(1, source.frames);
	meanDz /= Math.max(1, source.frames);

	// Build parent-ordered role list that exist on target rig
	interface MappedTarget {
		role: CanonRole;
		path: string;
		node: THREE.Object3D;
		srcBoneIdx: number;
		parentMappedIdx: number;
		dstRestWorldQ: THREE.Quaternion;
		dstRestParentWorldQ: THREE.Quaternion;
		srcRestCanonQInv: THREE.Quaternion;
		alignQ: THREE.Quaternion;
		quats: Float32Array;
		positions?: Float32Array;
	}

	const mapped: MappedTarget[] = [];
	const roleToMappedIdx = new Map<CanonRole, number>();

	for (const role of CANON_ROLES) {
		const dst = dstNodeOf(role);
		const si = srcIdx(role);
		if (!dst || si === undefined) continue;
		const bind = bindFrames.get(dst.node);
		if (!bind) continue;
		const parentBind = dst.node.parent ? bindFrames.get(dst.node.parent) : undefined;
		// Climb ROLE_PARENT so companions missing intermediate joints (e.g. Penguin UpperArm -> Hand) stay chained
		let pRole = ROLE_PARENT[role];
		while (pRole && !roleToMappedIdx.has(pRole)) {
			pRole = ROLE_PARENT[pRole];
		}
		const parentMappedIdx = pRole ? (roleToMappedIdx.get(pRole) ?? -1) : -1;

		const srcRestCanonQ = cSrc.clone().multiply(source.restWorldQ[si]).normalize();
		roleToMappedIdx.set(role, mapped.length);
		mapped.push({
			role,
			path: dst.path,
			node: dst.node,
			srcBoneIdx: si,
			parentMappedIdx,
			dstRestWorldQ: bind.quat.clone(),
			dstRestParentWorldQ: parentBind ? parentBind.quat.clone() : new THREE.Quaternion(),
			srcRestCanonQInv: srcRestCanonQ.invert(),
			alignQ: alignCanon.get(role) ?? new THREE.Quaternion(),
			quats: new Float32Array(source.frames * 4),
			positions: role === "hips" ? new Float32Array(source.frames * 3) : undefined,
		});
	}

	const hipsParentInvMat = new THREE.Matrix4();
	if (dstHips.node.parent) {
		const pb = bindFrames.get(dstHips.node.parent);
		if (pb) hipsParentInvMat.copy(pb.matrix).invert();
	}

	const qSrcAnim = new THREE.Quaternion();
	const qDeltaCanon = new THREE.Quaternion();
	const qDstWorld: THREE.Quaternion[] = mapped.map(() => new THREE.Quaternion());
	const qLocal = new THREE.Quaternion();
	const qParentInv = new THREE.Quaternion();
	const qDstRestCanon = new THREE.Quaternion();
	const vHipCanon = new THREE.Vector3();
	const vHipWorld = new THREE.Vector3();
	const vHipLocal = new THREE.Vector3();

	// Keep hands from clipping inward into chibi's oversized head by softly clamping arm abduction
	const iLUpper = roleToMappedIdx.get("lUpperArm") ?? -1;
	const iRUpper = roleToMappedIdx.get("rUpperArm") ?? -1;
	const qOutwardL = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), 0.14);
	const qOutwardR = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.14);

	for (let f = 0; f < source.frames; f++) {
		for (let mIdx = 0; mIdx < mapped.length; mIdx++) {
			const m = mapped[mIdx];
			const qOff = (f * source.boneCount + m.srcBoneIdx) * 4;
			qSrcAnim.set(
				source.worldQuats[qOff],
				source.worldQuats[qOff + 1],
				source.worldQuats[qOff + 2],
				source.worldQuats[qOff + 3],
			);

			// Canonical world-space delta: (C_src * Q_src) * (C_src * Q_src_rest)^-1
			qDeltaCanon.copy(cSrc).multiply(qSrcAnim).multiply(m.srcRestCanonQInv).normalize();

			// Chibi big-head & wide-torso clearance for tall imported motions (VMD/FBX/BVH)
			if (source.format !== "builtin" && !isCompanion) {
				if (mIdx === iLUpper) qDeltaCanon.premultiply(qOutwardL);
				else if (mIdx === iRUpper) qDeltaCanon.premultiply(qOutwardR);
			}

			// Map delta back into target world space
			qDstRestCanon.copy(cDst).multiply(m.dstRestWorldQ).normalize();
			qDstWorld[mIdx]
				.copy(cDstInv)
				.multiply(qDeltaCanon)
				.multiply(m.alignQ)
				.multiply(qDstRestCanon)
				.normalize();

			// Convert to bone-local quaternion relative to animated parent world rotation
			if (m.parentMappedIdx >= 0) {
				qParentInv.copy(qDstWorld[m.parentMappedIdx]).invert();
			} else {
				qParentInv.copy(m.dstRestParentWorldQ).invert();
			}
			qLocal.copy(qParentInv).multiply(qDstWorld[mIdx]).normalize();

			// Hemisphere continuity across consecutive frames
			const outOff = f * 4;
			if (f > 0) {
				const prevOff = (f - 1) * 4;
				const dot =
					qLocal.x * m.quats[prevOff] +
					qLocal.y * m.quats[prevOff + 1] +
					qLocal.z * m.quats[prevOff + 2] +
					qLocal.w * m.quats[prevOff + 3];
				if (dot < 0) {
					qLocal.x = -qLocal.x;
					qLocal.y = -qLocal.y;
					qLocal.z = -qLocal.z;
					qLocal.w = -qLocal.w;
				}
			}
			m.quats[outOff] = qLocal.x;
			m.quats[outOff + 1] = qLocal.y;
			m.quats[outOff + 2] = qLocal.z;
			m.quats[outOff + 3] = qLocal.w;

			// Scaled hips root translation with floor-sink guard
			if (m.positions) {
				const pOff = (f * source.boneCount + m.srcBoneIdx) * 3;
				vHipCanon
					.set(
						source.worldPositions[pOff] - srcHipsRest.x,
						source.worldPositions[pOff + 1] - srcHipsRest.y,
						source.worldPositions[pOff + 2] - srcHipsRest.z,
					)
					.applyQuaternion(cSrc);

				const horizDamp = source.format === "builtin" ? 1.0 : 0.78;
				vHipCanon.x = (vHipCanon.x - meanDx) * legScale * horizDamp;
				vHipCanon.y = Math.max(-dstLeg * 0.42, vHipCanon.y * legScale);
				vHipCanon.z = (vHipCanon.z - meanDz) * legScale * horizDamp;

				vHipWorld.copy(vHipCanon).applyQuaternion(cDstInv).add(dstHipBindW);
				vHipLocal.copy(vHipWorld).applyMatrix4(hipsParentInvMat);

				const outPOff = f * 3;
				m.positions[outPOff] = vHipLocal.x;
				m.positions[outPOff + 1] = vHipLocal.y;
				m.positions[outPOff + 2] = vHipLocal.z;
			}
		}
	}

	return mapped.map((m) => ({
		targetPath: m.path,
		isHips: m.role === "hips",
		quats: m.quats,
		positions: m.positions,
	}));
}

/**
 * Retargets any `ParsedDanceSource` (built-in or VMD/FBX/BVH/GLB) onto a NIKKE `Bip001`
 * chibi — or onto embedded companion rigs (e.g. Marciana's Penguin, Leona's Lion) —
 * using canonical 2-axis world-space delta retargeting, leg-ratio pelvis scaling,
 * floor-contact clamping, and chibi big-head wrist clearance.
 */
export function retargetDanceToInstance(
	source: ParsedDanceSource,
	instance: ParsedChibiInstance,
	target: DanceRigTarget = "body",
): RetargetedDanceClip {
	let forInst = retargetCache.get(instance);
	if (!forInst) {
		forInst = new Map();
		retargetCache.set(instance, forInst);
	}
	const cacheKey = `${source.id}|${target}`;
	const hit = forInst.get(cacheKey);
	if (hit) return hit;

	const bindFrames = computeBindWorldFrames(instance);
	const bodyPaths = instance.bonePaths.filter((p) => !isCompanionBone(p, instance.pack?.hdr.hips));
	const companionRigs = listCompanionRigs(instance);
	const effectiveTarget: DanceRigTarget =
		companionRigs.length > 0 ? target : "body";

	const tracks: RetargetedDanceTrack[] = [];
	if (effectiveTarget === "body" || effectiveTarget === "both") {
		tracks.push(...retargetDanceToBoneSubset(source, instance, bindFrames, bodyPaths, false));
	}
	if (effectiveTarget === "companion" || effectiveTarget === "both") {
		for (const comp of companionRigs) {
			const compPaths = instance.bonePaths.filter(
				(p) => getBoneRigPrefix(p)?.toLowerCase() === comp.prefix.toLowerCase(),
			);
			tracks.push(...retargetDanceToBoneSubset(source, instance, bindFrames, compPaths, true));
		}
	}

	const clip: RetargetedDanceClip = {
		danceId: source.id,
		variantId: instance.variantId,
		name: source.name,
		bpm: source.bpm,
		fps: source.fps,
		frames: source.frames,
		duration: source.duration,
		tracks,
	};

	forInst.set(cacheKey, clip);
	return clip;
}

const _q0 = new THREE.Quaternion();
const _q1 = new THREE.Quaternion();
const _qOut = new THREE.Quaternion();

/**
 * Statelessly samples a retargeted dance clip at `localTime` directly onto `instance`
 * bones, respecting the 7-region body mixer, sagittal mirroring, and muted bone overrides.
 */
export function evaluateRetargetedDance(
	clip: RetargetedDanceClip,
	localTime: number,
	instance: ParsedChibiInstance,
	slot: Slot,
	animatedOut: Set<string>,
): void {
	const maxFrame = Math.max(0, clip.frames - 1);
	const wrapped = clip.duration > 1e-4 ? ((localTime % clip.duration) + clip.duration) % clip.duration : 0;
	const f = Math.min(wrapped * clip.fps, maxFrame);
	const f0 = Math.floor(f);
	const f1 = Math.min(f0 + 1, maxFrame);
	const w = f - f0;

	const mirror = slot.rig.mirror;
	const regions = slot.rig.regions;
	const overrides = slot.rig.overrides;
	const boneSet = new Set(instance.bonePaths);

	for (let i = 0; i < clip.tracks.length; i++) {
		const track = clip.tracks[i];
		const destPath = mirror
			? (mirrorBonePath(track.targetPath, boneSet) ?? track.targetPath)
			: track.targetPath;

		if (overrides[destPath]?.muted) continue;

		const region = resolveMixerRegion(destPath);
		if ((regions[region] ?? "motionB") !== "motionB") continue;

		const node = instance.boneMap[destPath];
		if (!node) continue;

		const a4 = f0 * 4;
		const b4 = f1 * 4;
		_q0.set(track.quats[a4], track.quats[a4 + 1], track.quats[a4 + 2], track.quats[a4 + 3]).normalize();
		_q1.set(track.quats[b4], track.quats[b4 + 1], track.quats[b4 + 2], track.quats[b4 + 3]).normalize();
		_qOut.copy(_q0).slerp(_q1, w);

		if (mirror) {
			_qOut.set(_qOut.x, -_qOut.y, -_qOut.z, _qOut.w);
		}
		node.quaternion.copy(_qOut);
		animatedOut.add(destPath);

		if (track.positions) {
			const a3 = f0 * 3;
			const b3 = f1 * 3;
			let px = track.positions[a3] + (track.positions[b3] - track.positions[a3]) * w;
			const py = track.positions[a3 + 1] + (track.positions[b3 + 1] - track.positions[a3 + 1]) * w;
			const pz = track.positions[a3 + 2] + (track.positions[b3 + 2] - track.positions[a3 + 2]) * w;
			if (mirror) px = -px;
			node.position.set(px, py, pz);
		}
	}
}
