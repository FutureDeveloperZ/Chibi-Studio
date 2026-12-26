import * as THREE from "three";
import type { CameraPathKeyframe, CameraRigSettings } from "../types/studio";
import type { ModelOrbitControls } from "./ModelOrbitControls";

interface SphericalView {
	target: THREE.Vector3;
	lnR: number;
	phi: number;
	theta: number;
	fov: number;
}

/**
 * Fritsch–Carlson monotone cubic interpolation on a 1D series `ys` at times `ts` in `[0, 1]`.
 * Guarantees zero overshoot when gliding between bookmarked camera angles.
 */
function sampleMonotoneCubic(ts: number[], ys: number[], t: number): number {
	const n = ts.length;
	if (n === 0) return 0;
	if (n === 1 || t <= ts[0]) return ys[0];
	if (t >= ts[n - 1]) return ys[n - 1];

	let i = 0;
	while (i < n - 2 && ts[i + 1] < t) i++;

	const dx: number[] = [];
	const slopes: number[] = [];
	for (let k = 0; k < n - 1; k++) {
		const h = Math.max(1e-5, ts[k + 1] - ts[k]);
		dx.push(h);
		slopes.push((ys[k + 1] - ys[k]) / h);
	}

	const tangents = new Array<number>(n).fill(0);
	tangents[0] = slopes[0];
	tangents[n - 1] = slopes[n - 2];
	for (let k = 1; k < n - 1; k++) {
		if (slopes[k - 1] * slopes[k] <= 0) {
			tangents[k] = 0;
		} else {
			tangents[k] = 0.5 * (slopes[k - 1] + slopes[k]);
		}
	}

	// Fritsch–Carlson monotonicity clamping
	for (let k = 0; k < n - 1; k++) {
		const s = slopes[k];
		if (Math.abs(s) < 1e-8) {
			tangents[k] = 0;
			tangents[k + 1] = 0;
		} else {
			const a = tangents[k] / s;
			const b = tangents[k + 1] / s;
			const mag = Math.hypot(a, b);
			if (mag > 3) {
				const scale = 3 / mag;
				tangents[k] = scale * a * s;
				tangents[k + 1] = scale * b * s;
			}
		}
	}

	const h = dx[i];
	const u = (t - ts[i]) / h;
	const u2 = u * u;
	const u3 = u2 * u;

	const h00 = 2 * u3 - 3 * u2 + 1;
	const h10 = u3 - 2 * u2 + u;
	const h01 = -2 * u3 + 3 * u2;
	const h11 = u3 - u2;

	return h00 * ys[i] + h10 * h * tangents[i] + h01 * ys[i + 1] + h11 * h * tangents[i + 1];
}

function toSphericalViews(keyframes: CameraPathKeyframe[]): { ts: number[]; views: SphericalView[] } {
	const sorted = [...keyframes].sort((a, b) => a.t - b.t);
	const ts: number[] = [];
	const views: SphericalView[] = [];
	const offset = new THREE.Vector3();
	const sph = new THREE.Spherical();
	let prevTheta: number | null = null;

	for (let i = 0; i < sorted.length; i++) {
		const kf = sorted[i];
		const target = new THREE.Vector3(...kf.target);
		offset.set(...kf.position).sub(target);
		sph.setFromVector3(offset);
		const r = Math.max(0.25, sph.radius);
		const phi = Math.max(0.08, Math.min(Math.PI - 0.08, sph.phi));
		let theta = sph.theta;
		if (prevTheta !== null) {
			while (theta - prevTheta > Math.PI) theta -= Math.PI * 2;
			while (theta - prevTheta < -Math.PI) theta += Math.PI * 2;
		}
		prevTheta = theta;

		ts.push(sorted.length === 1 ? 0 : i / (sorted.length - 1));
		views.push({
			target,
			lnR: Math.log(r),
			phi,
			theta,
			fov: kf.fov || 38,
		});
	}
	return { ts, views };
}

/**
 * Stateless camera motion, spherical keyframe path, target tracking, and
 * procedural/beat-reactive shake rig.
 *
 * Designed so user OrbitControls always remain responsive when `motion === "off"`,
 * while seamlessly reproducing identical animated camera framing during live playback
 * and frame-by-frame GIF/WebM/MP4 exports.
 */
export class CameraRig {
	private basePos = new THREE.Vector3(1.55, 1.38, 4.15);
	private baseTarget = new THREE.Vector3(0, 0.96, 0);
	private baseFov = 38;
	private hasBase = false;
	private activeLastFrame = false;

	// Track base reference for "ride" and "keepSize"
	private trackAnchor = new THREE.Vector3();
	private hasTrackAnchor = false;
	private keepSizeBaseDist = 4.0;

	// Scratch math objects
	private readonly sph = new THREE.Spherical();
	private readonly offset = new THREE.Vector3();
	private readonly right = new THREE.Vector3();
	private readonly up = new THREE.Vector3();
	private readonly fwd = new THREE.Vector3();
	private readonly nextPos = new THREE.Vector3();
	private readonly nextTarget = new THREE.Vector3();

	/**
	 * Call whenever user manually presets the camera or starts dragging orbit controls
	 * so procedural motion orbits cleanly around the user's chosen framing.
	 */
	captureBase(camera: THREE.PerspectiveCamera, controls: ModelOrbitControls): void {
		this.basePos.copy(camera.position);
		this.baseTarget.copy(controls.target);
		this.baseFov = camera.fov;
		this.hasBase = true;
		this.hasTrackAnchor = false;
	}

	/**
	 * Restores the clean un-shaken base camera before user OrbitControls updates,
	 * then re-captures any user orbit drag changes.
	 */
	beginFrame(
		camera: THREE.PerspectiveCamera,
		controls: ModelOrbitControls,
		settings: CameraRigSettings,
	): void {
		const isActive =
			settings.motion !== "off" ||
			settings.shake !== "off" ||
			settings.trackMode !== "off";

		if (!isActive) {
			if (this.activeLastFrame && this.hasBase) {
				camera.position.copy(this.basePos);
				controls.target.copy(this.baseTarget);
				if (Math.abs(camera.fov - this.baseFov) > 0.01) {
					camera.fov = this.baseFov;
					camera.updateProjectionMatrix();
				}
			}
			this.activeLastFrame = false;
			this.hasTrackAnchor = false;
			return;
		}

		if (!this.activeLastFrame) {
			this.captureBase(camera, controls);
		} else if (settings.motion === "off" && settings.trackMode === "off" && this.hasBase) {
			// Shake-only mode: restore clean base so user can orbit freely while shaking!
			camera.position.copy(this.basePos);
			controls.target.copy(this.baseTarget);
		}
	}

	/**
	 * Call after `controls.update()` and right before `renderer.render()` (and inside
	 * `sampleAndRender` during export).
	 */
	apply(
		timeSec: number,
		duration: number,
		beatPulse: number,
		settings: CameraRigSettings,
		camera: THREE.PerspectiveCamera,
		controls: ModelOrbitControls,
		trackPointWorld: THREE.Vector3 | null,
	): void {
		const isActive =
			settings.motion !== "off" ||
			settings.shake !== "off" ||
			settings.trackMode !== "off";

		if (!isActive) {
			this.captureBase(camera, controls);
			return;
		}

		if (!this.hasBase) {
			this.captureBase(camera, controls);
		} else if (settings.motion === "off" && settings.trackMode === "off") {
			// Preserve user orbit drag in shake-only mode
			this.basePos.copy(camera.position);
			this.baseTarget.copy(controls.target);
			this.baseFov = camera.fov;
		}

		this.activeLastFrame = true;
		this.nextPos.copy(this.basePos);
		this.nextTarget.copy(this.baseTarget);
		let nextFov = this.baseFov;

		// 1. Target Tracking (aim / ride + keepSize)
		if (settings.trackMode !== "off" && trackPointWorld) {
			if (!this.hasTrackAnchor) {
				this.trackAnchor.copy(trackPointWorld);
				this.keepSizeBaseDist = Math.max(0.5, this.basePos.distanceTo(trackPointWorld));
				this.hasTrackAnchor = true;
			}
			if (settings.trackMode === "aim") {
				this.nextTarget.copy(trackPointWorld);
			} else if (settings.trackMode === "ride") {
				this.offset.subVectors(trackPointWorld, this.trackAnchor);
				this.nextPos.add(this.offset);
				this.nextTarget.add(this.offset);
			}
			if (settings.keepSize) {
				const curDist = Math.max(0.4, this.nextPos.distanceTo(this.nextTarget));
				const halfRad = THREE.MathUtils.degToRad(this.baseFov * 0.5);
				const adjRad = Math.atan((Math.tan(halfRad) * this.keepSizeBaseDist) / curDist);
				nextFov = THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(adjRad * 2), 14, 78);
			}
		} else {
			this.hasTrackAnchor = false;
		}

		// 2. Camera Motion Presets or Spherical Monotone-Cubic Keyframe Path
		const spd = Math.max(0.1, Math.min(3.0, settings.motionSpeed || 0.6));
		if (settings.motion === "path" && settings.pathKeyframes.length >= 2) {
			const { ts, views } = toSphericalViews(settings.pathKeyframes);
			const normT = duration > 1e-4 ? (((timeSec * spd) % duration) + duration) % duration / duration : 0;
			const tx = sampleMonotoneCubic(ts, views.map((v) => v.target.x), normT);
			const ty = sampleMonotoneCubic(ts, views.map((v) => v.target.y), normT);
			const tz = sampleMonotoneCubic(ts, views.map((v) => v.target.z), normT);
			const lnR = sampleMonotoneCubic(ts, views.map((v) => v.lnR), normT);
			const phi = sampleMonotoneCubic(ts, views.map((v) => v.phi), normT);
			const theta = sampleMonotoneCubic(ts, views.map((v) => v.theta), normT);
			nextFov = sampleMonotoneCubic(ts, views.map((v) => v.fov), normT);

			this.nextTarget.set(tx, ty, tz);
			this.sph.set(Math.exp(lnR), Math.max(0.08, Math.min(Math.PI - 0.08, phi)), theta);
			this.nextPos.copy(this.nextTarget).add(this.offset.setFromSpherical(this.sph));
		} else if (settings.motion !== "off" && settings.motion !== "path") {
			this.offset.subVectors(this.nextPos, this.nextTarget);
			this.sph.setFromVector3(this.offset);
			const phase = timeSec * spd;

			switch (settings.motion) {
				case "orbit":
					this.sph.theta += phase * 0.85;
					break;
				case "sway":
					this.sph.theta += Math.sin(phase * 1.1) * 0.62;
					break;
				case "crane":
					this.sph.phi = THREE.MathUtils.clamp(
						this.sph.phi - Math.sin(phase * 0.9) * 0.30,
						0.22,
						Math.PI * 0.48,
					);
					this.sph.radius *= 1 + 0.08 * Math.sin(phase * 0.9);
					break;
				case "spiral":
					this.sph.theta += phase * 0.72;
					this.sph.phi = THREE.MathUtils.clamp(
						this.sph.phi - Math.sin(phase * 0.65) * 0.24,
						0.24,
						Math.PI * 0.48,
					);
					break;
				case "breathe":
					this.sph.radius *= 1 - 0.18 * Math.sin(phase * 1.35);
					break;
			}
			this.nextPos.copy(this.nextTarget).add(this.offset.setFromSpherical(this.sph));
		}

		// 3. Procedural & Beat-Reactive Camera Shake
		if (settings.shake !== "off") {
			const amp = Math.max(0, Math.min(1, (settings.shakeIntensity ?? 45) / 100));
			this.fwd.subVectors(this.nextTarget, this.nextPos).normalize();
			this.right.crossVectors(this.fwd, THREE.Object3D.DEFAULT_UP).normalize();
			this.up.crossVectors(this.right, this.fwd).normalize();

			if (settings.shake === "handheld") {
				const sx =
					(Math.sin(timeSec * 1.9) * 0.55 + Math.sin(timeSec * 4.3 + 1.1) * 0.25) *
					0.045 *
					amp;
				const sy =
					(Math.cos(timeSec * 2.3 + 0.4) * 0.5 + Math.sin(timeSec * 5.1) * 0.22) *
					0.038 *
					amp;
				this.nextPos.addScaledVector(this.right, sx).addScaledVector(this.up, sy);
				this.nextTarget.addScaledVector(this.right, sx * 0.35).addScaledVector(this.up, sy * 0.35);
			} else if (settings.shake === "beatKick") {
				const kick = beatPulse * amp;
				nextFov -= kick * 3.8;
				this.nextPos.addScaledVector(this.up, -kick * 0.055);
				this.nextTarget.addScaledVector(this.up, -kick * 0.02);
			} else if (settings.shake === "quake") {
				const qx =
					(Math.sin(timeSec * 27.3) * 0.6 + Math.cos(timeSec * 41.7) * 0.4) * 0.08 * amp;
				const qy =
					(Math.cos(timeSec * 31.1) * 0.6 + Math.sin(timeSec * 47.9) * 0.4) * 0.08 * amp;
				this.nextPos.addScaledVector(this.right, qx).addScaledVector(this.up, qy);
				this.nextTarget.addScaledVector(this.right, qx * 0.7).addScaledVector(this.up, qy * 0.7);
			}
		}

		camera.position.copy(this.nextPos);
		controls.target.copy(this.nextTarget);
		camera.lookAt(this.nextTarget);
		if (Math.abs(camera.fov - nextFov) > 0.01) {
			camera.fov = nextFov;
			camera.updateProjectionMatrix();
		}
	}
}
