import * as THREE from "three";
import type { CameraPose, DirectorCameraKeyframe, Vec3 } from "../types/studio";

const RAD = Math.PI / 180;
const euler = new THREE.Euler();
const quat = new THREE.Quaternion();
const forward = new THREE.Vector3();

const round = (n: number) => Math.round(n * 1000) / 1000;
const roundVec = (v: Vec3): Vec3 => [round(v[0]), round(v[1]), round(v[2])];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const scale = (v: Vec3, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k];

/** Which way a camera faces in degrees: x looks up, y turns, z tilts the frame. */
export function cameraAngles(pose: CameraPose): Vec3 {
	const [x, y, z] = sub(pose.target, pose.position);
	return [
		Math.atan2(y, Math.hypot(x, z)) / RAD,
		x === 0 && z === 0 ? 0 : Math.atan2(-x, -z) / RAD,
		-(pose.roll ?? 0),
	];
}

/** Turns a camera on the spot. It keeps looking as far ahead as it did. */
export function withCameraAngles(pose: CameraPose, [x, y, z]: Vec3): CameraPose {
	const reach = Math.max(0.1, Math.hypot(...sub(pose.target, pose.position)));
	// Straight up or down has no sideways, so stop just short of it.
	const pitch = Math.max(-89.5, Math.min(89.5, x));
	forward.set(0, 0, -reach).applyEuler(euler.set(pitch * RAD, y * RAD, 0, "YXZ"));
	return { ...pose, target: roundVec(add(pose.position, [forward.x, forward.y, forward.z])), roll: round(-z) };
}

/** Moves a camera without turning it. */
export function withCameraPosition(pose: CameraPose, position: Vec3): CameraPose {
	const shift = sub(position, pose.position);
	return { ...pose, position: roundVec(position), target: roundVec(add(pose.target, shift)) };
}

export function cameraQuaternion(pose: CameraPose, out = new THREE.Quaternion()): THREE.Quaternion {
	const [x, y, z] = cameraAngles(pose);
	return out.setFromEuler(euler.set(x * RAD, y * RAD, z * RAD, "YXZ"));
}

export function anglesFromQuaternion(q: THREE.Quaternion): Vec3 {
	euler.setFromQuaternion(quat.copy(q), "YXZ");
	return [euler.x / RAD, euler.y / RAD, euler.z / RAD];
}

// ─── Ready-made moves ───────────────────────────────────────────────────────

type Move = {
	label: string;
	hint: string;
	/** Straight moves need only their ends. Curved ones need stops along the way. */
	steps: number;
	at: (from: CameraPose, k: number) => Partial<CameraPose>;
};

/** `position` around `target`, turned by `deg` and `k` times as far away. */
function around({ position, target }: CameraPose, deg: number, k = 1): Vec3 {
	const [x, y, z] = sub(position, target);
	const c = Math.cos(deg * RAD);
	const s = Math.sin(deg * RAD);
	return add(target, scale([x * c + z * s, y, z * c - x * s], k));
}

function slide(from: CameraPose, meters: number): Partial<CameraPose> {
	const [x, , z] = sub(from.target, from.position);
	const length = Math.hypot(x, z) || 1;
	const by: Vec3 = [(-z / length) * meters, 0, (x / length) * meters];
	return { position: add(from.position, by), target: add(from.target, by) };
}

export const CAMERA_MOVES = {
	pushIn: { label: "Push in", hint: "Move halfway to what it's looking at", steps: 1, at: (p, k) => ({ position: around(p, 0, 1 - 0.5 * k) }) },
	pullBack: { label: "Pull back", hint: "Move away from what it's looking at", steps: 1, at: (p, k) => ({ position: around(p, 0, 1 + 0.9 * k) }) },
	orbitLeft: { label: "Orbit left", hint: "Quarter circle to the left", steps: 4, at: (p, k) => ({ position: around(p, -90 * k) }) },
	orbitRight: { label: "Orbit right", hint: "Quarter circle to the right", steps: 4, at: (p, k) => ({ position: around(p, 90 * k) }) },
	fullOrbit: { label: "Full circle", hint: "All the way around", steps: 12, at: (p, k) => ({ position: around(p, 360 * k) }) },
	slideLeft: { label: "Slide left", hint: "Glide sideways to the left", steps: 1, at: (p, k) => slide(p, -1.5 * k) },
	slideRight: { label: "Slide right", hint: "Glide sideways to the right", steps: 1, at: (p, k) => slide(p, 1.5 * k) },
	craneUp: { label: "Crane up", hint: "Rise while still aiming at the same spot", steps: 1, at: ({ position: [x, y, z] }, k) => ({ position: [x, y + 1.6 * k, z] }) },
	riseFromFloor: { label: "Rise from the floor", hint: "Start low and come up to here", steps: 1, at: ({ position: [x, y, z] }, k) => ({ position: [x, 0.12 + (y - 0.12) * k, z] }) },
	dollyZoom: {
		label: "Dolly zoom",
		hint: "Move closer while the lens widens",
		steps: 4,
		at: (p, k) => {
			const m = 1 - 0.55 * k;
			return { position: around(p, 0, m), fov: Math.min(100, (2 * Math.atan(Math.tan((p.fov * RAD) / 2) / m)) / RAD) };
		},
	},
} satisfies Record<string, Move>;

export type CameraMoveId = keyof typeof CAMERA_MOVES;

/** The keyframes of a ready-made move that starts at `from`. */
export function cameraMoveKeyframes(
	id: CameraMoveId,
	from: CameraPose,
	startSec: number,
	seconds: number,
): Omit<DirectorCameraKeyframe, "id">[] {
	const { label, steps, at }: Move = CAMERA_MOVES[id];
	return Array.from({ length: steps + 1 }, (_, i) => {
		const pose = { ...from, ...at(from, i / steps) };
		return {
			...pose,
			position: roundVec(pose.position),
			target: roundVec(pose.target),
			fov: round(pose.fov),
			t: startSec + (seconds * i) / steps,
			label: i === 0 ? label : `${label} ${i + 1}`,
			// Several stops on a curve run into each other. Two ends ease in and out.
			ease: steps > 1 ? "smooth" : "ease",
		};
	});
}
