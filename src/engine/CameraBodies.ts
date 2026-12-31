import * as THREE from "three";
import type { CameraPose, DirectorCamera } from "../types/studio";
import { cameraQuaternion } from "./cameraPose";

const SELECTED = "#ff9f1c";
/** Closer than this, a body would only be lines across the lens. */
const TOO_CLOSE = 0.35;

interface Body {
	/** Stands at the lens, facing the way it films. The gizmo holds this. */
	handle: THREE.Group;
	shape: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
	sight: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
}

/** A pyramid opening the way the camera looks, with a triangle on top to show which way is up. */
function bodyGeometry(): THREE.BufferGeometry {
	const [w, h, d] = [0.5, 0.28, 0.62];
	const corners = [
		[-w, h, -d],
		[w, h, -d],
		[w, -h, -d],
		[-w, -h, -d],
	];
	const roof = [
		[-w * 0.35, h + 0.05, -d],
		[w * 0.35, h + 0.05, -d],
		[0, h + 0.24, -d],
	];
	const points: number[] = [];
	const loop = (ring: number[][]) =>
		ring.forEach((p, i) => points.push(...p, ...ring[(i + 1) % ring.length]));
	loop(corners);
	loop(roof);
	for (const c of corners) points.push(0, 0, 0, ...c);
	return new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(points, 3));
}

/** The cameras themselves, standing in the scene so they can be picked and moved. Never exported. */
export class CameraBodies {
	readonly group = new THREE.Group();
	private readonly geometry = bodyGeometry();
	private readonly bodies = new Map<string, Body>();

	constructor() {
		this.group.name = "CameraBodies";
	}

	/** `null` while a camera isn't shown, so nothing can hold on to it. */
	getObject(id: string): THREE.Object3D | null {
		const body = this.bodies.get(id);
		return this.group.visible && body?.handle.visible ? body.handle : null;
	}

	update(
		cameras: DirectorCamera[],
		poseOf: (cam: DirectorCamera) => CameraPose | null,
		{
			eye,
			hiddenId,
			selectedId,
			visible,
		}: { eye: THREE.Vector3; hiddenId: string | null; selectedId: string | null; visible: boolean },
	): void {
		this.group.visible = visible;
		for (const [id, body] of this.bodies) if (!cameras.some((c) => c.id === id)) this.remove(id, body);
		if (!visible) return;

		for (const cam of cameras) {
			const body = this.bodies.get(cam.id) ?? this.create(cam.id);
			const pose = poseOf(cam);
			body.handle.visible = false;
			if (!pose || cam.id === hiddenId) continue;
			body.handle.position.set(...pose.position);
			const distance = body.handle.position.distanceTo(eye);
			if (distance < TOO_CLOSE) continue;

			const selected = cam.id === selectedId;
			body.handle.visible = true;
			cameraQuaternion(pose, body.handle.quaternion);
			// About as big on screen wherever it stands, but never bigger than the set it's filming.
			body.shape.scale.setScalar(Math.max(0.25, Math.min(1.6, distance * 0.09)));
			body.shape.material.color.set(selected ? SELECTED : cam.color);
			body.shape.material.opacity = selected ? 1 : 0.8;
			body.sight.visible = selected;
			body.sight.scale.z = Math.hypot(
				pose.target[0] - pose.position[0],
				pose.target[1] - pose.position[1],
				pose.target[2] - pose.position[2],
			);
		}
	}

	private create(id: string): Body {
		const shape = new THREE.LineSegments(
			this.geometry,
			new THREE.LineBasicMaterial({ transparent: true, depthTest: false, toneMapped: false }),
		);
		shape.renderOrder = 31;
		const sight = new THREE.Line(
			new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, -1)]),
			new THREE.LineBasicMaterial({
				color: SELECTED,
				transparent: true,
				opacity: 0.7,
				depthTest: false,
				toneMapped: false,
			}),
		);
		sight.renderOrder = 30;
		const handle = new THREE.Group();
		handle.name = `CameraBody:${id}`;
		handle.add(shape, sight);
		this.group.add(handle);
		const body = { handle, shape, sight };
		this.bodies.set(id, body);
		return body;
	}

	private remove(id: string, body: Body): void {
		body.handle.removeFromParent();
		body.shape.material.dispose();
		body.sight.geometry.dispose();
		body.sight.material.dispose();
		this.bodies.delete(id);
	}

	dispose(): void {
		for (const [id, body] of this.bodies) this.remove(id, body);
		this.geometry.dispose();
		this.group.removeFromParent();
	}
}
