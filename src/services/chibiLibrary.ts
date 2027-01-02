import { importDanceFile } from "../engine/DanceRetargeter";
import type { CustomDanceEntry, Stage3DPackMeta } from "../types/studio";
import { getUserDanceRecord } from "./customAssetStore";

/**
 * Client-side bridge to the community asset library (dances, emotes and 3D stages)
 * mirrored from the public umadle.me studio library and served from
 * `git.prototype-tata.dev/Wolfkid200444/chibi-studio-assets` through the
 * same-origin `/asset-library/` reverse proxy (see nginx.conf + vite.config.ts).
 */
export const LIBRARY_BASE = "/asset-library";
export const LIBRARY_DANCE_PREFIX = "dance:user:lib:";
export const LIBRARY_STAGE_PREFIX = "stage3d:lib:";

export interface LibraryDanceEntry {
	id: string;
	name: string;
	group: "dance" | "intro" | "variant" | "clip" | "emote";
	source: string;
	sourceKey: string;
	file: string | null;
	tallFile?: string | null;
	bytes?: number;
	tallBytes?: number;
	energy?: number | null;
	beatPeriod?: number;
	baseId?: string;
	variants?: { variant: string; id: string; file: string; tallFile?: string | null }[];
	idle?: boolean;
	duration?: number;
	tallDuration?: number;
	expression?: string | null;
	sourceClip?: string;
}

export interface LibraryDanceIndex {
	version: number;
	source?: string;
	generatedAt?: string;
	counts: Record<string, number>;
	dances: LibraryDanceEntry[];
	emotes: LibraryDanceEntry[];
}

export interface LibraryStageLook {
	fog?: { near?: number; far?: number; color?: number[]; max?: number };
	scatter?: {
		betaRay?: number;
		betaMie?: number;
		hgg?: number;
		distanceMul?: number;
		blend?: number;
		sunDir?: number[];
		sunColor?: number[];
		reflectance?: number[];
	};
	toneCorrect?: number[][];
	radScale?: number;
	shoulder?: number;
	skyboxFog?: number[];
	night?: boolean;
}

export interface LibraryStageEntry {
	id: string;
	name: string;
	game: string;
	credit?: string;
	file: string;
	bytes: number;
	triangles?: number | null;
	drawCalls?: number | null;
	maxDistance?: number;
	night?: boolean;
	exposure?: number;
	umaLight?: number[] | null;
	skyRadius?: number;
	look?: LibraryStageLook | null;
	skybox?: { file?: string | null; fog?: number[]; radius?: number } | null;
	thumb?: string | null;
}

export interface LibraryStageIndex {
	version: number;
	source?: string;
	generatedAt?: string;
	count: number;
	stages: LibraryStageEntry[];
}

export interface LibraryStageRuntime {
	entry: LibraryStageEntry;
	glb: ArrayBuffer;
	skybox?: { buffer: ArrayBuffer; mime: string };
}

export interface LibraryRootCatalog {
	version: number;
	name?: string;
	updatedAt?: string;
	dances?: { index: string; counts?: Record<string, number> };
	stages?: { index: string; count?: number; games?: Record<string, number> };
}

/** Public URL for a repo-relative asset path (e.g. `stages/foo.glb`). */
export function libraryAssetUrl(relPath: string): string {
	const clean = relPath.replace(/^\/+/, "");
	const encoded = clean
		.split("/")
		.map((seg) => encodeURIComponent(seg))
		.join("/");
	return `${LIBRARY_BASE}/${encoded}`;
}

/** Cache-busted URL for a library stage asset (GLB or thumbnail) keyed by its indexed size. */
export function libraryStageAssetUrl(
	relPath: string,
	entry: Pick<LibraryStageEntry, "bytes" | "triangles">,
): string {
	const base = libraryAssetUrl(relPath);
	const ver = entry.bytes ? `${entry.bytes}-${entry.triangles ?? 0}` : "";
	if (!ver) return base;
	return `${base}${base.includes("?") ? "&" : "?"}v=${encodeURIComponent(ver)}`;
}

let danceIndexPromise: Promise<LibraryDanceIndex> | null = null;
let stageIndexPromise: Promise<LibraryStageIndex> | null = null;
let rootCatalogPromise: Promise<LibraryRootCatalog> | null = null;

async function fetchJson<T>(url: string, force = false): Promise<T> {
	const reqUrl = force
		? `${url}${url.includes("?") ? "&" : "?"}_t=${Date.now()}`
		: url;
	const res = await fetch(reqUrl, {
		headers: { Accept: "application/json" },
		cache: force ? "no-store" : "no-cache",
	});
	if (!res.ok) {
		throw new Error(`Library request failed (${res.status}) for ${url}`);
	}
	return (await res.json()) as T;
}

export function fetchLibraryRootCatalog(): Promise<LibraryRootCatalog> {
	if (!rootCatalogPromise) {
		rootCatalogPromise = fetchJson<LibraryRootCatalog>(libraryAssetUrl("catalog.json")).catch(
			(err) => {
				rootCatalogPromise = null;
				throw err;
			},
		);
	}
	return rootCatalogPromise;
}

export function fetchLibraryDanceIndex(force = false): Promise<LibraryDanceIndex> {
	if (!danceIndexPromise || force) {
		danceIndexPromise = fetchJson<LibraryDanceIndex>(
			libraryAssetUrl("dances/index.json"),
			force,
		).catch((err) => {
			danceIndexPromise = null;
			throw err;
		});
	}
	return danceIndexPromise;
}

export function fetchLibraryStageIndex(force = false): Promise<LibraryStageIndex> {
	if (!stageIndexPromise || force) {
		stageIndexPromise = fetchJson<LibraryStageIndex>(
			libraryAssetUrl("stages/index.json"),
			force,
		).catch((err) => {
			stageIndexPromise = null;
			throw err;
		});
	}
	return stageIndexPromise;
}

export function libraryDanceId(libraryId: string): string {
	return `${LIBRARY_DANCE_PREFIX}${libraryId}`;
}

export function isLibraryDanceId(id: string | null | undefined): boolean {
	return Boolean(id && id.startsWith(LIBRARY_DANCE_PREFIX));
}

export function libraryStageId(libraryId: string): string {
	return `${LIBRARY_STAGE_PREFIX}${libraryId}`;
}

export function isLibraryStageId(id: string | null | undefined): boolean {
	return Boolean(id && id.startsWith(LIBRARY_STAGE_PREFIX));
}

export function libraryStageSlug(stageId: string): string {
	return stageId.startsWith(LIBRARY_STAGE_PREFIX)
		? stageId.slice(LIBRARY_STAGE_PREFIX.length)
		: stageId;
}

/** Preferred playable file for a library motion (mini rig first, tall as fallback). */
export function libraryDanceFile(entry: LibraryDanceEntry): string | null {
	return entry.file ?? entry.tallFile ?? null;
}

/**
 * Downloads a library dance/emote GLB once, imports it as a custom dance in
 * IndexedDB (stable id `dance:user:lib:<id>`) and returns its catalogue entry.
 * Subsequent calls resolve straight from local storage with no network round-trip.
 */
export async function importLibraryDance(entry: LibraryDanceEntry): Promise<CustomDanceEntry> {
	const rel = libraryDanceFile(entry);
	if (!rel) {
		throw new Error("This library motion has no playable file.");
	}
	const id = libraryDanceId(entry.id);
	const existing = await getUserDanceRecord(id);
	if (existing) return existing.meta;

	const res = await fetch(libraryAssetUrl(rel));
	if (!res.ok) {
		throw new Error(`Library download failed (${res.status}) for ${entry.name}`);
	}
	const buf = await res.arrayBuffer();
	const file = new File([buf], `${entry.id.replace(/[^a-zA-Z0-9_.-]/g, "_")}.glb`, {
		type: "model/gltf-binary",
	});
	const tags = [entry.source, entry.group === "emote" ? "Emote" : "Library"];
	if (entry.group === "intro") tags.push("Intro");
	if (entry.group === "variant") tags.push("Variant");
	if (typeof entry.energy === "number" && Number.isFinite(entry.energy)) {
		tags.push(entry.energy >= 0.66 ? "High Energy" : entry.energy >= 0.33 ? "Medium Energy" : "Chill");
	}
	const { meta } = await importDanceFile(file, {
		id,
		displayName: entry.name || entry.id,
		tags,
		energy:
			typeof entry.energy === "number" && Number.isFinite(entry.energy)
				? Math.max(0, Math.min(1, entry.energy))
				: 0.75,
	});
	return meta;
}

export async function fetchLibraryStage(
	stageId: string,
	opts?: {
		signal?: AbortSignal;
		onProgress?: (loaded: number, total: number, name: string) => void;
	},
): Promise<LibraryStageRuntime | null> {
	const slug = libraryStageSlug(stageId);
	const index = await fetchLibraryStageIndex();
	const entry = index.stages.find((s) => s.id === slug);
	if (!entry) return null;

	const totalBytes = entry.bytes || 0;
	opts?.onProgress?.(0, totalBytes, entry.name);

	const glbRes = await fetch(libraryStageAssetUrl(entry.file, entry), {
		signal: opts?.signal,
		cache: "no-cache",
	});
	if (!glbRes.ok) {
		throw new Error(`Library stage download failed (${glbRes.status}) for ${entry.name}`);
	}

	let glb: ArrayBuffer;
	if (glbRes.body) {
		const reader = glbRes.body.getReader();
		const chunks: Uint8Array[] = [];
		let loaded = 0;
		const headerLen = Number.parseInt(glbRes.headers.get("content-length") ?? "0", 10);
		const expectedTotal = Math.max(totalBytes, Number.isFinite(headerLen) ? headerLen : 0);
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			chunks.push(value);
			loaded += value.byteLength;
			opts?.onProgress?.(loaded, Math.max(expectedTotal, loaded), entry.name);
		}
		const merged = new Uint8Array(loaded);
		let offset = 0;
		for (const chunk of chunks) {
			merged.set(chunk, offset);
			offset += chunk.byteLength;
		}
		glb = merged.buffer;
	} else {
		glb = await glbRes.arrayBuffer();
		opts?.onProgress?.(glb.byteLength, Math.max(totalBytes, glb.byteLength), entry.name);
	}

	let skybox: LibraryStageRuntime["skybox"];
	const skyFile = entry.skybox?.file;
	if (skyFile) {
		try {
			const skyRes = await fetch(libraryAssetUrl(skyFile), { signal: opts?.signal });
			if (skyRes.ok) {
				skybox = {
					buffer: await skyRes.arrayBuffer(),
					mime: /\.png$/i.test(skyFile)
						? "image/png"
						: /\.jpe?g$/i.test(skyFile)
							? "image/jpeg"
							: "image/webp",
				};
			}
		} catch {
			// Skybox is optional decoration; keep loading the stage without it.
		}
	}
	return { entry, glb, skybox };
}

export function libraryStagePackMeta(entry: LibraryStageEntry): Stage3DPackMeta {
	return {
		schemaVersion: 1,
		id: entry.id,
		name: entry.name,
		game: entry.game,
		credit: entry.credit || "umadle.me",
		glb: entry.file,
		scale: 1,
		lighting: {
			mode: "baked",
			night: Boolean(entry.night),
			exposure: typeof entry.exposure === "number" ? entry.exposure : 1,
		},
		skybox: entry.skybox?.file
			? { type: "equirect", file: entry.skybox.file }
			: { type: "none" },
		grounding: {
			ignoreNames: ["skydome", "skybox", "fx_"],
			ignoreMaterials: ["sky"],
		},
	};
}

/** Convert a 0..1 RGB triple from stage metadata into a CSS hex color. */
export function stageRgbToHex(rgb: number[] | null | undefined, fallback = "#0e121c"): string {
	if (!rgb || rgb.length < 3) return fallback;
	const toByte = (v: number) => {
		const clamped = Math.max(0, Math.min(1, v));
		// Values look gamma-encoded already; encode straight to sRGB bytes.
		return Math.round(clamped * 255)
			.toString(16)
			.padStart(2, "0");
	};
	return `#${toByte(rgb[0])}${toByte(rgb[1])}${toByte(rgb[2])}`;
}

/** Reasonable default fog tint for a stage (prefers the skybox haze color). */
export function libraryStageFogColor(entry: LibraryStageEntry): string {
	const skyFog = entry.skybox?.fog;
	if (skyFog && skyFog.length >= 3) return stageRgbToHex(skyFog);
	const lookFog = entry.look?.fog?.color;
	if (lookFog && lookFog.length >= 3) return stageRgbToHex(lookFog);
	return entry.night ? "#0e121c" : "#9fb4c8";
}

/** 0..100 fog density (studio slider units) approximating the stage's stored fog range. */
export function libraryStageFogDensity(entry: LibraryStageEntry): number {
	const fog = entry.look?.fog;
	if (!fog || typeof fog.far !== "number" || typeof fog.near !== "number") return 25;
	const span = Math.max(10, fog.far - fog.near);
	// Studio FogExp2 density = 0.002 + norm*0.032; aim for ~1.5/span extinction.
	const want = Math.max(0.004, Math.min(0.034, 1.6 / span));
	const norm = (want - 0.002) / 0.032;
	return Math.round(Math.max(0, Math.min(100, norm * 100)));
}
