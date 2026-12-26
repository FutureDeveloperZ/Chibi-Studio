import type {
	ClipSummary,
	NkasChibiVariant,
	NkasPartManifest,
	SquadGroup,
} from "../types/studio";

export const CHIBI_BASE = "https://nkas-chibis.pages.dev/";
const L2D_BASE = "https://nkas-l2d.pages.dev/";
const NKAS_BASE = "https://nkas.pages.dev/";

interface RawManifestVariant {
	character: string;
	variant: string;
	pack: string;
	packBytes: number;
	root: string;
	hips: string | null;
	parts?: NkasPartManifest[];
	frontYaw?: number | null;
	clips?: Record<string, ClipSummary>;
}

interface RawManifest {
	version: string;
	generated?: string;
	format?: string;
	variants: Record<string, RawManifestVariant>;
}

interface RawNikkeggChar {
	name?: string;
	img?: string;
	manufacturer?: string;
	manufacturerOs?: boolean;
	squad?: string;
	class?: string;
	burst?: string;
	rarity?: string;
	weapon?: string;
	element?: string;
}

interface RawBlablaCostume {
	costume_index: number;
	costume_name_locale?: string;
	costume_description_locale?: string;
}

interface RawBlablaNikke {
	resource_id: number;
	original_rare?: string;
	class?: string;
	use_burst_skill?: string;
	corporation?: string;
	element?: string;
	weapon?: string;
	name_localkey?: { name?: string };
	costumes?: RawBlablaCostume[];
}

interface RawColorComp {
	pr?: string;
	sc?: string;
	vm?: string;
}

export type ClipCategory =
	| "idle"
	| "move"
	| "combat"
	| "cover"
	| "aim"
	| "talk"
	| "special";

const FORCE_COVER_IDLE = new Set(["c610_00", "c901_00", "c993_00"]);

const VALID_MANUFACTURERS: Record<string, string> = {
	elysion: "Elysion",
	missilis: "Missilis",
	tetra: "Tetra",
	pilgrim: "Pilgrim",
	abnormal: "Abnormal",
};

const MANUFACTURER_OS_SET = new Set(["elysion", "missilis", "tetra"]);
const VALID_ELEMENTS = new Set(["electric", "fire", "iron", "water", "wind"]);
const VALID_WEAPONS = new Set(["ar", "mg", "rl", "sg", "smg", "sr"]);

async function fetchJsonSimple<T>(url: string, signal?: AbortSignal): Promise<T> {
	// CRITICAL NKAS CORS RULE: plain GET with zero custom headers (OPTIONS returns HTTP 405).
	const res = await fetch(url, { signal });
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} fetching ${url}`);
	}
	const ct = res.headers.get("content-type") ?? "";
	if (ct.includes("text/html")) {
		throw new Error(`Unexpected HTML response fetching ${url}`);
	}
	return (await res.json()) as T;
}

function normalizeManufacturer(raw: string | undefined): string {
	if (!raw) return "Other";
	const key = raw.trim().toLowerCase();
	return VALID_MANUFACTURERS[key] ?? "Other";
}

function normalizeBurst(raw: string | undefined): string {
	if (!raw) return "";
	const v = raw.trim().toLowerCase();
	if (v === "1" || v === "step1" || v === "i") return "I";
	if (v === "2" || v === "step2" || v === "ii") return "II";
	if (v === "3" || v === "step3" || v === "iii") return "III";
	if (v === "p" || v === "allstep" || v === "a" || v === "all") return "A";
	return "";
}

function normalizeTitleCase(raw: string | undefined): string {
	if (!raw) return "";
	const trimmed = raw.trim();
	if (!trimmed) return "";
	return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
}

function isUnnamedId(name: string): boolean {
	return /^c\d+(_\d+)?$/i.test(name.trim());
}

function extractCharIdFromImg(img: string | undefined): string | null {
	if (!img) return null;
	const match = img.match(/(c\d+)/i);
	return match ? match[1].toLowerCase() : null;
}

export async function fetchNkasCatalog(signal?: AbortSignal): Promise<{
	version: string;
	variants: NkasChibiVariant[];
	squads: SquadGroup[];
}> {
	const [
		manifestRes,
		l2dCharsRes,
		newIdsRes,
		nikkeggRes,
		blablaRes,
		colorsRes,
	] = await Promise.allSettled([
		fetchJsonSimple<RawManifest>(`${CHIBI_BASE}manifest.json`, signal),
		fetchJsonSimple<Record<string, string>>(`${L2D_BASE}characters.json`, signal),
		fetchJsonSimple<string[]>(`${L2D_BASE}new.json`, signal),
		fetchJsonSimple<RawNikkeggChar[]>(`${NKAS_BASE}nk_data/nikkegg/characters.json`, signal),
		fetchJsonSimple<RawBlablaNikke[]>(`${NKAS_BASE}nk_data/blablalink/nikke_list.json`, signal),
		fetchJsonSimple<Record<string, RawColorComp>>(`${NKAS_BASE}nk_data/colors_comp.json`, signal),
	]);

	if (manifestRes.status === "rejected") {
		const reason = manifestRes.reason;
		throw reason instanceof Error ? reason : new Error(String(reason));
	}

	const manifest = manifestRes.value;
	if (!manifest || typeof manifest !== "object" || !manifest.variants) {
		throw new Error("Invalid NKAS chibi manifest.json payload");
	}

	const l2dChars: Record<string, string> =
		l2dCharsRes.status === "fulfilled" && l2dCharsRes.value && typeof l2dCharsRes.value === "object"
			? l2dCharsRes.value
			: {};

	const newIdSet = new Set<string>(
		newIdsRes.status === "fulfilled" && Array.isArray(newIdsRes.value)
			? newIdsRes.value.filter((x): x is string => typeof x === "string")
			: [],
	);

	const nikkeggByChar = new Map<string, RawNikkeggChar>();
	if (nikkeggRes.status === "fulfilled" && Array.isArray(nikkeggRes.value)) {
		for (const entry of nikkeggRes.value) {
			const charId = extractCharIdFromImg(entry.img);
			if (charId) {
				nikkeggByChar.set(charId, entry);
			}
		}
	}

	const blablaByChar = new Map<string, RawBlablaNikke>();
	if (blablaRes.status === "fulfilled" && Array.isArray(blablaRes.value)) {
		for (const entry of blablaRes.value) {
			if (typeof entry.resource_id === "number") {
				const charId = `c${String(entry.resource_id).padStart(3, "0")}`;
				blablaByChar.set(charId, entry);
			}
		}
	}

	const colorsComp: Record<string, RawColorComp> =
		colorsRes.status === "fulfilled" && colorsRes.value && typeof colorsRes.value === "object"
			? colorsRes.value
			: {};

	const variants: NkasChibiVariant[] = [];

	for (const [id, raw] of Object.entries(manifest.variants)) {
		const character = raw.character || id.split("_")[0] || id;
		const variant = raw.variant || id.split("_")[1] || "00";
		const variantNum = Number.parseInt(variant, 10);
		const isCostume = variant !== "00";

		const charKey = character.toLowerCase();
		const nikkegg = nikkeggByChar.get(charKey);
		const blabla = blablaByChar.get(charKey);
		const blablaCostume = blabla?.costumes?.find((c) => c.costume_index === variantNum);

		const rawL2dName = l2dChars[id]?.trim();
		const baseL2dName = l2dChars[`${character}_00`]?.trim();
		const fallbackBaseName = baseL2dName || nikkegg?.name?.trim() || blabla?.name_localkey?.name?.trim() || "";

		let name = id;
		let baseName = id;
		let costumeName: string | null = null;

		if (rawL2dName) {
			name = rawL2dName;
			const dashIdx = rawL2dName.indexOf(" - ");
			if (dashIdx !== -1) {
				baseName = rawL2dName.slice(0, dashIdx).trim();
				costumeName = rawL2dName.slice(dashIdx + 3).trim() || null;
			} else if (isCostume) {
				baseName = fallbackBaseName || rawL2dName;
				costumeName =
					blablaCostume?.costume_name_locale?.trim() ||
					(rawL2dName !== baseName ? rawL2dName : `Costume ${variant}`);
			} else {
				baseName = rawL2dName;
				costumeName = null;
			}
		} else if (fallbackBaseName) {
			baseName = fallbackBaseName;
			if (isCostume) {
				costumeName = blablaCostume?.costume_name_locale?.trim() || `Costume ${variant}`;
				name = `${baseName} - ${costumeName}`;
			} else {
				costumeName = null;
				name = baseName;
			}
		}

		// Fill missing costumeName from blablalink if still null on a costume
		if (isCostume && !costumeName && blablaCostume?.costume_name_locale?.trim()) {
			costumeName = blablaCostume.costume_name_locale.trim();
		}

		const manufacturer = normalizeManufacturer(nikkegg?.manufacturer ?? blabla?.corporation);
		const manufacturerOs = Boolean(nikkegg?.manufacturerOs);
		const squad = nikkegg?.squad?.trim() ?? "";
		const weapon = (nikkegg?.weapon || blabla?.weapon || "").trim().toUpperCase();
		const element = normalizeTitleCase(nikkegg?.element || blabla?.element);
		const burst = normalizeBurst(nikkegg?.burst ?? blabla?.use_burst_skill);
		const className = normalizeTitleCase(nikkegg?.class || blabla?.class);
		const rarity = (nikkegg?.rarity || blabla?.original_rare || "").trim().toUpperCase();

		const colorEntry = colorsComp[id] ?? colorsComp[`${character}_00`];
		const colorPrimary = colorEntry?.pr || "#7c8594";
		const colorSecondary = colorEntry?.sc || "#18181b";

		const thumbUrl = `${NKAS_BASE}characters/si_${id}_s.png`;
		const thumbFallbackUrl = `${NKAS_BASE}characters_missing_si/si_${id}_s.png`;
		const portraitUrl = `${NKAS_BASE}characters/mi_${id}_s.png`;

		const clips: Record<string, ClipSummary> = {};
		if (raw.clips && typeof raw.clips === "object") {
			for (const [clipKey, clipVal] of Object.entries(raw.clips)) {
				clips[clipKey] = {
					frames: clipVal.frames,
					duration: clipVal.duration,
					fps: clipVal.fps,
					loop: Boolean(clipVal.loop),
					humanoid: clipVal.humanoid,
				};
			}
		}

		const searchTokens = [
			id,
			character,
			name,
			baseName,
			costumeName ?? "",
			squad,
			manufacturer,
			manufacturerOs ? "overspec os" : "",
			weapon,
			element,
			burst ? `burst ${burst}` : "",
			className,
			rarity,
		]
			.filter(Boolean)
			.join(" ")
			.toLowerCase();

		variants.push({
			id,
			character,
			variant,
			name,
			baseName,
			costumeName,
			isCostume,
			isNew: newIdSet.has(id),
			pack: raw.pack,
			packBytes: raw.packBytes ?? 0,
			root: raw.root,
			hips: raw.hips ?? null,
			frontYaw: typeof raw.frontYaw === "number" ? raw.frontYaw : 0,
			clips,
			parts: Array.isArray(raw.parts) ? raw.parts : [],
			manufacturer,
			manufacturerOs,
			squad,
			weapon,
			element,
			burst,
			className,
			rarity,
			colorPrimary,
			colorSecondary,
			thumbUrl,
			thumbFallbackUrl,
			portraitUrl,
			searchText: searchTokens,
		});
	}

	// Sort: named characters alphabetically by baseName then numeric variant; unnamed IDs at end
	variants.sort((a, b) => {
		const aUnnamed = isUnnamedId(a.baseName);
		const bUnnamed = isUnnamedId(b.baseName);
		if (aUnnamed !== bUnnamed) return aUnnamed ? 1 : -1;

		if (aUnnamed && bUnnamed) {
			return a.id.localeCompare(b.id, undefined, { numeric: true });
		}

		const baseCmp = a.baseName.localeCompare(b.baseName, undefined, {
			sensitivity: "base",
		});
		if (baseCmp !== 0) return baseCmp;

		const charCmp = a.character.localeCompare(b.character, undefined, { numeric: true });
		if (charCmp !== 0) return charCmp;

		const aVar = Number.parseInt(a.variant, 10);
		const bVar = Number.parseInt(b.variant, 10);
		if (!Number.isNaN(aVar) && !Number.isNaN(bVar) && aVar !== bVar) {
			return aVar - bVar;
		}
		return a.id.localeCompare(b.id);
	});

	// Build SquadGroup[]: unique base characters per non-empty squad ("_00" preferred)
	const squadBuckets = new Map<string, Map<string, NkasChibiVariant>>();
	for (const v of variants) {
		if (!v.squad) continue;
		let charMap = squadBuckets.get(v.squad);
		if (!charMap) {
			charMap = new Map<string, NkasChibiVariant>();
			squadBuckets.set(v.squad, charMap);
		}
		const existing = charMap.get(v.character);
		if (!existing) {
			charMap.set(v.character, v);
		} else if (v.variant === "00" && existing.variant !== "00") {
			charMap.set(v.character, v);
		} else if (
			existing.variant !== "00" &&
			Number.parseInt(v.variant, 10) < Number.parseInt(existing.variant, 10)
		) {
			charMap.set(v.character, v);
		}
	}

	const squads: SquadGroup[] = [];
	for (const [squadName, charMap] of squadBuckets.entries()) {
		const members = Array.from(charMap.values()).sort((a, b) =>
			a.baseName.localeCompare(b.baseName, undefined, { sensitivity: "base" }),
		);
		// Pick the dominant manufacturer for this squad
		const manuCounts = new Map<string, number>();
		for (const m of members) {
			if (m.manufacturer && m.manufacturer !== "Other") {
				manuCounts.set(m.manufacturer, (manuCounts.get(m.manufacturer) ?? 0) + 1);
			}
		}
		let dominantManu = members[0]?.manufacturer ?? "Other";
		let maxCount = 0;
		for (const [manu, count] of manuCounts.entries()) {
			if (count > maxCount) {
				maxCount = count;
				dominantManu = manu;
			}
		}

		squads.push({
			name: squadName,
			manufacturer: dominantManu,
			memberIds: members.map((m) => m.id),
		});
	}

	squads.sort((a, b) => {
		if (b.memberIds.length !== a.memberIds.length) {
			return b.memberIds.length - a.memberIds.length;
		}
		return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
	});

	return {
		version: manifest.version ?? "",
		variants,
		squads,
	};
}

/**
 * Exact NKAS default idle clip selection heuristic.
 */
export function pickDefaultIdleClip(variantId: string, clipNames: string[]): string {
	if (clipNames.length === 0) return "idle";
	if (clipNames.includes("idle_eff")) return "idle_eff";
	if (clipNames.includes("idle_01")) return "idle_01";
	if (
		(clipNames.includes("cover_idle") &&
			!clipNames.includes("idle") &&
			!clipNames.includes("idle_01")) ||
		FORCE_COVER_IDLE.has(variantId)
	) {
		if (clipNames.includes("cover_idle")) return "cover_idle";
	}
	if (clipNames.includes("idle")) return "idle";
	return clipNames.find((c) => /idle/i.test(c)) ?? clipNames[0];
}

export function getClipCategory(clipName: string): ClipCategory {
	const n = clipName.trim().toLowerCase();
	if (n.startsWith("talk")) return "talk";
	if (n.startsWith("cover")) return "cover";
	if (n.startsWith("aim")) return "aim";
	if (
		n === "run" ||
		n.startsWith("walk") ||
		n.startsWith("tumble") ||
		n.startsWith("tumbe")
	) {
		return "move";
	}
	if (n.includes("special") || n.includes("collection")) return "special";
	if (n.includes("idle")) return "idle";
	if (
		n.includes("shot") ||
		n.includes("death") ||
		n.includes("stun") ||
		n.includes("reload") ||
		n.includes("attack")
	) {
		return "combat";
	}
	return "special";
}

function resolveAvailableClip(availableClips: string[], candidates: string[]): string | null {
	for (const cand of candidates) {
		if (availableClips.includes(cand)) return cand;
	}
	for (const cand of candidates) {
		const lower = cand.trim().toLowerCase();
		const found = availableClips.find((c) => c.trim().toLowerCase() === lower);
		if (found) return found;
	}
	return null;
}

export function getAutoChainForClip(clipName: string, availableClips: string[]): string[] {
	if (availableClips.length === 0) return [clipName];
	const trimmed = clipName.trim().toLowerCase();

	const build = (groups: string[][]): string[] => {
		const chain: string[] = [];
		for (const candidates of groups) {
			const hit = resolveAvailableClip(availableClips, candidates);
			if (hit && !chain.includes(hit)) {
				chain.push(hit);
			}
		}
		return chain.length > 0 ? chain : [clipName];
	};

	if (trimmed.startsWith("cover_aim")) {
		return build([
			["cover_aim_start", " cover_aim_start"],
			["cover_aim_idle", " cover_aim_idle"],
			["cover_shot"],
			["cover_aim_end", " cover_aim_end"],
		]);
	}

	if (trimmed.startsWith("aim") || trimmed === "shot" || trimmed.endsWith("_shot")) {
		const aimChain = build([
			["aim_start", "aim_m_start"],
			["aim_idle"],
			["shot", "C082_01_shot", "lobby_shot"],
			["aim_end", "aim_end1"],
		]);
		if (aimChain.length >= 2) return aimChain;
	}

	if (trimmed.startsWith("cover")) {
		return build([["cover_idle"], ["cover_shot"], ["cover_reload", "cover_reload_fx"]]);
	}

	if (trimmed.startsWith("talk")) {
		const talkChain = build([["talk_idle", "talk_ilde"], ["talk_1", "talk_0", "talk"], ["talk_2"]]);
		if (talkChain.length >= 2) return talkChain;
	}

	if (trimmed === "walk" || trimmed.startsWith("walk_") || trimmed === "run") {
		return build([["walk", "walk_01", "walk_02"], ["run"]]);
	}

	if (trimmed.includes("tumble") || trimmed.includes("tumbe")) {
		return build([["tumble_left"], ["tumbe_right"]]);
	}

	if (trimmed.includes("idle")) {
		const idleSpecial = resolveAvailableClip(availableClips, ["idlespecial", "idle_special"]);
		const baseIdle = resolveAvailableClip(availableClips, [clipName, "idle", "idle_01", "idle_eff"]);
		if (baseIdle && idleSpecial && baseIdle !== idleSpecial) {
			return [baseIdle, idleSpecial];
		}
	}

	return [clipName];
}

export function getManufacturerIconUrl(manufacturer: string, os = false): string {
	const slug = manufacturer.trim().toLowerCase();
	if (!VALID_MANUFACTURERS[slug]) return "";
	const useOs = os && MANUFACTURER_OS_SET.has(slug);
	return `${NKAS_BASE}common/ui/icn_corp_${slug}${useOs ? "_os" : ""}.png`;
}

export function getElementIconUrl(element: string): string {
	const slug = element.trim().toLowerCase();
	if (!VALID_ELEMENTS.has(slug)) return "";
	return `${NKAS_BASE}common/ui/hex_icons/icn_ele_${slug}.png`;
}

export function getWeaponIconUrl(weapon: string): string {
	const slug = weapon.trim().toLowerCase();
	if (!VALID_WEAPONS.has(slug)) return "";
	return `${NKAS_BASE}common/ui/icn_weapon_${slug}.png`;
}

export function getBurstIconUrl(burst: string): string {
	const norm = normalizeBurst(burst);
	if (norm === "I") return `${NKAS_BASE}common/ui/hex_icons/icn_burst1.png`;
	if (norm === "II") return `${NKAS_BASE}common/ui/hex_icons/icn_burst2.png`;
	if (norm === "III") return `${NKAS_BASE}common/ui/hex_icons/icn_burst3.png`;
	if (norm === "A") return `${NKAS_BASE}common/ui/hex_icons/icn_burstp.png`;
	return "";
}
