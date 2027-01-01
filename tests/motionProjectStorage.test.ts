import { expect, test } from "bun:test";
import { downloadMotionProjectJson, loadMotionDraft, readMotionProjectJsonFile, saveMotionDraft, validateMotionProject } from "../src/services/motionProjectStorage";
import { createEmptyMotionPose, type MotionProject } from "../src/types/motionStudio";

const project: MotionProject = {
	schemaVersion: 1, id: "test", name: "Wave", duration: 4, bpm: 120, fps: 60, baseMode: "additive",
	keyframes: [{ id: "a", time: 1, easing: "step", pose: createEmptyMotionPose(), label: "Start" }],
};
const key = project.keyframes[0];

test("imports JSON, strips unknown fields, sorts and clamps keys and metadata", async () => {
	const file = new File([JSON.stringify({
		...project, extra: true, duration: 200, bpm: 500, fps: 24,
		keyframes: [{ ...key, time: 200 }, {
			...key, id: "b", time: -1, easing: "bad", pose: { ...key.pose, rotations: { unknown: 1, head: [1, 2, 3] } },
		}],
	})], "wave.chibimotion.json");
	const result = await readMotionProjectJsonFile(file);
	expect(result).toEqual({
		...project, duration: 120, bpm: 240, fps: 30,
		keyframes: [
			{ ...key, id: "b", time: 0, easing: "linear", pose: { ...key.pose, rotations: { head: [1, 2, 3] } } },
			{ ...key, time: 120 },
		],
	});
	expect(validateMotionProject({ ...project, duration: -1, bpm: -1 })).toMatchObject({ duration: 0.25, bpm: 40 });
});

test("rejects invalid schema, duplicate ids, malformed vectors and nonfinite values", async () => {
	for (const patch of [
		{ schemaVersion: 2 }, { keyframes: [key, key] }, { duration: NaN }, { bpm: Infinity },
		{ keyframes: [{ ...key, time: Infinity }] },
		{ keyframes: [{ ...key, pose: { ...key.pose, hipsOffset: [0, 1] } }] },
		{ keyframes: [{ ...key, pose: { ...key.pose, rotations: { head: [0, NaN, 0] } } }] },
	]) expect(validateMotionProject({ ...project, ...patch })).toBeNull();
	for (const data of ["{", "{}"]) {
		await expect(readMotionProjectJsonFile(new File([data], "bad.json"))).rejects.toThrow();
	}
});

test("draft round trips, ignores corrupt data and tolerates storage failures", () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	const storage = new Map<string, string>();
	try {
		Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
			getItem: storage.get.bind(storage), setItem: storage.set.bind(storage),
		} });
		saveMotionDraft(project);
		expect(loadMotionDraft()).toEqual(project);
		storage.set("enikk-chibi-studio:motion-draft:v1", "{");
		expect(loadMotionDraft()).toBeNull();
		Object.defineProperty(globalThis, "localStorage", { configurable: true, get() { throw new Error("disabled"); } });
		expect(() => saveMotionDraft(project)).not.toThrow();
		expect(loadMotionDraft()).toBeNull();
	} finally {
		if (original) Object.defineProperty(globalThis, "localStorage", original);
		else Reflect.deleteProperty(globalThis, "localStorage");
	}
});

test("download uses a portable slug and the exported JSON can be reimported", async () => {
	const original = Object.getOwnPropertyDescriptor(globalThis, "document");
	const input = { ...project, name: "  My Wave / 02! " };
	let clicked = false;
	const link = { href: "", download: "", click() { clicked = true; } };
	try {
		Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => link } });
		downloadMotionProjectJson(input);
		expect(clicked).toBe(true);
		expect(link.download).toBe("my-wave-02.chibimotion.json");
		const blob = await (await fetch(link.href)).blob();
		expect(await readMotionProjectJsonFile(new File([blob], link.download))).toEqual(input);
	} finally {
		if (original) Object.defineProperty(globalThis, "document", original);
		else Reflect.deleteProperty(globalThis, "document");
	}
});
