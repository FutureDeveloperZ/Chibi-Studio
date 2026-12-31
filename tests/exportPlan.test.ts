import { beforeEach, expect, test } from "bun:test";
import { exportPlan } from "../src/export/exportPlan";
import { useStudioStore } from "../src/store/useStudioStore";

const initial = useStudioStore.getInitialState();
const state = () => useStudioStore.getState();

beforeEach(() => useStudioStore.setState(initial, true));

test("a character and a Director scene each keep their own export settings", () => {
	expect(state().exportSubject).toBe("character");
	state().updateExportSettings({ format: "gif", resolution: 480, fileName: "wave" });

	state().setDirectorDrawerOpen(true);
	expect(state().exportSubject).toBe("director");
	expect(state().exportSettings).toMatchObject({ format: "mp4", resolution: 1080, fileName: "" });
	state().updateExportSettings({ resolution: 720 });

	state().setDirectorDrawerOpen(false);
	expect(state().exportSubject).toBe("character");
	expect(state().exportSettings).toMatchObject({ format: "gif", resolution: 480, fileName: "wave" });

	state().setDirectorDrawerOpen(true);
	expect(state().exportSettings.resolution).toBe(720);
});

test("a closed Director scene is still what gets exported, until it's cleared", () => {
	state().setDirectorDrawerOpen(true);
	state().placeDirectorClips(1, [{ motionId: "", clip: "idle", label: "", seconds: 3 }], 0);
	state().setDirectorDrawerOpen(false);
	expect(state().exportSubject).toBe("director");
	state().clearAllDirectorTracks();
	expect(state().exportSubject).toBe("character");
});

test("size is the shorter side, and repeats lengthen a character video but not a GIF", () => {
	state().updateTimeline({ duration: 2, trimStart: 0, trimEnd: 2 });
	state().updateExportSettings({ aspect: "4:5", resolution: 1080, fps: 30, loops: 3 });
	expect(exportPlan(state(), "png")).toMatchObject({ width: 1080, height: 1350, timing: { frames: 180 } });
	expect(exportPlan(state(), "gif").timing.frames).toBe(60);
});

test("a typed name is kept safe for files", () => {
	state().updateExportSettings({ fileName: "My / pic: 1" });
	expect(exportPlan(state(), "still").filename).toBe("My pic 1.png");
});

test("GIFs keep fractional frame rates", () => {
	state().updateTimeline({ duration: 2, trimStart: 0, trimEnd: 2 });
	state().updateExportSettings({ fps: 12.5 });
	expect(exportPlan(state(), "gif").timing).toMatchObject({ fps: 12.5, frames: 25 });
});
