import { beforeEach, expect, test } from "bun:test";
import { useMotionStudioStore as store } from "../src/store/useMotionStudioStore";

const state = store.getState;
const actions = state();
beforeEach(() => {
	store.setState(store.getInitialState(), true);
	actions.newProject();
});

test("keying within 5ms updates the same key and retains its label and easing", () => {
	actions.setSnapToFrame(false);
	actions.setCurrentTime(1);
	const id = actions.keyCurrentPose("Wave");
	actions.setKeyframeEasing([id], "snappy");
	actions.setCurrentTime(1.004);
	actions.setBoneRotation("head", [10, 20, 30]);
	expect(state().project.keyframes).toHaveLength(2);
	expect(state().project.keyframes[1]).toMatchObject({
		id, label: "Wave", time: 1, easing: "snappy", pose: { rotations: { head: [10, 20, 30] } },
	});
});

test("duplicate, move, select, ease and delete keys with undo and redo", () => {
	const first = state().project.keyframes[0].id;
	const id = actions.duplicateKeyframe(first, 1)!;
	expect(actions.duplicateKeyframe("missing")).toBeNull();
	actions.moveKeyframe(first, 10);
	expect(state().project.keyframes.map((k) => k.time)).toEqual([1, 4]);
	actions.toggleKeyframeSelection(first, true);
	expect(state().selectedKeyframeIds).toEqual([id, first]);
	actions.setKeyframeEasing([id, first], "easeIn");
	expect(state().project.keyframes.map((k) => k.easing)).toEqual(["easeIn", "easeIn"]);
	actions.deleteKeyframes([first, id]);
	expect(state().selectedKeyframeIds).toEqual([]);
	expect(state().project.keyframes).toHaveLength(0);
	actions.undo();
	expect(state().project.keyframes).toHaveLength(2);
	actions.redo();
	expect(state().project.keyframes).toHaveLength(0);
	actions.undo();
	actions.keyCurrentPose();
	expect(state().future).toHaveLength(0);
});

test("drag commits once and history stays bounded", () => {
	const before = state().project;
	for (let i = 1; i <= 10; i++) actions.setHipsOffset([i, 0, 0], { skipHistory: true });
	expect(state().past).toHaveLength(0);
	actions.commitHistorySnapshot();
	expect(state().past).toEqual([before]);
	actions.undo();
	expect(state().project).toEqual(before);
	actions.redo();
	expect(state().workingPose.hipsOffset).toEqual([10, 0, 0]);
	for (let i = 0; i < 65; i++) actions.updateProjectMeta({ name: String(i) });
	expect(state().past).toHaveLength(60);
});

test("manual keying keeps clipboard and mirrored edits independent", () => {
	actions.setAutoKey(false);
	actions.setBoneRotation("lHand", [10, 20, 30]);
	actions.setHipsOffset([1, 2, 3]);
	actions.copyPose();
	actions.mirrorCurrentPose();
	expect(state().workingPose.rotations.rHand?.[0]).toBe(10);
	expect(state().workingPose.hipsOffset[0]).toBe(-1);
	expect(state().isPoseDirty).toBe(true);
	expect(state().past).toHaveLength(0);
	actions.resetCurrentPose();
	actions.pastePose();
	expect(state().workingPose.rotations.lHand).toEqual([10, 20, 30]);
	actions.resetBone("lHand");
	expect(state().clipboardPose?.rotations.lHand).toEqual([10, 20, 30]);
	actions.setBoneRotation("head", [1, 2, 3], { commitKey: true });
	expect(state().isPoseDirty).toBe(false);
	expect(state().project.keyframes[0].pose.rotations.head).toEqual([1, 2, 3]);
});

test("snaps scrubbing and moves, respects continuous playback and exact frame steps", () => {
	actions.setCurrentTime(0.11);
	expect(state().currentTime).toBeCloseTo(0.1);
	actions.setSnapToBeat(true);
	actions.setCurrentTime(0.31);
	expect(state().currentTime).toBe(0.5);
	actions.stepFrame(1);
	expect(state().currentTime).toBeCloseTo(0.5 + 1 / 30);
	actions.setPlaying(true);
	actions.setCurrentTime(0.123);
	expect(state().currentTime).toBe(0.123);
	actions.setPlaying(false);
	actions.moveKeyframe(state().project.keyframes[0].id, 1.41);
	expect(state().project.keyframes[0].time).toBe(1.5);
	actions.setCurrentTime(100);
	actions.updateProjectMeta({ duration: 0.01 });
	expect(state().currentTime).toBe(0.25);
	expect(state().project.keyframes[0].time).toBe(0.25);
});

test("jump visits adjacent keys even when off the snapping grid", () => {
	actions.setSnapToFrame(false);
	actions.setCurrentTime(0.123);
	actions.keyCurrentPose();
	actions.setSnapToFrame(true);
	actions.jumpToKeyframe("prev");
	expect(state().currentTime).toBe(0);
	actions.jumpToKeyframe("next");
	expect(state().currentTime).toBe(0.123);
});

test("project loading resets playback, IK, selection, history and saved dance association", () => {
	actions.openStudio();
	actions.applyPosePreset("wave");
	actions.setPlaying(true);
	actions.setIkEnabled(true);
	actions.setActiveIkHandle("lFoot");
	actions.setIkTarget("lFoot", [1, 2, 3]);
	actions.setLastSavedDanceId("dance");
	const project = state().project;
	actions.loadProject(project);
	expect(state()).toMatchObject({
		open: true, playing: false, activeIkHandle: null, ikTargets: {}, selectedKeyframeIds: [],
		past: [], future: [], lastSavedDanceId: null, currentTime: 0,
	});
	expect(state().project).toEqual(project);
	expect(state().project).not.toBe(project);
	actions.setPlaying(true);
	actions.closeStudio();
	expect(state()).toMatchObject({ open: false, playing: false });
});

test("reference patches retain a live URL until replacement or clear", async () => {
	const url = URL.createObjectURL(new Blob(["test"]));
	actions.setReferenceVideo({ url, name: "reference" });
	actions.setReferenceVideo({ opacity: 0.3 });
	expect(await (await fetch(url)).text()).toBe("test");
	actions.clearReferenceVideo();
	expect(state().referenceVideo).toEqual(store.getInitialState().referenceVideo);
	await expect(fetch(url)).rejects.toThrow();
});
