import { afterEach, beforeEach, expect, jest, test } from "bun:test";
import { initAutosave, useAutosaveStore } from "../src/store/useAutosaveStore";
import { useStudioStore as studio } from "../src/store/useStudioStore";
import { useAudioStore as audio } from "../src/store/useAudioStore";
import type { AutosaveSnapshotMeta, AutosaveStorageAdapter } from "../src/types/autosave";

const state = useAutosaveStore.getState;
const originalStudio = studio.getState();
const originalAudio = audio.getState();
type Save = NonNullable<Parameters<AutosaveStorageAdapter["saveCurrentState"]>[0]>;
function memory() {
	const rows = new Map<string, AutosaveSnapshotMeta>();
	const writes: Save[] = [];
	const adapter: AutosaveStorageAdapter = {
		isAvailable: () => true,
		async saveCurrentState(options = {}) {
			writes.push(options);
			const kind = options.kind ?? "latest";
			const id = kind === "latest" ? kind : "cp-" + writes.length;
			const meta: AutosaveSnapshotMeta = {
				id,
				kind,
				label: options.label ?? "",
				reason: options.reason ?? "auto",
				savedAt: writes.length,
				bytes: 12,
				castCount: 1,
				propCount: 0,
				directorCueCount: 0,
				directorItemCount: 0,
				jukeboxTrackName: null,
				stageName: null,
				localModelIds: [],
				hasThumbnail: !!options.captureThumbnail,
			};
			rows.set(id, meta);
			return meta;
		},
		async getSnapshot() {
			return null;
		},
		async listSnapshots() {
			return [...rows.values()];
		},
		async deleteSnapshot(id) {
			rows.delete(id);
		},
		async clearAll() {
			rows.clear();
		},
		async getStats() {
			return { snapshotCount: rows.size, localModelCount: 0, totalBytes: rows.size * 12 };
		},
		async restoreSnapshot(id, options) {
			move(77);
			audio.setState({ master: 0.25, playing: !!options?.autoPlayAudio });
			return { meta: rows.get(id)!, restoredLocalModels: 0, warnings: [] };
		},
	};
	return { adapter, writes };
}
function move(x: number) {
	studio.setState((s) => ({ slots: s.slots.map((slot) => ({ ...slot, position: [x, 0, 0] })) }));
}
let db: ReturnType<typeof memory>;
let stop: (() => void) | undefined;
const globals = ["window", "document", "localStorage"] as const;
const previous = globals.map((key) => Object.getOwnPropertyDescriptor(globalThis, key));
beforeEach(() => {
	jest.useFakeTimers();
	db = memory();
	const values = new Map<string, string>();
	Object.assign(globalThis, {
		window: Object.assign(new EventTarget(), { location: { search: "" } }),
		document: Object.assign(new EventTarget(), { visibilityState: "visible" }),
		localStorage: {
			getItem: (k: string) => values.get(k),
			setItem: (k: string, v: string) => values.set(k, v),
		},
	});
});
afterEach(() => {
	stop?.();
	stop = undefined;
	studio.setState(originalStudio, true);
	audio.setState(originalAudio, true);
	globals.forEach((key, i) => {
		if (previous[i]) Object.defineProperty(globalThis, key, previous[i]!);
		else Reflect.deleteProperty(globalThis, key);
	});
	jest.useRealTimers();
});
async function start() {
	stop = initAutosave(db.adapter, { debounceMs: 100, maxWaitMs: 250, checkpointIntervalMs: 500 });
	await state().refreshHistory();
}
async function tick(ms: number) {
	jest.advanceTimersByTime(ms);
	await state().refreshHistory();
}

test("playback, panel state, catalog and loading progress stay clean", async () => {
	await start();
	studio.setState((s) => ({
		ui: { ...s.ui, musicOpen: true },

		timeline: { ...s.timeline, time: 3, playing: true, duration: 10, seekRevision: 4 },
		stage: {
			...s.stage,
			stage3d: { ...s.stage.stage3d, status: "loading", loadedBytes: 30, totalBytes: 40, error: "retry" },
		},
		beatSync: { ...s.beatSync, detecting: true },
	}));
	studio.getState().setDirectorDrawerOpen(true);
	studio.getState().setDirectorDrawerOpen(false);
	audio.setState({ currentTime: 3, duration: 11, playing: true, status: "ready", tracks: [], albums: [] });
	await tick(1000);
	expect(state().status).toBe("idle");
	expect(db.writes).toHaveLength(0);
});

test("slot, stage, director and jukebox edits each debounce", async () => {
	await start();
	const edits = [
		() => move(2),
		() => studio.setState((s) => ({ stage: { ...s.stage, outline: !s.stage.outline } })),
		() =>
			studio
				.getState()
				.addDirectorItem({
					id: "a",
					kind: "sound",
					name: "cue",
					visible: true,
					startSec: 0,
					durationSec: 1,
					pose: { volume: 1 },
					keyframes: [],
					mediaId: "a",
					offsetSec: 0,
					loop: false,
					fadeIn: 0,
					fadeOut: 0,
				}),
		() =>
			audio
				.getState()
				.selectTrack({
					id: 4,
					bgm: "bgm",
					name: "track",
					artist: "",
					theme: 1,
					isLoop: false,
					playTime: 10,
					albumName: "",
					coverUrl: "",
					bgColor: "",
				}),
	];
	for (const [i, edit] of edits.entries()) {
		edit();
		expect(state().status).toBe("dirty");
		await tick(99);
		expect(db.writes).toHaveLength(i);
		await tick(1);
		expect(state().status).toBe("saved");
		expect(state().lastSavedAt).toBe(i + 1);
	}
});

test("continuous edits hit max wait and produce one checkpoint until editing resumes", async () => {
	await start();
	for (let i = 1; i <= 5; i++) {
		move(i);
		await tick(50);
	}
	expect(db.writes.map((w) => w.kind)).toEqual(["latest"]);
	await tick(250);
	expect(db.writes[1]).toMatchObject({ kind: "checkpoint", captureThumbnail: true });
	await tick(1000);
	expect(db.writes).toHaveLength(2);
});

test("hidden and pagehide flush immediately and cancel pending timers", async () => {
	await start();
	move(1);
	document.dispatchEvent(new Event("visibilitychange"));
	await tick(0);
	expect(db.writes).toHaveLength(0);
	Object.assign(document, { visibilityState: "hidden" });
	document.dispatchEvent(new Event("visibilitychange"));
	await tick(0);
	move(2);
	window.dispatchEvent(new Event("pagehide"));
	await tick(300);
	expect(db.writes.map((w) => w.reason)).toEqual(["pagehide", "pagehide"]);
});

test("pause and resume adopt the imported baseline", async () => {
	await start();
	move(1);
	state().pause();
	move(3);
	state().resume();
	audio.setState({ currentTime: 3 });
	await tick(700);
	expect(db.writes).toHaveLength(0);
	move(5);
	await tick(100);
	expect(db.writes).toHaveLength(1);
});

test("shared URL preserves recovery choice and restore does not write back", async () => {
	window.location.search = "?stage3d=park";
	const latest = await db.adapter.saveCurrentState();
	await start();
	expect(state().openedWithShareUrl).toBe(true);
	expect(state().recoveryCandidate).toEqual(latest);
	expect(studio.getState()).toBe(originalStudio);
	const result = await state().restoreSnapshot("latest", { autoPlayAudio: true });
	expect(result.meta).toEqual(latest);
	expect(audio.getState().playing).toBe(true);
	expect(state().recoveryCandidate).toBeNull();
	expect(state().restoring).toBe(false);
	await tick(1000);
	expect(db.writes).toHaveLength(1);
});

test("disabled preference survives initialization and cancels all timers", async () => {
	await start();
	move(1);
	state().setEnabled(false);
	await tick(1000);
	await start();
	expect(state().status).toBe("paused");
	move(3);
	await tick(1000);
	expect(db.writes).toHaveLength(0);
	state().setEnabled(true);
	expect(state().status).toBe("idle");
});

test("manual history management updates metadata, bytes and recovery", async () => {
	await db.adapter.saveCurrentState();
	await start();
	expect(state().openedWithShareUrl).toBe(false);
	state().dismissRecovery();
	expect(state().recoveryCandidate).toBeNull();
	await start();
	await state().createCheckpoint("before");
	expect(state().stats.totalBytes).toBe(24);
	await state().deleteSnapshot("latest");
	expect(state().recoveryCandidate).toBeNull();
	expect(state().snapshots[0].label).toBe("before");
	await state().saveNow();
	await state().clearAll();
	expect(state().stats.snapshotCount).toBe(0);
	expect(state().lastSavedAt).toBeNull();
});

test("an edit during a write remains dirty until the following save", async () => {
	await start();
	const save = db.adapter.saveCurrentState;
	db.adapter.saveCurrentState = async (options) => {
		const meta = await save(options);
		move(9);
		return meta;
	};
	await state().saveNow();
	expect(state().status).toBe("dirty");
	await tick(100);
	expect(state().status).toBe("saved");
});

test("failed writes report an error and allow retries", async () => {
	await start();
	const save = db.adapter.saveCurrentState;
	db.adapter.saveCurrentState = async () => {
		throw new Error("quota");
	};
	move(1);
	await tick(100);
	expect(state().status).toBe("error");
	expect(state().lastError).toContain("quota");
	db.adapter.saveCurrentState = save;
	await state().saveNow();
	expect(state().lastError).toBeNull();
});
