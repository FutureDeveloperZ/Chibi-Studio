import type { CustomDanceEntry, CustomStage3DEntry, Stage3DPackMeta } from "../types/studio";

const DB_NAME = "enikk-chibi-studio-user-assets";
const DB_VERSION = 2;
const STORE_DANCES = "dances";
const STORE_STAGES = "stages";
const STORE_MEDIA = "media";

export interface StoredDanceRecord {
	meta: CustomDanceEntry;
	buffer: ArrayBuffer;
	fileName: string;
}

export interface StoredStageRecord {
	meta: CustomStage3DEntry;
	buffer: ArrayBuffer;
	fileName: string;
	packMeta?: Stage3DPackMeta;
	skyboxBuffer?: ArrayBuffer;
	skyboxMime?: string;
}

/** A picture, video or sound the user added to a scene. */
export interface StoredMediaRecord {
	id: string;
	name: string;
	blob: Blob;
}

/** Files the browser wouldn't store (private window, no space left). They last until the page closes. */
const heldDances = new Map<string, StoredDanceRecord>();
const heldStages = new Map<string, StoredStageRecord>();

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
	if (typeof indexedDB === "undefined") return Promise.resolve(null);
	if (dbPromise) return dbPromise;

	dbPromise = new Promise((resolve) => {
		try {
			const req = indexedDB.open(DB_NAME, DB_VERSION);
			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains(STORE_DANCES)) {
					db.createObjectStore(STORE_DANCES, { keyPath: "meta.id" });
				}
				if (!db.objectStoreNames.contains(STORE_STAGES)) {
					db.createObjectStore(STORE_STAGES, { keyPath: "meta.id" });
				}
				if (!db.objectStoreNames.contains(STORE_MEDIA)) {
					db.createObjectStore(STORE_MEDIA, { keyPath: "id" });
				}
			};
			req.onsuccess = () => {
				const db = req.result;
				// Let a newer version of the studio in another tab upgrade the database.
				db.onversionchange = () => {
					db.close();
					dbPromise = null;
				};
				dbPromise = Promise.resolve(db); // in case it was blocked until now
				resolve(db);
			};
			req.onerror = () => resolve(null);
			// An older studio in another tab is holding the database, and may never let go. Carry on
			// without it; `onsuccess` still runs once that tab is closed.
			req.onblocked = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
	return dbPromise;
}

export async function sha12Hex(buf: ArrayBuffer): Promise<string> {
	if (typeof crypto !== "undefined" && crypto.subtle) {
		const digest = await crypto.subtle.digest("SHA-256", buf);
		const arr = new Uint8Array(digest);
		let hex = "";
		for (let i = 0; i < 6; i++) {
			hex += arr[i].toString(16).padStart(2, "0");
		}
		return hex;
	}
	// Fallback deterministic hash for non-secure contexts
	const bytes = new Uint8Array(buf);
	let h1 = 0x811c9dc5;
	let h2 = 0x1000193;
	const step = Math.max(1, Math.floor(bytes.length / 4096));
	for (let i = 0; i < bytes.length; i += step) {
		h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
		h2 = Math.imul(h2 ^ bytes[bytes.length - 1 - i], 0x85ebca6b) >>> 0;
	}
	return (
		h1.toString(16).padStart(8, "0") +
		(h2 >>> 16).toString(16).padStart(4, "0")
	);
}

export async function saveUserDance(record: StoredDanceRecord): Promise<void> {
	const db = await openDb();
	if (!db) {
		heldDances.set(record.meta.id, record);
		return;
	}
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_DANCES, "readwrite");
		tx.objectStore(STORE_DANCES).put(record);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error("Failed saving dance"));
		tx.onabort = () => reject(tx.error ?? new Error("Failed saving dance"));
	});
}

/** Like `saveUserDance`, but the dance stays usable either way. Resolves whether it will outlast the page. */
export async function keepUserDance(record: StoredDanceRecord): Promise<boolean> {
	try {
		await saveUserDance(record);
	} catch {
		heldDances.set(record.meta.id, record);
	}
	return !heldDances.has(record.meta.id);
}

export async function listUserDances(): Promise<CustomDanceEntry[]> {
	const db = await openDb();
	if (!db) return [];
	return new Promise((resolve) => {
		const tx = db.transaction(STORE_DANCES, "readonly");
		const req = tx.objectStore(STORE_DANCES).getAll();
		req.onsuccess = () => {
			const rows = (req.result as StoredDanceRecord[] | undefined) ?? [];
			resolve(
				rows
					.map((r) => r.meta)
					.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
			);
		};
		req.onerror = () => resolve([]);
	});
}

export async function getUserDanceRecord(id: string): Promise<StoredDanceRecord | null> {
	const held = heldDances.get(id);
	if (held) return held;
	const db = await openDb();
	if (!db) return null;
	return new Promise((resolve) => {
		const tx = db.transaction(STORE_DANCES, "readonly");
		const req = tx.objectStore(STORE_DANCES).get(id);
		req.onsuccess = () => resolve((req.result as StoredDanceRecord | undefined) ?? null);
		req.onerror = () => resolve(null);
	});
}

export async function deleteUserDanceRecord(id: string): Promise<void> {
	heldDances.delete(id);
	const db = await openDb();
	if (!db) return;
	await new Promise<void>((resolve) => {
		const tx = db.transaction(STORE_DANCES, "readwrite");
		tx.objectStore(STORE_DANCES).delete(id);
		tx.oncomplete = () => resolve();
		tx.onerror = () => resolve();
	});
}

export async function saveUserStage(record: StoredStageRecord): Promise<void> {
	const db = await openDb();
	if (!db) {
		heldStages.set(record.meta.id, record);
		return;
	}
	await new Promise<void>((resolve, reject) => {
		const tx = db.transaction(STORE_STAGES, "readwrite");
		tx.objectStore(STORE_STAGES).put(record);
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error("Failed saving 3D stage"));
		tx.onabort = () => reject(tx.error ?? new Error("Failed saving 3D stage"));
	});
}

/** Like `saveUserStage`, but the stage stays usable either way. Resolves whether it will outlast the page. */
export async function keepUserStage(record: StoredStageRecord): Promise<boolean> {
	try {
		await saveUserStage(record);
	} catch {
		heldStages.set(record.meta.id, record);
	}
	return !heldStages.has(record.meta.id);
}

export async function listUserStages(): Promise<CustomStage3DEntry[]> {
	const db = await openDb();
	if (!db) return [];
	return new Promise((resolve) => {
		const tx = db.transaction(STORE_STAGES, "readonly");
		const req = tx.objectStore(STORE_STAGES).getAll();
		req.onsuccess = () => {
			const rows = (req.result as StoredStageRecord[] | undefined) ?? [];
			resolve(
				rows
					.map((r) => r.meta)
					.sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0)),
			);
		};
		req.onerror = () => resolve([]);
	});
}

export async function getUserStageRecord(id: string): Promise<StoredStageRecord | null> {
	const held = heldStages.get(id);
	if (held) return held;
	const db = await openDb();
	if (!db) return null;
	return new Promise((resolve) => {
		const tx = db.transaction(STORE_STAGES, "readonly");
		const req = tx.objectStore(STORE_STAGES).get(id);
		req.onsuccess = () => resolve((req.result as StoredStageRecord | undefined) ?? null);
		req.onerror = () => resolve(null);
	});
}

export async function deleteUserStageRecord(id: string): Promise<void> {
	heldStages.delete(id);
	const db = await openDb();
	if (!db) return;
	await new Promise<void>((resolve) => {
		const tx = db.transaction(STORE_STAGES, "readwrite");
		tx.objectStore(STORE_STAGES).delete(id);
		tx.oncomplete = () => resolve();
		tx.onerror = () => resolve();
	});
}

/** Resolves `false` when the browser wouldn't keep the file (private window, no space left). */
export async function saveMedia(record: StoredMediaRecord): Promise<boolean> {
	const db = await openDb();
	if (!db) return false;
	return new Promise((resolve) => {
		const tx = db.transaction(STORE_MEDIA, "readwrite");
		tx.objectStore(STORE_MEDIA).put(record);
		tx.oncomplete = () => resolve(true);
		tx.onerror = () => resolve(false);
		tx.onabort = () => resolve(false);
	});
}

export async function getMedia(id: string): Promise<StoredMediaRecord | null> {
	const db = await openDb();
	if (!db) return null;
	return new Promise((resolve) => {
		const tx = db.transaction(STORE_MEDIA, "readonly");
		const req = tx.objectStore(STORE_MEDIA).get(id);
		req.onsuccess = () => resolve((req.result as StoredMediaRecord | undefined) ?? null);
		req.onerror = () => resolve(null);
	});
}
