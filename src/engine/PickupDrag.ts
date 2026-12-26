import * as THREE from "three";
import { useStudioStore } from "../store/useStudioStore";

export interface PickupDragOptions {
	canvas: HTMLCanvasElement;
	camera: THREE.PerspectiveCamera;
	getActiveSlotObject: (slotId: number) => THREE.Object3D | undefined;
	setOrbitEnabled: (enabled: boolean) => void;
}

interface SlotPickupState {
	across: number;
	height: number;
	vy: number;
	rightAxis: THREE.Vector3;
	dropping: boolean;
	worldOffset: THREE.Vector3;
}

interface ActiveDrag {
	pointerId: number;
	slotId: number;
	hitPoint: THREE.Vector3;
	startAcross: number;
	startHeight: number;
	plane: THREE.Plane;
	rightAxis: THREE.Vector3;
}

const MIN_ACROSS = -1.5;
const MAX_ACROSS = 1.5;
const MAX_HEIGHT = 1.2;
const GRAVITY = 15.0;

/**
 * Interactive 3D raycast drag-and-drop lifting of the active chibi on a
 * camera-facing vertical plane (`across ∈ [-1.5, 1.5]`, `height ∈ [0, 1.2]`),
 * dropping smoothly back to `height = 0` on release while suspending OrbitControls.
 */
export class PickupDragController {
	private readonly canvas: HTMLCanvasElement;
	private readonly camera: THREE.PerspectiveCamera;
	private readonly getActiveSlotObject: (slotId: number) => THREE.Object3D | undefined;
	private readonly setOrbitEnabled: (enabled: boolean) => void;

	private readonly abort = new AbortController();
	private readonly raycaster = new THREE.Raycaster();
	private readonly ndc = new THREE.Vector2();
	private readonly hitTmp = new THREE.Vector3();
	private readonly camDir = new THREE.Vector3();
	private readonly worldUp = new THREE.Vector3(0, 1, 0);

	private drag: ActiveDrag | null = null;
	private readonly states = new Map<number, SlotPickupState>();

	constructor(options: PickupDragOptions) {
		this.canvas = options.canvas;
		this.camera = options.camera;
		this.getActiveSlotObject = options.getActiveSlotObject;
		this.setOrbitEnabled = options.setOrbitEnabled;

		this.bindEvents();
	}

	get isDragging(): boolean {
		return this.drag !== null;
	}

	private ensureState(slotId: number): SlotPickupState {
		let state = this.states.get(slotId);
		if (!state) {
			state = {
				across: 0,
				height: 0,
				vy: 0,
				rightAxis: new THREE.Vector3(1, 0, 0),
				dropping: false,
				worldOffset: new THREE.Vector3(),
			};
			this.states.set(slotId, state);
		}
		return state;
	}

	private projectPointer(e: PointerEvent): boolean {
		const rect = this.canvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return false;
		this.ndc.set(
			((e.clientX - rect.left) / rect.width) * 2 - 1,
			1 - ((e.clientY - rect.top) / rect.height) * 2,
		);
		this.raycaster.setFromCamera(this.ndc, this.camera);
		return true;
	}

	private publishRuntime(slotId: number, state: SlotPickupState): void {
		const roundedAcross = Math.round(state.across * 1000) / 1000;
		const roundedHeight = Math.round(state.height * 1000) / 1000;
		useStudioStore.getState().updateSlotRuntime(slotId, {
			pickupOffset: [roundedAcross, roundedHeight],
		});
	}

	private syncWorldOffset(state: SlotPickupState): void {
		state.worldOffset
			.copy(state.rightAxis)
			.multiplyScalar(state.across);
		state.worldOffset.y = state.height;
	}

	private bindEvents(): void {
		const opts: AddEventListenerOptions = { signal: this.abort.signal, capture: true };

		this.canvas.addEventListener(
			"pointerdown",
			(e: PointerEvent) => {
				if (this.drag) {
					e.stopImmediatePropagation();
					return;
				}
				if (!e.isPrimary || e.button !== 0) return;

				const store = useStudioStore.getState();
				if (!store.ui.pickupMode || store.ui.gizmo !== "off") return;

				const slotId = store.activeId;
				if (store.runtime[slotId]?.status !== "ready") return;

				const root = this.getActiveSlotObject(slotId);
				if (!root || !root.visible) return;
				if (!this.projectPointer(e)) return;

				const meshes: THREE.Mesh[] = [];
				root.traverseVisible((obj) => {
					if (
						obj instanceof THREE.Mesh &&
						!obj.userData?.isOutline &&
						!obj.userData?.isWireframeOverlay
					) {
						meshes.push(obj);
					}
				});

				const hits = this.raycaster.intersectObjects(meshes, false);
				if (hits.length === 0) return;

				e.preventDefault();
				e.stopImmediatePropagation();

				this.canvas.setPointerCapture(e.pointerId);
				this.setOrbitEnabled(false);
				this.canvas.style.cursor = "grabbing";

				// Camera-facing vertical plane through hit point
				this.camera.getWorldDirection(this.camDir);
				const planeNormal = this.camDir.clone();
				if (Math.abs(planeNormal.y) < 0.98) {
					planeNormal.y = 0;
					planeNormal.normalize();
				}
				const rightAxis = new THREE.Vector3()
					.crossVectors(planeNormal, this.worldUp)
					.normalize();
				if (rightAxis.lengthSq() < 1e-6) rightAxis.set(1, 0, 0);

				const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(
					planeNormal,
					hits[0].point,
				);

				const state = this.ensureState(slotId);
				// Re-project existing horizontal offset onto current camera right axis
				const existingAcross = state.worldOffset.dot(rightAxis);
				state.rightAxis.copy(rightAxis);
				state.across = Math.max(MIN_ACROSS, Math.min(MAX_ACROSS, existingAcross));
				state.dropping = false;
				state.vy = 0;

				this.drag = {
					pointerId: e.pointerId,
					slotId,
					hitPoint: hits[0].point.clone(),
					startAcross: state.across,
					startHeight: state.height,
					plane,
					rightAxis,
				};
			},
			opts,
		);

		this.canvas.addEventListener(
			"pointermove",
			(e: PointerEvent) => {
				if (!this.drag || this.drag.pointerId !== e.pointerId) return;
				e.stopImmediatePropagation();

				if (!this.projectPointer(e)) return;
				if (!this.raycaster.ray.intersectPlane(this.drag.plane, this.hitTmp)) return;

				const delta = this.hitTmp.sub(this.drag.hitPoint);
				const across = Math.max(
					MIN_ACROSS,
					Math.min(MAX_ACROSS, this.drag.startAcross + delta.dot(this.drag.rightAxis)),
				);
				const height = Math.max(
					0,
					Math.min(MAX_HEIGHT, this.drag.startHeight + delta.y),
				);

				const state = this.ensureState(this.drag.slotId);
				state.across = across;
				state.height = height;
				state.vy = 0;
				state.dropping = false;
				this.syncWorldOffset(state);
				this.publishRuntime(this.drag.slotId, state);
			},
			opts,
		);

		const finishDrag = (cancel: boolean) => {
			if (!this.drag) return;
			const { pointerId, slotId } = this.drag;
			this.drag = null;
			this.canvas.style.cursor = "";
			if (this.canvas.hasPointerCapture(pointerId)) {
				this.canvas.releasePointerCapture(pointerId);
			}
			this.setOrbitEnabled(true);

			const state = this.states.get(slotId);
			if (!state) return;
			if (cancel) {
				state.across = 0;
				state.height = 0;
				state.vy = 0;
				state.dropping = false;
				this.syncWorldOffset(state);
				this.publishRuntime(slotId, state);
			} else if (state.height > 1e-4) {
				state.dropping = true;
				state.vy = 0;
			}
		};

		for (const evt of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
			this.canvas.addEventListener(
				evt,
				(e: PointerEvent) => {
					if (!this.drag || e.pointerId !== this.drag.pointerId) return;
					e.stopImmediatePropagation();
					finishDrag(evt !== "pointerup");
				},
				opts,
			);
		}

		const win = this.canvas.ownerDocument?.defaultView;
		if (win) {
			win.addEventListener("blur", () => finishDrag(true), opts);
			win.addEventListener(
				"keydown",
				(e: KeyboardEvent) => {
					if (e.key === "Escape" && this.drag) {
						finishDrag(true);
					}
				},
				opts,
			);
		}
	}

	/**
	 * Steps smooth gravity landing whenever a lifted chibi has been released.
	 */
	step(dtSec: number): void {
		const dt = Math.min(0.05, Math.max(0, dtSec));
		if (dt <= 0) return;

		const pickupEnabled = useStudioStore.getState().ui.pickupMode;

		for (const [slotId, state] of this.states) {
			if (this.drag && this.drag.slotId === slotId) continue;

			let changed = false;

			if (state.dropping || state.height > 1e-4) {
				state.vy -= GRAVITY * dt;
				state.height += state.vy * dt;
				if (state.height <= 0) {
					state.height = 0;
					if (Math.abs(state.vy) > 0.65) {
						// Tiny cushioned chibi bounce on touchdown
						state.vy = -state.vy * 0.22;
					} else {
						state.vy = 0;
						state.dropping = false;
					}
				}
				changed = true;
			}

			// When pickup mode is turned off, smoothly glide horizontal offset back to 0
			if (!pickupEnabled && Math.abs(state.across) > 1e-4) {
				const blend = 1 - Math.exp(-10 * dt);
				state.across *= 1 - blend;
				if (Math.abs(state.across) < 1e-3) state.across = 0;
				changed = true;
			}

			if (changed) {
				this.syncWorldOffset(state);
				this.publishRuntime(slotId, state);
			}
		}
	}

	getWorldOffset(slotId: number, out = new THREE.Vector3()): THREE.Vector3 {
		const state = this.states.get(slotId);
		if (!state) return out.set(0, 0, 0);
		return out.copy(state.worldOffset);
	}

	resetSlot(slotId: number): void {
		if (this.drag && this.drag.slotId === slotId) {
			this.drag = null;
			this.setOrbitEnabled(true);
			this.canvas.style.cursor = "";
		}
		const state = this.states.get(slotId);
		if (state) {
			state.across = 0;
			state.height = 0;
			state.vy = 0;
			state.dropping = false;
			state.worldOffset.set(0, 0, 0);
			this.publishRuntime(slotId, state);
		}
	}

	dispose(): void {
		if (this.drag) {
			this.drag = null;
			this.setOrbitEnabled(true);
			this.canvas.style.cursor = "";
		}
		this.abort.abort();
		this.states.clear();
	}
}
