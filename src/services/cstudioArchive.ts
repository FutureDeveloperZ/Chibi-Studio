import { strFromU8, strToU8, unzipSync, type Zippable, zipSync } from "fflate";
import { isMediaItem, type MediaItem, mediaPlayback } from "../engine/MediaPlayback";
import { useAudioStore } from "../store/useAudioStore";
import { useStudioStore } from "../store/useStudioStore";
import type {
	BeatSyncState,
	CameraPose,
	CameraView,
	CustomDanceEntry,
	CustomStage3DEntry,
	ExportSettings,
	ExportSubject,
	JukeboxTrack,
	SceneExportJson,
	Stage3DPackMeta,
	TimelineState,
} from "../types/studio";
import {
	getMedia,
	getUserDanceRecord,
	getUserStageRecord,
	keepUserDance,
	keepUserStage,
	saveMedia,
	type StoredDanceRecord,
	type StoredStageRecord,
} from "./customAssetStore";

// A `.cstudio` file is a 20-byte header and then a ZIP, scrambled so it isn't mistaken for one:
//
//   0  8 bytes  "CSTUDIO1"
//   8  uint16   format version
//  10  uint16   flags
//  12  uint32   payload length
//  16  uint32   CRC-32 of the payload as stored
//  20  …        payload
//
// Numbers are little-endian. The scrambling is not encryption and the checksum only catches damage.

export const CSTUDIO_EXTENSION = ".cstudio";
export const CSTUDIO_SCHEMA = "enikk-cstudio/v1";
export const CSTUDIO_VERSION = 1;
export const CSTUDIO_HEADER_BYTES = 20;

const MAGIC = strToU8("CSTUDIO1");
const FLAG_THUMBNAIL = 1;
const FLAG_ENCODED = 2;
const MAX_PAYLOAD_BYTES = 0xffffffff;
const THUMBNAIL_MAX_WIDTH = 640;
/** How long a restored trim is looked after while characters and dances load. */
const TRIM_SETTLE_MS = 120_000;

const STAGE_PREFIX = "stage3d:user:";
const DANCE_PREFIX = "dance:user:";
const MODEL_PREFIX = "local:";

// ─── Types ──────────────────────────────────────────────────────────────────

export type CstudioMediaKind = "audio" | "video" | "image";

export interface CstudioInventoryEntry {
	id: string;
	name: string;
	bytes: number;
	/** The scene uses it, but this browser no longer has the file. */
	missing?: boolean;
}

export interface CstudioAssetInventory {
	castCount: number;
	propCount: number;
	directorCueCount: number;
	directorCameraCount: number;
	directorItemCount: number;
	jukeboxTrack: JukeboxTrack | null;
	mediaItems: (CstudioInventoryEntry & { kind: CstudioMediaKind })[];
	customStage: CstudioInventoryEntry | null;
	customDances: CstudioInventoryEntry[];
	localModels: CstudioInventoryEntry[];
	totalAssetBytes: number;
}

interface PackedFile {
	id: string;
	name: string;
	/** Where it is in the archive. */
	path: string;
	bytes: number;
}

export interface CstudioMediaFile extends PackedFile {
	kind: CstudioMediaKind;
	mime: string;
}

export interface CstudioStageFile extends PackedFile {
	fileName: string;
	meta: CustomStage3DEntry;
	packMeta?: Stage3DPackMeta;
	skybox?: { path: string; mime: string; bytes: number };
}

export interface CstudioDanceFile extends PackedFile {
	fileName: string;
	meta: CustomDanceEntry;
}

export interface CstudioModelFile extends PackedFile {
	fileName: string;
	mime: string;
}

export interface CstudioAssetIndex {
	media: CstudioMediaFile[];
	stages: CstudioStageFile[];
	dances: CstudioDanceFile[];
	localModels: CstudioModelFile[];
}

export interface CstudioAudioState {
	activeTrack: JukeboxTrack | null;
	loop: boolean;
	currentTime: number;
	master: number;
	bgm: number;
	sfx: number;
	muted: boolean;
}

export interface CstudioScene extends Omit<SceneExportJson, "timeline"> {
	activeId: number;
	timeline: SceneExportJson["timeline"] & Pick<TimelineState, "duration">;
	cameraView: CameraView;
	beatSync: BeatSyncState;
	/** Where the viewport camera stood. */
	freeCamera?: CameraPose;
	exportSettings?: {
		subject: ExportSubject;
		current: ExportSettings;
		other: ExportSettings | null;
	};
}

export interface CstudioManifest {
	schema: typeof CSTUDIO_SCHEMA;
	version: number;
	name: string;
	notes: string;
	exportedAt: string;
	thumbnailMime?: string;
	/** What the file holds, which is less than the scene uses if something was left out. */
	inventory: CstudioAssetInventory;
	assets: CstudioAssetIndex;
	/** `null` when the jukebox was left out. */
	audio: CstudioAudioState | null;
	scene: CstudioScene;
	/** What the scene uses that isn't in the file. */
	warnings: string[];
}

export type CstudioProgress = (stage: string, progress: number) => void;

export interface CstudioExportOptions {
	name?: string;
	notes?: string;
	includeMedia?: boolean;
	includeJukebox?: boolean;
	includeCustomStages?: boolean;
	includeCustomDances?: boolean;
	includeLocalModels?: boolean;
	includeExportSettings?: boolean;
	/** Leave out to take a picture of the viewport, or pass `null` for no picture. */
	thumbnailBlob?: Blob | null;
	/** `progress` runs from 0 to 1. */
	onProgress?: CstudioProgress;
}

export interface CstudioExportResult {
	blob: Blob;
	fileName: string;
	manifest: CstudioManifest;
	totalBytes: number;
	warnings: string[];
}

export interface CstudioInspection {
	version: number;
	manifest: CstudioManifest;
	thumbnailBlob: Blob | null;
	totalBytes: number;
	assetCount: number;
	warnings: string[];
}

export interface CstudioImportOptions {
	restoreJukebox?: boolean;
	restoreMedia?: boolean;
	restoreCustomAssets?: boolean;
	restoreExportSettings?: boolean;
	autoPlayAudio?: boolean;
	/** `progress` runs from 0 to 1. */
	onProgress?: CstudioProgress;
}

export interface CstudioImportResult {
	manifest: CstudioManifest;
	restored: {
		slots: number;
		props: number;
		media: number;
		stages: number;
		dances: number;
		localModels: number;
		jukeboxTrack: string | null;
	};
	warnings: string[];
}

export type CstudioInput = File | Blob | ArrayBuffer | Uint8Array;

// ─── Container ──────────────────────────────────────────────────────────────

let crcTable: Uint32Array | null = null;

function crc32(bytes: Uint8Array): number {
	if (!crcTable) {
		crcTable = new Uint32Array(256);
		for (let n = 0; n < 256; n++) {
			let c = n;
			for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
			crcTable[n] = c;
		}
	}
	const table = crcTable;
	let crc = -1;
	for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	return ~crc >>> 0;
}

/**
 * XORs with a xorshift32 stream seeded by the length, so doing it twice gives the original back.
 * Works a word at a time (`bytes` must start on one); every browser runs little-endian.
 */
function scramble(bytes: Uint8Array): void {
	let state = (bytes.length ^ 0x4e4b4153) >>> 0 || 1;
	const next = () => {
		state ^= state << 13;
		state ^= state >>> 17;
		state ^= state << 5;
		return state;
	};
	const words = new Uint32Array(bytes.buffer, bytes.byteOffset, bytes.length >>> 2);
	for (let i = 0; i < words.length; i++) words[i] ^= next();
	const last = next();
	for (let i = words.length * 4; i < bytes.length; i++) bytes[i] ^= last >>> ((i & 3) * 8);
}

export function encodeCstudioBuffer(
	payload: Uint8Array,
	{ hasThumbnail = false, encoded = true }: { hasThumbnail?: boolean; encoded?: boolean } = {},
): Uint8Array<ArrayBuffer> {
	if (payload.length > MAX_PAYLOAD_BYTES) throw new Error("This scene is over the 4 GB a .cstudio file can hold.");
	const file = new Uint8Array(CSTUDIO_HEADER_BYTES + payload.length);
	const body = file.subarray(CSTUDIO_HEADER_BYTES);
	body.set(payload);
	if (encoded) scramble(body);
	file.set(MAGIC);
	const header = new DataView(file.buffer);
	header.setUint16(8, CSTUDIO_VERSION, true);
	header.setUint16(10, (hasThumbnail ? FLAG_THUMBNAIL : 0) | (encoded ? FLAG_ENCODED : 0), true);
	header.setUint32(12, payload.length, true);
	header.setUint32(16, crc32(body), true);
	return file;
}

export interface DecodedCstudioBuffer {
	version: number;
	flags: number;
	hasThumbnail: boolean;
	encoded: boolean;
	payload: Uint8Array<ArrayBuffer>;
}

/** Checks the header and checksum and gives the payload back. The input is left as it was. */
export function decodeCstudioBuffer(input: ArrayBuffer | Uint8Array): DecodedCstudioBuffer {
	const file = input instanceof Uint8Array ? input : new Uint8Array(input);
	if (file.length < MAGIC.length || MAGIC.some((b, i) => file[i] !== b)) {
		throw new Error("This isn't a .cstudio file.");
	}
	if (file.length < CSTUDIO_HEADER_BYTES) throw new Error("This .cstudio file is incomplete.");
	const header = new DataView(file.buffer, file.byteOffset, CSTUDIO_HEADER_BYTES);
	const version = header.getUint16(8, true);
	if (version < 1 || version > CSTUDIO_VERSION) {
		throw new Error("This .cstudio file was made by a newer version of the studio.");
	}
	const flags = header.getUint16(10, true);
	const length = header.getUint32(12, true);
	const stored = file.length - CSTUDIO_HEADER_BYTES;
	if (stored < length) throw new Error("This .cstudio file is incomplete.");
	// Copied so the words line up in memory and the caller's bytes stay untouched.
	const payload = new Uint8Array(length);
	payload.set(file.subarray(CSTUDIO_HEADER_BYTES, CSTUDIO_HEADER_BYTES + length));
	if (stored > length || crc32(payload) !== header.getUint32(16, true)) {
		throw new Error("This .cstudio file is damaged.");
	}
	const encoded = (flags & FLAG_ENCODED) !== 0;
	if (encoded) scramble(payload);
	return { version, flags, hasThumbnail: (flags & FLAG_THUMBNAIL) !== 0, encoded, payload };
}

// ─── What a scene uses ──────────────────────────────────────────────────────

interface SceneRefs {
	media: Map<string, MediaItem>;
	stageId: string | null;
	danceIds: Set<string>;
	modelIds: Set<string>;
}

function sceneRefs(): SceneRefs {
	const { slots, props, stage, director } = useStudioStore.getState();
	const media = new Map<string, MediaItem>();
	for (const item of director.items) {
		if (isMediaItem(item) && item.mediaId && !media.has(item.mediaId)) media.set(item.mediaId, item);
	}
	const ids = [
		...slots.flatMap((s) => [s.actor, s.motion, s.weapon.donorId, s.accessory.donorId]),
		...props.map((p) => p.localFileId),
		...director.danceCues.map((c) => c.motionId),
	].filter((id): id is string => Boolean(id));
	const { activeId } = stage.stage3d;
	return {
		media,
		stageId: activeId?.startsWith(STAGE_PREFIX) ? activeId : null,
		danceIds: new Set(ids.filter((id) => id.startsWith(DANCE_PREFIX))),
		modelIds: new Set(ids.filter((id) => id.startsWith(MODEL_PREFIX))),
	};
}

function mediaKindOf(item: MediaItem): CstudioMediaKind {
	if (item.kind === "sound") return "audio";
	return item.kind === "screen" ? item.media : item.kind;
}

/** In memory first: files the browser wouldn't store are only there. */
async function findMedia(mediaId: string): Promise<{ name: string; blob: Blob } | null> {
	return mediaPlayback.asset(mediaId) ?? (await getMedia(mediaId));
}

function stageBytes(record: StoredStageRecord): number {
	return record.buffer.byteLength + (record.skyboxBuffer?.byteLength ?? 0);
}

function danceName(id: string): string {
	return useStudioStore.getState().userDances.find((d) => d.id === id)?.name ?? "Imported dance";
}

function stageName(id: string): string {
	return useStudioStore.getState().userStages.find((s) => s.id === id)?.name ?? "Imported stage";
}

function totalBytesOf(inv: Omit<CstudioAssetInventory, "totalAssetBytes">): number {
	return [...inv.mediaItems, ...inv.customDances, ...inv.localModels, ...(inv.customStage ? [inv.customStage] : [])]
		.reduce((sum, a) => sum + a.bytes, 0);
}

function sceneCounts() {
	const { slots, props, director } = useStudioStore.getState();
	return {
		castCount: slots.length,
		propCount: props.length,
		directorCueCount: director.danceCues.length,
		directorCameraCount: director.cameras.length,
		directorItemCount: director.items.length,
	};
}

/** Everything the open scene uses. Files this browser has lost are listed as `missing`, with no size. */
export async function collectSceneInventory(): Promise<CstudioAssetInventory> {
	const refs = sceneRefs();
	const { localModels } = useStudioStore.getState();
	const counts = sceneCounts();
	const jukeboxTrack = useAudioStore.getState().activeTrack;

	const mediaItems = await Promise.all(
		[...refs.media].map(async ([id, item]) => {
			const file = await findMedia(id);
			const kind = mediaKindOf(item);
			return file
				? { id, name: file.name, kind, bytes: file.blob.size }
				: { id, name: item.name, kind, bytes: 0, missing: true };
		}),
	);
	const customDances = await Promise.all(
		[...refs.danceIds].map(async (id) => {
			const record = await getUserDanceRecord(id);
			return record
				? { id, name: record.meta.name, bytes: record.buffer.byteLength }
				: { id, name: danceName(id), bytes: 0, missing: true };
		}),
	);
	let customStage: CstudioInventoryEntry | null = null;
	if (refs.stageId) {
		const record = await getUserStageRecord(refs.stageId);
		customStage = record
			? { id: refs.stageId, name: record.meta.name, bytes: stageBytes(record) }
			: { id: refs.stageId, name: stageName(refs.stageId), bytes: 0, missing: true };
	}
	const models = [...refs.modelIds].map((id) => {
		const model = localModels[id];
		return model
			? { id, name: model.name, bytes: model.file.size }
			: { id, name: "Imported model", bytes: 0, missing: true };
	});

	const inventory = { ...counts, jukeboxTrack, mediaItems, customStage, customDances, localModels: models };
	return { ...inventory, totalAssetBytes: totalBytesOf(inventory) };
}

// ─── Thumbnail ──────────────────────────────────────────────────────────────

/** A small picture of the viewport as it is now, or `null` if there's nothing to photograph. */
export async function captureViewportThumbnail(): Promise<Blob | null> {
	try {
		const source = useStudioStore.getState().sceneBridge?.getViewportCanvas();
		if (!source?.width || !source.height) return null;
		const scale = Math.min(1, THUMBNAIL_MAX_WIDTH / source.width);
		const canvas = document.createElement("canvas");
		canvas.width = Math.max(1, Math.round(source.width * scale));
		canvas.height = Math.max(1, Math.round(source.height * scale));
		const ctx = canvas.getContext("2d");
		if (!ctx) return null;
		ctx.fillStyle = "#101112"; // JPEG has no transparency
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
		const shoot = (type: string) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.82));
		const webp = await shoot("image/webp");
		// Browsers that can't write WebP hand back a much larger PNG.
		return webp?.type === "image/webp" ? webp : await shoot("image/jpeg");
	} catch {
		return null;
	}
}

// ─── Export ─────────────────────────────────────────────────────────────────

export function isCstudioFileName(name: string): boolean {
	return name.trim().toLowerCase().endsWith(CSTUDIO_EXTENSION);
}

function cstudioFileName(name: string): string {
	const base = name
		.replace(/\.cstudio$/i, "")
		.replace(/[\u0000-\u001f<>:"/\\|?*]+/g, "-")
		.replace(/\s+/g, " ")
		.replace(/^[\s.-]+|[\s.-]+$/g, "")
		.slice(0, 100);
	return `${base || "enikk-scene"}${CSTUDIO_EXTENSION}`;
}

const thumbnailPath = (mime: string): string =>
	`thumbnail.${mime === "image/webp" ? "webp" : mime === "image/png" ? "png" : "jpg"}`;

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

/** Text and raw motion data shrink well. Media and models barely do, and would hold up the page. */
const packed = (bytes: Uint8Array, fileName: string): [Uint8Array, { level: 0 | 6 }] => [
	bytes,
	{ level: /\.(json|vmd|bvh|obj|gltf|svg)$/i.test(fileName) ? 6 : 0 },
];

/** Reports progress and lets the page draw it, as packing itself holds everything up. */
async function step(report: CstudioProgress | undefined, stage: string, progress: number): Promise<void> {
	if (!report) return;
	report(stage, progress);
	await new Promise((r) => setTimeout(r, 0));
}

export function captureScene(includeExportSettings: boolean): CstudioScene {
	const s = useStudioStore.getState();
	const base = s.exportSceneJson();
	const { loadedBytes: _l, totalBytes: _t, error: _e, ...stage3d } = base.stage.stage3d;
	const { detecting, ...beatSync } = s.beatSync;
	return {
		...base,
		stage: { ...base.stage, stage3d: { ...stage3d, status: "idle" } },
		activeId: s.activeId,
		timeline: { ...base.timeline, duration: s.timeline.duration },
		cameraView: s.cameraView,
		beatSync: {
			...beatSync,
			detecting: false,
			// Half-finished detection has no tempo yet, so it has to run again.
			activeTrackKey: detecting ? null : beatSync.activeTrackKey,
		},
		freeCamera: s.sceneBridge?.getCameraSnapshot?.() ?? undefined,
		exportSettings: includeExportSettings
			? { subject: s.exportSubject, current: { ...s.exportSettings }, other: s.otherExportSettings }
			: undefined,
	};
}

export async function exportCstudioArchive(options: CstudioExportOptions = {}): Promise<CstudioExportResult> {
	const {
		notes = "",
		includeMedia = true,
		includeJukebox = true,
		includeCustomStages = true,
		includeCustomDances = true,
		includeLocalModels = true,
		includeExportSettings = true,
		onProgress,
	} = options;
	const name = options.name?.trim() || "Enikk scene";

	// Taken together before anything is awaited, so edits made meanwhile can't split the scene.
	const scene = captureScene(includeExportSettings);
	const refs = sceneRefs();
	const counts = sceneCounts();
	const { localModels } = useStudioStore.getState();
	const audioNow = useAudioStore.getState();
	const audio: CstudioAudioState | null = includeJukebox
		? {
				activeTrack: audioNow.activeTrack,
				loop: audioNow.loop,
				currentTime: audioNow.currentTime,
				master: audioNow.master,
				bgm: audioNow.bgm,
				sfx: audioNow.sfx,
				muted: audioNow.muted,
			}
		: null;

	await step(onProgress, "Preparing scene", 0);
	const thumbnail =
		options.thumbnailBlob === undefined ? await captureViewportThumbnail() : options.thumbnailBlob;

	const files: Zippable = {};
	const warnings: string[] = [];
	const assets: CstudioAssetIndex = { media: [], stages: [], dances: [], localModels: [] };

	const leftOut = (what: string, count: number) => {
		if (count > 0) warnings.push(`${what} left out: ${count} ${count === 1 ? "file" : "files"}.`);
	};
	const total = refs.media.size + refs.danceIds.size + refs.modelIds.size + (refs.stageId ? 1 : 0);
	let done = 0;
	const next = (what: string) => step(onProgress, `Adding ${what}`, 0.05 + 0.65 * (done++ / Math.max(1, total)));

	if (includeMedia) {
		for (const [id, item] of refs.media) {
			await next(item.name);
			const file = await findMedia(id);
			const bytes = file && (await bytesOf(file.blob).catch(() => null));
			if (!bytes) {
				warnings.push(`"${file?.name ?? item.name}" couldn't be found, so it isn't in the file.`);
				continue;
			}
			const path = `assets/media/${id}`;
			files[path] = packed(bytes, file.name);
			assets.media.push({
				id,
				name: file.name,
				kind: mediaKindOf(item),
				mime: file.blob.type,
				bytes: bytes.length,
				path,
			});
		}
	} else leftOut("Director media", refs.media.size);

	if (refs.stageId && includeCustomStages) {
		const id = refs.stageId;
		await next(stageName(id));
		const record = await getUserStageRecord(id);
		if (record) {
			const { meta, packMeta, fileName, buffer, skyboxBuffer } = record;
			const path = `assets/stages/${id}/model`;
			files[path] = packed(new Uint8Array(buffer), fileName);
			const file: CstudioStageFile = {
				id,
				name: meta.name,
				fileName,
				meta,
				packMeta,
				bytes: buffer.byteLength,
				path,
			};
			if (skyboxBuffer) {
				const sky = {
					path: `assets/stages/${id}/skybox`,
					mime: record.skyboxMime ?? "image/webp",
					bytes: skyboxBuffer.byteLength,
				};
				files[sky.path] = packed(new Uint8Array(skyboxBuffer), "");
				file.skybox = sky;
			}
			assets.stages.push(file);
		} else warnings.push(`The 3D stage "${stageName(id)}" couldn't be found, so it isn't in the file.`);
	} else leftOut("Imported 3D stage", refs.stageId ? 1 : 0);

	if (includeCustomDances) {
		for (const id of refs.danceIds) {
			await next(danceName(id));
			const record = await getUserDanceRecord(id);
			if (!record) {
				warnings.push(`The dance "${danceName(id)}" couldn't be found, so it isn't in the file.`);
				continue;
			}
			const { meta, fileName, buffer } = record;
			const path = `assets/dances/${id}`;
			files[path] = packed(new Uint8Array(buffer), fileName);
			assets.dances.push({ id, name: meta.name, fileName, meta, bytes: buffer.byteLength, path });
		}
	} else leftOut("Imported dances", refs.danceIds.size);

	if (includeLocalModels) {
		for (const id of refs.modelIds) {
			const model = localModels[id];
			await next(model?.name ?? "model");
			// A file changed on disk since it was picked can't be read any more.
			const bytes = model && (await bytesOf(model.file).catch(() => null));
			if (!bytes) {
				warnings.push(`The model "${model?.name ?? id}" couldn't be read, so it isn't in the file.`);
				continue;
			}
			const path = `assets/models/${id}`;
			files[path] = packed(bytes, model.file.name);
			assets.localModels.push({
				id,
				name: model.name,
				fileName: model.file.name,
				mime: model.file.type,
				bytes: bytes.length,
				path,
			});
		}
	} else leftOut("Imported models", refs.modelIds.size);

	const entry = ({ id, name, bytes }: PackedFile) => ({ id, name, bytes });
	const [stage] = assets.stages;
	const inventory = {
		...counts,
		jukeboxTrack: audio?.activeTrack ?? null,
		mediaItems: assets.media.map((m) => ({ ...entry(m), kind: m.kind })),
		customStage: stage ? { ...entry(stage), bytes: stage.bytes + (stage.skybox?.bytes ?? 0) } : null,
		customDances: assets.dances.map(entry),
		localModels: assets.localModels.map(entry),
	};
	const manifest: CstudioManifest = {
		schema: CSTUDIO_SCHEMA,
		version: CSTUDIO_VERSION,
		name,
		notes,
		exportedAt: new Date().toISOString(),
		thumbnailMime: thumbnail ? thumbnail.type || "image/jpeg" : undefined,
		inventory: { ...inventory, totalAssetBytes: totalBytesOf(inventory) },
		assets,
		audio,
		scene,
		warnings,
	};
	files["manifest.json"] = packed(strToU8(JSON.stringify(manifest)), "manifest.json");
	if (thumbnail && manifest.thumbnailMime) {
		files[thumbnailPath(manifest.thumbnailMime)] = packed(await bytesOf(thumbnail), "");
	}

	await step(onProgress, "Packing", 0.7);
	const zip = zipSync(files);
	await step(onProgress, "Writing file", 0.9);
	const blob = new Blob([encodeCstudioBuffer(zip, { hasThumbnail: Boolean(thumbnail) })], {
		type: "application/octet-stream",
	});
	onProgress?.("Done", 1);
	return { blob, fileName: cstudioFileName(name), manifest, totalBytes: blob.size, warnings: [...warnings] };
}

export function downloadCstudioBlob(blob: Blob, fileName: string): void {
	const url = URL.createObjectURL(blob);
	const link = document.createElement("a");
	link.href = url;
	link.download = isCstudioFileName(fileName) ? fileName : `${fileName}${CSTUDIO_EXTENSION}`;
	document.body.appendChild(link);
	link.click();
	link.remove();
	// Large files take a while to be picked up.
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ─── Reading ────────────────────────────────────────────────────────────────

async function readInput(input: CstudioInput): Promise<Uint8Array> {
	if (input instanceof Uint8Array) return input;
	return input instanceof ArrayBuffer ? new Uint8Array(input) : bytesOf(input);
}

function unpack(payload: Uint8Array, wanted: (path: string) => boolean): Record<string, Uint8Array> {
	try {
		return unzipSync(payload, { filter: (file) => wanted(file.name) });
	} catch {
		throw new Error("This .cstudio file is damaged.");
	}
}

function readManifest(payload: Uint8Array): CstudioManifest {
	const bytes = unpack(payload, (path) => path === "manifest.json")["manifest.json"];
	let manifest: CstudioManifest | null = null;
	try {
		manifest = bytes ? (JSON.parse(strFromU8(bytes)) as CstudioManifest) : null;
	} catch {
		// reported below
	}
	const slots = manifest?.scene?.slots;
	if (
		manifest?.schema !== CSTUDIO_SCHEMA ||
		!manifest.assets ||
		!manifest.inventory ||
		!Array.isArray(slots) ||
		slots.length === 0 ||
		slots.some((s) => typeof s?.id !== "number" || typeof s.actor !== "string")
	) {
		throw new Error("This .cstudio file has no scene in it.");
	}
	const { media, stages, dances, localModels } = manifest.assets;
	return {
		...manifest,
		warnings: manifest.warnings ?? [],
		assets: {
			media: media ?? [],
			stages: stages ?? [],
			dances: dances ?? [],
			localModels: localModels ?? [],
		},
	};
}

/** Reads what's in a file without opening the scene. */
export async function inspectCstudioArchive(input: CstudioInput): Promise<CstudioInspection> {
	const file = await readInput(input);
	const { version, payload } = decodeCstudioBuffer(file);
	const manifest = readManifest(payload);
	const { thumbnailMime, assets } = manifest;
	let thumbnailBlob: Blob | null = null;
	if (thumbnailMime?.startsWith("image/")) {
		const path = thumbnailPath(thumbnailMime);
		const bytes = unpack(payload, (p) => p === path)[path];
		if (bytes) thumbnailBlob = new Blob([bytes as Uint8Array<ArrayBuffer>], { type: thumbnailMime });
	}
	return {
		version,
		manifest,
		thumbnailBlob,
		totalBytes: file.length,
		assetCount: assets.media.length + assets.stages.length + assets.dances.length + assets.localModels.length,
		warnings: [...manifest.warnings],
	};
}

// ─── Import ─────────────────────────────────────────────────────────────────

let stopSettling: (() => void) | null = null;

/**
 * While characters load, the timeline briefly shrinks to whatever clip is there, which cuts the
 * trim short. Once it's back to its saved length, the trim goes back on.
 */
function settleTrim({ duration, trimStart, trimEnd }: CstudioScene["timeline"]): void {
	stopSettling?.();
	stopSettling = null;
	if (trimStart <= 0.005 && trimEnd >= duration - 0.05) return;
	const stop = useStudioStore.subscribe((s, before) => {
		if (s.timeline.duration === before.timeline.duration) return;
		if (Math.abs(s.timeline.duration - duration) > 0.05) return;
		s.updateTimeline({ trimStart, trimEnd });
	});
	const timer = setTimeout(() => stopSettling?.(), TRIM_SETTLE_MS);
	stopSettling = () => {
		clearTimeout(timer);
		stop();
		stopSettling = null;
	};
}

export function applyScene(scene: CstudioScene, restoreExportSettings: boolean): void {
	const store = useStudioStore.getState();
	store.importSceneJson(scene);
	useStudioStore.setState((s) => {
		const view = scene.cameraView;
		const viewIsThere = view && (view.kind !== "camera" || s.director.cameras.some((c) => c.id === view.id));
		return {
			activeId: s.slots.some((slot) => slot.id === scene.activeId) ? scene.activeId : s.activeId,
			selectedProp: null,
			tetherCameraId: null,
			cameraView: viewIsThere ? view : s.cameraView,
			beatSync: { ...s.beatSync, ...scene.beatSync, detecting: false },
		};
	});
	const saved = scene.exportSettings;
	if (restoreExportSettings && saved) {
		useStudioStore.setState((s) => ({
			exportSubject: saved.subject,
			exportSettings: { ...s.exportSettings, ...saved.current },
			otherExportSettings: saved.other && { ...s.exportSettings, ...saved.other },
		}));
	}
	if (scene.timeline) settleTrim(scene.timeline);
	const { sceneBridge } = useStudioStore.getState();
	sceneBridge?.reloadAssets?.();
	if (scene.freeCamera) sceneBridge?.restoreCamera?.(scene.freeCamera);
}

export function applyAudio(audio: CstudioAudioState, autoPlay: boolean): void {
	const store = useAudioStore.getState();
	const before = store.activeTrack?.bgm;
	store.setMuted(Boolean(audio.muted));
	for (const channel of ["master", "bgm", "sfx"] as const) {
		if (Number.isFinite(audio[channel])) store.setVolume(channel, audio[channel]);
	}
	store.setLoop(audio.loop !== false);
	const track = audio.activeTrack;
	store.selectTrack(track, autoPlay);

	// The player belongs to the app and loads the song a moment from now.
	const player =
		typeof document === "undefined" ? null : (document.getElementById("enikk-bgm-audio") as HTMLAudioElement | null);
	if (!track || !player) return;
	const seek = () => {
		if (useAudioStore.getState().activeTrack?.bgm === track.bgm) player.currentTime = audio.currentTime || 0;
	};
	if (before === track.bgm && player.readyState >= 1) seek();
	else if (audio.currentTime > 0) player.addEventListener("loadedmetadata", seek, { once: true });
}

/**
 * Opens a scene, replacing the current one. The file is checked in full before anything changes;
 * a single asset that can't be restored becomes a warning.
 */
export async function importCstudioArchive(
	input: CstudioInput,
	options: CstudioImportOptions = {},
): Promise<CstudioImportResult> {
	const {
		restoreJukebox = true,
		restoreMedia = true,
		restoreCustomAssets = true,
		restoreExportSettings = false,
		autoPlayAudio = false,
		onProgress,
	} = options;

	await step(onProgress, "Reading file", 0);
	const { payload } = decodeCstudioBuffer(await readInput(input));
	const manifest = readManifest(payload);
	const warnings = [...manifest.warnings];

	const media = restoreMedia ? manifest.assets.media : [];
	const { stages, dances, localModels } = restoreCustomAssets
		? manifest.assets
		: { stages: [], dances: [], localModels: [] };

	await step(onProgress, "Unpacking", 0.1);
	const wanted = new Set(
		[...media, ...stages, ...dances, ...localModels, ...stages.flatMap((s) => s.skybox ?? [])].map((f) => f.path),
	);
	const files = unpack(payload, (path) => wanted.has(path));
	const take = (path: string, bytes: number): Uint8Array<ArrayBuffer> | null => {
		const file = files[path];
		return file?.length === bytes ? (file as Uint8Array<ArrayBuffer>) : null;
	};
	const bufferOf = (bytes: Uint8Array<ArrayBuffer>): ArrayBuffer =>
		bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;

	const restored = { media: 0, stages: 0, dances: 0, localModels: 0 };
	const unkept: string[] = [];
	const total = media.length + stages.length + dances.length + localModels.length;
	let done = 0;
	/** One asset. `idPrefix` keeps a file from passing itself off as something built in. */
	const restore = async <F extends PackedFile>(
		kind: keyof typeof restored,
		file: F,
		idPrefix: string,
		put: (file: F, bytes: Uint8Array<ArrayBuffer>) => Promise<void> | void,
	) => {
		await step(onProgress, `Restoring ${file.name}`, 0.25 + 0.65 * (done++ / total));
		const bytes = file.id.startsWith(idPrefix) ? take(file.path, file.bytes) : null;
		if (!bytes) {
			warnings.push(`"${file.name}" is missing from the file.`);
			return;
		}
		try {
			await put(file, bytes);
			restored[kind]++;
		} catch (err) {
			warnings.push(err instanceof Error ? err.message : `"${file.name}" couldn't be restored.`);
		}
	};

	for (const file of media) {
		await restore("media", file, "", async ({ id, name, mime }, bytes) => {
			const blob = new Blob([bytes], { type: mime });
			if (!(await saveMedia({ id, name, blob }))) unkept.push(name);
			await mediaPlayback.hydrate(id, blob, name);
		});
	}
	for (const file of stages) {
		await restore("stages", file, STAGE_PREFIX, async ({ id, name, fileName, packMeta, skybox }, bytes) => {
			const record: StoredStageRecord = {
				meta: { ...file.meta, id },
				buffer: bufferOf(bytes),
				fileName,
				packMeta,
			};
			const sky = skybox && take(skybox.path, skybox.bytes);
			if (sky) {
				record.skyboxBuffer = bufferOf(sky);
				record.skyboxMime = skybox.mime;
			} else if (skybox) warnings.push(`The sky of "${name}" is missing from the file.`);
			if (!(await keepUserStage(record))) unkept.push(name);
			useStudioStore.getState().addUserStage(record.meta);
		});
	}
	for (const file of dances) {
		await restore("dances", file, DANCE_PREFIX, async ({ id, name, fileName }, bytes) => {
			const record: StoredDanceRecord = { meta: { ...file.meta, id }, buffer: bufferOf(bytes), fileName };
			if (!(await keepUserDance(record))) unkept.push(name);
			useStudioStore.getState().addUserDance(record.meta);
		});
	}
	for (const file of localModels) {
		await restore("localModels", file, MODEL_PREFIX, ({ id, name, fileName, mime }, bytes) => {
			useStudioStore.getState().restoreLocalModel({
				id,
				name,
				file: new File([bytes], fileName, { type: mime }),
				size: bytes.length,
			});
		});
	}
	if (unkept.length > 0) {
		warnings.push(
			`This browser wouldn't store ${unkept.map((n) => `"${n}"`).join(", ")}. They'll be gone after a reload, so keep the .cstudio file.`,
		);
	}

	await step(onProgress, "Opening scene", 0.95);
	applyScene(manifest.scene, restoreExportSettings);
	const audio = restoreJukebox ? manifest.audio : null;
	if (audio) applyAudio(audio, autoPlayAudio);
	onProgress?.("Done", 1);

	return {
		manifest,
		restored: {
			slots: manifest.scene.slots.length,
			props: manifest.scene.props?.length ?? 0,
			...restored,
			jukeboxTrack: audio?.activeTrack?.name ?? null,
		},
		warnings,
	};
}
