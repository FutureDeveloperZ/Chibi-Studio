import { useAudioStore } from "../store/useAudioStore";
import { useStudioStore } from "../store/useStudioStore";
import type {
	AutosaveLocalModelRecord,
	AutosaveSnapshotMeta,
	AutosaveSnapshotRecord,
	AutosaveStorageAdapter,
} from "../types/autosave";
import type { LocalModelEntry } from "../types/studio";
import {
	applyAudio,
	applyScene,
	captureScene,
	captureViewportThumbnail,
	type CstudioAudioState,
	type CstudioScene,
} from "./cstudioArchive";

export const AUTOSAVE_DB_NAME = "enikk-chibi-studio-autosave";
export const AUTOSAVE_DB_VERSION = 1;
export const AUTOSAVE_LATEST_ID = "latest";
/** How many recovery checkpoints are kept before the oldest goes. */
export const MAX_CHECKPOINTS = 8;

const SNAPSHOTS = "snapshots";
const MODELS = "localModels";
const MODEL_PREFIX = "local:";

const UNAVAILABLE = "This browser can't store autosaves. Save a .cstudio file to keep your scene.";
const NO_SPACE = "There's no space left for autosaves. Delete old checkpoints or free up browser storage.";

// ─── Database ───────────────────────────────────────────────────────────────

let dbPromise: Promise<IDBDatabase | null> | null = null;

function isAvailable(): boolean {
	try {
		return typeof indexedDB !== "undefined" && indexedDB !== null;
	} catch {
		return false; // sandboxed pages throw on the mere mention of it
	}
}

function openDb(): Promise<IDBDatabase | null> {
	if (!isAvailable()) return Promise.resolve(null);
	if (dbPromise) return dbPromise;
	const opening = new Promise<IDBDatabase | null>((resolve) => {
		const forget = () => {
			if (dbPromise === opening) dbPromise = null;
		};
		const fail = () => {
			forget(); // the next call tries again
			resolve(null);
		};
		// Never synchronously, so `opening` is set by the time anything here fails.
		queueMicrotask(() => {
			try {
				const req = indexedDB.open(AUTOSAVE_DB_NAME, AUTOSAVE_DB_VERSION);
				req.onupgradeneeded = () => {
					const db = req.result;
					if (!db.objectStoreNames.contains(SNAPSHOTS)) db.createObjectStore(SNAPSHOTS, { keyPath: "meta.id" });
					if (!db.objectStoreNames.contains(MODELS)) db.createObjectStore(MODELS, { keyPath: "id" });
				};
				req.onsuccess = () => {
					const db = req.result;
					// Let a newer version of the studio in another tab upgrade the database.
					db.onversionchange = () => {
						db.close();
						forget();
					};
					db.onclose = forget;
					resolve(db);
				};
				req.onerror = fail;
			} catch {
				fail();
			}
		});
	});
	dbPromise = opening;
	return opening;
}

interface Stores {
	snapshots: IDBObjectStore;
	models: IDBObjectStore;
}

/**
 * Runs `work` in one transaction over both stores: all of it is kept, or none. `work` may only
 * await requests made here. Without a database, `work` doesn't run and the result is `null`.
 */
async function transact<T>(mode: IDBTransactionMode, work: (stores: Stores) => Promise<T>): Promise<T | null> {
	const begin = async () => (await openDb())?.transaction([SNAPSHOTS, MODELS], mode) ?? null;
	const tx = await begin().catch(() => {
		dbPromise = null; // the browser closed the connection behind our back
		return begin();
	});
	if (!tx) return null;
	const finished = new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onabort = () => reject(tx.error ?? new Error("The autosave was interrupted."));
	});
	finished.catch(() => {}); // reported below
	try {
		const result = await work({ snapshots: tx.objectStore(SNAPSHOTS), models: tx.objectStore(MODELS) });
		await finished;
		return result;
	} catch (err) {
		// If the browser ended it, this says why, where the requests only say that it ended.
		const cause = tx.error ?? err;
		try {
			tx.abort();
		} catch {
			// already over
		}
		throw cause;
	}
}

function ask<T>(req: IDBRequest<T>): Promise<T> {
	return new Promise((resolve, reject) => {
		req.onsuccess = () => resolve(req.result);
		req.onerror = () => reject(req.error);
	});
}

const allSnapshots = (store: IDBObjectStore) => ask(store.getAll() as IDBRequest<AutosaveSnapshotRecord[]>);

let lastWrite: Promise<unknown> = Promise.resolve();

/** One change at a time, so a cleanup can't take a model that a save is counting on. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
	const run = lastWrite.then(work);
	lastWrite = run.catch(() => {});
	return run;
}

/** Deletes stored models that no snapshot uses. */
async function dropOrphanModels({ snapshots, models }: Stores): Promise<void> {
	const used = new Set((await allSnapshots(snapshots)).flatMap((r) => r.meta.localModelIds));
	const orphans = (await ask(models.getAllKeys())).filter((id) => !used.has(String(id)));
	await Promise.all(orphans.map((id) => ask(models.delete(id))));
}

/** Deletes the oldest checkpoints. `keepId` is never one of them, even if the clock was set back. */
async function pruneCheckpoints(
	stores: Stores,
	howMany: (count: number) => number,
	keepId?: string,
): Promise<void> {
	const checkpoints = (await allSnapshots(stores.snapshots))
		.map((r) => r.meta)
		.filter((m) => m.kind === "checkpoint");
	const oldest = checkpoints.filter((m) => m.id !== keepId).sort((a, b) => a.savedAt - b.savedAt);
	const doomed = oldest.slice(0, Math.max(0, howMany(checkpoints.length)));
	if (doomed.length === 0) return;
	await Promise.all(doomed.map((m) => ask(stores.snapshots.delete(m.id))));
	await dropOrphanModels(stores);
}

// ─── Capture ────────────────────────────────────────────────────────────────

function modelIdsOf({ slots, props, director }: CstudioScene): string[] {
	const ids = [
		...slots.flatMap((s) => [s.actor, s.motion, s.weapon.donorId, s.accessory.donorId]),
		...props.map((p) => p.localFileId),
		...(director?.danceCues ?? []).map((c) => c.motionId),
	];
	return [...new Set(ids.filter((id): id is string => Boolean(id?.startsWith(MODEL_PREFIX))))];
}

function captureAudio(): CstudioAudioState {
	const { activeTrack, loop, currentTime, master, bgm, sfx, muted } = useAudioStore.getState();
	return { activeTrack, loop, currentTime, master, bgm, sfx, muted };
}

function stageNameOf({ stage }: CstudioScene): string | null {
	if (stage.background === "gallery") return stage.galleryLabel;
	const { activeId, activeName } = stage.stage3d;
	if (stage.background !== "stage3d" || !activeId) return null;
	return activeName ?? useStudioStore.getState().userStages.find((s) => s.id === activeId)?.name ?? null;
}

function labelFor({ slots, director }: CstudioScene, stageName: string | null): string {
	const { variantMap, localModels } = useStudioStore.getState();
	const [{ actor }] = slots;
	const cast =
		slots.length > 1
			? `${slots.length} Chibis`
			: (variantMap[actor]?.name ?? localModels[actor]?.name ?? (actor.startsWith(MODEL_PREFIX) ? "Local GLB" : actor));
	const directed = Boolean(director?.danceCues?.length || director?.items?.length);
	const where = stageName ?? (directed ? "Director" : null);
	return where ? `${cast} — ${where}` : `${cast} Scene`;
}

/** Without the models, which are stored once and shared between snapshots. */
function sizeOf({ scene, audio, thumbnailBlob }: Omit<AutosaveSnapshotRecord, "meta">): number {
	return new Blob([JSON.stringify({ scene, audio })]).size + (thumbnailBlob?.size ?? 0);
}

let lastSavedAt = 0;

/** The time now, but never the same twice, so snapshots always have an order. */
function timestamp(): number {
	const now = Date.now();
	const ahead = lastSavedAt - now;
	// Far ahead means the clock was set back, and then the new time is the one to follow.
	lastSavedAt = ahead >= 0 && ahead < 1000 ? lastSavedAt + 1 : now;
	return lastSavedAt;
}

// ─── Saving ─────────────────────────────────────────────────────────────────

/** Reads the models that aren't stored yet. One whose file has gone is skipped; restoring warns about it. */
async function readNewModels(
	ids: string[],
	localModels: Record<string, LocalModelEntry>,
): Promise<AutosaveLocalModelRecord[]> {
	if (ids.length === 0) return [];
	const stored = new Set(await transact("readonly", ({ models }) => ask(models.getAllKeys())));
	const records = await Promise.all(
		ids.map(async (id): Promise<AutosaveLocalModelRecord | null> => {
			const model = localModels[id];
			if (!model || stored.has(id)) return null;
			const { name, file } = model;
			// Copied, as the browser may otherwise only store a link to a file on disk.
			const bytes = await file.arrayBuffer().catch(() => null);
			if (!bytes) return null;
			const blob = new Blob([bytes], { type: file.type });
			return { id, name, fileName: file.name, mime: file.type, blob, bytes: blob.size, updatedAt: Date.now() };
		}),
	);
	return records.filter((r) => r !== null);
}

async function write(record: AutosaveSnapshotRecord, newModels: AutosaveLocalModelRecord[]): Promise<void> {
	const { id, kind, localModelIds } = record.meta;
	const saved = await transact("readwrite", async (stores) => {
		const { snapshots, models } = stores;
		const before = await ask(snapshots.get(id) as IDBRequest<AutosaveSnapshotRecord | undefined>);
		await Promise.all([...newModels.map((m) => ask(models.put(m))), ask(snapshots.put(record))]);
		if (kind === "checkpoint") await pruneCheckpoints(stores, (count) => count - MAX_CHECKPOINTS, id);
		if (before?.meta.localModelIds.some((m) => !localModelIds.includes(m))) await dropOrphanModels(stores);
		return true;
	});
	if (!saved) throw new Error(UNAVAILABLE);
}

const isQuotaError = (err: unknown): boolean => (err as { name?: string } | null)?.name === "QuotaExceededError";

const saveCurrentState: AutosaveStorageAdapter["saveCurrentState"] = async (options = {}) => {
	const { kind = "latest" } = options;
	const { reason = kind === "checkpoint" ? "checkpoint" : "auto", captureThumbnail = kind === "checkpoint" } = options;
	if (!isAvailable()) throw new Error(UNAVAILABLE);

	// Taken together before anything is awaited, so edits made meanwhile can't split the scene.
	const scene = captureScene(true);
	const audio = captureAudio();
	const { localModels } = useStudioStore.getState();
	const savedAt = timestamp();
	const localModelIds = modelIdsOf(scene);
	const stageName = stageNameOf(scene);
	const label = options.label?.trim() || labelFor(scene, stageName);
	const thumbnail = captureThumbnail ? captureViewportThumbnail() : null;

	const recordWith = (thumbnailBlob: Blob | null): AutosaveSnapshotRecord => ({
		meta: {
			id:
				kind === "checkpoint" ? `cp-${savedAt}-${Math.random().toString(36).slice(2, 8)}` : AUTOSAVE_LATEST_ID,
			kind,
			label,
			savedAt,
			reason,
			bytes: sizeOf({ scene, audio, thumbnailBlob }),
			castCount: scene.slots.length,
			propCount: scene.props.length,
			directorCueCount: scene.director?.danceCues?.length ?? 0,
			directorItemCount: scene.director?.items?.length ?? 0,
			jukeboxTrackName: audio.activeTrack?.name ?? null,
			stageName,
			localModelIds,
			hasThumbnail: thumbnailBlob !== null,
		},
		scene,
		audio,
		thumbnailBlob,
	});

	return inTurn(async () => {
		const attempt = async (thumbnailBlob: Blob | null) => {
			const record = recordWith(thumbnailBlob);
			await write(record, await readNewModels(localModelIds, localModels));
			return record.meta;
		};
		try {
			return await attempt(await thumbnail);
		} catch (err) {
			if (!isQuotaError(err)) throw err;
		}
		// Out of space: once more without the picture, and with the oldest checkpoint gone. That goes in
		// its own transaction, as the space only counts as free once it's committed.
		await transact("readwrite", (stores) => pruneCheckpoints(stores, () => 1)).catch(() => {});
		try {
			return await attempt(null);
		} catch (err) {
			throw isQuotaError(err) ? new Error(NO_SPACE, { cause: err }) : err;
		}
	});
};

// ─── Reading ────────────────────────────────────────────────────────────────

const getSnapshot: AutosaveStorageAdapter["getSnapshot"] = async (id) =>
	(await transact("readonly", ({ snapshots }) =>
		ask(snapshots.get(id) as IDBRequest<AutosaveSnapshotRecord | undefined>),
	)) ?? null;

const listSnapshots: AutosaveStorageAdapter["listSnapshots"] = async () => {
	const records = (await transact("readonly", ({ snapshots }) => allSnapshots(snapshots))) ?? [];
	const isLatest = (m: AutosaveSnapshotMeta) => Number(m.kind === "latest");
	return records.map((r) => r.meta).sort((a, b) => isLatest(b) - isLatest(a) || b.savedAt - a.savedAt);
};

const getStats: AutosaveStorageAdapter["getStats"] = async () => {
	const stats = await transact("readonly", async ({ snapshots, models }) => {
		const [saves, files] = await Promise.all([
			allSnapshots(snapshots),
			ask(models.getAll() as IDBRequest<AutosaveLocalModelRecord[]>),
		]);
		const sizes = [...saves.map((r) => r.meta.bytes), ...files.map((f) => f.bytes)];
		return {
			snapshotCount: saves.length,
			localModelCount: files.length,
			totalBytes: sizes.reduce((sum, bytes) => sum + bytes, 0),
		};
	});
	return stats ?? { snapshotCount: 0, localModelCount: 0, totalBytes: 0 };
};

// ─── Deleting ───────────────────────────────────────────────────────────────

const deleteSnapshot: AutosaveStorageAdapter["deleteSnapshot"] = (id) =>
	inTurn(async () => {
		await transact("readwrite", async (stores) => {
			await ask(stores.snapshots.delete(id));
			await dropOrphanModels(stores);
		});
	});

const clearAll: AutosaveStorageAdapter["clearAll"] = () =>
	inTurn(async () => {
		await transact("readwrite", async ({ snapshots, models }) => {
			await Promise.all([ask(snapshots.clear()), ask(models.clear())]);
		});
	});

// ─── Restoring ──────────────────────────────────────────────────────────────

const restoreSnapshot: AutosaveStorageAdapter["restoreSnapshot"] = async (id, { autoPlayAudio = false } = {}) => {
	// All read before anything changes, so a failed restore leaves the open scene alone.
	const found = await transact("readonly", async ({ snapshots, models }) => {
		const record = await ask(snapshots.get(id) as IDBRequest<AutosaveSnapshotRecord | undefined>);
		if (!record) return null;
		const files = await Promise.all(
			record.meta.localModelIds.map((modelId) =>
				ask(models.get(modelId) as IDBRequest<AutosaveLocalModelRecord | undefined>),
			),
		);
		return { record, files };
	});
	if (!found) throw new Error("That autosave couldn't be found. It may have been deleted.");
	const { meta, scene, audio } = found.record;
	if (!Array.isArray(scene?.slots) || scene.slots.length === 0) throw new Error("That autosave is damaged.");

	const warnings: string[] = [];
	let restoredLocalModels = 0;
	const { localModels, restoreLocalModel } = useStudioStore.getState();
	meta.localModelIds.forEach((modelId, i) => {
		const model = found.files[i];
		if (model) {
			const file = new File([model.blob], model.fileName, { type: model.mime });
			restoreLocalModel({ id: modelId, name: model.name, file, size: model.bytes });
			restoredLocalModels++;
		} else if (!localModels[modelId]) {
			warnings.push(`An imported model (${modelId}) wasn't in the autosave. Add its file again to see it.`);
		}
	});
	applyScene(scene, true);
	if (audio) applyAudio(audio, autoPlayAudio);
	return { meta, restoredLocalModels, warnings };
};

export const autosaveStorage: AutosaveStorageAdapter = {
	isAvailable,
	saveCurrentState,
	getSnapshot,
	listSnapshots,
	deleteSnapshot,
	clearAll,
	getStats,
	restoreSnapshot,
};
