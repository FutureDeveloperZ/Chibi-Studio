import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { BUILT_IN_DANCES } from "../src/engine/BuiltInDances";
import { idleClipOf } from "../src/engine/directorClips";
import * as exporter from "../src/export/StudioExporter";
import { isMobileViewport, MOBILE_MEDIA_QUERY } from "../src/hooks/useIsMobileViewport";
import {
	applyMobileBackdrop,
	applyMobileDance,
	getMobileActiveSummary,
	openMobileSceneFile,
	runMobileQuickExport,
	stopMobileDance,
} from "../src/services/mobileQuickActions";
import { useExportStore } from "../src/store/useExportStore";
import { useScenePackageStore } from "../src/store/useScenePackageStore";
import { loadStoredMobileMode, MOBILE_UI_MODE_STORAGE_KEY, useStudioStore } from "../src/store/useStudioStore";

const state = useStudioStore.getState;
const dance = BUILT_IN_DANCES[0];
const storage = new Map<string, string>();
const cleanup: Array<() => void> = [];

function replaceGlobal(key: string, value: unknown) {
	const previous = Object.getOwnPropertyDescriptor(globalThis, key);
	Object.defineProperty(globalThis, key, { configurable: true, value });
	cleanup.push(() => {
		if (previous) Object.defineProperty(globalThis, key, previous);
		else Reflect.deleteProperty(globalThis, key);
	});
}

beforeEach(() => {
	const studio = state();
	const scene = useScenePackageStore.getState();
	const job = useExportStore.getState();
	cleanup.push(() => {
		useStudioStore.setState(studio, true);
		useScenePackageStore.setState(scene, true);
		useExportStore.setState(job, true);
	});
	replaceGlobal("localStorage", {
		getItem: (key: string) => storage.get(key) ?? null,
		setItem: (key: string, value: string) => storage.set(key, value),
	});
	useStudioStore.setState({ ...useStudioStore.getInitialState(), notify: mock(() => {}) }, true);
	useScenePackageStore.setState(useScenePackageStore.getInitialState(), true);
	useExportStore.setState(useExportStore.getInitialState(), true);
});

afterEach(() => {
	while (cleanup.length) cleanup.pop()!();
	storage.clear();
});

test("only an explicit advanced preference opts out of simple mode", () => {
	expect(loadStoredMobileMode()).toBe("simple");
	for (const value of ["", "simple", "Advanced", "unknown"]) {
		storage.set(MOBILE_UI_MODE_STORAGE_KEY, value);
		expect(loadStoredMobileMode()).toBe("simple");
	}
	storage.set(MOBILE_UI_MODE_STORAGE_KEY, "advanced");
	expect(loadStoredMobileMode()).toBe("advanced");
});

test("mode changes still work without storage", () => {
	replaceGlobal("localStorage", undefined);
	expect(loadStoredMobileMode()).toBe("simple");
	state().setMobileMode("advanced");
	expect(state().ui.mobileMode).toBe("advanced");
});

test("simple mode closes editing tools and preserves the populated scene", () => {
	state().setMobileMode("advanced");
	expect(state().ui.mobileMode).toBe("advanced");
	expect(storage.get(MOBILE_UI_MODE_STORAGE_KEY)).toBe("advanced");
	const id = state().addSlot("c011_00")!;
	state().addProp({
		label: "Hat", sourceType: "local", slotId: id, bone: "head", visible: true,
		transform: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
	});
	state().updateStage({ background: "chroma" });
	state().placeDirectorClips(id, [{ motionId: dance.id, clip: dance.name, label: dance.name, seconds: 4 }], 0);
	state().setDirectorDrawerOpen(true);
	useStudioStore.setState({ ui: {
		...state().ui, leftOpen: true, rightOpen: true, widen: true, skeleton: true, gizmo: "move",
	} });
	const content = () => {
		const { slots, props, stage, director, activeId } = state();
		return { slots, props, stage, activeId, cues: director.danceCues };
	};
	const before = structuredClone(content());
	expect(before.cues.length).toBeGreaterThan(0);
	state().setMobileMode("simple");
	expect(storage.get(MOBILE_UI_MODE_STORAGE_KEY)).toBe("simple");
	expect(state().ui).toMatchObject({
		mobileMode: "simple", leftOpen: false, rightOpen: false, widen: false, skeleton: false, gizmo: "off",
	});
	expect(state().director.drawerOpen).toBe(false);
	expect(content()).toEqual(before);
});

test("viewport detection handles SSR, missing matchMedia and changes across 900px", () => {
	replaceGlobal("window", undefined);
	expect(isMobileViewport()).toBe(false);
	replaceGlobal("window", {});
	expect(isMobileViewport()).toBe(false);
	let width = 901;
	const matchMedia = mock((query: string) => ({ matches: query === "(max-width: 900px)" && width <= 900 }));
	replaceGlobal("window", { matchMedia });
	expect(MOBILE_MEDIA_QUERY).toBe("(max-width: 900px)");
	expect(isMobileViewport()).toBe(false);
	width = 900;
	expect(isMobileViewport()).toBe(true);
	width = 1200;
	expect(isMobileViewport()).toBe(false);
});

test("active dance targets the selected character and restarts the full character timeline", () => {
	const first = state().slots[0];
	const id = state().addSlot("c011_00")!;
	state().updateTimeline({ duration: 10, trimStart: 2, trimEnd: 6, playing: false, time: 4 });
	const revision = state().timeline.seekRevision;
	applyMobileDance(dance, "active");
	expect(state().slots[0]).toEqual(first);
	expect(state().slots[1]).toMatchObject({ id, motion: dance.id, clip: dance.name });
	expect(state().timeline).toMatchObject({
		playing: true, time: 0, trimStart: 0, trimEnd: 10, seekRevision: revision + 1,
	});
	expect(getMobileActiveSummary()).toEqual({ slotId: id, actorName: "c011_00", dance, squadSize: 2 });
	stopMobileDance();
	expect(state().slots[1]).toMatchObject({ motion: "c011_00", clip: idleClipOf(state().slots[1], state()) });
	expect(getMobileActiveSummary()?.dance).toBeNull();
});

test("squad dance and idle affect every free character", () => {
	state().addSlot("c011_00");
	applyMobileDance(dance, "squad");
	for (const slot of state().slots) expect(slot).toMatchObject({ motion: dance.id, clip: dance.name });
	stopMobileDance("squad");
	for (const slot of state().slots) expect(slot).toMatchObject({ motion: slot.actor, clip: idleClipOf(slot, state()) });
});

test("Director clips protect their characters from both actions and preserve scene trim", () => {
	const id = state().addSlot("c011_00")!;
	state().placeDirectorClips(id, [{ motionId: dance.id, clip: dance.name, label: dance.name, seconds: 4 }], 2);
	useStudioStore.setState({ exportSubject: "director" });
	state().updateTimeline({ duration: 12, trimStart: 1, trimEnd: 8, time: 3, playing: false });
	const { director, timeline, slots } = structuredClone({
		director: state().director, timeline: state().timeline, slots: state().slots,
	});
	expect(director.danceCues.some((cue) => cue.slotId === id)).toBe(true);
	applyMobileDance(dance, "active");
	expect(state().timeline).toEqual(timeline);
	expect(state().slots).toEqual(slots);
	expect(state().notify).toHaveBeenCalledWith("error", expect.stringContaining("Director"));
	applyMobileDance(dance, "squad");
	expect(state().slots[0].motion).toBe(dance.id);
	expect(state().slots[1]).toEqual(slots[1]);
	expect(state().timeline).toMatchObject({ playing: true, time: 0, trimStart: 1, trimEnd: 8 });
	stopMobileDance("squad");
	expect(state().slots[0].motion).toBe(slots[0].actor);
	expect(state().slots[1]).toEqual(slots[1]);
	expect(state().director).toEqual(director);
});

test("summary falls back to the first character or null for an empty scene", () => {
	expect(getMobileActiveSummary({ ...state(), activeId: -1 })?.slotId).toBe(state().slots[0].id);
	expect(getMobileActiveSummary({ ...state(), slots: [] })).toBeNull();
});

for (const preset of ["studio", "transparent", "chroma", "solid"] as const) {
	test(`backdrop ${preset} is also used for export`, () => {
		state().updateStage({ background: preset === "studio" ? "solid" : "studio" });
		state().updateExportSettings({ background: "transparent" });
		applyMobileBackdrop(preset);
		expect(state().stage.background).toBe(preset);
		expect(state().exportSettings.background).toBe("stage");
	});
}

test("opening a scene file queues the original file for review", () => {
	const file = new File(["scene"], "example.cstudio");
	openMobileSceneFile(file);
	expect(useScenePackageStore.getState()).toMatchObject({ open: true, tab: "open" });
	expect(useScenePackageStore.getState().pendingFile).toBe(file);
});

test("quick export passes through still and GIF and prefers supported MP4 over WebM", async () => {
	const run = spyOn(exporter, "runStudioExport").mockResolvedValue(undefined);
	cleanup.push(() => run.mockRestore());
	const check = spyOn(exporter, "checkExportCapabilities").mockResolvedValue({ mp4: true, webm: true });
	cleanup.push(() => check.mockRestore());
	await runMobileQuickExport("still");
	await runMobileQuickExport("gif");
	expect(check).not.toHaveBeenCalled();
	await runMobileQuickExport("video");
	check.mockResolvedValue({ mp4: false, webm: true });
	await runMobileQuickExport("video");
	expect(run.mock.calls).toEqual([["still"], ["gif"], ["mp4"], ["webm"]]);
});

test("quick export leaves a job started before or during capability detection alone", async () => {
	const run = spyOn(exporter, "runStudioExport").mockResolvedValue(undefined);
	cleanup.push(() => run.mockRestore());
	const check = spyOn(exporter, "checkExportCapabilities").mockImplementation(async () => {
		useExportStore.setState({ running: true });
		return { mp4: true, webm: true };
	});
	cleanup.push(() => check.mockRestore());
	await runMobileQuickExport("video");
	await runMobileQuickExport("video");
	expect(check).toHaveBeenCalledTimes(1);
	expect(run).not.toHaveBeenCalled();
});
