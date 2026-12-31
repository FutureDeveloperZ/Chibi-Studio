import { afterAll, beforeEach, expect, test } from "bun:test";
import { createDefaultDirector } from "../src/engine/directorDefaults";
import {
	AUTOSAVE_DB_NAME,
	AUTOSAVE_DB_VERSION,
	autosaveStorage,
	MAX_CHECKPOINTS,
} from "../src/services/autosaveStorage";
import { useAudioStore } from "../src/store/useAudioStore";
import { createDefaultSlot, useStudioStore } from "../src/store/useStudioStore";
import type { AutosaveLocalModelRecord, AutosaveSnapshotRecord } from "../src/types/autosave";
import type { CameraPose, CaptureFrameCallbacks, JukeboxTrack } from "../src/types/studio";

// ─── A small IndexedDB ──────────────────────────────────────────────────────
// Like the real one: transactions queue up, close themselves when left idle, and undo everything
// if they fail. Running out of space shows up when a transaction commits.

type Row = Record<string, unknown>;
type Tables = Record<string, Map<string, Row>>;

const disk = {
	tables: {} as Tables,
	keyPaths: {} as Record<string, string>,
	version: 0,
	quota: Number.POSITIVE_INFINITY,
	failOpen: false,
	opens: 0,
	puts: [] as string[],
	connections: [] as FakeDb[],
	busy: Promise.resolve() as Promise<unknown>,
};

const later = () => new Promise<void>((r) => setTimeout(r, 0));
const at = (row: Row, path: string) => path.split(".").reduce<unknown>((v, k) => (v as Row)[k], row) as string;
const copyTables = (): Tables => Object.fromEntries(Object.entries(disk.tables).map(([k, m]) => [k, new Map(m)]));
function sizeOf(value: unknown): number {
	if (value instanceof Blob) return value.size;
	if (value && typeof value === "object") return Object.values(value).reduce<number>((n, v) => n + sizeOf(v), 0);
	return 0; // only files count, which keeps the sums in the tests simple
}
const used = () =>
	Object.values(disk.tables)
		.flatMap((m) => [...m.values()])
		.reduce((n, row) => n + sizeOf(row), 0);

class FakeRequest {
	result: unknown;
	error: unknown = null;
	onsuccess?: () => void;
	onerror?: () => void;
	onupgradeneeded?: () => void;
}

class FakeTx {
	error: unknown = null;
	oncomplete?: () => void;
	onabort?: () => void;
	private queue: { req: FakeRequest; run: () => unknown }[] = [];
	private state: "open" | "done" = "open";
	private before: Tables = {};

	constructor(private mode: string) {
		const turn = disk.busy.then(() => this.work());
		disk.busy = turn;
	}
	private async work() {
		this.before = copyTables();
		await later();
		while (this.queue.length > 0 && this.state === "open") {
			const { req, run } = this.queue.shift() as (typeof this.queue)[number];
			req.result = run();
			req.onsuccess?.();
			await later();
		}
		if (this.state === "done") return;
		if (this.mode === "readwrite" && used() > disk.quota) {
			this.end(new DOMException("Full", "QuotaExceededError"));
			return;
		}
		this.state = "done";
		this.oncomplete?.();
	}
	private end(error: unknown) {
		this.state = "done";
		this.error = error;
		disk.tables = this.before;
		for (const { req } of this.queue) {
			req.error = new DOMException("Aborted", "AbortError");
			req.onerror?.();
		}
		this.onabort?.();
	}
	abort() {
		if (this.state === "done") throw new DOMException("Finished", "InvalidStateError");
		this.end(null);
	}
	objectStore(name: string) {
		const ask = (run: () => unknown, writes = false) => {
			if (this.state === "done") throw new DOMException("Finished", "TransactionInactiveError");
			if (writes && this.mode !== "readwrite") throw new DOMException("Read only", "ReadOnlyError");
			const req = new FakeRequest();
			this.queue.push({ req, run });
			return req;
		};
		const table = () => disk.tables[name];
		return {
			get: (id: string) => ask(() => table().get(id)),
			getAll: () => ask(() => [...table().values()]),
			getAllKeys: () => ask(() => [...table().keys()]),
			delete: (id: string) => ask(() => void table().delete(id), true),
			clear: () => ask(() => table().clear(), true),
			put: (value: Row) => {
				const row = structuredClone(value);
				const id = at(row, disk.keyPaths[name]);
				return ask(() => {
					disk.puts.push(`${name}/${id}`);
					table().set(id, row);
				}, true);
			},
		};
	}
}

class FakeDb {
	closed = false;
	onversionchange?: () => void;
	onclose?: () => void;
	objectStoreNames = { contains: (name: string) => name in disk.tables };
	createObjectStore(name: string, { keyPath }: { keyPath: string }) {
		disk.tables[name] = new Map();
		disk.keyPaths[name] = keyPath;
	}
	transaction(_: string[], mode: string) {
		if (this.closed) throw new DOMException("Closed", "InvalidStateError");
		return new FakeTx(mode);
	}
	close() {
		this.closed = true;
	}
}

const fakeIndexedDB = {
	open(name: string, version: number) {
		expect([name, version]).toEqual(["enikk-chibi-studio-autosave", 1]);
		const req = new FakeRequest();
		disk.opens++;
		setTimeout(() => {
			if (disk.failOpen) {
				req.error = new DOMException("No", "InvalidStateError");
				req.onerror?.();
				return;
			}
			const db = new FakeDb();
			disk.connections.push(db);
			req.result = db;
			if (disk.version < version) req.onupgradeneeded?.();
			disk.version = version;
			req.onsuccess?.();
		}, 0);
		return req;
	},
};

const g = globalThis as Record<string, unknown>;
const originals = ["indexedDB", "document"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);

class FakePlayer extends EventTarget {
	readyState = 0;
	currentTime = 0;
}
let player = new FakePlayer();
let shots = 0;
const PICTURE_BYTES = 50;

afterAll(() => {
	for (const [k, d] of originals) {
		if (d) Object.defineProperty(globalThis, k, d);
		else delete g[k];
	}
	useStudioStore.setState(pristine, true);
	useAudioStore.setState(pristineAudio, true);
});

// ─── Scenes ─────────────────────────────────────────────────────────────────

const pristine = useStudioStore.getInitialState();
const pristineAudio = useAudioStore.getInitialState();
const studio = () => useStudioStore.getState();
const rows = <T>(table: string) => [...(disk.tables[table]?.values() ?? [])] as T[];
const storedModels = () => rows<AutosaveLocalModelRecord>("localModels").map((m) => m.id).sort();
const modelWrites = () => disk.puts.filter((p) => p.startsWith("localModels/"));
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

const glb = new Uint8Array(100).map((_, i) => i);
const track: JukeboxTrack = {
	id: 7,
	bgm: "bgm_test",
	name: "Test Song",
	artist: "Someone",
	theme: 1,
	isLoop: true,
	playTime: 90,
	albumName: "Album",
	coverUrl: "",
	bgColor: "#000",
};
const pose = { position: [1, 2, 3], target: [0, 1, 0], fov: 35 } as unknown as CameraPose;
const bridge = { restored: [] as unknown[], reloads: 0 };

function addModel(id: string, bytes: Uint8Array<ArrayBuffer> = glb) {
	const file = new File([bytes], `${id.slice(6)}.glb`, { type: "model/gltf-binary" });
	studio().restoreLocalModel({ id, name: `Model ${id.slice(6)}`, file, size: bytes.length });
}

function castModel(id: string) {
	addModel(id);
	useStudioStore.setState({ slots: [createDefaultSlot(1, id)] });
}

/** After a reload: the stores are back to how they start, and only the disk is left. */
function reloadPage() {
	useStudioStore.setState(pristine, true);
	useAudioStore.setState(pristineAudio, true);
	bridge.restored = [];
	bridge.reloads = 0;
	useStudioStore.setState({
		sceneBridge: {
			getViewportCanvas: () => ({ width: 1280, height: 720 }),
			getCameraSnapshot: () => pose,
			restoreCamera: (p: CameraPose) => bridge.restored.push(p),
			reloadAssets: () => bridge.reloads++,
		} as unknown as CaptureFrameCallbacks,
	});
}

function buildScene() {
	for (const id of ["actor", "motion", "weapon", "accessory", "prop", "cue"]) addModel(`local:${id}`);
	const two = { ...createDefaultSlot(4, "local:actor", [1, 0, 0]), motion: "local:motion" };
	two.weapon = { ...two.weapon, source: "donorC", donorId: "local:weapon" };
	two.accessory = { ...two.accessory, donorId: "local:accessory" };
	const s = studio();
	useStudioStore.setState({
		slots: [createDefaultSlot(1, "c010_00"), two],
		activeId: 4,
		props: [
			{
				id: "p1",
				label: "Chair",
				sourceType: "local",
				localFileId: "local:prop",
				slotId: null,
				bone: "",
				visible: true,
				transform: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
				status: "ready",
			},
		],
		director: {
			...createDefaultDirector(),
			danceCues: [{ id: "c1", slotId: 1, motionId: "local:cue", startSec: 0, durationSec: 4, clip: "", blendSec: 0.2 }],
		},
		cameraView: { kind: "camera", id: "cam-1" },
		beatSync: { ...s.beatSync, enabled: true, sourceBpm: 140, detecting: true, activeTrackKey: "bgm_test" },
		timeline: { ...s.timeline, duration: 12, trimStart: 2, trimEnd: 5, time: 3, speed: 0.5 },
	});
	studio().updateExportSettings({ fps: 60 });
	useAudioStore.setState({ activeTrack: track, loop: false, currentTime: 12, bgm: 0.4, muted: true });
}

beforeEach(async () => {
	g.indexedDB = fakeIndexedDB;
	Object.assign(disk, { quota: Number.POSITIVE_INFINITY, failOpen: false });
	await autosaveStorage.clearAll();
	Object.assign(disk, { puts: [], opens: 0 });
	shots = 0;
	player = new FakePlayer();
	g.document = {
		getElementById: () => player,
		createElement: () => ({
			getContext: () => ({ fillRect() {}, drawImage: () => shots++ }),
			toBlob: (done: (b: Blob) => void, type: string) => done(new Blob([new Uint8Array(PICTURE_BYTES)], { type })),
		}),
	};
	reloadPage();
});

// ─── Round trip ─────────────────────────────────────────────────────────────

test("a scene comes back after a reload with everything it used", async () => {
	buildScene();
	const before = studio();
	const meta = await autosaveStorage.saveCurrentState();
	const ids = ["accessory", "actor", "cue", "motion", "prop", "weapon"].map((n) => `local:${n}`);
	expect(meta).toMatchObject({
		id: "latest",
		kind: "latest",
		reason: "auto",
		label: "2 Chibis — Director",
		castCount: 2,
		propCount: 1,
		directorCueCount: 1,
		directorItemCount: 0,
		jukeboxTrackName: "Test Song",
		stageName: null,
		hasThumbnail: false,
	});
	expect([...meta.localModelIds].sort()).toEqual(ids);
	const record = await autosaveStorage.getSnapshot("latest");
	expect(record?.meta).toEqual(meta);
	expect(record?.scene.beatSync).toMatchObject({ detecting: false, activeTrackKey: null });

	reloadPage();
	const result = await autosaveStorage.restoreSnapshot("latest");
	expect(result).toEqual({ meta, restoredLocalModels: 6, warnings: [] });

	const s = studio();
	expect(s.slots).toEqual(before.slots);
	expect(s.activeId).toBe(4);
	expect(s.props[0]).toMatchObject({ id: "p1", localFileId: "local:prop" });
	expect(s.director).toEqual(before.director);
	expect(s.cameraView).toEqual({ kind: "camera", id: "cam-1" });
	expect(s.beatSync).toMatchObject({ enabled: true, sourceBpm: 140, detecting: false });
	expect(s.timeline).toMatchObject({ duration: 12, trimStart: 2, trimEnd: 5, time: 3, speed: 0.5 });
	expect(s.exportSettings.fps).toBe(60);
	expect(s.exportSubject).toBe(before.exportSubject);
	expect(bridge).toEqual({ restored: [pose], reloads: 1 });

	const model = s.localModels["local:actor"];
	expect(model).toMatchObject({ id: "local:actor", name: "Model actor", size: glb.length });
	expect(model.file).toBeInstanceOf(File);
	expect(model.file.name).toBe("actor.glb");
	expect(model.file.type).toBe("model/gltf-binary");
	expect(await bytesOf(model.file)).toEqual(glb);

	expect(useAudioStore.getState()).toMatchObject({
		activeTrack: track,
		playing: false,
		loop: false,
		bgm: 0.4,
		muted: true,
	});
	player.dispatchEvent(new Event("loadedmetadata"));
	expect(player.currentTime).toBe(12);
});

test("a restored trim survives the timeline shrinking while characters load", async () => {
	buildScene();
	await autosaveStorage.saveCurrentState();
	reloadPage();
	await autosaveStorage.restoreSnapshot("latest");
	studio().updateTimeline({ duration: 1, trimStart: 0, trimEnd: 1 });
	studio().updateTimeline({ duration: 12 });
	expect(studio().timeline).toMatchObject({ trimStart: 2, trimEnd: 5 });
});

test("music only starts by itself when asked to", async () => {
	useAudioStore.setState({ activeTrack: track });
	await autosaveStorage.saveCurrentState();
	await autosaveStorage.restoreSnapshot("latest", { autoPlayAudio: true });
	expect(useAudioStore.getState().playing).toBe(true);
	await autosaveStorage.restoreSnapshot("latest");
	expect(useAudioStore.getState().playing).toBe(false);
});

test("a snapshot is of the moment it was asked for", async () => {
	const saving = autosaveStorage.saveCurrentState({ label: " Mine " });
	useStudioStore.setState({ slots: [createDefaultSlot(9, "c999_00")] });
	expect((await saving).label).toBe("Mine");
	expect((await autosaveStorage.getSnapshot("latest"))?.scene.slots[0].id).toBe(1);
});

test("restoring something that isn't there changes nothing", async () => {
	const before = studio();
	await expect(autosaveStorage.restoreSnapshot("cp-gone")).rejects.toThrow("couldn't be found");
	expect(studio()).toBe(before);
	expect(await autosaveStorage.getSnapshot("cp-gone")).toBeNull();
});

test("labels say who and where", async () => {
	const labelOf = async () => (await autosaveStorage.saveCurrentState()).label;
	castModel("local:rapi");
	expect(await labelOf()).toBe("Model rapi Scene");
	const { stage } = studio();
	const stage3d = { ...stage.stage3d, activeId: "arena", activeName: "Ark Concert" };
	useStudioStore.setState({ stage: { ...stage, background: "stage3d", stage3d } });
	expect(await labelOf()).toBe("Model rapi — Ark Concert");
	expect((await autosaveStorage.listSnapshots())[0].stageName).toBe("Ark Concert");
});

// ─── Local models ───────────────────────────────────────────────────────────

test("a model is written once, however often the scene is saved", async () => {
	castModel("local:a");
	await autosaveStorage.saveCurrentState();
	await autosaveStorage.saveCurrentState();
	await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	await Promise.all([autosaveStorage.saveCurrentState(), autosaveStorage.saveCurrentState()]);
	expect(modelWrites()).toEqual(["localModels/local:a"]);
	addModel("local:b");
	useStudioStore.setState((s) => ({ slots: [...s.slots, createDefaultSlot(2, "local:b")] }));
	await autosaveStorage.saveCurrentState();
	expect(modelWrites()).toEqual(["localModels/local:a", "localModels/local:b"]);
});

test("a model that can't be read is skipped, with a warning when restoring", async () => {
	castModel("local:a");
	studio().localModels["local:a"].file.arrayBuffer = () => Promise.reject(new DOMException("", "NotFoundError"));
	await autosaveStorage.saveCurrentState();
	expect(storedModels()).toEqual([]);
	reloadPage();
	const { warnings, restoredLocalModels } = await autosaveStorage.restoreSnapshot("latest");
	expect(restoredLocalModels).toBe(0);
	expect(warnings).toHaveLength(1);
	expect(warnings[0]).toContain("local:a");
	expect(studio().slots[0].actor).toBe("local:a");
});

test("models go once the last snapshot using them does", async () => {
	castModel("local:a");
	const first = await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	const second = await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	castModel("local:b");
	await autosaveStorage.saveCurrentState();
	await autosaveStorage.deleteSnapshot(first.id);
	expect(storedModels()).toEqual(["local:a", "local:b"]);
	await autosaveStorage.deleteSnapshot(second.id);
	expect(storedModels()).toEqual(["local:b"]);
	// The rolling save is overwritten, never deleted.
	castModel("local:c");
	await autosaveStorage.saveCurrentState();
	expect(storedModels()).toEqual(["local:c"]);
});

// ─── Checkpoints ────────────────────────────────────────────────────────────

test("only the newest checkpoints are kept, along with the latest save", async () => {
	castModel("local:old");
	const ids = [(await autosaveStorage.saveCurrentState({ kind: "checkpoint" })).id];
	castModel("local:new");
	await autosaveStorage.saveCurrentState();
	for (let i = 1; i < MAX_CHECKPOINTS; i++) {
		ids.push((await autosaveStorage.saveCurrentState({ kind: "checkpoint" })).id);
	}
	expect(MAX_CHECKPOINTS).toBe(8);
	expect(await autosaveStorage.listSnapshots()).toHaveLength(9);
	expect(storedModels()).toEqual(["local:new", "local:old"]);
	for (let i = 0; i < 2; i++) ids.push((await autosaveStorage.saveCurrentState({ kind: "checkpoint" })).id);

	expect(new Set(ids).size).toBe(10);
	for (const id of ids) expect(id).toMatch(/^cp-\d+-[a-z0-9]+$/);
	const listed = (await autosaveStorage.listSnapshots()).map((m) => m.id);
	expect(listed).toEqual(["latest", ...ids.slice(2).reverse()]);
	expect(storedModels()).toEqual(["local:new"]);
});

test("a new checkpoint isn't pruned when the clock has been set back", async () => {
	for (let i = 0; i < MAX_CHECKPOINTS; i++) await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	const now = Date.now;
	Date.now = () => now() - 86_400_000;
	try {
		const { id } = await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
		expect(await autosaveStorage.getSnapshot(id)).not.toBeNull();
		expect(await autosaveStorage.listSnapshots()).toHaveLength(MAX_CHECKPOINTS);
	} finally {
		Date.now = now;
	}
});

test("pictures are taken for checkpoints, or when asked for", async () => {
	expect((await autosaveStorage.saveCurrentState()).hasThumbnail).toBe(false);
	expect(shots).toBe(0);
	const cp = await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	expect(cp).toMatchObject({ hasThumbnail: true, reason: "checkpoint" });
	expect((await autosaveStorage.getSnapshot(cp.id))?.thumbnailBlob?.size).toBe(PICTURE_BYTES);
	const plain = await autosaveStorage.saveCurrentState({ kind: "checkpoint", captureThumbnail: false });
	expect(plain.hasThumbnail).toBe(false);
	const latest = await autosaveStorage.saveCurrentState({ captureThumbnail: true, reason: "manual" });
	expect(latest).toMatchObject({ hasThumbnail: true, reason: "manual" });
});

// ─── Space ──────────────────────────────────────────────────────────────────

test("when space runs out, the oldest checkpoint makes way", async () => {
	castModel("local:a");
	const oldest = await autosaveStorage.saveCurrentState({ kind: "checkpoint", captureThumbnail: false });
	castModel("local:b");
	const newer = await autosaveStorage.saveCurrentState({ kind: "checkpoint", captureThumbnail: false });
	disk.quota = 250; // two models fit, three don't
	castModel("local:c");
	await autosaveStorage.saveCurrentState();
	const ids = (await autosaveStorage.listSnapshots()).map((m) => m.id);
	expect(ids).toEqual(["latest", newer.id]);
	expect(ids).not.toContain(oldest.id);
	expect(storedModels()).toEqual(["local:b", "local:c"]);
});

test("when space runs out, the picture is dropped", async () => {
	castModel("local:a");
	disk.quota = glb.length + PICTURE_BYTES - 1;
	const meta = await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	expect(meta.hasThumbnail).toBe(false);
	const record = await autosaveStorage.getSnapshot(meta.id);
	expect(record?.meta).toEqual(meta);
	expect(record?.thumbnailBlob).toBeNull();
});

test("a save that can't fit says so and leaves the last one intact", async () => {
	castModel("local:a");
	const good = await autosaveStorage.saveCurrentState();
	castModel("local:b");
	disk.quota = 50;
	disk.puts = [];
	await expect(autosaveStorage.saveCurrentState()).rejects.toThrow("no space left for autosaves");
	expect(disk.puts.filter((p) => p === "snapshots/latest")).toHaveLength(2); // tried exactly twice
	expect((await autosaveStorage.getSnapshot("latest"))?.meta).toEqual(good);
	disk.quota = Number.POSITIVE_INFINITY;
	expect((await autosaveStorage.saveCurrentState()).localModelIds).toEqual(["local:b"]);
});

// ─── Housekeeping ───────────────────────────────────────────────────────────

test("stats count shared models once, and clearing removes everything", async () => {
	castModel("local:a");
	const one = await autosaveStorage.saveCurrentState();
	const two = await autosaveStorage.saveCurrentState({ kind: "checkpoint" });
	expect(two.bytes).toBeGreaterThan(PICTURE_BYTES);
	expect(await autosaveStorage.getStats()).toEqual({
		snapshotCount: 2,
		localModelCount: 1,
		totalBytes: one.bytes + two.bytes + glb.length,
	});
	await autosaveStorage.clearAll();
	expect(await autosaveStorage.getStats()).toEqual({ snapshotCount: 0, localModelCount: 0, totalBytes: 0 });
	expect(await autosaveStorage.listSnapshots()).toEqual([]);
	expect(rows<AutosaveSnapshotRecord>("snapshots")).toEqual([]);
	expect(storedModels()).toEqual([]);
});

test("the database makes way for a newer version, and is opened again after", async () => {
	await autosaveStorage.saveCurrentState();
	const db = disk.connections.at(-1) as FakeDb;
	db.onversionchange?.();
	expect(db.closed).toBe(true);
	expect(await autosaveStorage.listSnapshots()).toHaveLength(1);
	// Closed by the browser without a word.
	(disk.connections.at(-1) as FakeDb).closed = true;
	expect(await autosaveStorage.listSnapshots()).toHaveLength(1);
	expect(disk.opens).toBe(2);
	expect([AUTOSAVE_DB_NAME, AUTOSAVE_DB_VERSION]).toEqual(["enikk-chibi-studio-autosave", 1]);
});

async function expectNoStorage() {
	await expect(autosaveStorage.saveCurrentState()).rejects.toThrow("can't store autosaves");
	await expect(autosaveStorage.restoreSnapshot("latest")).rejects.toThrow("couldn't be found");
	expect(await autosaveStorage.getSnapshot("latest")).toBeNull();
	expect(await autosaveStorage.listSnapshots()).toEqual([]);
	expect(await autosaveStorage.getStats()).toEqual({ snapshotCount: 0, localModelCount: 0, totalBytes: 0 });
	await autosaveStorage.deleteSnapshot("latest");
	await autosaveStorage.clearAll();
}

test("without IndexedDB nothing breaks", async () => {
	delete g.indexedDB;
	expect(autosaveStorage.isAvailable()).toBe(false);
	await expectNoStorage();
});

test("a database that won't open is tried again next time", async () => {
	disk.connections.at(-1)?.onversionchange?.();
	disk.failOpen = true;
	await expectNoStorage();
	disk.failOpen = false;
	expect(autosaveStorage.isAvailable()).toBe(true);
	expect((await autosaveStorage.saveCurrentState()).id).toBe("latest");
});
