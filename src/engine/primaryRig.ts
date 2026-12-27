import { getClipFloatData } from "../services/sdpLoader";
import type { ParsedChibiInstance, SdpHeader } from "../types/sdp";
import type { CompanionRigInfo, StowedPropInfo } from "../types/studio";
import { isCoreBipedBone, isFaceBone } from "./canonicalBones";

interface RigMetadata {
	nodes: { name?: string; skin?: number; extras?: { role?: string } }[];
	skins: { joints: number[] }[];
}

const pelvis = /(?:^|\/)Bip\d+ Pelvis$/i;
const bipPrefixRe = /(?:^|\/)(Bip\d+)(?:\/|$)/i;

const KNOWN_PART_LABELS: Record<string, Record<string, string>> = {
	c382_00: { acc_skin: "Lion" },
	c382_01: { acc_skin: "Lion" },
	c322_00: { Object001: "Penguin", Box004: "Fish", "bone:Dummy_fish_root": "Fish" },
	c451_03: {
		lizard: "Lizard",
		"bone:Bone_spoon": "Spoon",
		"bone:root_parfait": "Parfait",
	},
	c511_03: { "bone:P_acc_01": "Commander Plushie" },
	c521_01: {
		"bone:B_cake_01": "Cake",
		"bone:B_cake_08": "Cake Slice",
		"bone:D_ghost_01": "Ghost",
		"bone:B_bag_02": "Bag",
	},
};

export function friendlyPartLabel(actor: string, role: string): string {
	if (KNOWN_PART_LABELS[actor]?.[role]) {
		return KNOWN_PART_LABELS[actor][role];
	}
	if (role.startsWith("bone:")) {
		const raw = role.slice(5);
		const cleaned = raw
			.replace(/^(?:p|b|d|root|bone|dummy)_/i, "")
			.replace(/^acc(?:_\d+)?$/i, "Embedded Prop")
			.replace(/_/g, " ")
			.trim();
		return cleaned
			? cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase())
			: "Embedded Prop";
	}
	const short = role.replace(/^c\d+_\d+_/i, "");
	return short
		.replace(/^wea(\d+)$/i, "Equipment $1")
		.replace(/^weapons?_skin$/i, "Weapon")
		.replace(/^acc(_skin)?$/i, "Accessory")
		.replace(/^pod(_skin)?$/i, "Pod")
		.replace(/^lizard$/i, "Lizard")
		.replace(/_/g, " ");
}

export function getBoneRigPrefix(path: string): string | null {
	return path.match(bipPrefixRe)?.[1] ?? null;
}

export function getPrimaryRigPrefix(hips?: string | null): string | null {
	if (!hips || !pelvis.test(hips)) return null;
	return getBoneRigPrefix(hips);
}

// A companion can come first in the GLB and even supply the header's hips.
// Read the body skin's joint list for motion-only donors as well as visible actors.
export function resolveBodyHips(header: SdpHeader, readMetadata: () => RigMetadata) {
	const candidates = header.bones.filter((path) => pelvis.test(path));
	if (candidates.length < 2) return header.hips;
	const { nodes, skins } = readMetadata();
	const body = nodes.find(
		(node) => node.skin != null && /^(?:c\d+_\d+_)?skin$/i.test(node.extras?.role ?? ""),
	);
	if (body?.skin == null) return header.hips;
	const joints = skins[body.skin].joints.map((index) => nodes[index].name);
	const matches = candidates.filter((path) => joints.includes(path.split("/").at(-1)));
	if (matches.length === 1) return matches[0];
	// Some outfits share a skin across rigs. Prefer the one driving the most joints.
	const scores = matches
		.map((path) => {
			const prefix = `${path.split("/").at(-1)!.split(" ")[0]} `;
			return { path, count: joints.filter((name) => name?.startsWith(prefix)).length };
		})
		.sort((a, b) => b.count - a.count);
	return scores.length && scores[0].count > (scores[1]?.count ?? 0) ? scores[0].path : header.hips;
}

export function isCompanionBone(path: string, hips?: string | null): boolean {
	if (!hips) return false;
	const root = getBoneRigPrefix(path);
	return !!root && !hips.split("/").includes(root) && pelvis.test(hips);
}

function inferCompanionLabel(
	instance: ParsedChibiInstance,
	prefix: string,
	rigPaths: string[],
	meshRole?: string,
): string {
	if (meshRole && !/^(?:c\d+_\d+_)?skin$/i.test(meshRole)) {
		const label = friendlyPartLabel(instance.variantId, meshRole);
		if (label && !/^Accessory$/i.test(label) && !/^Object\d+$/i.test(label)) {
			return label;
		}
		if (KNOWN_PART_LABELS[instance.variantId]?.[meshRole]) {
			return KNOWN_PART_LABELS[instance.variantId][meshRole];
		}
	}
	const joined = rigPaths.join(" ").toLowerCase();
	if (/\bpenguin\b/.test(joined)) return "Penguin";
	if (/\blion\b/.test(joined)) return "Lion";
	if (/\blizard\b/.test(joined)) return "Lizard";
	if (/\bdoll\b/.test(joined)) return "Doll";
	if (/\bdog\b|\bpuppy\b/.test(joined)) return "Dog";
	if (/\bcat\b|\bkitty\b/.test(joined)) return "Cat";
	if (/\bbird\b|\bowl\b/.test(joined)) return "Bird";
	if (/\brobot\b|\bpod\b/.test(joined)) return "Bot";
	if (meshRole && KNOWN_PART_LABELS[instance.variantId]?.[meshRole]) {
		return KNOWN_PART_LABELS[instance.variantId][meshRole];
	}
	return prefix === "Bip002" || prefix === "Bip01" ? "Companion" : `Extra (${prefix})`;
}

/**
 * Discovers secondary danceable biped rigs embedded inside an NKAS chibi pack
 * (e.g., Marciana's `Bip002` Penguin, Leona's `Bip01` Lion, `c451_03` Lizard, `c270_03` Doll).
 */
export function listCompanionRigs(instance: ParsedChibiInstance): CompanionRigInfo[] {
	const primaryHips = instance.pack?.hdr.hips ?? null;
	const primaryPrefix = getPrimaryRigPrefix(primaryHips);

	const byPrefix = new Map<string, string[]>();
	for (const path of instance.bonePaths) {
		const pre = getBoneRigPrefix(path);
		if (!pre) continue;
		if (primaryPrefix && pre.toLowerCase() === primaryPrefix.toLowerCase()) continue;
		let list = byPrefix.get(pre);
		if (!list) {
			list = [];
			byPrefix.set(pre, list);
		}
		list.push(path);
	}

	const companions: CompanionRigInfo[] = [];
	for (const [prefix, paths] of byPrefix) {
		const hipsPath = paths.find((p) => pelvis.test(p));
		if (!hipsPath) continue;
		// Require at least a spine/head/limb set so stray prop roots aren't treated as dance rigs
		const hasLimbsOrTorso = paths.filter((p) =>
			/(?:Spine|Head|Thigh|UpperArm|Hand|Foot)$/i.test(p.split("/").at(-1) ?? ""),
		).length;
		if (hasLimbsOrTorso < 3) continue;

		// Match companion rig prefix to its skinned mesh role if one exists
		let meshRole: string | undefined;
		for (const sm of instance.skinnedMeshes ?? []) {
			const role = String(sm.userData?.role || sm.name || "");
			if (/^(?:c\d+_\d+_)?skin$/i.test(role)) continue;
			const bones = sm.skeleton?.bones ?? [];
			if (
				bones.some((b) => {
					const nm = typeof b.userData?.name === "string" && b.userData.name ? b.userData.name : b.name;
					return nm.toLowerCase().startsWith(`${prefix.toLowerCase()} `);
				})
			) {
				meshRole = role;
				break;
			}
		}

		companions.push({
			prefix,
			label: inferCompanionLabel(instance, prefix, paths, meshRole),
			hipsPath,
			meshRole,
		});
	}

	return companions;
}

const STOWED_REF_CLIPS = ["run", "cover_idle", "aim_idle", "talk_idle", "walk", "idle"] as const;

const DETACHED_PROP_RE =
	/(?:^|[/_-\s])(ghost|pet|drone|fairy|spirit|plush|doll|cake|food|tray|cup|mug|tea|parfait|spoon|fork|knife|plate|bowl|umbrella|parasol|book|phone|mic|balloon|flower|bouquet|fish|lantern|broom|staff|wand|bag|suitcase|chair|table|sofa|pillow|ball|toy|guitar|violin|drum|flag|sign|board)(?:[/_-\s\d]|$)/i;

const GARMENT_OR_HAIR_RE =
	/(?:hair|bang|pony|braid|skirt|dress|cloth|coat|cape|cloak|jacket|ribbon|bow|tie|scarf|belt|apron|sleeve|wing|tail|ear|chest|bust|frill|lace|hat|beret|cap|collar|veil|glass|glasses)/i;

/**
 * Detects non-humanoid embedded prop bones inside the character's `skin` mesh:
 * 1. Stowed prop bones (e.g., Cinderella's `P_acc_01` plushie, Crust's `B_cake_01`/`B_cake_08`,
 *    `Bone_spoon`, `root_parfait`) that native hands-free clips shrink to scale `<= 0.25`.
 *    These auto-hide (`autoStow: true`) during custom dances & cross-character motions.
 * 2. Detached/floating prop bones (e.g., Crust's `D_ghost_01`, `B_bag_02`) that stay
 *    visible by default (`autoStow: false`) but can be hidden cleanly in Model Extras.
 */
export function detectStowedPropBones(instance: ParsedChibiInstance): StowedPropInfo[] {
	const pack = instance.pack;
	if (!pack) return [];

	const restScaleByPath = new Map<string, number>();
	for (const r of instance.restPoses) {
		restScaleByPath.set(
			r.path,
			Math.max(Math.abs(r.scale.x), Math.abs(r.scale.y), Math.abs(r.scale.z)),
		);
	}

	const found = new Map<
		string,
		{ bonePath: string; autoStow: boolean; stowedPos?: [number, number, number] }
	>();

	// 1. Scan all hands-free reference clips for bones shrunk to scale <= 0.25
	for (const refClipName of STOWED_REF_CLIPS) {
		if (!pack.hdr.clips[refClipName]) continue;
		const clipData = getClipFloatData(pack, refClipName);
		if (!clipData) continue;

		const posByBoneIdx = new Map<number, [number, number, number]>();
		for (const [bi, prop, _cst, off] of clipData.entry.channels) {
			if (prop === 0) {
				posByBoneIdx.set(bi, [
					-clipData.data[off],
					clipData.data[off + 1],
					clipData.data[off + 2],
				]);
			}
		}

		for (const [bi, prop, cst, off] of clipData.entry.channels) {
			if (prop !== 2) continue;

			const bonePath = pack.hdr.bones[bi];
			if (!bonePath || found.has(bonePath) || !instance.boneMap[bonePath]) continue;
			const leaf = bonePath.split("/").at(-1) ?? "";
			if (!leaf || /nub$/i.test(leaf)) continue;
			if (isCoreBipedBone(bonePath) || isFaceBone(bonePath)) continue;

			const restMag = restScaleByPath.get(bonePath) ?? 1;
			if (restMag < 0.5) continue;

			const sampleCount = cst ? 1 : clipData.entry.frames;
			let maxScale = 0;
			for (let f = 0; f < sampleCount; f++) {
				const idx = off + f * 3;
				const mag = Math.max(
					Math.abs(clipData.data[idx]),
					Math.abs(clipData.data[idx + 1]),
					Math.abs(clipData.data[idx + 2]),
				);
				if (mag > maxScale) maxScale = mag;
				if (maxScale > 0.25) break;
			}
			if (maxScale <= 0.25) {
				found.set(bonePath, {
					bonePath,
					autoStow: true,
					stowedPos: posByBoneIdx.get(bi),
				});
			}
		}
	}

	// 2. Also surface clearly named embedded prop/pet bones (e.g. Crust's floating Ghost)
	for (const bonePath of pack.hdr.bones) {
		if (found.has(bonePath) || !instance.boneMap[bonePath]) continue;
		const leaf = bonePath.split("/").at(-1) ?? "";
		if (!leaf || /nub$/i.test(leaf)) continue;
		if (isCoreBipedBone(bonePath) || isFaceBone(bonePath)) continue;
		if (GARMENT_OR_HAIR_RE.test(leaf)) continue;
		if (DETACHED_PROP_RE.test(leaf)) {
			found.set(bonePath, { bonePath, autoStow: false });
		}
	}

	if (found.size === 0) return [];

	// Keep only top-most prop roots (skip descendants of an already tracked prop bone)
	const candidates = Array.from(found.values()).sort(
		(a, b) => a.bonePath.length - b.bonePath.length,
	);
	const accepted: StowedPropInfo[] = [];
	const acceptedPaths: string[] = [];

	for (const cand of candidates) {
		if (acceptedPaths.some((p) => cand.bonePath.startsWith(`${p}/`))) continue;
		acceptedPaths.push(cand.bonePath);
		const leaf = cand.bonePath.split("/").at(-1) ?? cand.bonePath;
		const key = `bone:${leaf}`;
		accepted.push({
			key,
			bonePath: cand.bonePath,
			label: friendlyPartLabel(instance.variantId, key),
			stowedPos: cand.stowedPos,
			autoStow: cand.autoStow,
		});
	}

	return accepted;
}
