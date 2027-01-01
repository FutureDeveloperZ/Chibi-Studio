import type * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";
import type { BodyRegion } from "../types/studio";

const CORE_BIPED_LEAF_RE =
	/^bip0*(?:1|2)(?:[\s_-]+(?:pelvis|spine\d*|neck|head(?:nub)?|footsteps|prop\d+|[lr][\s_-]+(?:clavicle|upperarm|forearm|hand|thigh|calf|foot|toe\d*(?:nub)?|finger\d*(?:nub)?)))?$/i;

const FACE_LEAF_RE =
	/(?:^|[/_-\s])(eye[lr]?|eyebrow|brow|cheek[lr]?|lip|mouth|jaw|tongue|blink|pupil|iris|lash|eyelid|face(?:_|$))/i;

const WEAPON_TOKEN_RE =
	/(?:^|[/_-\s])(prop\d+|weapon|wp(?:_|\d)|rifle|gun|sword|blade|shield|muzzle|mag(?:azine)?|barrel|trigger|scope|stock|grenade|launcher|cannon|katana|shotgun|sniper|smg|ar_|mg_|rl_|sg_|sr_)/i;

const SOCKET_OR_NUB_RE = /(?:^|[/_-\s])(socket_|.*nub$|dummy|effector|ik_|pivot|locator)/i;

const CHEST_TOKEN_RE = /(?:^|[/_-\s])(chest|bust|breast|boob|oppai|mune)(?:[/_-\s\d]|$)/i;

const RIGID_GARMENT_DETAIL_RE =
	/(?:^|[/_-\s])(name|nametag|badge|pin|brooch|button|buckle|glasses|glass|hat|cap|helmet|beret|crown|halo|p_acc|d_acc|b_acc|acc\d*|root_acc)(?:[/_-\s\d]|$)/i;

const SECONDARY_TOKEN_RE =
	/(?:^|[/_-\s])(hair|bang|pony|twin|braid|ahoge|curl|lock|strand|skirt|frill|lace|dress|cloth|clothes|hem|coat|cape|cloak|mantle|jacket|ribbon|bow|tie|necktie|scarf|muffler|belt|sash|apron|sleeve|cuff|wing|feather|tail|ear|cat_?ear|bunny|veil|pendant|charm|tassel|chain|strap|cord|chest|bust|breast|boob|oppai|mune|acc\d*|root_acc|root_wing|physics|spring|jiggle|dangle)/i;

const NUMBERED_SECONDARY_LEAF_RE = /^bone_?\d{2,3}(?:_[lr])?$/i;

/**
 * Strip leading non-biped root prefixes (e.g. `root/`, `Dummy001_acc_root/`)
 * up to the first `Bip001` or `Bip002` segment, if present.
 */
function stripToBipedPrefix(path: string): string {
	const segments = path.split("/").filter(Boolean);
	const bipIdx = segments.findIndex((seg) => /^bip0*(?:1|2)(?:[\s_-]|$)/i.test(seg));
	if (bipIdx > 0) {
		return segments.slice(bipIdx).join("/");
	}
	return segments.join("/");
}

function getLeaf(path: string): string {
	const idx = path.lastIndexOf("/");
	return idx >= 0 ? path.slice(idx + 1) : path;
}

function normalizeBipedTokens(segment: string): string {
	return segment
		.trim()
		.replace(/\bbip0*2\b/gi, "bip001")
		.replace(/^bip0*2(?=[\s_-])/i, "bip001")
		.replace(/^bip0*1(?=[\s_-]|$)/i, "bip001")
		.replace(/[_\-\s]+/g, " ")
		.toLowerCase()
		.trim();
}

/**
 * Canonicalizes NIKKE 3ds Max `Bip001` / `Bip002` bone paths so any NKAS chibi
 * can cleanly retarget motions onto any other NKAS chibi, regardless of
 * `Bip002` naming or extra leading root prefixes (`root/`, `Dummy001_acc_root/`).
 */
export function canonicalBoneKey(path: string): string {
	const trimmed = path.trim();
	if (!trimmed) return "";

	const leaf = getLeaf(trimmed);
	const normLeaf = normalizeBipedTokens(leaf);

	// Core 3ds Max Biped bones canonicalize directly by normalized leaf name
	// so minor spine/root hierarchy differences still retarget 1-to-1.
	if (CORE_BIPED_LEAF_RE.test(normLeaf)) {
		return normLeaf;
	}

	// Common face & socket bones also match best across characters by canonical leaf
	if (FACE_LEAF_RE.test(leaf) || /^socket_/i.test(leaf)) {
		return leaf
			.toLowerCase()
			.replace(/[\s-]+/g, "_")
			.replace(/^bip0*2/, "bip001");
	}

	// Non-biped bones: strip leading root/dummy prefix, normalize Bip002 -> Bip001,
	// lowercase and normalize separators across the path.
	const stripped = stripToBipedPrefix(trimmed);
	return stripped
		.split("/")
		.map((seg) => normalizeBipedTokens(seg))
		.join("/");
}

const canonicalNodes = new WeakMap<ParsedChibiInstance, Map<string, THREE.Object3D>>();

/**
 * Finds the first bone of `instance` with the given canonical key (e.g. `"bip001 head"`).
 * Keys are resolved once per loaded instance, so this is cheap enough to call every frame,
 * and a replaced model never sees the old one's bones.
 */
export function findCanonicalBone(
	instance: ParsedChibiInstance,
	key: string,
): THREE.Object3D | undefined {
	let nodes = canonicalNodes.get(instance);
	if (!nodes) {
		nodes = new Map();
		for (const path of instance.bonePaths) {
			const canon = canonicalBoneKey(path);
			const node = instance.boneMap[path];
			if (canon && node && !nodes.has(canon)) nodes.set(canon, node);
		}
		canonicalNodes.set(instance, nodes);
	}
	return nodes.get(key);
}

/**
 * Detects whether a bone path is a core 3ds Max Biped skeleton bone
 * (`Bip001`, `Pelvis`, `Spine`, `Neck`, `Head`, limbs, hands, fingers, feet, toes, `Prop1/2`).
 */
export function isCoreBipedBone(path: string): boolean {
	const leaf = getLeaf(path.trim());
	if (!leaf) return false;
	return CORE_BIPED_LEAF_RE.test(normalizeBipedTokens(leaf));
}

/**
 * Detects whether a bone path belongs to the face / eyes / mouth / brow rig.
 */
export function isFaceBone(path: string): boolean {
	const leaf = getLeaf(path.trim());
	if (!leaf) return false;
	return FACE_LEAF_RE.test(leaf);
}

/**
 * Detects whether a bone path is a chest / bust deformation bone.
 */
export function isChestBone(path: string): boolean {
	const leaf = getLeaf(path.trim());
	if (!leaf) return false;
	return CHEST_TOKEN_RE.test(leaf);
}

/**
 * Detects whether a bone path refers to a hips/pelvis root-motion bone.
 */
export function isHipsBone(path: string, hipsPath?: string | null): boolean {
	if (hipsPath && path === hipsPath) return true;
	const key = canonicalBoneKey(path);
	return key === "bip001 pelvis" || key === "pelvis" || key === "hips";
}

/**
 * Detects whether a bone path belongs to a weapon hierarchy.
 */
export function isWeaponBone(path: string): boolean {
	const segments = path.split("/");
	for (const seg of segments) {
		const norm = normalizeBipedTokens(seg);
		if (norm === "bip001 prop1" || norm === "bip001 prop2") return true;
		if (WEAPON_TOKEN_RE.test(seg)) return true;
	}
	return false;
}

/**
 * Detects dynamic hair, skirt, ribbon, cape, wing, tail, coat, chest, and
 * accessory bones suitable for secondary spring simulation, while excluding
 * core biped bones, eyes/face, sockets, nubs, and weapon bones.
 */
export function isSecondarySpringBone(path: string): boolean {
	const trimmed = path.trim();
	if (!trimmed) return false;

	const leaf = getLeaf(trimmed);
	const normLeaf = normalizeBipedTokens(leaf);

	// Never simulate core biped bones
	if (CORE_BIPED_LEAF_RE.test(normLeaf)) return false;

	// Never simulate sockets, nubs, IK helpers, or root dummies
	if (SOCKET_OR_NUB_RE.test(leaf)) return false;
	if (/^(?:root|bip0*(?:1|2)|dummy\d*|c\d+_\d+.*)$/i.test(leaf)) return false;

	// Never simulate face / eye / mouth bones
	if (FACE_LEAF_RE.test(leaf)) return false;

	// Never simulate weapon bones or anything inside Prop1 / weapon hierarchy
	if (isWeaponBone(trimmed)) return false;

	// Never simulate chest/bust bones or rigid badges/stowed props/hats as dangling cloth
	if (CHEST_TOKEN_RE.test(leaf)) return false;
	if (RIGID_GARMENT_DETAIL_RE.test(leaf)) return false;

	// Never simulate bones inside stowed prop/accessory subtrees (e.g. P_acc_01/D_acc_01/B_acc_03)
	const segments = trimmed.split("/");
	for (let i = 0; i < segments.length - 1; i++) {
		if (RIGID_GARMENT_DETAIL_RE.test(segments[i])) return false;
	}

	// Explicit secondary keyword match on leaf or parent chain (excluding chest parents)
	if (SECONDARY_TOKEN_RE.test(leaf)) return true;

	for (let i = 0; i < segments.length - 1; i++) {
		if (CHEST_TOKEN_RE.test(segments[i])) continue;
		if (SECONDARY_TOKEN_RE.test(segments[i])) return true;
	}

	// Many NIKKE chibis name hair/skirt/cloth chains generically (`Bone006`..`Bone099`)
	// underneath Head, Pelvis, Spine, or Spine1.
	if (NUMBERED_SECONDARY_LEAF_RE.test(leaf)) {
		const lowerPath = trimmed.toLowerCase();
		if (
			lowerPath.includes("head") ||
			lowerPath.includes("pelvis") ||
			lowerPath.includes("spine") ||
			lowerPath.includes("clavicle")
		) {
			return true;
		}
	}

	return false;
}

/**
 * Classifies every bone into one of the 7 core body regions or `"secondary"`.
 */
export function classifyBodyRegion(path: string): BodyRegion | "secondary" {
	const trimmed = path.trim();
	if (!trimmed) return "torso";

	const leaf = getLeaf(trimmed);
	const normLeaf = normalizeBipedTokens(leaf);

	// 1. Face bones (eyes, cheeks, brows, mouth/lips)
	if (FACE_LEAF_RE.test(leaf)) return "face";

	// 2. Weapon mount and weapon sub-bones
	if (isWeaponBone(trimmed)) return "weapon";

	// 3. Dynamic secondary bones (hair, skirt, wings, ribbons, chest, accessories)
	if (isSecondarySpringBone(trimmed) || CHEST_TOKEN_RE.test(leaf) || RIGID_GARMENT_DETAIL_RE.test(leaf)) {
		return "secondary";
	}

	// 4. Core head / neck
	if (
		normLeaf === "bip001 head" ||
		normLeaf === "bip001 headnub" ||
		normLeaf === "bip001 neck" ||
		/^socket_position_top$/i.test(leaf)
	) {
		return "head";
	}

	// 5. Left / Right Arms (including fingers & hand attachments)
	if (/^bip001 l (?:clavicle|upperarm|forearm|hand|finger)/i.test(normLeaf)) {
		return "leftArm";
	}
	if (/^bip001 r (?:clavicle|upperarm|forearm|hand|finger)/i.test(normLeaf)) {
		return "rightArm";
	}

	// 6. Legs & footsteps
	if (
		/^bip001 [lr] (?:thigh|calf|foot|toe)/i.test(normLeaf) ||
		normLeaf === "bip001 footsteps"
	) {
		return "legs";
	}

	// 7. Core torso / pelvis / root
	if (
		normLeaf === "bip001" ||
		normLeaf === "bip001 pelvis" ||
		/^bip001 spine\d*$/i.test(normLeaf) ||
		/^socket_position_(?:center|bottom)/i.test(leaf)
	) {
		return "torso";
	}

	// Fallback: inspect ancestors from deepest to shallowest
	const segments = trimmed.split("/");
	for (let i = segments.length - 2; i >= 0; i--) {
		const anc = normalizeBipedTokens(segments[i]);
		if (anc === "bip001 prop1" || anc === "bip001 prop2") return "weapon";
		if (/^bip001 l (?:clavicle|upperarm|forearm|hand)/i.test(anc)) return "leftArm";
		if (/^bip001 r (?:clavicle|upperarm|forearm|hand)/i.test(anc)) return "rightArm";
		if (/^bip001 [lr] (?:thigh|calf|foot|toe)/i.test(anc)) return "legs";
		if (anc === "bip001 head" || anc === "bip001 neck") return "head";
		if (anc === "bip001 pelvis" || /^bip001 spine\d*$/i.test(anc)) return "torso";
	}

	return "torso";
}

function computeMixerRegion(path: string): BodyRegion {
	const direct = classifyBodyRegion(path);
	if (direct !== "secondary") return direct;

	const segments = path.split("/");
	for (let i = segments.length - 2; i >= 0; i--) {
		const anc = normalizeBipedTokens(segments[i]);
		if (anc === "bip001 prop1" || anc === "bip001 prop2") return "weapon";
		if (/^bip001 l (?:clavicle|upperarm|forearm|hand)/i.test(anc)) return "leftArm";
		if (/^bip001 r (?:clavicle|upperarm|forearm|hand)/i.test(anc)) return "rightArm";
		if (/^bip001 [lr] (?:thigh|calf|foot|toe)/i.test(anc)) return "legs";
		if (anc === "bip001 head" || anc === "bip001 neck") return "head";
		if (anc === "bip001 pelvis" || /^bip001 spine\d*$/i.test(anc)) return "torso";
	}
	return "torso";
}

const regionCache = new Map<string, BodyRegion>();

/**
 * Maps any bone — including `"secondary"` bones — to the controlling
 * 7-Region Body Mixer bucket (`head | face | leftArm | rightArm | torso | legs | weapon`).
 * Cached by path, since the mixer asks for every bone on every frame.
 */
export function resolveMixerRegion(path: string): BodyRegion {
	let region = regionCache.get(path);
	if (region === undefined) {
		region = computeMixerRegion(path);
		regionCache.set(path, region);
	}
	return region;
}

function swapSegmentLR(segment: string): string {
	// 1. Standard 3ds Max Biped: "Bip001 L UpperArm" <-> "Bip001 R UpperArm"
	if (/^(bip0*(?:1|2)[\s_-]+)([lr])([\s_-]+.*)$/i.test(segment)) {
		return segment.replace(
			/^(bip0*(?:1|2)[\s_-]+)([lr])([\s_-]+.*)$/i,
			(_, pre: string, side: string, rest: string) =>
				`${pre}${side === "L" ? "R" : side === "R" ? "L" : side === "l" ? "r" : "l"}${rest}`,
		);
	}

	// 2. Named face/body pairs: eyeL <-> eyeR, cheekL <-> cheekR, browL <-> browR, earL <-> earR
	if (/(eye|cheek|brow|ear|wing|hair|skirt|ribbon|sleeve|hand|foot|leg|arm|shoulder|chest|bust|tail)([LR])(?=_|\d|$)/i.test(segment)) {
		return segment.replace(
			/(eye|cheek|brow|ear|wing|hair|skirt|ribbon|sleeve|hand|foot|leg|arm|shoulder|chest|bust|tail)([LR])(?=_|\d|$)/gi,
			(_, stem: string, side: string) =>
				`${stem}${side === "L" ? "R" : side === "R" ? "L" : side === "l" ? "r" : "l"}`,
		);
	}

	// 3. Delimited tokens: _L_ <-> _R_, _L01 <-> _R01, _L <-> _R, .L <-> .R
	if (/(^|[_\-. ])([LR])([_\-. ]|\d|$)/i.test(segment)) {
		const swapped = segment.replace(
			/(^|[_\-. ])([LR])(?=[_\-. ]|\d|$)/g,
			(_, pre: string, side: string) => `${pre}${side === "L" ? "R" : "L"}`,
		);
		if (swapped !== segment) return swapped;
	}

	// 4. Full word Left <-> Right
	if (/\b(Left|Right)\b/i.test(segment)) {
		return segment.replace(/\b(Left|Right)\b/gi, (match) => {
			if (match === "Left") return "Right";
			if (match === "Right") return "Left";
			if (match === "LEFT") return "RIGHT";
			if (match === "RIGHT") return "LEFT";
			return match.toLowerCase() === "left" ? "right" : "left";
		});
	}

	return segment;
}

/**
 * Finds the L<->R mirrored twin of `path` within `availablePaths`.
 * Returns `null` if the bone is symmetric/midline or has no mirrored twin.
 */
export function mirrorBonePath(
	path: string,
	availablePaths: ReadonlySet<string>,
): string | null {
	const candidate = path
		.split("/")
		.map((seg) => swapSegmentLR(seg))
		.join("/");

	if (candidate === path) return null;

	if (availablePaths.has(candidate)) return candidate;

	// Case-insensitive exact fallback
	const lowerCandidate = candidate.toLowerCase();
	for (const p of availablePaths) {
		if (p.toLowerCase() === lowerCandidate) return p;
	}

	// Canonical key fallback
	const targetCanon = canonicalBoneKey(candidate);
	if (targetCanon) {
		for (const p of availablePaths) {
			if (canonicalBoneKey(p) === targetCanon) return p;
		}
	}

	return null;
}
