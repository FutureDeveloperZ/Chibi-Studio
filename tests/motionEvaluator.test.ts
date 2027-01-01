import { expect, test } from "bun:test";
import { BVHLoader } from "three/examples/jsm/loaders/BVHLoader.js";
import { exportMotionProjectToBvh } from "../src/engine/motionStudio/BvhExporter";
import { evaluateMotionPose, findAdjacentKeyframes } from "../src/engine/motionStudio/MotionEvaluator";
import { createEmptyMotionPose, MOTION_BONE_ROLES, type MotionProject } from "../src/types/motionStudio";

function motion(): MotionProject {
	return {
		schemaVersion: 1, id: "test", name: "Tilt", duration: 2, bpm: 120, fps: 30, baseMode: "rest",
		keyframes: [
			{ id: "a", time: 0, easing: "linear", pose: createEmptyMotionPose() },
			{ id: "b", time: 1, easing: "linear", pose: { hipsOffset: [0, 0.2, 0], rotations: { head: [60, 0, 0] } } },
		],
	};
}

test("evaluator interpolates sparse poses, holds endpoints and wraps times beyond the duration", () => {
	const project = motion();
	const mid = evaluateMotionPose(project, 0.5, false);
	expect(mid.hipsOffset[1]).toBeCloseTo(0.1);
	expect(mid.rotations.head?.[0]).toBeCloseTo(30);
	expect(evaluateMotionPose(project, 1.5, false).hipsOffset[1]).toBeCloseTo(0.2);
	expect(evaluateMotionPose(project, 2.5, true).hipsOffset[1]).toBeCloseTo(0.1);
	expect(findAdjacentKeyframes(project, 0.5)).toEqual({ prev: project.keyframes[0], next: project.keyframes[1] });
	project.keyframes[0].easing = "step";
	expect(evaluateMotionPose(project, 0.9, false).hipsOffset[1]).toBe(0);
	expect(evaluateMotionPose(project, 1, false).hipsOffset[1]).toBeCloseTo(0.2);
});

for (const sampleFps of [30, 60] as const) {
	test(`BVH round trip preserves the rig, timing, translation and head rotation at ${sampleFps} fps`, () => {
		const bvh = exportMotionProjectToBvh(motion(), { sampleFps });
		const { clip } = new BVHLoader().parse(bvh);
		const rotations = clip.tracks.filter((track) => track.name.endsWith(".quaternion"));
		expect(rotations).toHaveLength(MOTION_BONE_ROLES.length);
		const head = rotations.find((track) => /head/i.test(track.name))!;
		const root = clip.tracks.find((track) => track.name.endsWith(".position"))!;
		expect(head.times[1]).toBeCloseTo(1 / sampleFps, 5);
		expect(head.times.length).toBeGreaterThanOrEqual(2 * sampleFps);
		expect(Math.abs(head.values[4 * sampleFps + 3])).toBeCloseTo(Math.cos(Math.PI / 6), 4);
		const lift = root.values[3 * sampleFps + 1] - root.values[1];
		expect(lift).toBeGreaterThan(0);
		expect(root.values[3 * sampleFps / 2 + 1] - root.values[1]).toBeCloseTo(lift / 2, 4);
		for (const track of clip.tracks) expect(track.values.every(Number.isFinite)).toBe(true);
	});
}
