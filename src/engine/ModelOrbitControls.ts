import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

/**
 * Pole-friendly `OrbitControls` wrapper allowing full 360° vertical pitch
 * without gimbal lock at the poles, smooth damping, left-orbit, right-pan,
 * and wheel zoom.
 */
export class ModelOrbitControls extends OrbitControls {
	private readonly offset = new THREE.Vector3();
	private readonly angles = new THREE.Spherical();
	authoredUp = false;

	constructor(camera: THREE.Camera, domElement: HTMLElement) {
		super(camera, domElement);
		this.enableDamping = true;
		this.dampingFactor = 0.09;
		this.enablePan = true;
		this.enableZoom = true;
		this.minDistance = 0.25;
		this.maxDistance = 30;
		this.minPolarAngle = 0;
		this.maxPolarAngle = Math.PI;
		this.mouseButtons = {
			LEFT: THREE.MOUSE.ROTATE,
			MIDDLE: THREE.MOUSE.DOLLY,
			RIGHT: THREE.MOUSE.PAN,
		};
	}

	resetPitch(): void {
		this.object.up.set(0, 1, 0);
		this.authoredUp = false;
		this.pendingDelta()?.set(0, 0, 0);
	}

	private pendingDelta(): THREE.Spherical | undefined {
		return (this as unknown as { _sphericalDelta?: THREE.Spherical })._sphericalDelta;
	}

	override update(deltaTime?: number): boolean {
		const delta = this.pendingDelta();
		if (!delta || this.authoredUp) {
			return super.update(deltaTime);
		}

		const pitchDelta = delta.phi;
		if (pitchDelta !== 0) {
			const step = pitchDelta * (this.enableDamping ? this.dampingFactor : 1);
			delta.phi = 0;

			const { position, up } = this.object;
			const spherical = this.angles.setFromVector3(
				this.offset.subVectors(position, this.target),
			);
			const pitch = (up.y < 0 ? -spherical.phi : spherical.phi) + step;
			const sign = Math.sin(pitch) < 0 ? -1 : 1;

			if (sign !== up.y) {
				spherical.theta += Math.PI;
			}
			up.y = sign;
			spherical.phi = Math.acos(Math.max(-1, Math.min(1, Math.cos(pitch))));
			spherical.makeSafe();

			position.copy(this.target).add(this.offset.setFromSpherical(spherical));
		}

		// Keep horizontal drags screen-relative when inverted past a pole
		const inverted = this.object.up.y < 0;
		if (inverted) delta.theta *= -1;
		const changed = super.update(deltaTime);
		if (inverted) delta.theta *= -1;

		if (this.enableDamping && Math.abs(pitchDelta) > 1e-7) {
			delta.phi = pitchDelta * (1 - this.dampingFactor);
		}

		return changed;
	}
}
