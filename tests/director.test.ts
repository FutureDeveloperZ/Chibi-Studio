import { expect, test } from "bun:test";
import {
	evaluateItemPose,
	evaluateLiveCamera,
	evaluateViewCamera,
	isItemOn,
	itemFade,
	liveSegments,
} from "../src/engine/DirectorEngine";
import {
	createDefaultDirector,
	createDirectorCamera,
	moveItem,
	removeCamera,
	restoreDirector,
	upsertByTime,
} from "../src/engine/directorDefaults";
import { evaluateVmdCamera, parseVmdCamera } from "../src/engine/VmdCamera";
import type { CameraPose, DirectorState, TextItem } from "../src/types/studio";

const at = (x: number): CameraPose => ({ position: [x, 1, 5], target: [x, 1, 0], fov: 40, roll: 0 });

function twoCameras(): DirectorState {
	const base = createDefaultDirector();
	const one = { ...base.cameras[0], pose: at(0) };
	const two = createDirectorCamera([one], { id: "cam-2", pose: at(10) });
	return { ...base, cameras: [one, two], cameraCuts: [{ id: "cut", t: 2, cameraId: "cam-2", blendSec: 0 }] };
}

const text: TextItem = {
	id: "t",
	kind: "text",
	name: "Text",
	visible: true,
	startSec: 1,
	durationSec: 4,
	text: "Hi",
	font: "sans",
	align: "center",
	color: "#ffffff",
	stroke: "#000000",
	strokeWidth: 0,
	fadeIn: 1,
	fadeOut: 1,
	pose: { x: 50, y: 50, size: 10, rotation: 0, opacity: 1 },
	keyframes: [],
};

test("a new camera takes the next free name", () => {
	const { cameras } = twoCameras();
	expect(cameras.map((c) => c.name)).toEqual(["Camera 1", "Camera 2"]);
	expect(createDirectorCamera([cameras[1]]).name).toBe("Camera 3");
});

test("live switches camera exactly at the cut", () => {
	const director = twoCameras();
	expect(evaluateLiveCamera(director, 1.99)?.position[0]).toBe(0);
	expect(evaluateLiveCamera(director, 2)?.position[0]).toBe(10);
	expect(liveSegments(director, 5)).toEqual([
		{ cutId: null, cameraId: "cam-1", startSec: 0, endSec: 2 },
		{ cutId: "cut", cameraId: "cam-2", startSec: 2, endSec: 5 },
	]);
});

test("a glide moves between the two cameras and lands on the new one", () => {
	const director = twoCameras();
	director.cameraCuts[0].blendSec = 1;
	expect(evaluateLiveCamera(director, 2)?.position[0]).toBeCloseTo(0);
	expect(evaluateLiveCamera(director, 2.5)?.position[0]).toBeCloseTo(5);
	expect(evaluateLiveCamera(director, 3)?.position[0]).toBe(10);
});

test("looking through a camera ignores the cuts, and free leaves the view alone", () => {
	const director = twoCameras();
	expect(evaluateViewCamera(director, { kind: "camera", id: "cam-2" }, 0)?.position[0]).toBe(10);
	expect(evaluateViewCamera(director, { kind: "free" }, 0)).toBeNull();
	expect(evaluateLiveCamera({ ...director, cameraTrackEnabled: false }, 0)).toBeNull();
});

test("deleting a camera takes its cuts with it, and one camera always remains", () => {
	const director = twoCameras();
	expect(removeCamera(director, "cam-2")).toEqual({ cameras: [director.cameras[0]], cameraCuts: [] });
	const last = removeCamera({ cameras: [director.cameras[0]], cameraCuts: [] }, "cam-1");
	expect(last.cameras).toHaveLength(1);
	expect(last.cameras[0].pose).toBeNull();
});

test("a scene saved before multiple cameras keeps its camera track as Camera 1", () => {
	const key = { ...at(3), id: "k", t: 1, label: "Shot 1", ease: "smooth" as const };
	const director = restoreDirector({ cameraKeyframes: [key] });
	expect(director.cameras).toHaveLength(1);
	expect(director.cameras[0].keyframes).toEqual([key]);
	expect(evaluateLiveCamera(director, 1)?.position[0]).toBe(3);
	expect(director.items).toEqual([]);
});

test("a keyframe on the same moment replaces the old one", () => {
	const once = upsertByTime([] as Array<{ id: string; t: number; v: number }>, { t: 1, v: 1 }, "k");
	const twice = upsertByTime(once, { t: 1.001, v: 2 }, "k");
	expect(twice).toEqual([{ id: once[0].id, t: 1.001, v: 2 }]);
});

test("items keyframe, fade, and carry their keyframes when moved", () => {
	const keyed: TextItem = {
		...text,
		keyframes: [
			{ id: "a", t: 1, ease: "linear", pose: { ...text.pose, x: 0 } },
			{ id: "b", t: 3, ease: "linear", pose: { ...text.pose, x: 100 } },
		],
	};
	expect(evaluateItemPose(keyed, 2).x).toBeCloseTo(50);
	expect([0.9, 1, 4.9, 5].map((t) => isItemOn(text, t))).toEqual([false, true, true, false]);
	expect(itemFade(text, 1.5)).toBeCloseTo(0.5);
	expect(itemFade(text, 4.5)).toBeCloseTo(0.5);
	expect(moveItem(keyed, 2).keyframes.map((k) => k.t)).toEqual([2, 4]);
	expect(keyed.keyframes[0].t).toBe(1);
});

/** A camera-only VMD: header, no bones or morphs, then 61-byte camera keys. */
function vmd(keys: Array<{ frame: number; distance: number; y: number }>): ArrayBuffer {
	const buf = new ArrayBuffer(50 + 4 + 4 + 4 + keys.length * 61);
	const view = new DataView(buf);
	new TextEncoder().encodeInto("Vocaloid Motion Data 0002", new Uint8Array(buf));
	view.setUint32(58, keys.length, true);
	keys.forEach((k, i) => {
		const o = 62 + i * 61;
		view.setUint32(o, k.frame, true);
		view.setFloat32(o + 4, k.distance, true);
		view.setFloat32(o + 12, k.y, true);
		for (let b = 0; b < 24; b++) view.setUint8(o + 32 + b, b % 2 ? 107 : 20);
		view.setUint32(o + 56, 30, true);
	});
	return buf;
}

test("an MMD camera reads in order and stands in front of what it looks at", () => {
	const frames = parseVmdCamera(vmd([{ frame: 30, distance: -20, y: 10 }, { frame: 0, distance: -40, y: 10 }]));
	expect(frames.map((f) => f.frame)).toEqual([0, 30]);
	const track = { fileName: "c.vmd", frames, startSec: 0, scale: 0.1, offset: [0, 0, 0] as [number, number, number] };
	const start = evaluateVmdCamera(track, 0);
	const end = evaluateVmdCamera(track, 1);
	const depth = (p: CameraPose | null) => (p ? p.position[2] - p.target[2] : NaN);
	expect(depth(start)).toBeCloseTo(4);
	expect(depth(end)).toBeCloseTo(2);
	expect(end?.position[1]).toBeCloseTo(1);
	expect(end?.fov).toBeCloseTo(30);
});

test("a motion without camera keys says so", () => {
	expect(() => parseVmdCamera(vmd([]))).toThrow(/camera/i);
});
