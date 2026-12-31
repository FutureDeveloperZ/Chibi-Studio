import * as THREE from "three";
import type { CameraPose, Vec3, VmdCameraFrame, VmdCameraTrack } from "../types/studio";
import { evalVmdBezier } from "./DanceRetargeter";

const VMD_FPS = 30;
const HEADER_BYTES = 50;
const BONE_BYTES = 111;
const MORPH_BYTES = 23;
const CAMERA_BYTES = 61;

/** An MMD model stands about 20 units tall and a NIKKE chibi about 2. */
export const DEFAULT_VMD_CAMERA_SCALE = 0.1;

/** Reads the camera section of an MMD `.vmd`. Throws when the file has none. */
export function parseVmdCamera(buf: ArrayBuffer): VmdCameraFrame[] {
	const magic = new TextDecoder("ascii").decode(new Uint8Array(buf, 0, Math.min(30, buf.byteLength)));
	if (!magic.startsWith("Vocaloid Motion Data 0002")) {
		throw new Error("This isn't an MMD motion (.vmd) file.");
	}
	const dv = new DataView(buf);
	let off = HEADER_BYTES;
	for (const recordBytes of [BONE_BYTES, MORPH_BYTES]) {
		if (off + 4 > buf.byteLength) throw new Error("This MMD file has no camera motion in it.");
		off += 4 + dv.getUint32(off, true) * recordBytes;
	}
	const count = off + 4 <= buf.byteLength ? dv.getUint32(off, true) : 0;
	off += 4;
	if (count === 0) {
		throw new Error("This MMD file has no camera motion in it. Camera motions usually come as a separate .vmd.");
	}
	if (off + count * CAMERA_BYTES > buf.byteLength) throw new Error("This MMD file is cut short.");

	const vec = (at: number): Vec3 => [
		dv.getFloat32(at, true),
		dv.getFloat32(at + 4, true),
		dv.getFloat32(at + 8, true),
	];
	const frames: VmdCameraFrame[] = [];
	for (let i = 0; i < count; i++, off += CAMERA_BYTES) {
		frames.push({
			frame: dv.getUint32(off, true),
			distance: dv.getFloat32(off + 4, true),
			center: vec(off + 8),
			rotation: vec(off + 20),
			interp: Array.from(new Uint8Array(buf, off + 32, 24)),
			fov: dv.getUint32(off + 56, true),
		});
	}
	return frames.sort((a, b) => a.frame - b.frame);
}

export function vmdCameraDuration(track: VmdCameraTrack): number {
	return (track.frames.at(-1)?.frame ?? 0) / VMD_FPS;
}

const euler = new THREE.Euler();
const quat = new THREE.Quaternion();
const eye = new THREE.Vector3();
const look = new THREE.Vector3();

export function evaluateVmdCamera(track: VmdCameraTrack, timeSec: number): CameraPose | null {
	const { frames } = track;
	if (frames.length === 0) return null;
	const at = (timeSec - track.startSec) * VMD_FPS;

	let i = 0;
	let hi = frames.length - 1;
	while (i < hi) {
		const mid = (i + hi + 1) >> 1;
		if (frames[mid].frame <= at + 1e-4) i = mid;
		else hi = mid - 1;
	}
	const a = frames[i];
	const b = frames[Math.min(i + 1, frames.length - 1)];
	const span = b.frame - a.frame;
	// Keys on neighbouring frames are how MMD writes a hard cut: hold, don't sweep across it.
	const u = span <= 1 ? 0 : Math.max(0, Math.min(1, (at - a.frame) / span));
	const mix = (channel: number, from: number, to: number): number => {
		if (u === 0) return from;
		const o = channel * 4;
		const c = b.interp;
		return from + (to - from) * evalVmdBezier(c[o], c[o + 2], c[o + 1], c[o + 3], u);
	};

	// MMD is left-handed: flip Z. The camera sits `distance` behind its centre, then turns around it.
	const cx = mix(0, a.center[0], b.center[0]);
	const cy = mix(1, a.center[1], b.center[1]);
	const cz = -mix(2, a.center[2], b.center[2]);
	const rx = mix(3, a.rotation[0], b.rotation[0]);
	const ry = mix(3, a.rotation[1], b.rotation[1]);
	const rz = -mix(3, a.rotation[2], b.rotation[2]);
	const distance = mix(4, a.distance, b.distance);

	quat.setFromEuler(euler.set(rx, ry, 0, "YXZ"));
	eye.set(0, 0, -distance).applyQuaternion(quat);
	// `distance` can be 0 or positive (past the centre), so aim along the view, not at the centre.
	look.set(0, 0, -1).applyQuaternion(quat);
	const reach = Math.max(1, Math.abs(distance));
	const { scale, offset } = track;
	const place = (v: THREE.Vector3): Vec3 => [
		(cx + v.x) * scale + offset[0],
		(cy + v.y) * scale + offset[1],
		(cz + v.z) * scale + offset[2],
	];
	return {
		position: place(eye),
		target: place(look.multiplyScalar(reach).add(eye)),
		fov: Math.max(5, Math.min(120, mix(5, a.fov, b.fov))),
		roll: THREE.MathUtils.radToDeg(-rz),
	};
}
