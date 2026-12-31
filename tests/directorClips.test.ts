import { expect, test } from "bun:test";
import { clearSpan, placeClips, resizeClip } from "../src/engine/directorClips";
import { useStudioStore } from "../src/store/useStudioStore";
import type { DirectorDanceCue } from "../src/types/studio";

const cue = (id: string, startSec: number, durationSec: number): DirectorDanceCue => ({
	id,
	slotId: 1,
	startSec,
	durationSec,
	motionId: "c010_00",
	clip: "idle",
	blendSec: 0,
});
const spans = (cues: DirectorDanceCue[]) => cues.map((c) => [c.startSec, c.startSec + c.durationSec]);
const dance = { motionId: "dance:x", clip: "X", label: "X", seconds: 4 };

test("a clip dropped onto a longer one splits it, and the rest carries on where it was", () => {
	const { cues } = placeClips([cue("a", 0, 20)], 1, [dance], 5);
	expect(spans(cues)).toEqual([[0, 5], [5, 9], [9, 20]]);
	expect(cues[2].offsetSec).toBe(9);
	expect(new Set(cues.map((c) => c.id)).size).toBe(3);
});

test("clearing leaves other characters and untouched clips alone", () => {
	const other = { ...cue("b", 0, 20), slotId: 2 };
	expect(clearSpan([cue("a", 0, 3), other], 1, 5, 9)).toEqual([cue("a", 0, 3), other]);
});

test("growing a clip pushes only the clips it runs into", () => {
	const cues = [cue("a", 0, 5), cue("b", 5, 4), cue("c", 9, 2), cue("d", 30, 2)];
	expect(spans(resizeClip(cues, "a", 8))).toEqual([[0, 8], [8, 12], [12, 14], [30, 32]]);
	expect(spans(resizeClip(cues, "a", 2))).toEqual([[0, 2], [5, 9], [9, 11], [30, 32]]);
});

test("what a character is already doing can be edited like any other clip", () => {
	const s = useStudioStore.getState();
	const [slot] = s.slots;
	s.updateTimeline({ duration: 20 });
	const cues = () => useStudioStore.getState().director.danceCues;

	s.resizeDirectorDanceCue(`resting-${slot.id}`, 6);
	expect(spans(cues())).toEqual([[0, 6]]);

	s.removeDirectorDanceCue(cues()[0].id);
	expect(cues()).toEqual([]);

	// Adding to an untouched track: the idle leads up to the dance and doesn't come back as a clip.
	s.placeDirectorClips(slot.id, [dance], 5);
	expect(spans(cues())).toEqual([[0, 5], [5, 9]]);
});
