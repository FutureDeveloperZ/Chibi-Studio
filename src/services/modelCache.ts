const DB_NAME = "nikke-rig-studio-cache";
const DB_VERSION = 1;
const STORE_BUFFERS = "buffers";
const STORE_ENTRIES = "entries";
const INDEX_TOUCHED = "touched";

export const CACHE_LIMIT_BYTES = 500 * 1024 * 1024; // 500 MiB

interface CacheEntryRecord {
	key: string;
	bytes: number;
	touched: number;
}

export interface CacheStats {
	count: number;
	bytes: number;
	limitBytes: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

/**
 * Validates the 4-byte "SDP1" magic header (0x53 0x44 0x50 0x31)
 * so Cloudflare Pages HTML fallback pages or truncated downloads never poison the cache.
 */
export function isValidSdp1Buffer(buf: ArrayBuffer | null | undefined): buf is ArrayBuffer {
	if (!buf || !(buf instanceof ArrayBuffer) || buf.byteLength < 12) {
		return false;
	}
	const bytes = new Uint8Array(buf, 0, 4);
	return (
		bytes[0] === 0x53 && // 'S'
		bytes[1] === 0x44 && // 'D'
		bytes[2] === 0x50 && // 'P'
		bytes[3] === 0x31 // '1'
	);
}

function isIndexedDbAvailable(): boolean {
	try {
		return typeof indexedDB !== "undefined" && indexedDB !== null;
	} catch {
		return false;
	}
}

function openCacheDb(): Promise<IDBDatabase | null> {
	if (!isIndexedDbAvailable()) {
		return Promise.resolve(null);
	}
	if (dbPromise) {
		return dbPromise;
	}

	dbPromise = new Promise<IDBDatabase | null>((resolve) => {
		try {
			const req = indexedDB.open(DB_NAME, DB_VERSION);

			req.onupgradeneeded = () => {
				const db = req.result;
				if (!db.objectStoreNames.contains(STORE_BUFFERS)) {
					db.createObjectStore(STORE_BUFFERS);
				}
				if (!db.objectStoreNames.contains(STORE_ENTRIES)) {
					const entriesStore = db.createObjectStore(STORE_ENTRIES, { keyPath: "key" });
					entriesStore.createIndex(INDEX_TOUCHED, "touched", { unique: false });
				}
			};

			req.onsuccess = () => {
				const db = req.result;
				db.onversionchange = () => {
					db.close();
					dbPromise = null;
				};
				db.onclose = () => {
					dbPromise = null;
				};
				resolve(db);
			};

			req.onerror = () => {
				dbPromise = null;
				resolve(null);
			};

			req.onblocked = () => {
				dbPromise = null;
				resolve(null);
			};
		} catch {
			dbPromise = null;
			resolve(null);
		}
	});

	return dbPromise;
}

function reqToPromise<T>(request: IDBRequest<T>): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
	});
}

function txDone(tx: IDBTransaction): Promise<void> {
	return new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve();
		tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
		tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
	});
}

export async function getCachedPack(key: string): Promise<ArrayBuffer | null> {
	const db = await openCacheDb();
	if (!db) return null;

	try {
		const tx = db.transaction([STORE_BUFFERS, STORE_ENTRIES], "readwrite");
		const buffersStore = tx.objectStore(STORE_BUFFERS);
		const entriesStore = tx.objectStore(STORE_ENTRIES);

		const raw = await reqToPromise<unknown>(buffersStore.get(key));
		if (!(raw instanceof ArrayBuffer) || !isValidSdp1Buffer(raw)) {
			// Purge any corrupted or non-SDP1 stale record
			if (raw !== undefined) {
				buffersStore.delete(key);
				entriesStore.delete(key);
				await txDone(tx).catch(() => {});
			}
			return null;
		}

		const updatedEntry: CacheEntryRecord = {
			key,
			bytes: raw.byteLength,
			touched: Date.now(),
		};
		entriesStore.put(updatedEntry);
		await txDone(tx).catch(() => {});

		return raw;
	} catch {
		return null;
	}
}

async function evictToQuota(db: IDBDatabase, protectKey: string, limitBytes: number): Promise<void> {
	const tx = db.transaction([STORE_BUFFERS, STORE_ENTRIES], "readwrite");
	const buffersStore = tx.objectStore(STORE_BUFFERS);
	const entriesStore = tx.objectStore(STORE_ENTRIES);

	const allEntries = await reqToPromise<CacheEntryRecord[]>(entriesStore.getAll());
	let totalBytes = 0;
	for (const rec of allEntries) {
		totalBytes += rec.bytes || 0;
	}

	if (totalBytes <= limitBytes) {
		await txDone(tx);
		return;
	}

	const touchedIndex = entriesStore.index(INDEX_TOUCHED);
	await new Promise<void>((resolve, reject) => {
		const cursorReq = touchedIndex.openCursor(null, "next");
		cursorReq.onsuccess = () => {
			const cursor = cursorReq.result;
			if (!cursor || totalBytes <= limitBytes) {
				resolve();
				return;
			}
			const rec = cursor.value as CacheEntryRecord;
			if (rec.key !== protectKey) {
				buffersStore.delete(rec.key);
				cursor.delete();
				totalBytes -= rec.bytes || 0;
			}
			cursor.continue();
		};
		cursorReq.onerror = () => reject(cursorReq.error ?? new Error("Eviction cursor failed"));
	});

	await txDone(tx);
}

export async function putCachedPack(key: string, buf: ArrayBuffer): Promise<void> {
	if (!isValidSdp1Buffer(buf) || buf.byteLength > CACHE_LIMIT_BYTES) {
		return;
	}

	const db = await openCacheDb();
	if (!db) return;

	const entry: CacheEntryRecord = {
		key,
		bytes: buf.byteLength,
		touched: Date.now(),
	};

	try {
		// Evict proactively so inserting the new entry fits within quota
		await evictToQuota(db, key, Math.max(0, CACHE_LIMIT_BYTES - buf.byteLength)).catch(() => {});

		const tx = db.transaction([STORE_BUFFERS, STORE_ENTRIES], "readwrite");
		tx.objectStore(STORE_BUFFERS).put(buf, key);
		tx.objectStore(STORE_ENTRIES).put(entry);
		await txDone(tx);

		await evictToQuota(db, key, CACHE_LIMIT_BYTES).catch(() => {});
	} catch {
		// Gracefully ignore storage quota / private mode failures
	}
}

export async function getCacheStats(): Promise<CacheStats> {
	const db = await openCacheDb();
	if (!db) {
		return { count: 0, bytes: 0, limitBytes: CACHE_LIMIT_BYTES };
	}

	try {
		const tx = db.transaction(STORE_ENTRIES, "readonly");
		const entries = await reqToPromise<CacheEntryRecord[]>(tx.objectStore(STORE_ENTRIES).getAll());
		let bytes = 0;
		for (const rec of entries) {
			bytes += rec.bytes || 0;
		}
		return {
			count: entries.length,
			bytes,
			limitBytes: CACHE_LIMIT_BYTES,
		};
	} catch {
		return { count: 0, bytes: 0, limitBytes: CACHE_LIMIT_BYTES };
	}
}

export async function clearPackCache(): Promise<void> {
	const db = await openCacheDb();
	if (!db) return;

	try {
		const tx = db.transaction([STORE_BUFFERS, STORE_ENTRIES], "readwrite");
		tx.objectStore(STORE_BUFFERS).clear();
		tx.objectStore(STORE_ENTRIES).clear();
		await txDone(tx);
	} catch {
		// Gracefully ignore clear errors
	}
}
