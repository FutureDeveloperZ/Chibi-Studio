import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";

type FlyDir = "f" | "b" | "l" | "r" | "u" | "d";

const FLY_MODE_KEYS: Record<string, FlyDir> = {
	w: "f",
	arrowup: "f",
	s: "b",
	arrowdown: "b",
	a: "l",
	arrowleft: "l",
	d: "r",
	arrowright: "r",
	e: "u",
	" ": "u",
	q: "d",
	c: "d",
};

const RMB_FLY_KEYS: Record<string, FlyDir> = {
	w: "f",
	s: "b",
	a: "l",
	d: "r",
	e: "u",
	q: "d",
};

function isEditableTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		target.isContentEditable ||
		Boolean(target.closest("dialog[open], [role='slider']"))
	);
}

interface OrbitInternals {
	_sphericalDelta?: THREE.Spherical;
	_panOffset?: THREE.Vector3;
	_scale?: number;
	_pointers?: number[];
	_pointerPositions?: Record<number, THREE.Vector2>;
	_onPointerMove?: EventListener;
	_onPointerUp?: EventListener;
	state?: number;
}

/**
 * Unrestricted studio `OrbitControls` matching the free-roam feel of modern 3D
 * viewports:
 * - Full pole-to-pole vertical orbit (`0..π`, zero floor lock or horizon cap)
 * - Huge zoom envelope (`0.08m` close-up macro to `600m+` full-stage wide shots)
 * - Screen-space panning on BOTH Right-drag and Middle-drag (plus Shift+Left-drag)
 * - Crisp damping with zero-drift momentum reset on camera presets
 * - Smooth WASD / Q-E free-fly navigation (toggle Fly Cam `V`, or hold Right-Click + WASD anytime)
 * - Multi-touch stale pointer cleanup guard
 */
export class ModelOrbitControls extends OrbitControls {
	private readonly flyHeld = new Set<FlyDir>();
	private readonly flyVel = new THREE.Vector3();
	private readonly flyWant = new THREE.Vector3();
	private readonly flyFwd = new THREE.Vector3();
	private readonly flySide = new THREE.Vector3();
	private readonly flyStep = new THREE.Vector3();
	private readonly cleanupAbort = new AbortController();

	private flyFast = false;
	private rightMouseDown = false;
	private flyModeEnabled = false;

	isInteracting = false;
	onUserInput?: () => void;

	constructor(camera: THREE.Camera, domElement: HTMLElement) {
		super(camera, domElement);
		this.enableDamping = true;
		this.dampingFactor = 0.16;
		this.enablePan = true;
		this.enableZoom = true;
		this.screenSpacePanning = true;
		this.minDistance = 0.08;
		this.maxDistance = 600;
		this.minPolarAngle = 0;
		this.maxPolarAngle = Math.PI;
		this.zoomSpeed = 1.15;
		this.panSpeed = 1.15;
		this.rotateSpeed = 1.0;
		this.mouseButtons = {
			LEFT: THREE.MOUSE.ROTATE,
			MIDDLE: THREE.MOUSE.PAN,
			RIGHT: THREE.MOUSE.PAN,
		};
		this.touches = {
			ONE: THREE.TOUCH.ROTATE,
			TWO: THREE.TOUCH.DOLLY_PAN,
		};

		this.addEventListener("start", () => {
			this.isInteracting = true;
			this.onUserInput?.();
		});
		this.addEventListener("end", () => {
			this.isInteracting = false;
		});

		this.bindFreeFlyAndPointerGuards(domElement);
	}

	get isFlying(): boolean {
		return this.flyHeld.size > 0 || this.flyVel.lengthSq() > 1e-6;
	}

	get isRightMouseFlyActive(): boolean {
		return this.rightMouseDown;
	}

	setFlyMode(enabled: boolean): void {
		this.flyModeEnabled = enabled;
		if (!enabled && !this.rightMouseDown) {
			this.flyHeld.clear();
		}
	}

	stopMomentum(): void {
		const internals = this as unknown as OrbitInternals;
		internals._sphericalDelta?.set(0, 0, 0);
		internals._panOffset?.set(0, 0, 0);
		if (typeof internals._scale === "number") {
			internals._scale = 1;
		}
		this.flyHeld.clear();
		this.flyVel.set(0, 0, 0);
	}

	resetPitch(): void {
		this.object.up.set(0, 1, 0);
		this.stopMomentum();
	}

	/**
	 * Smoothly flies both camera and orbit target through the 3D scene using
	 * held WASD / Q-E / Arrow / Space-C keys, scaling speed with camera distance
	 * so macro adjustments stay gentle while huge 3D stages are effortless to roam.
	 */
	stepFly(dtSec: number): boolean {
		if (!this.enabled) {
			this.flyHeld.clear();
			this.flyVel.set(0, 0, 0);
			return false;
		}
		if (!this.flyHeld.size && this.flyVel.lengthSq() < 1e-7) {
			return false;
		}

		const dt = Math.min(Math.max(dtSec, 0), 0.1);
		this.object.getWorldDirection(this.flyFwd);
		if (this.flyFwd.lengthSq() < 1e-6) {
			this.flyFwd.set(0, 0, -1);
		} else {
			this.flyFwd.normalize();
		}

		// Right vector orthogonal to world-up (falls back cleanly when looking straight up/down)
		this.flySide.crossVectors(this.flyFwd, THREE.Object3D.DEFAULT_UP);
		if (this.flySide.lengthSq() < 1e-6) {
			this.flySide.set(1, 0, 0);
		} else {
			this.flySide.normalize();
		}

		const forward = (this.flyHeld.has("f") ? 1 : 0) - (this.flyHeld.has("b") ? 1 : 0);
		const strafe = (this.flyHeld.has("r") ? 1 : 0) - (this.flyHeld.has("l") ? 1 : 0);
		const vertical = (this.flyHeld.has("u") ? 1 : 0) - (this.flyHeld.has("d") ? 1 : 0);

		const dist = this.object.position.distanceTo(this.target);
		const baseSpeed = THREE.MathUtils.clamp(dist * 0.85, 1.35, 42);
		const speed = baseSpeed * (this.flyFast ? 2.6 : 1);

		this.flyWant.set(0, 0, 0);
		if (forward !== 0) this.flyWant.addScaledVector(this.flyFwd, forward);
		if (strafe !== 0) this.flyWant.addScaledVector(this.flySide, strafe);
		if (this.flyWant.lengthSq() > 1) this.flyWant.normalize();
		this.flyWant.multiplyScalar(speed);
		this.flyWant.y += vertical * speed * 0.82;

		const alpha = 1 - Math.exp(-12 * dt);
		this.flyVel.lerp(this.flyWant, alpha);

		if (this.flyVel.lengthSq() < 1e-7) {
			this.flyVel.set(0, 0, 0);
			return false;
		}

		this.flyStep.copy(this.flyVel).multiplyScalar(dt);
		const LIMIT = 2500;
		const nextX = THREE.MathUtils.clamp(this.target.x + this.flyStep.x, -LIMIT, LIMIT);
		const nextY = THREE.MathUtils.clamp(this.target.y + this.flyStep.y, -LIMIT, LIMIT);
		const nextZ = THREE.MathUtils.clamp(this.target.z + this.flyStep.z, -LIMIT, LIMIT);
		this.flyStep.set(nextX - this.target.x, nextY - this.target.y, nextZ - this.target.z);

		this.target.add(this.flyStep);
		this.object.position.add(this.flyStep);
		if (this.flyHeld.size > 0) {
			this.onUserInput?.();
		}
		return true;
	}

	/**
	 * Keep `maxDistance` generous when framing or flying across huge 3D stages so
	 * the camera never snaps back or hits an artificial invisible wall.
	 */
	syncDynamicBounds(): void {
		const dist = this.object.position.distanceTo(this.target);
		const targetMax = Math.min(2400, Math.max(600, dist * 1.5));
		if (targetMax > this.maxDistance) {
			this.maxDistance = targetMax;
		}
	}

	private resetStalePointers(): void {
		const internals = this as unknown as OrbitInternals;
		const dom = this.domElement;
		if (!dom || !internals._pointers?.length) return;

		for (const id of [...internals._pointers]) {
			try {
				dom.releasePointerCapture(id);
			} catch {
				// ignore if capture was already released
			}
			if (internals._pointerPositions) {
				delete internals._pointerPositions[id];
			}
		}
		internals._pointers.length = 0;
		if (internals._onPointerMove) {
			dom.removeEventListener("pointermove", internals._onPointerMove);
		}
		if (internals._onPointerUp) {
			dom.removeEventListener("pointerup", internals._onPointerUp);
		}
		if (typeof internals.state === "number" && internals.state !== -1) {
			internals.state = -1;
			this.isInteracting = false;
		}
	}

	private bindFreeFlyAndPointerGuards(dom: HTMLElement): void {
		const opts: AddEventListenerOptions = { signal: this.cleanupAbort.signal };
		const captureOpts: AddEventListenerOptions = {
			signal: this.cleanupAbort.signal,
			capture: true,
		};

		// Prevent browser middle-click autoscroll from hijacking middle-drag panning
		dom.addEventListener(
			"mousedown",
			(e: MouseEvent) => {
				if (e.button === 1) e.preventDefault();
			},
			opts,
		);

		dom.addEventListener(
			"pointerdown",
			(e: PointerEvent) => {
				if (e.button === 2) {
					this.rightMouseDown = true;
				}
				const internals = this as unknown as OrbitInternals;
				if (e.isPrimary && e.pointerType === "touch" && internals._pointers?.length) {
					this.resetStalePointers();
				}
			},
			captureOpts,
		);

		dom.addEventListener(
			"wheel",
			() => {
				this.onUserInput?.();
			},
			{ signal: this.cleanupAbort.signal, passive: true },
		);

		for (const evt of ["pointerup", "pointercancel"] as const) {
			window.addEventListener(
				evt,
				(e: PointerEvent) => {
					if (e.button === 2 || e.buttons === 0) {
						this.rightMouseDown = false;
						if (!this.flyModeEnabled) {
							this.flyHeld.clear();
						}
					}
					const internals = this as unknown as OrbitInternals;
					if (e.target !== dom && internals._pointers?.includes(e.pointerId)) {
						try {
							internals._onPointerUp?.(e);
						} catch {
							this.resetStalePointers();
						}
					}
				},
				captureOpts,
			);
		}

		// Capture-phase keydown so Fly Cam & RMB+WASD seamlessly take precedence over
		// studio W/E/R gizmo shortcuts without requiring any conflict hacks.
		window.addEventListener(
			"keydown",
			(e: KeyboardEvent) => {
				this.flyFast = e.shiftKey;
				if (!this.enabled || e.ctrlKey || e.metaKey || e.altKey) return;
				if (isEditableTarget(e.target)) return;

				const key = e.key.toLowerCase();
				const dir = this.flyModeEnabled
					? FLY_MODE_KEYS[key]
					: this.rightMouseDown
						? RMB_FLY_KEYS[key]
						: undefined;
				if (!dir) return;
				if (key === " " && e.target instanceof HTMLElement && e.target.closest("button, a")) {
					return;
				}

				e.preventDefault();
				this.flyHeld.add(dir);
			},
			captureOpts,
		);

		window.addEventListener(
			"keyup",
			(e: KeyboardEvent) => {
				this.flyFast = e.shiftKey;
				const key = e.key.toLowerCase();
				const dir = FLY_MODE_KEYS[key];
				if (dir) this.flyHeld.delete(dir);
			},
			opts,
		);

		const clearAll = () => {
			this.rightMouseDown = false;
			this.flyHeld.clear();
			this.flyFast = false;
			this.resetStalePointers();
		};
		window.addEventListener("blur", clearAll, opts);
		document.addEventListener("visibilitychange", clearAll, opts);
	}

	override dispose(): void {
		this.cleanupAbort.abort();
		this.flyHeld.clear();
		super.dispose();
	}
}
