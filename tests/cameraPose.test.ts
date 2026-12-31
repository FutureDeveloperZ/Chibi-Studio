import { expect, test } from "bun:test";
import * as THREE from "three";
import {
	anglesFromQuaternion,
	CAMERA_MOVES,
	cameraAngles,
	cameraMoveKeyframes,
	cameraQuaternion,
	withCameraAngles,
	withCameraPosition,
} from "../src/engine/cameraPose";
import { computeDirectorDuration, evaluateLiveCamera } from "../src/engine/DirectorEngine";
import { createDefaultDirector, restoreDirector } from "../src/engine/directorDefaults";
import type { CameraPose } from "../src/types/studio";

const pose: CameraPose = { position: [2, 1.5, 4], target: [0, 1, 0], fov: 40, roll: 0 };
const distance = (p: CameraPose) => Math.hypot(...p.position.map((v, i) => v - p.target[i]));

test("angles read back what was typed in", () => {
	const turned = withCameraAngles(pose, [-13.9, 151.7, 5]);
	cameraAngles(turned).forEach((v, i) => expect(v).toBeCloseTo([-13.9, 151.7, 5][i], 1));
	expect(turned.position).toEqual(pose.position);
	expect(distance(turned)).toBeCloseTo(distance(pose), 2);
});

test("the body in the scene faces where the camera films", () => {
	const q = cameraQuaternion({ ...pose, roll: 12 });
	const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
	const wanted = new THREE.Vector3(-2, -0.5, -4).normalize();
	expect(ahead.distanceTo(wanted)).toBeLessThan(1e-4);
	expect(anglesFromQuaternion(q)[2]).toBeCloseTo(-12);
});

test("moving a camera doesn't turn it", () => {
	const moved = withCameraPosition(pose, [5, 3, 1]);
	expect(moved.target).toEqual([3, 2.5, -3]);
});

test("a full circle ends where it began and keeps its distance", () => {
	const keys = cameraMoveKeyframes("fullOrbit", pose, 2, 6);
	expect([keys[0].t, keys.at(-1)?.t]).toEqual([2, 8]);
	keys.at(-1)?.position.forEach((v, i) => expect(v).toBeCloseTo(pose.position[i], 2));
	for (const k of keys) expect(distance(k)).toBeCloseTo(distance(pose), 2);
});

test("every move but rising from the floor starts at the current shot", () => {
	for (const id of Object.keys(CAMERA_MOVES) as Array<keyof typeof CAMERA_MOVES>) {
		const [first] = cameraMoveKeyframes(id, pose, 0, 3);
		if (id !== "riseFromFloor") expect(first.position).toEqual(pose.position);
	}
	expect(cameraMoveKeyframes("riseFromFloor", pose, 0, 3).at(-1)?.position).toEqual(pose.position);
});

test("slide right goes to the camera's right", () => {
	const front: CameraPose = { position: [0, 1, 5], target: [0, 1, 0], fov: 40 };
	expect(cameraMoveKeyframes("slideRight", front, 0, 1).at(-1)?.position[0]).toBeCloseTo(1.5);
	expect(cameraMoveKeyframes("orbitRight", front, 0, 1).at(-1)?.position[0]).toBeCloseTo(5);
});

test("the live picture is aimed by what its camera tracks", () => {
	const director = createDefaultDirector();
	director.cameras[0].pose = pose;
	const live = evaluateLiveCamera(director, 0, (_, p) => ({ ...p, target: [9, 9, 9] }));
	expect(live?.target).toEqual([9, 9, 9]);
});

test("a length the user set holds, shorter or longer than the scene", () => {
	const director = createDefaultDirector();
	director.markers = [{ id: "m", t: 30, label: "late" }];
	const length = (sec: number | null) =>
		computeDirectorDuration([], 1, { ...director, durationSec: sec, durationFixed: sec !== null }, 2);
	expect([length(10), length(45), length(null)]).toEqual([10, 45, 30]);
});

test("cameras saved before tracking existed get its defaults", () => {
	const { track: _t, rideFrom: _r, shake: _s, beatShake: _b, ...old } = createDefaultDirector().cameras[0];
	const [cam] = restoreDirector(JSON.parse(JSON.stringify({ cameras: [{ ...old, name: "Mine" }] }))).cameras;
	expect([cam.id, cam.name, cam.track, cam.shake]).toEqual(["cam-1", "Mine", null, 0]);
});
