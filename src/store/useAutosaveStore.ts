import { autosaveStorage } from "../services/autosaveStorage";
import { create } from "zustand";
import type {
	AutosaveReason,
	AutosaveRestoreResult,
	AutosaveSnapshotMeta,
	AutosaveStatus,
	AutosaveStorageAdapter,
	AutosaveStorageStats,
} from "../types/autosave";
import { useAudioStore, type AudioStore } from "./useAudioStore";
import { useStudioStore, type StudioStore } from "./useStudioStore";

const preference = "enikk-chibi-autosave-enabled";
const emptyStats = { snapshotCount: 0, localModelCount: 0, totalBytes: 0 };

function readEnabled() {
	try {
		return localStorage.getItem(preference) !== "false";
	} catch {
		return true;
	}
}

export function hasShareUrlParams() {
	if (typeof window === "undefined") return false;
	const params = new URLSearchParams(window.location?.search);
	return [
		"actor",
		"motion",
		"clip",
		"slots",
		"active",
		"shading",
		"bg",
		"bgColor",
		"gallery",
		"stage3d",
		"outline",
		"t",
	].some((key) => params.has(key));
}

function timelineFields({ trimStart, trimEnd, speed, loop, chainSequence }: StudioStore["timeline"]) {
	return [trimStart, trimEnd, speed, loop, chainSequence];
}

function audioFields(a: AudioStore) {
	return [a.activeTrack?.id, a.activeTrack?.bgm, a.loop, a.muted, a.master, a.bgm, a.sfx];
}

export function computeSceneFingerprint(s: StudioStore, a: AudioStore): string {
	const {
		status,
		error,
		loadedBytes,
		totalBytes,
		discoveredElements,
		discoveredScenes,
		selectedElementId,
		...stage3d
	} = s.stage.stage3d;
	const { detecting, ...beatSync } = s.beatSync;
	const { drawerOpen, ...director } = s.director;
	return JSON.stringify([
		s.slots,
		s.activeId,
		s.props.map(({ status, error, ...prop }) => prop),
		{ ...s.stage, stage3d },
		timelineFields(s.timeline),
		director,
		s.cameraView,
		beatSync,
		s.exportSettings,
		s.exportSubject,
		Object.keys(s.localModels).sort(),
		audioFields(a),
	]);
}

export interface AutosaveOptions {
	debounceMs?: number;
	maxWaitMs?: number;
	checkpointIntervalMs?: number;
}

interface AutosaveStore {
	enabled: boolean;
	available: boolean;
	status: AutosaveStatus;
	lastSavedAt: number | null;
	lastError: string | null;
	snapshots: AutosaveSnapshotMeta[];
	stats: AutosaveStorageStats;
	recoveryCandidate: AutosaveSnapshotMeta | null;
	openedWithShareUrl: boolean;
	restoring: boolean;
	setEnabled(enabled: boolean): void;
	pause(): void;
	resume(): void;
	saveNow(reason?: AutosaveReason): Promise<void>;
	createCheckpoint(label?: string): Promise<void>;
	restoreSnapshot(id: string, options?: { autoPlayAudio?: boolean }): Promise<AutosaveRestoreResult>;
	dismissRecovery(): void;
	deleteSnapshot(id: string): Promise<void>;
	clearAll(): Promise<void>;
	refreshHistory(): Promise<void>;
}

const fingerprint = () => computeSceneFingerprint(useStudioStore.getState(), useAudioStore.getState());
let session: ReturnType<typeof createSession> | undefined;

function current() {
	if (!session) throw new Error("Autosave has not been initialized");
	return session;
}

const enabled = readEnabled();
export const useAutosaveStore = create<AutosaveStore>((set) => ({
	enabled,
	available: false,
	status: enabled ? "idle" : "paused",
	lastSavedAt: null,
	lastError: null,
	snapshots: [],
	stats: emptyStats,
	recoveryCandidate: null,
	openedWithShareUrl: false,
	restoring: false,
	setEnabled(enabled) {
		try {
			localStorage.setItem(preference, String(enabled));
		} catch {
			/* session only */
		}
		set({ enabled });
		if (session) session.reset();
		else set({ status: enabled ? "idle" : "paused" });
	},
	pause: () => current().pause(),
	resume: () => current().resume(),
	saveNow: (reason = "manual") => current().save(reason),
	createCheckpoint: (label) => current().save("checkpoint", label),
	restoreSnapshot: (id, options) => current().restore(id, options),
	dismissRecovery: () => set({ recoveryCandidate: null }),
	deleteSnapshot: (id) => current().remove(id),
	clearAll: () => current().clear(),
	refreshHistory: () => current().refresh(),
}));

const state = useAutosaveStore.getState;

function createSession({
	debounceMs = 1500,
	maxWaitMs = 8000,
	checkpointIntervalMs = 300000,
}: AutosaveOptions) {
	let adapter: AutosaveStorageAdapter;
	let disposed = false;
	let paused = false;
	let baseline = fingerprint();
	let revision = 0;
	let generation = 0;
	let debounce: ReturnType<typeof setTimeout> | undefined;
	let deadline: typeof debounce;
	let checkpoint: typeof debounce;
	let queue = Promise.resolve();
	const update = (patch: Partial<AutosaveStore>) => {
		if (!disposed) useAutosaveStore.setState(patch);
	};
	const blocked = () => paused || !state().enabled || state().restoring;
	function fail(error: unknown) {
		update({ status: blocked() ? "paused" : "error", lastError: String(error) });
	}
	// Serialize storage operations so an older write cannot finish after a restore or clear.
	function run<T>(operation: () => Promise<T>) {
		const result = queue.then(async () => {
			if (disposed || !state().available) throw new Error("Autosave storage unavailable");
			return operation();
		});
		queue = result.then(() => {}, fail);
		return result;
	}
	function cancelLatest() {
		clearTimeout(debounce);
		clearTimeout(deadline);
		debounce = deadline = undefined;
	}
	function reset() {
		generation++;
		cancelLatest();
		clearTimeout(checkpoint);
		checkpoint = undefined;
		baseline = fingerprint();
		update({ status: blocked() ? "paused" : "idle" });
	}
	async function history(startup = false) {
		const [snapshots, stats] = await Promise.all([adapter.listSnapshots(), adapter.getStats()]);
		const latest = snapshots.find((s) => s.kind === "latest") ?? null;
		update({
			snapshots,
			stats,
			lastSavedAt: latest?.savedAt ?? null,
			...(startup && revision === 0 ? { recoveryCandidate: latest } : {}),
		});
	}
	function save(reason: AutosaveReason, label?: string) {
		const isCheckpoint = reason === "checkpoint";
		const token = generation;
		if (isCheckpoint) {
			clearTimeout(checkpoint);
			checkpoint = undefined;
		} else cancelLatest();
		return run(async () => {
			if (token !== generation || paused || state().restoring) return;
			const version = revision;
			if (!isCheckpoint && !blocked()) update({ status: "saving" });
			await adapter.saveCurrentState({
				kind: isCheckpoint ? "checkpoint" : "latest",
				reason,
				label,
				captureThumbnail: isCheckpoint,
			});
			await history();
			if (token !== generation) return;
			update({ lastError: null, ...(!isCheckpoint ? { recoveryCandidate: null } : {}) });
			if (!isCheckpoint && version === revision && !blocked()) update({ status: "saved" });
		});
	}
	function flush(reason: AutosaveReason = "auto") {
		if (state().status === "dirty" && !blocked()) {
			update({ status: "saving" });
			void save(reason).catch(() => {});
		}
	}
	function changed() {
		if (blocked()) return;
		const next = fingerprint();
		if (next === baseline) return;
		baseline = next;
		revision++;
		update({ status: "dirty" });
		clearTimeout(debounce);
		debounce = setTimeout(flush, debounceMs);
		deadline ??= setTimeout(flush, maxWaitMs);
		checkpoint ??= setTimeout(() => {
			void save("checkpoint").catch(() => {});
		}, checkpointIntervalMs);
	}
	const hide = () => flush("pagehide");
	const visibility = () => {
		if (document.visibilityState === "hidden") hide();
	};
	const unsubscribe: (() => void)[] = [];
	function start(storage: AutosaveStorageAdapter) {
		if (disposed) return;
		adapter = storage;
		if (!storage.isAvailable()) return;
		update({ available: true });
		void run(() => history(true)).catch(() => {});
		// Avoid serializing the entire director timeline on every playback frame.
		// Opening the drawer synchronously swaps export presets in a nested store update.
		// Compare against the last observed scene, even when notifications re-enter.
		let observed = useStudioStore.getState();
		unsubscribe.push(
			useStudioStore.subscribe((s) => {
				const prev = observed;
				observed = s;
				if (s.director.drawerOpen !== prev.director.drawerOpen) {
					const normalized = {
						...s,
						exportSettings: prev.exportSettings,
						exportSubject: prev.exportSubject,
						director: { ...s.director, durationSec: prev.director.durationSec },
					};
					if (computeSceneFingerprint(normalized, useAudioStore.getState()) === baseline) {
						baseline = fingerprint();
						return;
					}
				}
				if (
					s.slots !== prev.slots ||
					s.activeId !== prev.activeId ||
					s.props !== prev.props ||
					s.stage !== prev.stage ||
					s.director !== prev.director ||
					s.cameraView !== prev.cameraView ||
					s.beatSync !== prev.beatSync ||
					s.exportSettings !== prev.exportSettings ||
					s.exportSubject !== prev.exportSubject ||
					s.localModels !== prev.localModels ||
					(s.timeline !== prev.timeline &&
						timelineFields(s.timeline).some((v, i) => v !== timelineFields(prev.timeline)[i]))
				)
					changed();
			}),
			useAudioStore.subscribe((a, prev) => {
				const before = audioFields(prev);
				if (audioFields(a).some((v, i) => v !== before[i])) changed();
			}),
		);
		if (typeof window !== "undefined") window.addEventListener?.("pagehide", hide);
		if (typeof document !== "undefined") document.addEventListener?.("visibilitychange", visibility);
		if (baseline !== fingerprint()) changed();
	}
	return {
		start,
		fail,
		reset,
		save,
		pause() {
			paused = true;
			reset();
		},
		resume() {
			paused = false;
			reset();
		},
		refresh: () => run(() => history()),
		restore(id: string, options?: { autoPlayAudio?: boolean }) {
			update({ restoring: true });
			reset();
			return run(async () => {
				const result = await adapter.restoreSnapshot(id, options);
				update({ recoveryCandidate: null, lastError: null });
				return result;
			}).finally(() => {
				update({ restoring: false });
				reset();
				if (state().lastError && !blocked()) update({ status: "error" });
			});
		},
		remove: (id: string) =>
			run(async () => {
				await adapter.deleteSnapshot(id);
				if (state().recoveryCandidate?.id === id) update({ recoveryCandidate: null });
				await history();
			}),
		clear() {
			reset();
			return run(async () => {
				await adapter.clearAll();
				update({
					snapshots: [],
					stats: emptyStats,
					recoveryCandidate: null,
					lastSavedAt: null,
					lastError: null,
				});
			});
		},
		dispose() {
			disposed = true;
			reset();
			unsubscribe.forEach((stop) => stop());
			if (typeof window !== "undefined") window.removeEventListener?.("pagehide", hide);
			if (typeof document !== "undefined") document.removeEventListener?.("visibilitychange", visibility);
		},
	};
}

export function initAutosave(adapter?: AutosaveStorageAdapter, options: AutosaveOptions = {}) {
	session?.dispose();
	const controller = (session = createSession(options));
	const enabled = readEnabled();
	useAutosaveStore.setState({
		enabled,
		available: false,
		status: enabled ? "idle" : "paused",
		openedWithShareUrl: hasShareUrlParams(),
		restoring: false,
		snapshots: [],
		stats: emptyStats,
		lastSavedAt: null,
		recoveryCandidate: null,
		lastError: null,
	});
	try {
		controller.start(adapter ?? autosaveStorage);
	} catch (error) {
		controller.fail(error);
	}
	return () => {
		if (session !== controller) return;
		controller.dispose();
		session = undefined;
	};
}
