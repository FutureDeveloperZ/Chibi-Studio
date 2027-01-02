import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { pickDefaultIdleClip } from "../services/nkasCatalog";
import {
	fetchSdpPack,
	instantiateSdpPack,
	loadLocalGlbInstance,
} from "../services/sdpLoader";
import { useAudioStore } from "../store/useAudioStore";
import { useStudioStore } from "../store/useStudioStore";
import type { LoadedSdpPack, ParsedChibiInstance } from "../types/sdp";
import type {
	CameraPose,
	CameraTrackTarget,
	CameraView,
	DirectorCamera,
	CameraPreset,
	CaptureFrameCallbacks,
	ClipSummary,
	DirectorItem,
	DirectorState,
	ShadingMode,
	SiteTheme,
	Slot,
	StageSettings,
	Vec3,
} from "../types/studio";
import { computeCropRect } from "../export/exportSpec";
import { computeBeatClock, computeBeatSyncRate } from "../services/beatSync";
import { listUserDances, listUserStages } from "../services/customAssetStore";
import { BodyColliders } from "./BodyColliders";
import { isCustomDanceId } from "./BuiltInDances";
import { CameraBodies } from "./CameraBodies";
import { anglesFromQuaternion, withCameraAngles, withCameraPosition } from "./cameraPose";
import { CameraRig } from "./CameraRig";
import { findCanonicalBone, isWeaponBone } from "./canonicalBones";
import { loadDanceSource, type RetargetedDanceClip, retargetDanceToInstance } from "./DanceRetargeter";
import {
	computeDirectorDuration,
	directorEndTimes,
	evaluateCamera,
	type DirectorSlotEvaluation,
	evaluateDirectorForSlot,
	evaluateItemPose,
	evaluateLiveCamera,
	evaluatePropTransformTrack,
	evaluateSlotTransformTrack,
	evaluateStageFxTrack,
	evaluateStageTrack,
	evaluateViewCamera,
	liveCameraAt,
} from "./DirectorEngine";
import { FloorGrid } from "./FloorGrid";
import { mediaPlayback } from "./MediaPlayback";
import { ModelOrbitControls } from "./ModelOrbitControls";
import { attachOutlines, detachOutlines, updateOutlines } from "./OutlineEffect";
import { PathDrawController, sampleWalkPath } from "./PathWalker";
import { PerfMeter } from "./PerfMeter";
import { PickupDragController } from "./PickupDrag";
import { PropManager, type SlotMountHost } from "./PropManager";
import { isSceneItem, poseFromObject, SceneItems } from "./SceneItems";
import { SdpAnimator } from "./SdpAnimator";
import {
	applyShading,
	computeAnimeLightDirection,
	disposeShading,
	prepareExportMaterials,
	updateShadingUniforms,
} from "./ShadingPipeline";
import { SkeletonOverlay } from "./SkeletonOverlay";
import { MotionStudioController } from "./motionStudio/MotionStudioController";
import { SpringBoneSolver } from "./SpringBoneSolver";
import { StageFxManager } from "./StageFxManager";
import { setStageShading } from "./StageLighting";
import { StageManager } from "./StageManager";

const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;

type StudioState = ReturnType<typeof useStudioStore.getState>;
type SlotMotion = { kind: "pack"; pack: LoadedSdpPack } | { kind: "dance"; clip: RetargetedDanceClip };

/** Loaded motions a character may hold on to before the ones their track doesn't use are let go. */
const MAX_SPARE_MOTIONS = 8;
const OWN_MOTION = "__SAME__";
const HEAD_KEY = "bip001 head";
const NO_BONES: ReadonlySet<string> = new Set();

interface ManagedSlot extends SlotMountHost {
	id: number;
	slotGroup: THREE.Group;
	instance: ParsedChibiInstance | null;
	animator: SdpAnimator | null;
	spring: SpringBoneSolver | null;
	actorKey: string;
	motionKey: string;
	motionPack: LoadedSdpPack | null;
	/** Motions ready to play on this instance, and the ones on their way, by motion key. */
	motions: Map<string, SlotMotion>;
	motionLoads: Map<string, Promise<void>>;
	actorAbort: AbortController | null;
	lastShadingKey: string;
	lastClipKey: string;
}

interface SavedCaptureState {
	width: number;
	height: number;
	dpr: number;
	aspect: number;
	background: THREE.Color | THREE.Texture | null;
	clearAlpha: number;
	skeletonVisible: boolean;
	gizmoVisible: boolean;
	gridVisible: boolean;
	shadowVisible: boolean;
	wasPlaying: boolean;
	cameraPosition: THREE.Vector3;
	cameraTarget: THREE.Vector3;
}

declare global {
	interface Window {
		enikkStudio?: SceneManager;
	}
}

function round3(n: number): number {
	return Math.round(n * 1000) / 1000;
}

/** The item that's selected in the timeline, if it has a place in 3D. */
function selectedSceneItem(state: ReturnType<typeof useStudioStore.getState>) {
	const sel = state.directorSelection;
	const id = sel?.kind === "item" ? sel.id : sel?.kind === "itemKf" ? sel.itemId : null;
	const item: DirectorItem | undefined = id ? state.director.items.find((i) => i.id === id) : undefined;
	return item && isSceneItem(item) ? item : null;
}

/** The camera that's selected in the timeline. */
function selectedCamera(state: ReturnType<typeof useStudioStore.getState>): DirectorCamera | null {
	const sel = state.directorSelection;
	const id = sel?.kind === "camera" ? sel.id : sel?.kind === "camKf" ? sel.cameraId : null;
	return state.director.cameras.find((c) => c.id === id) ?? null;
}

type Picked =
	| { kind: "stageElement"; id: string }
	| { kind: "camera"; id: string }
	| { kind: "item"; id: string }
	| { kind: "prop"; id: string }
	| { kind: "slot"; id: number };

/** How near a click has to land to a lamp or camera, in pixels. */
const PICK_RADIUS = 22;

function round1(n: number): number {
	return Math.round(n * 10) / 10;
}

/**
 * Decoupled Three.js 0.185 WebGL2 scene orchestrator for Enikk Chibi Rig Studio.
 * Subscribes to Zustand state snapshots, streams NKAS `SDP1` packs directly in
 * the browser, manages up to 5 simultaneous squad slots, retargeting, physics,
 * shading/outlines, props, gizmos, camera framing, and deterministic capture.
 */
export class SceneManager {
	private readonly container: HTMLElement;
	private readonly renderer: THREE.WebGLRenderer;
	private readonly scene: THREE.Scene;
	private readonly camera: THREE.PerspectiveCamera;
	private readonly controls: ModelOrbitControls;
	private readonly transformControls: TransformControls;
	private readonly transformHelper: THREE.Object3D;
	private readonly floorGrid: FloorGrid;
	private readonly skeletonOverlay: SkeletonOverlay;
	private readonly pickupDrag: PickupDragController;
	private readonly propManager: PropManager;
	private readonly stageManager: StageManager;
	private readonly stageFx: StageFxManager;
	private readonly cameraRig: CameraRig;
	private readonly pathDraw: PathDrawController;
	private readonly motionStudio: MotionStudioController;
	private readonly sceneItems = new SceneItems();
	private readonly cameraBodies = new CameraBodies();

	private readonly keyLight: THREE.DirectionalLight;
	private readonly hemiLight: THREE.HemisphereLight;
	private readonly rimLight: THREE.DirectionalLight;
	private readonly ambientLight: THREE.AmbientLight;

	private readonly managedSlots = new Map<number, ManagedSlot>();
	private readonly resizeObserver: ResizeObserver;
	private readonly eventAbort = new AbortController();

	private rafId: number | null = null;
	private lastFrameMs = 0;
	private stageClockSec = 0;
	private captureStageTimeSec = 0;
	private captureFrameCount = 0;
	private disposed = false;

	// Reactive change-detection caches
	private lastTheme: SiteTheme | null = null;
	private lastCameraRevision = -1;
	private lastSeekRevision = -1;
	private lastDurationKey = "";
	private lastStageShading: ShadingMode | null = null;
	private lastStageSig = "";
	private lastBgSig = "";
	private lastStage3dId: string | null = null;
	private lastStage3dSettingsSig = "";
	private lastElementSettings?: StageSettings["stage3d"];
	private stageFocus?: {
		elapsed: number;
		from: THREE.Vector3;
		to: THREE.Vector3;
		fromTarget: THREE.Vector3;
		toTarget: THREE.Vector3;
	};
	private lastDirectorCamTime = -1;
	private lastDirector: DirectorState | null = null;
	private lastCameraView: CameraView | null = null;
	/** The user has turned away from the camera that was driving the view. */
	private directorCamUserOverride = false;
	/** The user is moving the camera they look through; it's kept once the view comes to rest. */
	private aimPending = false;
	private readonly pickRay = new THREE.Raycaster();
	private readonly lastAimPosition = new THREE.Vector3();
	private readonly lastAimTarget = new THREE.Vector3();
	/** Lens and tilt of the camera being looked through, on top of what OrbitControls handles. */
	private viewFov: number | null = null;
	private viewRoll = 0;
	private captureAsSeen = false;
	private captureTransparent = false;
	private galleryTexUrl: string | null = null;
	private galleryTexture: THREE.Texture | null = null;
	private readonly tmpLookAtVec = new THREE.Vector3();
	private readonly tmpTrackVec = new THREE.Vector3();
	private readonly tmpTargetVec = new THREE.Vector3();

	private gizmoDragging = false;
	private gizmoTargetKind: Picked["kind"] | null = null;
	private gizmoTargetId: number | string | null = null;
	private pointerDownPos: { x: number; y: number } | null = null;

	// Capture state
	private capturing = false;
	private savedCapture: SavedCaptureState | null = null;
	private readonly tmpVec = new THREE.Vector3();
	private readonly tmpBox = new THREE.Box3();
	private readonly tmpSize = new THREE.Vector3();
	private readonly tmpCenter = new THREE.Vector3();
	private readonly tmpLightDir = new THREE.Vector3();
	private readonly tmpMutedSet = new Set<string>();

	private readonly perf: PerfMeter | null; // only with ?perf in the URL

	constructor(container: HTMLElement) {
		this.container = container;

		// 1. WebGL2 Renderer
		this.renderer = new THREE.WebGLRenderer({
			antialias: true,
			alpha: true,
			preserveDrawingBuffer: true,
			powerPreference: "high-performance",
		});
		this.renderer.outputColorSpace = THREE.SRGBColorSpace;
		this.renderer.toneMapping = THREE.NoToneMapping;
		this.renderer.shadowMap.enabled = true;
		this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
		this.renderer.setClearColor(0x000000, 0);
		this.perf = PerfMeter.create(this.renderer);

		const canvas = this.renderer.domElement;
		canvas.style.display = "block";
		canvas.style.width = "100%";
		canvas.style.height = "100%";
		canvas.style.touchAction = "none";
		this.container.appendChild(canvas);

		// 2. Scene & Camera (+Z front looking at chibi origin)
		this.scene = new THREE.Scene();
		const initW = Math.max(1, container.clientWidth);
		const initH = Math.max(1, container.clientHeight);
		this.camera = new THREE.PerspectiveCamera(38, initW / initH, 0.03, 1200);
		this.camera.position.set(1.55, 1.38, 4.15);

		// 3. 3-Point NIKKE Studio Lighting
		this.hemiLight = new THREE.HemisphereLight(0xf6f9ff, 0x2a2f3b, 0.85);
		this.ambientLight = new THREE.AmbientLight(0xffffff, 0.35);

		this.keyLight = new THREE.DirectionalLight(0xfff9f0, 1.55);
		this.keyLight.position.set(3.2, 5.4, 3.6);
		this.keyLight.castShadow = true;
		this.keyLight.shadow.mapSize.set(2048, 2048);
		this.keyLight.shadow.camera.near = 0.5;
		this.keyLight.shadow.camera.far = 22;
		this.keyLight.shadow.camera.left = -4.5;
		this.keyLight.shadow.camera.right = 4.5;
		this.keyLight.shadow.camera.top = 4.5;
		this.keyLight.shadow.camera.bottom = -4.5;
		this.keyLight.shadow.bias = -0.0004;
		this.keyLight.shadow.normalBias = 0.015;

		this.rimLight = new THREE.DirectionalLight(0x88d4ff, 0.65);
		this.rimLight.position.set(-2.6, 2.8, -3.4);

		this.scene.add(this.hemiLight, this.ambientLight, this.keyLight, this.rimLight);

		// 4. Floor Grid & Shadow Catcher
		this.floorGrid = new FloorGrid(12);
		this.scene.add(this.floorGrid.group);

		// 5. Orbit & Free-Fly Controls
		this.controls = new ModelOrbitControls(this.camera, canvas);
		this.controls.target.set(0, 0.96, 0);
		this.controls.onUserInput = () => {
			this.stageFocus = undefined;
			this.directorCamUserOverride = true;
			this.aimPending = true;
			const st = useStudioStore.getState();
			if (st.stage.cameraRig.motion === "path") {
				st.updateCameraRig({ motion: "off" });
			}
		};
		this.controls.update();

		// 6. TransformControls Gizmo
		this.transformControls = new TransformControls(this.camera, canvas);
		this.transformControls.setSize(0.75);
		this.transformHelper = this.transformControls.getHelper();
		this.transformHelper.visible = false;
		this.scene.add(this.transformHelper);

		this.transformControls.addEventListener("dragging-changed", (event) => {
			const dragging = Boolean((event as { value?: unknown }).value);
			this.gizmoDragging = dragging;
			this.controls.enabled = !dragging && !this.pickupDrag.isDragging;
		});

		this.transformControls.addEventListener("objectChange", () => {
			this.commitGizmoToStore();
		});

		// 7. Skeleton Overlay, Pickup Drag, PropManager, 3D Stages, FX, CameraRig, PathWalker
		this.skeletonOverlay = new SkeletonOverlay();
		this.scene.add(this.skeletonOverlay.group);

		this.stageManager = new StageManager();
		this.scene.add(this.stageManager.group);

		this.stageFx = new StageFxManager();
		this.scene.add(this.stageFx.group);

		this.scene.add(this.sceneItems.group);
		this.scene.add(this.cameraBodies.group);

		this.cameraRig = new CameraRig();

		this.pickupDrag = new PickupDragController({
			canvas,
			camera: this.camera,
			getActiveSlotObject: (slotId) => this.managedSlots.get(slotId)?.slotGroup,
			setOrbitEnabled: (enabled) => {
				this.controls.enabled = enabled && !this.gizmoDragging;
			},
		});

		this.pathDraw = new PathDrawController({
			canvas,
			camera: this.camera,
			getGroundAt: (x, z, maxY) => this.stageManager.groundAt(x, z, maxY),
			getActiveSlot: () => {
				const st = useStudioStore.getState();
				return st.slots.find((s) => s.id === st.activeId);
			},
			isDrawModeActive: () => useStudioStore.getState().ui.walkDrawMode,
			setOrbitEnabled: (enabled) => {
				this.controls.enabled = enabled && !this.gizmoDragging && !this.pickupDrag.isDragging;
			},
			onCommitWaypoints: (slotId, waypoints, enable) => {
				useStudioStore.getState().updateSlotWalkPath(slotId, {
					waypoints,
					...(enable !== undefined ? { enabled: enable } : {}),
				});
			},
		});
		this.scene.add(this.pathDraw.group);

		this.propManager = new PropManager(this.scene);

		this.motionStudio = new MotionStudioController({
			canvas,
			camera: this.camera,
			scene: this.scene,
			setOrbitEnabled: (enabled) => {
				this.controls.enabled = enabled && !this.gizmoDragging && !this.pickupDrag.isDragging;
			},
		});

		// Hydrate locally persisted user dances & 3D stages from IndexedDB
		void Promise.all([listUserDances(), listUserStages()]).then(([dances, stages]) => {
			if (this.disposed) return;
			if (dances.length > 0) useStudioStore.getState().setUserDances(dances);
			if (stages.length > 0) useStudioStore.getState().setUserStages(stages);
		});

		// 8. Canvas click -> Bone picking when Skeleton Overlay is visible
		this.bindCanvasPicking(canvas);

		// 9. Resize Observer
		this.resize();
		this.resizeObserver = new ResizeObserver(() => {
			if (!this.capturing) this.resize();
		});
		this.resizeObserver.observe(this.container);

		// 10. Register Capture & Camera Bridge on Zustand Store
		const bridge: CaptureFrameCallbacks = {
			beginCapture: (w, h, transparent, solidColor, asSeen) =>
				this.beginCapture(w, h, transparent, solidColor, asSeen),
			sampleAndRender: (timeSec, dtSec) => this.sampleAndRender(timeSec, dtSec),
			endCapture: () => this.endCapture(),
			getViewportCanvas: () => this.renderer.domElement,
			fitCrop: () => this.applyCameraPreset("fitCrop"),
			applyCameraPreset: (preset) => this.applyCameraPreset(preset),
			focusStageElement: (id) => this.focusStageElement(id),
			focusStageScene: (id) => this.focusStageScene(id),
			getCameraSnapshot: () => this.snapshotPose(),
			getTrackPoint: (target) => this.trackPoint(target),
			fitCast: (from) => this.fitCast(from),
			restoreCamera: (pose) => this.restoreCamera(pose),
			reloadAssets: () => this.reloadAssets(),
			exportStage3DGlb: () => this.exportStage3DGlb(),
			exportStageElementGlb: (id) => this.exportStageElementGlb(id),
			exportSceneGlb: (opts) => this.exportSceneGlb(opts),
		};
		useStudioStore.getState().setSceneBridge(bridge);

		window.enikkStudio = this;

		// 11. Kick off animation loop
		this.lastFrameMs = performance.now();
		this.loop(this.lastFrameMs);
	}

	private bindCanvasPicking(canvas: HTMLCanvasElement): void {
		const opts: AddEventListenerOptions = { signal: this.eventAbort.signal };
		canvas.addEventListener(
			"pointerdown",
			(e: PointerEvent) => {
				if (e.button === 0) {
					const onGizmo =
						Boolean(this.transformControls.object && this.transformControls.axis) ||
						this.motionStudio.isPointerOnGizmo;
					this.pointerDownPos = onGizmo ? null : { x: e.clientX, y: e.clientY };
				}
			},
			opts,
		);
		canvas.addEventListener(
			"pointerup",
			(e: PointerEvent) => {
				if (!this.pointerDownPos || e.button !== 0) return;
				const dist = Math.hypot(
					e.clientX - this.pointerDownPos.x,
					e.clientY - this.pointerDownPos.y,
				);
				this.pointerDownPos = null;
				if (dist > 6 || this.gizmoDragging || this.pickupDrag.isDragging) return;

				const state = useStudioStore.getState();
				if (state.ui.walkDrawMode || state.ui.pickupMode) return;
				const rect = canvas.getBoundingClientRect();
				if (rect.width <= 0 || rect.height <= 0) return;
				const managed = this.managedSlots.get(state.activeId);
				const ndcX = ((e.clientX - rect.left) / rect.width) * 2 - 1;
				const ndcY = 1 - ((e.clientY - rect.top) / rect.height) * 2;
				if (this.motionStudio.open && managed?.instance) {
					const skeleton = state.ui.skeleton ? this.skeletonOverlay : null;
					if (this.motionStudio.handleClick(ndcX, ndcY, managed.instance, skeleton)) return;
				}
				if (state.tetherCameraId || !state.ui.skeleton) {
					this.clickScene(this.pick(e, rect));
					return;
				}
				if (!managed?.instance) return;
				const picked = this.skeletonOverlay.pickBone(
					ndcX,
					ndcY,
					this.camera,
					managed.instance,
				);
				if (picked) {
					state.updateSlotRig(state.activeId, { selectedBone: picked });
				}
			},
			opts,
		);

		canvas.addEventListener(
			"pointermove",
			(e: PointerEvent) => {
				if (e.buttons !== 0) return;
				const { tetherCameraId, ui } = useStudioStore.getState();
				if (ui.walkDrawMode || ui.pickupMode) return;
				const over = this.pickHandle(e, canvas.getBoundingClientRect());
				canvas.style.cursor = tetherCameraId ? "crosshair" : over ? "pointer" : "";
			},
			opts,
		);

		// Double-click character or empty viewport to smoothly frame without losing viewing angle
		const dblRay = new THREE.Raycaster();
		const dblNdc = new THREE.Vector2();
		canvas.addEventListener(
			"dblclick",
			(e: MouseEvent) => {
				const state = useStudioStore.getState();
				if (
					state.ui.walkDrawMode ||
					state.ui.pickupMode ||
					state.ui.skeleton ||
					this.gizmoDragging
				) {
					return;
				}
				const rect = canvas.getBoundingClientRect();
				if (rect.width <= 0 || rect.height <= 0) return;
				if (state.stage.background === "stage3d" && state.stage.stage3d.selectedElementId) {
					this.focusStageElement(state.stage.stage3d.selectedElementId);
					return;
				}
				dblNdc.set(
					((e.clientX - rect.left) / rect.width) * 2 - 1,
					1 - ((e.clientY - rect.top) / rect.height) * 2,
				);
				dblRay.setFromCamera(dblNdc, this.camera);

				let bestSlotId: number | null = null;
				let bestDist = Infinity;
				for (const [slotId, managed] of this.managedSlots) {
					if (!managed.instance) continue;
					const hits = dblRay.intersectObject(managed.slotGroup, true);
					if (hits.length > 0 && hits[0].distance < bestDist) {
						bestDist = hits[0].distance;
						bestSlotId = slotId;
					}
				}
				if (bestSlotId !== null && bestSlotId !== state.activeId) {
					state.setActiveId(bestSlotId);
				}
				this.applyCameraPreset("frame");
				this.cameraRig.captureBase(this.camera, this.controls);
			},
			opts,
		);
	}

	/** The lamp or camera under the pointer. They're small, so close counts. */
	private pickHandle(e: MouseEvent, rect: DOMRect): Picked | null {
		const { director } = useStudioStore.getState();
		let best: Picked | null = null;
		let nearest = PICK_RADIUS;
		const consider = (picked: Picked, obj: THREE.Object3D | null) => {
			if (!obj) return;
			this.tmpVec.setFromMatrixPosition(obj.matrixWorld).project(this.camera);
			if (this.tmpVec.z > 1) return; // behind the view
			const x = rect.left + ((this.tmpVec.x + 1) / 2) * rect.width;
			const y = rect.top + ((1 - this.tmpVec.y) / 2) * rect.height;
			const away = Math.hypot(e.clientX - x, e.clientY - y);
			if (away < nearest) {
				nearest = away;
				best = picked;
			}
		};
		if (!this.showsHandles()) return null;
		for (const item of director.items) {
			if (item.kind === "light") consider({ kind: "item", id: item.id }, this.sceneItems.getObject(item.id));
		}
		for (const cam of director.cameras) {
			consider({ kind: "camera", id: cam.id }, this.cameraBodies.getObject(cam.id));
		}
		return best;
	}

	/** Whatever is under the pointer: a lamp or camera first, then the nearest solid thing. */
	private pick(e: MouseEvent, rect: DOMRect): Picked | null {
		const handle = this.pickHandle(e, rect);
		if (handle) return handle;
		const state = useStudioStore.getState();
		this.pickRay.setFromCamera(
			new THREE.Vector2(
				((e.clientX - rect.left) / rect.width) * 2 - 1,
				1 - ((e.clientY - rect.top) / rect.height) * 2,
			),
			this.camera,
		);
		let best: Picked | null = null;
		let nearest = Infinity;
		const consider = (picked: Picked, obj: THREE.Object3D | null | undefined) => {
			if (!obj?.visible) return;
			const hit = this.pickRay.intersectObject(obj, true)[0];
			if (hit && hit.distance < nearest) {
				nearest = hit.distance;
				best = picked;
			}
		};
		for (const item of state.director.items) {
			if (item.kind === "screen") consider({ kind: "item", id: item.id }, this.sceneItems.getObject(item.id));
		}
		// Props can hang off a character, so they get first claim on a tie.
		for (const prop of state.props) {
			consider({ kind: "prop", id: prop.id }, this.propManager.getPropObject(prop.id));
		}
		for (const [id, managed] of this.managedSlots) {
			if (managed.instance) consider({ kind: "slot", id }, managed.slotGroup);
		}
		if (state.stage.background === "stage3d" && !state.tetherCameraId) {
			const elementsById = new Map(
				(state.stage.stage3d.discoveredElements ?? []).map((el) => [el.id, el]),
			);
			const activeSelectedId = state.stage.stage3d.selectedElementId;
			for (const hit of this.pickRay.intersectObject(this.stageManager.group, true)) {
				if (hit.distance >= nearest) break;
				const id = this.stageManager.findElementIdForObject(hit.object);
				if (!id) continue;
				// Raycaster also intersects invisible descendants.
				let node: THREE.Object3D | null = hit.object;
				while (node?.visible) node = node.parent;
				if (node) continue;
				// Only pick animated/skinned actors or reasonably sized props on direct canvas clicks
				// so clicking a giant floor/wall doesn't hijack character framing or gizmos.
				const info = elementsById.get(id);
				if (info && !info.animated && !info.skinned && id !== activeSelectedId) {
					const bounds = this.stageManager.getElementWorldBounds(id);
					if (bounds) {
						const radius = bounds.getBoundingSphere(new THREE.Sphere()).radius;
						if (radius > 10) continue;
					}
				}
				return { kind: "stageElement", id };
			}
		}
		return best;
	}

	private clickScene(picked: Picked | null): void {
		const state = useStudioStore.getState();
		if (state.tetherCameraId) {
			this.tetherTo(state.tetherCameraId, picked);
			return;
		}
		switch (picked?.kind) {
			case "camera":
			case "item":
				state.setDirectorSelection(picked);
				if (state.ui.gizmo === "off") state.setGizmo("move");
				return;
			case "stageElement":
				state.selectStageElement(picked.id);
				return;
			case "prop":
				state.setSelectedProp(picked.id);
				return;
			case "slot":
				state.setActiveId(picked.id);
				return;
			case undefined:
				if (state.stage.stage3d.selectedElementId) state.selectStageElement(null);
				if (selectedSceneItem(state) || selectedCamera(state)) state.setDirectorSelection(null);
				return;
			default: {
				const _exhaustive: never = picked;
				return _exhaustive;
			}
		}
	}

	private tetherTo(cameraId: string, picked: Picked | null): void {
		const state = useStudioStore.getState();
		if (!picked || picked.kind === "stageElement") return; // a miss: keep waiting for a click that lands
		if (picked.kind === "camera") {
			state.notify("error", "A camera can't track another camera. Pick a character, prop or light.");
			return;
		}
		const track: CameraTrackTarget =
			picked.kind === "slot"
				? { kind: "slot", slotId: picked.id, part: "body" }
				: picked.kind === "prop"
					? { kind: "prop", propId: picked.id }
					: { kind: "item", itemId: picked.id };
		const cam = state.director.cameras.find((c) => c.id === cameraId);
		state.updateDirectorCamera(cameraId, {
			track,
			rideFrom: cam?.rideFrom ? this.trackPoint(track) : null,
		});
		state.setTetherCamera(null);
		state.setDirectorSelection({ kind: "camera", id: cameraId });
	}

	/** Lamps and cameras are there to edit with, so a finished video playing doesn't show them. */
	private showsHandles(): boolean {
		const { cameraView, timeline } = useStudioStore.getState();
		return !this.capturing && (cameraView.kind !== "live" || !timeline.playing);
	}

	private resize(): void {
		if (this.disposed) return;
		const width = Math.max(1, Math.floor(this.container.clientWidth));
		const height = Math.max(1, Math.floor(this.container.clientHeight));
		const dpr = Math.min(window.devicePixelRatio || 1, 2);

		this.renderer.setPixelRatio(dpr);
		this.renderer.setSize(width, height, false);
		this.camera.aspect = width / height;
		this.camera.updateProjectionMatrix();
		this.updateGalleryBackgroundFit(width, height);

		const vp = useStudioStore.getState().viewport;
		if (vp.width !== width || vp.height !== height || vp.dpr !== dpr) {
			useStudioStore.getState().setViewport({ width, height, dpr });
		}
	}

	private updateGalleryBackgroundFit(viewW: number, viewH: number): void {
		if (!this.galleryTexture) return;
		const img = this.galleryTexture.image as { width?: number; height?: number } | undefined;
		if (!img?.width || !img?.height || viewW <= 0 || viewH <= 0) return;

		const imgAspect = img.width / img.height;
		const viewAspect = viewW / viewH;

		if (imgAspect > viewAspect) {
			const repeatX = viewAspect / imgAspect;
			this.galleryTexture.repeat.set(repeatX, 1);
			this.galleryTexture.offset.set((1 - repeatX) / 2, 0);
		} else {
			const repeatY = imgAspect / viewAspect;
			this.galleryTexture.repeat.set(1, repeatY);
			this.galleryTexture.offset.set(0, (1 - repeatY) / 2);
		}
		this.galleryTexture.needsUpdate = true;
	}

	private loop = (nowMs: number): void => {
		if (this.disposed) return;
		this.rafId = requestAnimationFrame(this.loop);
		if (this.capturing) {
			this.lastFrameMs = nowMs;
			return;
		}
		this.perf?.frameStart();

		const rawDt = Math.max(0, Math.min(0.05, (nowMs - this.lastFrameMs) / 1000));
		this.lastFrameMs = nowMs;

		const state = useStudioStore.getState();

		// 1. Sync environment, theme, lights, background
		this.syncEnvironment(state.stage, state.theme);

		// 2. Sync slots (loading/disposing NKAS SDP packs & cross-retarget packs)
		this.syncSlots(state);

		// 3. Sync donor weapon/acc swaps & mounted props
		this.propManager.syncAllSlotDonors(
			state.slots,
			this.managedSlots,
			state.stage,
			state.manifestVersion,
			state.variantMap,
		);
		this.propManager.syncMountedProps(
			state.props,
			this.managedSlots,
			state.localModels,
			state.manifestVersion,
			state.variantMap,
		);

		// 4. Sync active slot duration into timeline
		this.syncTimelineDuration(state);

		// 5. Advance playback clock
		const tl = useStudioStore.getState().timeline;
		let timeSec = tl.time;
		let wrappedOrSeeked = false;

		if (tl.seekRevision !== this.lastSeekRevision) {
			this.lastSeekRevision = tl.seekRevision;
			wrappedOrSeeked = true;
		} else if (tl.playing && tl.duration > 0) {
			const minT = Math.max(0, Math.min(tl.trimStart, tl.duration));
			const maxT = Math.max(minT + 1 / 60, Math.min(tl.trimEnd, tl.duration));
			let nextT = timeSec + rawDt * tl.speed;
			if (nextT >= maxT) {
				if (tl.loop) {
					const span = Math.max(maxT - minT, 1 / 60);
					nextT = minT + ((nextT - minT) % span);
				} else {
					nextT = maxT;
					useStudioStore.getState().updateTimeline({ playing: false, time: nextT });
				}
			} else if (nextT < minT) {
				nextT = minT;
			}
			timeSec = nextT;
			useStudioStore.setState((s) => ({
				timeline: { ...s.timeline, time: nextT },
			}));
		}

		// 6. Step pickup landing physics & evaluate all rigs
		this.pickupDrag.step(rawDt);
		this.motionStudio.advance(rawDt);
		this.perf?.charsStart();
		this.evaluateAllSlots(timeSec, rawDt, wrappedOrSeeked, false);
		this.perf?.charsEnd();

		// 7. Sync gizmo & skeleton overlay
		const latest = useStudioStore.getState();
		this.syncGizmo(latest);
		this.syncSkeletonOverlay(latest);
		this.motionStudio.syncOverlays(this.managedSlots.get(latest.activeId)?.instance ?? null);

		// 8. Camera preset changes & CameraRig motion / tracking / shake + Free-Fly
		const latestAfter = useStudioStore.getState();
		if (latestAfter.camera.revision !== this.lastCameraRevision) {
			this.lastCameraRevision = latestAfter.camera.revision;
			this.applyCameraPreset(latestAfter.camera.preset);
			this.cameraRig.captureBase(this.camera, this.controls);
			this.directorCamUserOverride = true;
			this.aimPending = true;
		}

		const trackPt = this.getTrackedWorldPoint(latestAfter);
		this.controls.setFlyMode(latestAfter.ui.flyMode);
		this.cameraRig.beginFrame(
			this.camera,
			this.controls,
			this.rigWithLens(latestAfter.stage.cameraRig),
			trackPt,
		);
		this.stepStageFocus(rawDt);
		this.controls.stepFly(rawDt);
		this.controls.syncDynamicBounds();
		this.controls.update();

		const beatBpm =
			latestAfter.beatSync.sourceBpm ?? latestAfter.beatSync.manualBpm ?? 128;
		const beatClock = computeBeatClock(
			timeSec,
			beatBpm,
			latestAfter.beatSync.offsetSec,
		);

		this.driveDirectorCamera(latestAfter, timeSec, wrappedOrSeeked);

		this.cameraRig.apply(
			timeSec,
			latestAfter.timeline.duration,
			beatClock.pulse,
			this.rigWithLens(latestAfter.stage.cameraRig),
			this.camera,
			this.controls,
			trackPt,
			false,
		);
		if (this.viewRoll !== 0) this.camera.rotateZ(-this.viewRoll * DEG2RAD);
		this.shakeView(latestAfter, timeSec, beatClock.pulse);

		// Keep far plane dynamically wide enough as the user zooms out or flies across large stages
		const camDist = this.camera.position.distanceTo(this.controls.target);
		const minFar = latestAfter.stage.background === "stage3d" ? 5000 : 1200;
		const neededFar = Math.min(
			16000,
			Math.max(minFar, camDist * 3 + 500, this.camera.position.length() * 2 + 500),
		);
		if (Math.abs(this.camera.far - neededFar) > 25) {
			this.camera.far = neededFar;
			this.camera.updateProjectionMatrix();
		}

		// Director Stage keyframe overrides (light angle / exposure / fog density)
		this.applyDirectorStageOverrides(latestAfter, timeSec);

		const effectiveFx = evaluateStageFxTrack(
			latestAfter.director.fxKeyframes,
			latestAfter.stage.fx,
			timeSec,
		);
		// In normal preview mode, `timeline.time` wraps every ~1-2s with the character's
		// idle clip; advance a continuous stage clock while playback is running so longer
		// stage choreography plays through without resetting on character idle loops.
		if (
			!latestAfter.director.drawerOpen &&
			latestAfter.timeline.playing &&
			latestAfter.stage.stage3d.animPlaying !== false
		) {
			this.stageClockSec += rawDt * Math.max(0, latestAfter.timeline.speed || 1);
		}
		const stageTimeSec = this.resolveStageTime(latestAfter, timeSec, 0, false);
		this.stageManager.update(stageTimeSec, beatClock.pulse, this.camera);
		this.stageFx.update(
			timeSec,
			beatClock.pulse,
			effectiveFx,
			this.camera,
			false,
		);

		const audio = useAudioStore.getState();
		mediaPlayback.follow(latestAfter.director.items, timeSec, {
			playing: latestAfter.timeline.playing,
			speed: latestAfter.timeline.speed,
			gain: audio.muted ? 0 : audio.master,
		});
		this.sceneItems.update(latestAfter.director, timeSec, {
			beatPulse: beatClock.pulse,
			selectedId: selectedSceneItem(latestAfter)?.id ?? null,
			editing: this.showsHandles(),
			eye: this.camera.position,
		});
		const { cameraView } = latestAfter;
		this.cameraBodies.update(
			latestAfter.director.cameras,
			(cam) => evaluateCamera(cam, timeSec, this.followTrack),
			{
				eye: this.camera.position,
				hiddenId: cameraView.kind === "camera" ? cameraView.id : null,
				selectedId: latestAfter.tetherCameraId ?? selectedCamera(latestAfter)?.id ?? null,
				visible: this.showsHandles(),
			},
		);

		const activeSlot = latestAfter.slots.find((s) => s.id === latestAfter.activeId);
		this.pathDraw.syncOverlay(activeSlot, latestAfter.ui.walkDrawMode, false);

		// 9. Render
		this.perf?.drawStart();
		this.renderer.render(this.scene, this.camera);
		this.perf?.frameEnd();
	};

	private rigWithLens(rig: StageSettings["cameraRig"]): StageSettings["cameraRig"] {
		return this.viewFov === null ? rig : { ...rig, fov: this.viewFov };
	}

	private placeCamera(pose: CameraPose): void {
		// Left over from the user's last drag, it would push this camera off its mark.
		this.controls.stopMomentum();
		this.camera.position.set(...pose.position);
		this.controls.target.set(...pose.target);
		this.camera.lookAt(this.controls.target);
		this.cameraRig.captureBase(this.camera, this.controls);
	}

	/**
	 * Moves the viewport with the camera it's looking through. The live cameras glide while playing or
	 * scrubbing and give way to free framing while paused; moving the view while looking through one
	 * particular camera aims that camera.
	 */
	private driveDirectorCamera(
		state: ReturnType<typeof useStudioStore.getState>,
		timeSec: number,
		seeked: boolean,
	): void {
		const { director, cameraView: view } = state;
		const { playing } = state.timeline;
		const viewChanged = view !== this.lastCameraView;
		// Switching away before the view has settled still keeps the angle it got to.
		if (viewChanged && this.aimPending) this.saveAim(state, this.lastCameraView, timeSec);
		const changed = viewChanged || director !== this.lastDirector;
		const moved = seeked || Math.abs(timeSec - this.lastDirectorCamTime) > 1e-4;
		this.lastCameraView = view;
		this.lastDirector = director;
		this.lastDirectorCamTime = timeSec;

		const busy = this.controls.isInteracting || this.controls.isFlying;
		if (viewChanged || view.kind !== "camera") this.aimPending = false;
		if (this.aimPending) {
			const resting =
				!busy &&
				this.camera.position.distanceToSquared(this.lastAimPosition) < 1e-6 &&
				this.controls.target.distanceToSquared(this.lastAimTarget) < 1e-6;
			this.lastAimPosition.copy(this.camera.position);
			this.lastAimTarget.copy(this.controls.target);
			if (resting) {
				this.aimPending = false;
				this.saveAim(state, view, timeSec);
			}
			return;
		}

		if (viewChanged || playing || moved) this.directorCamUserOverride = false;
		const pose = evaluateViewCamera(director, view, timeSec, this.followTrack);
		// What a camera tracks can move while nothing about the camera itself does.
		const tracking = this.viewedCamera(state, timeSec)?.track != null;
		this.viewFov = pose?.fov ?? null;
		this.viewRoll = pose && !this.directorCamUserOverride && !busy ? (pose.roll ?? 0) : 0;
		if (pose && (playing || moved || changed || tracking) && !this.directorCamUserOverride && !busy) {
			this.placeCamera(pose);
		}
	}

	/** Gives the camera that `view` looks through the angle the user just framed. */
	private saveAim(
		state: ReturnType<typeof useStudioStore.getState>,
		view: CameraView | null,
		timeSec: number,
	): void {
		const cam =
			view?.kind === "camera" ? state.director.cameras.find((c) => c.id === view.id && !c.vmd) : undefined;
		if (!cam) return;
		const pose = this.withoutRide(cam, this.snapshotPose());
		if (state.director.autoKeyframe) {
			state.upsertDirectorCameraKeyframe(cam.id, {
				...pose,
				t: timeSec,
				label: `Shot ${cam.keyframes.length + 1}`,
				ease: "smooth",
			});
		} else if (cam.keyframes.length === 0) {
			state.updateDirectorCamera(cam.id, { pose });
		} else {
			// A keyframed camera keeps its move. The new angle stays up until the playhead moves on.
			this.directorCamUserOverride = true;
		}
	}

	/** The camera the viewport is showing the picture of, if any. */
	private viewedCamera(
		{ director, cameraView }: ReturnType<typeof useStudioStore.getState>,
		timeSec: number,
	): DirectorCamera | null {
		if (cameraView.kind === "free") return null;
		if (cameraView.kind === "camera") return director.cameras.find((c) => c.id === cameraView.id) ?? null;
		return director.cameraTrackEnabled ? liveCameraAt(director, timeSec) : null;
	}

	/** Aims a camera at what it tracks, and carries it along if it rides with it. */
	private readonly followTrack = (cam: DirectorCamera, pose: CameraPose): CameraPose => {
		const at = cam.track && this.trackPoint(cam.track);
		if (!at) return pose;
		const ride = this.rideOffset(cam);
		const [x, y, z] = pose.position;
		return { ...pose, position: [x + ride[0], y + ride[1], z + ride[2]], target: at };
	};

	/** How far a riding camera has been carried from where it was put. */
	private rideOffset(cam: DirectorCamera): Vec3 {
		const at = cam.track && cam.rideFrom ? this.trackPoint(cam.track) : null;
		if (!at || !cam.rideFrom) return [0, 0, 0];
		return [at[0] - cam.rideFrom[0], at[1] - cam.rideFrom[1], at[2] - cam.rideFrom[2]];
	}

	/** Takes the ride back out, for keeping: it gets added again every frame. */
	private withoutRide(cam: DirectorCamera, pose: CameraPose): CameraPose {
		const [dx, dy, dz] = this.rideOffset(cam);
		const back = ([x, y, z]: Vec3): Vec3 => [round3(x - dx), round3(y - dy), round3(z - dz)];
		return { ...pose, position: back(pose.position), target: back(pose.target) };
	}

	private trackPoint(target: CameraTrackTarget): Vec3 | null {
		const at = this.tmpTargetVec;
		switch (target.kind) {
			case "slot": {
				const managed = this.managedSlots.get(target.slotId);
				if (!managed?.instance) return null;
				managed.slotGroup.updateWorldMatrix(true, false);
				at.setFromMatrixPosition(managed.slotGroup.matrixWorld);
				const { x, y, z } = at;
				const height = managed.slotGroup.scale.y;
				const { hipsNode } = managed.instance;
				if (target.part === "head") {
					const head = findCanonicalBone(managed.instance, HEAD_KEY);
					if (!head) return [x, y + 1.5 * height, z];
					head.updateWorldMatrix(true, false);
					at.setFromMatrixPosition(head.matrixWorld);
					return [at.x, at.y, at.z];
				}
				// Follows dances around the floor, but not every bounce up and down.
				if (hipsNode) {
					hipsNode.updateWorldMatrix(true, false);
					at.setFromMatrixPosition(hipsNode.matrixWorld);
				}
				return [at.x, y + 0.96 * height, at.z];
			}
			case "prop": {
				const obj = this.propManager.getPropObject(target.propId);
				if (!obj) return null;
				obj.updateWorldMatrix(true, false);
				at.setFromMatrixPosition(obj.matrixWorld);
				return [at.x, at.y, at.z];
			}
			case "item": {
				const { director, timeline } = useStudioStore.getState();
				const item = director.items.find((i) => i.id === target.itemId);
				if (!item || !isSceneItem(item)) return null;
				if (item.kind === "light") {
					const { x, y, z } = evaluateItemPose(item, timeline.time);
					return [x, y, z];
				}
				const obj = this.sceneItems.getObject(item.id);
				if (!obj) return null;
				obj.updateWorldMatrix(true, false);
				at.set(0, 0.5, 0).applyMatrix4(obj.matrixWorld); // it stands on its bottom edge
				return [at.x, at.y, at.z];
			}
			default: {
				const _exhaustive: never = target;
				return _exhaustive;
			}
		}
	}

	private fitCast(from: CameraPose): CameraPose {
		const { viewport, exportSettings } = useStudioStore.getState();
		// Head and feet, with room for hair and a hat. Some rigs have stray bones metres above them.
		const box = new THREE.Box3();
		for (const [slotId, { slotGroup, instance }] of this.managedSlots) {
			const head = instance && this.trackPoint({ kind: "slot", slotId, part: "head" });
			if (!head) continue;
			const size = Math.abs(slotGroup.scale.y);
			box.expandByPoint(new THREE.Vector3(head[0] - 0.55 * size, head[1] + 0.6 * size, head[2] - 0.45 * size));
			box.expandByPoint(new THREE.Vector3(head[0] + 0.55 * size, slotGroup.position.y, head[2] + 0.45 * size));
		}
		if (box.isEmpty()) box.copy(this.computeSubjectsBounds(true));
		const middle = box.getCenter(new THREE.Vector3());
		const back = new THREE.Vector3(...from.position).sub(new THREE.Vector3(...from.target));
		if (back.lengthSq() < 1e-6) back.set(0, 0, 1);
		back.normalize();
		const right = new THREE.Vector3().crossVectors(THREE.Object3D.DEFAULT_UP, back);
		if (right.lengthSq() < 1e-6) right.set(1, 0, 0);
		right.normalize();
		const up = new THREE.Vector3().crossVectors(back, right);

		const crop = computeCropRect(viewport.width, viewport.height, exportSettings);
		const tanV = Math.tan((from.fov * DEG2RAD) / 2) * Math.max(0.2, crop.height / Math.max(1, viewport.height));
		const tanH = (tanV * crop.width) / Math.max(1, crop.height);
		let distance = 0.5;
		for (let i = 0; i < 8; i++) {
			const corner = new THREE.Vector3(
				i & 1 ? box.max.x : box.min.x,
				i & 2 ? box.max.y : box.min.y,
				i & 4 ? box.max.z : box.min.z,
			).sub(middle);
			const reach = Math.max(Math.abs(corner.dot(up)) / tanV, Math.abs(corner.dot(right)) / tanH);
			distance = Math.max(distance, corner.dot(back) + reach);
		}
		const place = middle.clone().addScaledVector(back, distance * 1.06);
		return {
			...from,
			position: [round3(place.x), round3(place.y), round3(place.z)],
			target: [round3(middle.x), round3(middle.y), round3(middle.z)],
		};
	}

	/** Only turns the picture, and from the time alone, so exports shake the same and nothing drifts. */
	private shakeView(state: ReturnType<typeof useStudioStore.getState>, t: number, beatPulse: number): void {
		if (!this.capturing && this.directorCamUserOverride) return;
		const cam =
			this.capturing && !this.captureAsSeen
				? state.director.cameraTrackEnabled
					? liveCameraAt(state.director, t)
					: null
				: this.viewedCamera(state, t);
		if (!cam || (cam.shake <= 0 && cam.beatShake <= 0)) return;
		const sway = cam.shake * 2.2 * DEG2RAD;
		const kick = cam.beatShake * beatPulse * 1.8 * DEG2RAD;
		const side = Math.sin(t * 7.3) >= 0 ? 1 : -1;
		this.camera.rotateX(sway * (0.6 * Math.sin(t * 2.3 + 0.4) + 0.4 * Math.sin(t * 5.1)) + kick);
		this.camera.rotateY(sway * (0.65 * Math.sin(t * 1.9) + 0.35 * Math.sin(t * 4.3 + 1.1)));
		this.camera.rotateZ(sway * 0.5 * Math.sin(t * 1.3 + 2) + kick * 0.6 * side);
	}

	/** The view as a camera would keep it: OrbitControls' aim plus the lens and tilt in use. */
	private snapshotPose(): CameraPose {
		const round = (v: THREE.Vector3): Vec3 => [round3(v.x), round3(v.y), round3(v.z)];
		return {
			position: round(this.camera.position),
			target: round(this.controls.target),
			fov: Math.round(this.viewFov ?? this.camera.fov),
			roll: this.viewRoll,
		};
	}

	private restoreCamera(pose: CameraPose): void {
		// Counts as a framing the user chose, so slot 1 arriving doesn't reframe the shot.
		const { camera } = useStudioStore.getState();
		this.lastCameraRevision = camera.revision + 1;
		useStudioStore.setState({ camera: { ...camera, revision: this.lastCameraRevision } });
		this.controls.resetPitch();
		this.camera.position.set(...pose.position);
		this.controls.target.set(...pose.target);
		this.controls.update();
		this.cameraRig.captureBase(this.camera, this.controls);
	}

	/** A new scene can reuse ids whose files failed before or have since arrived, so nothing carries over. */
	private reloadAssets(): void {
		for (const managed of this.managedSlots.values()) managed.actorKey = "";
		this.propManager.syncMountedProps([], this.managedSlots, {}, "", {});
		this.lastStage3dId = ""; // matches no stage, nor the lack of one
		this.lastDurationKey = "";
		this.aimPending = false; // the angle belonged to a camera of the old scene
	}

	private syncEnvironment(stage: StageSettings, theme: SiteTheme): void {
		if (theme !== this.lastTheme) {
			this.lastTheme = theme;
			this.floorGrid.setTheme(theme);
			this.hemiLight.intensity = theme === "light" ? 1.05 : 0.85;
		}

		this.floorGrid.setGridVisible(stage.floorGrid && stage.background !== "stage3d");
		this.floorGrid.setShadowVisible(stage.shadow && stage.shading !== "wireframe");

		// Key light follows animeAngle so Soft Lit & shadows rotate harmoniously with Anime Cel
		computeAnimeLightDirection(stage.animeAngle, this.tmpLightDir);
		this.keyLight.position.copy(this.tmpLightDir).multiplyScalar(6.5);
		this.keyLight.position.y = Math.max(2.2, this.keyLight.position.y);
		this.keyLight.castShadow = stage.shadow && stage.shading !== "wireframe";
		setStageShading(stage, this.tmpLightDir);
		this.stageManager.applyShadingMode(stage.shading);

		// Background & 3D Stage sync
		const desiredStage3dId =
			stage.background === "stage3d" ? stage.stage3d.activeId : null;
		if (desiredStage3dId !== this.lastStage3dId) {
			this.stageFocus = undefined;
			this.stageClockSec = 0;
			this.lastStage3dId = desiredStage3dId;
			this.lastStage3dSettingsSig = "";
			void this.stageManager.loadStage(
				desiredStage3dId,
				stage.stage3d,
				this.scene,
				(patch) => {
					// An edit may have arrived while an asynchronous stage load was pending.
					if (patch.status === "ready") this.lastElementSettings = undefined;
					useStudioStore.getState().updateStage3D(patch);
				},
			);
		}

		const stage3dSig = `${desiredStage3dId ?? ""}|${stage.stage3d.scale}|${stage.stage3d.floorOffset}|${stage.stage3d.rotationY}|${stage.stage3d.exposure}|${stage.stage3d.fogEnabled}|${stage.stage3d.fogColor}|${stage.stage3d.fogDensity}|${stage.stage3d.activeSpawnId ?? ""}`;
		if (stage3dSig !== this.lastStage3dSettingsSig) {
			this.lastStage3dSettingsSig = stage3dSig;
			this.stageManager.applySettings(stage.stage3d, this.scene);
		}

		this.syncStageElements(stage.stage3d);

		const bgSig = `${stage.background}|${stage.solidColor}|${stage.galleryUrl ?? ""}|${stage.stage3d.fogColor}`;
		if (bgSig !== this.lastBgSig) {
			this.lastBgSig = bgSig;
			if (stage.background === "solid") {
				this.scene.background = new THREE.Color(stage.solidColor || "#101112");
				this.renderer.setClearColor(stage.solidColor || "#101112", 1);
			} else if (stage.background === "chroma") {
				this.scene.background = new THREE.Color(0x00ff00);
				this.renderer.setClearColor(0x00ff00, 1);
			} else if (stage.background === "gallery" && stage.galleryUrl) {
				this.scene.background = this.galleryTexUrl === stage.galleryUrl ? this.galleryTexture : null;
				this.renderer.setClearColor(0x000000, this.scene.background ? 1 : 0);
				this.loadGalleryTexture(stage.galleryUrl);
			} else if (stage.background === "stage3d") {
				this.scene.background = new THREE.Color(stage.stage3d.fogColor || "#0e121c");
				this.renderer.setClearColor(stage.stage3d.fogColor || "#0e121c", 1);
			} else {
				// "studio" (CSS radial gradient behind alpha WebGL canvas) or "transparent"
				this.scene.background = null;
				this.renderer.setClearColor(0x000000, 0);
			}
		}

		// Stage shading / outline sync across all loaded rigs & props
		const stageSig = `${stage.shading}|${stage.animeAngle}|${stage.animeShade}|${stage.animeShine}|${stage.animeRim}|${stage.animeExposure}|${stage.outline}|${stage.outlineWidth}|${stage.outlineColor}|${stage.shadow}`;
		if (stageSig !== this.lastStageSig) {
			const modeChanged = this.lastStageShading !== stage.shading;
			this.lastStageShading = stage.shading;
			this.lastStageSig = stageSig;

			const showOutline = stage.outline && stage.shading !== "wireframe";
			for (const managed of this.managedSlots.values()) {
				if (!managed.instance) continue;
				if (modeChanged || managed.lastShadingKey !== stage.shading) {
					applyShading(managed.instance, stage);
					managed.lastShadingKey = stage.shading;
				} else {
					updateShadingUniforms(managed.instance, stage);
				}
				updateOutlines(
					managed.instance,
					showOutline,
					stage.outlineWidth,
					stage.outlineColor,
				);
			}
			this.propManager.applyStageToAll(stage, modeChanged);
		}
	}

	private loadGalleryTexture(url: string): void {
		if (this.galleryTexUrl === url && this.galleryTexture) {
			this.scene.background = this.galleryTexture;
			this.renderer.setClearColor(0x000000, 1);
			this.updateGalleryBackgroundFit(
				this.container.clientWidth,
				this.container.clientHeight,
			);
			return;
		}
		this.galleryTexUrl = url;
		const img = new Image();
		img.crossOrigin = "anonymous";
		img.decoding = "async";
		img.fetchPriority = "high";
		img.onload = () => {
			if (this.disposed || this.galleryTexUrl !== url) return;
			const tex = new THREE.Texture(img);
			tex.colorSpace = THREE.SRGBColorSpace;
			tex.minFilter = THREE.LinearFilter;
			tex.magFilter = THREE.LinearFilter;
			tex.generateMipmaps = false;
			tex.needsUpdate = true;
			if (this.galleryTexture) this.galleryTexture.dispose();
			this.galleryTexture = tex;
			if (useStudioStore.getState().stage.background === "gallery") {
				this.scene.background = tex;
				this.renderer.setClearColor(0x000000, 1);
				this.updateGalleryBackgroundFit(
					this.container.clientWidth,
					this.container.clientHeight,
				);
			}
		};
		img.onerror = (err) => {
			console.warn("[SceneManager] Failed loading NKAS gallery backdrop:", url, err);
		};
		img.src = url;
	}

	private syncSlots(state: ReturnType<typeof useStudioStore.getState>): void {
		const activeIds = new Set(state.slots.map((s) => s.id));

		// Remove deleted slots
		for (const [id, managed] of this.managedSlots) {
			if (!activeIds.has(id)) {
				this.disposeManagedSlot(managed);
				this.managedSlots.delete(id);
			}
		}

		const catalogReady = state.catalogStatus === "ready";

		for (const slot of state.slots) {
			let managed = this.managedSlots.get(slot.id);
			if (!managed) {
				const slotGroup = new THREE.Group();
				slotGroup.name = `EnikkSlot_${slot.id}`;
				this.scene.add(slotGroup);
				managed = {
					id: slot.id,
					slotGroup,
					instance: null,
					animator: null,
					spring: null,
					actorKey: "",
					motionKey: "",
					motionPack: null,
					motions: new Map(),
					motionLoads: new Map(),
					actorAbort: null,
					lastShadingKey: "",
					lastClipKey: "",
				};
				this.managedSlots.set(slot.id, managed);
			}

			// Actor load check
			const desiredActorKey = slot.actor.startsWith("local:")
				? slot.actor
				: catalogReady && state.variantMap[slot.actor]
					? `${slot.actor}@${state.manifestVersion}`
					: "";

			if (desiredActorKey && managed.actorKey !== desiredActorKey) {
				managed.actorKey = desiredActorKey;
				this.loadActorForSlot(managed, slot.actor, state);
			}

			this.applyMotion(managed, slot, state, this.motionAt(slot, state, state.timeline.time).motionId);
			this.preloadCues(managed, slot, state);
		}
	}

	/** What a character plays at a moment: their clip there, the idle between clips, or else their own motion. */
	private motionAt(
		slot: Slot,
		state: StudioState,
		timeSec: number,
	): { motionId: string; evaluation: DirectorSlotEvaluation; inGap: boolean } {
		const evaluation = evaluateDirectorForSlot(slot.id, state.director, timeSec);
		const cue = evaluation.activeCue;
		const inGap = !cue && state.director.danceCues.some((c) => c.slotId === slot.id);
		return { motionId: cue ? cue.motionId : inGap ? slot.actor : slot.motion, evaluation, inGap };
	}

	/** Empty while the motion can't be loaded yet. */
	private motionKeyFor(managed: ManagedSlot, slot: Slot, state: StudioState, motionId: string): string {
		if (isCustomDanceId(motionId)) {
			return `DANCE:${motionId}@${managed.actorKey}@${slot.rig.danceRigTarget ?? "body"}`;
		}
		if (motionId === slot.actor || motionId.startsWith("local:")) return OWN_MOTION;
		return state.catalogStatus === "ready" && state.variantMap[motionId]
			? `${motionId}@${state.manifestVersion}`
			: "";
	}

	/** Switches a character to a motion: at once if it's loaded, else as soon as it is. */
	private applyMotion(managed: ManagedSlot, slot: Slot, state: StudioState, motionId: string): void {
		const key = this.motionKeyFor(managed, slot, state, motionId);
		if (!key || managed.motionKey === key) return;
		managed.motionKey = key;
		if (key === OWN_MOTION) {
			const pack = managed.instance?.pack ?? null;
			managed.motionPack = pack;
			managed.animator?.setCustomDance(null);
			managed.animator?.setMotionPack(pack);
			if (motionId === slot.motion) this.publishSlotRuntimeMeta(managed);
			return;
		}
		if (!isCustomDanceId(motionId)) managed.animator?.setCustomDance(null);
		const ready = managed.motions.get(key);
		if (ready) this.useMotion(managed, ready, motionId);
		else void this.loadMotion(managed, slot, state, motionId, key);
	}

	private useMotion(managed: ManagedSlot, motion: SlotMotion, motionId: string): void {
		if (motion.kind === "dance") {
			managed.animator?.setCustomDance(motion.clip);
		} else {
			managed.motionPack = motion.pack;
			managed.animator?.setMotionPack(motion.pack);
		}
		managed.lastClipKey = ""; // settles hair and skirts into the new pose
		// The clip lists show the character's own motion, not whichever clip is passing by.
		const slot = useStudioStore.getState().slots.find((s) => s.id === managed.id);
		if (slot?.motion !== motionId) return;
		if (motion.kind === "pack") {
			const clips = Object.keys(motion.pack.hdr.clips);
			if (clips.length > 0 && !clips.includes(slot.clip)) {
				const clip = pickDefaultIdleClip(motionId, clips);
				useStudioStore.setState((s) => ({
					slots: s.slots.map((x) => (x.id === managed.id ? { ...x, clip } : x)),
				}));
			}
		}
		this.publishSlotRuntimeMeta(managed);
	}

	private loadMotion(
		managed: ManagedSlot,
		slot: Slot,
		state: StudioState,
		motionId: string,
		key: string,
	): Promise<void> {
		const loading = managed.motionLoads.get(key);
		if (loading) return loading;
		const load = async (): Promise<SlotMotion | null> => {
			if (isCustomDanceId(motionId)) {
				const source = await loadDanceSource(motionId);
				if (!source || !managed.instance) return null;
				const clip = retargetDanceToInstance(source, managed.instance, slot.rig.danceRigTarget ?? "body");
				return { kind: "dance", clip };
			}
			const variant = state.variantMap[motionId];
			if (!variant) return null;
			return { kind: "pack", pack: await fetchSdpPack(motionId, variant.pack, state.manifestVersion) };
		};
		const pending = load()
			.then((motion) => {
				// Dropped from the list means the character was swapped or removed meanwhile.
				if (this.disposed || managed.motionLoads.get(key) !== pending || !motion) return;
				managed.motions.set(key, motion);
				if (managed.motionKey === key) this.useMotion(managed, motion, motionId);
			})
			.catch((err: unknown) => {
				console.warn(`[SceneManager] Failed loading motion ${motionId}:`, err);
			});
		managed.motionLoads.set(key, pending);
		return pending;
	}

	/** Gets every motion on a character's track ready, so clips change without a hitch and in exports too. */
	private preloadCues(managed: ManagedSlot, slot: Slot, state: StudioState): void {
		if (!managed.instance) return;
		const needed = new Set([managed.motionKey]);
		for (const cue of state.director.danceCues) {
			if (cue.slotId !== slot.id) continue;
			const key = this.motionKeyFor(managed, slot, state, cue.motionId);
			if (!key || key === OWN_MOTION || needed.has(key)) continue;
			needed.add(key);
			void this.loadMotion(managed, slot, state, cue.motionId, key);
		}
		if (managed.motions.size <= Math.max(MAX_SPARE_MOTIONS, needed.size)) return;
		for (const key of managed.motions.keys()) {
			if (needed.has(key)) continue;
			managed.motions.delete(key);
			managed.motionLoads.delete(key);
		}
	}

	private loadActorForSlot(
		managed: ManagedSlot,
		actorId: string,
		stateSnapshot: ReturnType<typeof useStudioStore.getState>,
	): void {
		managed.actorAbort?.abort();
		const abort = new AbortController();
		managed.actorAbort = abort;

		const variant = stateSnapshot.variantMap[actorId];
		const localEntry = actorId.startsWith("local:")
			? stateSnapshot.localModels[actorId]
			: undefined;

		useStudioStore.getState().updateSlotRuntime(managed.id, {
			status: "loading",
			progress: 0,
			loadedBytes: 0,
			totalBytes: variant?.packBytes ?? localEntry?.size ?? 0,
			error: undefined,
		});

		void (async () => {
			try {
				let instance: ParsedChibiInstance;
				if (localEntry) {
					instance = await loadLocalGlbInstance(localEntry.file);
				} else if (variant) {
					const pack = await fetchSdpPack(
						actorId,
						variant.pack,
						stateSnapshot.manifestVersion,
						(loaded, total) => {
							if (abort.signal.aborted) return;
							const denom = total || variant.packBytes || 1;
							useStudioStore.getState().updateSlotRuntime(managed.id, {
								status: "loading",
								loadedBytes: loaded,
								totalBytes: total || variant.packBytes,
								progress: Math.min(1, loaded / denom),
							});
						},
						abort.signal,
					);
					if (abort.signal.aborted) return;
					instance = await instantiateSdpPack(pack);
				} else {
					throw new Error(`Chibi variant not found in NKAS manifest: ${actorId}`);
				}

				if (abort.signal.aborted || this.disposed) {
					instance.dispose();
					return;
				}

				// Clean up old instance on this slot
				this.clearSlotInstance(managed);

				const currentState = useStudioStore.getState();
				const currentSlot = currentState.slots.find((s) => s.id === managed.id);
				if (!currentSlot) {
					instance.dispose();
					return;
				}

				managed.instance = instance;
				managed.slotGroup.add(instance.scene);

				// Attach smooth outlines & apply current shading pipeline
				attachOutlines(instance);
				applyShading(instance, currentState.stage);
				managed.lastShadingKey = currentState.stage.shading;
				updateOutlines(
					instance,
					currentState.stage.outline && currentState.stage.shading !== "wireframe",
					currentState.stage.outlineWidth,
					currentState.stage.outlineColor,
				);

				// Determine motion pack (either own pack or previously loaded cross-retarget pack)
				const isDanceMotion = isCustomDanceId(currentSlot.motion);
				const waitingCrossMotion =
					!isDanceMotion &&
					currentSlot.motion !== actorId &&
					!currentSlot.motion.startsWith("local:") &&
					!managed.motionPack;
				const motionPack =
					currentSlot.motion === actorId || isDanceMotion
						? instance.pack
						: (managed.motionPack ?? instance.pack);
				managed.motionPack = motionPack;

				const colliders = new BodyColliders(instance);
				managed.animator = new SdpAnimator(instance, motionPack, colliders);
				managed.spring = new SpringBoneSolver(instance, currentSlot.rig.spring, colliders);

				// The new body has to be given its motion again.
				managed.motionKey = "";

				// Ensure current slot clip is valid on the active motion source
				// (avoid clobbering a deep-linked cross-motion clip before its motion pack finishes downloading)
				const availClips = managed.animator.getAvailableClips();
				if (
					!isDanceMotion &&
					!waitingCrossMotion &&
					availClips.length > 0 &&
					!availClips.includes(currentSlot.clip)
				) {
					const fallbackClip = pickDefaultIdleClip(
						motionPack?.variantId ?? actorId,
						availClips,
					);
					if (fallbackClip) {
						useStudioStore.setState((s) => ({
							slots: s.slots.map((sl) =>
								sl.id === managed.id ? { ...sl, clip: fallbackClip } : sl,
							),
						}));
					}
				}

				this.publishSlotRuntimeMeta(managed);

				// Snap immediately to current timeline time & warm up spring bones
				const latestState = useStudioStore.getState();
				const latestSlot = latestState.slots.find((s) => s.id === managed.id);
				if (latestSlot && managed.animator) {
					const isCross = latestSlot.motion !== latestSlot.actor;
					managed.animator.evaluate(
						latestState.timeline.time,
						latestSlot,
						latestState.timeline.chainSequence,
						0,
					);
					managed.spring?.setAnimatedPaths(managed.animator.getActivelyAnimatedBones());
					managed.spring?.warmup(16, isCross);
				}

				// Auto-frame camera on initial first load of slot 1
				if (this.lastCameraRevision <= 0 && managed.id === 1) {
					this.applyCameraPreset(latestState.camera.preset);
					this.lastCameraRevision = latestState.camera.revision;
				}
			} catch (err) {
				if (abort.signal.aborted || this.disposed) return;
				const message = err instanceof Error ? err.message : String(err);
				console.error(`[SceneManager] Failed loading actor ${actorId}:`, err);
				useStudioStore.getState().updateSlotRuntime(managed.id, {
					status: "error",
					error: message,
				});
			}
		})();
	}

	private publishSlotRuntimeMeta(managed: ManagedSlot): void {
		if (!managed.instance) return;
		const actorClips = managed.instance.pack
			? Object.keys(managed.instance.pack.hdr.clips)
			: managed.instance.glbAnimations.map((c) => c.name);
		const motionClips = managed.motionPack
			? Object.keys(managed.motionPack.hdr.clips)
			: actorClips;

		const localActorClips: Record<string, ClipSummary> = {};
		for (const c of managed.instance.glbAnimations) {
			localActorClips[c.name] = {
				frames: Math.max(1, Math.round(c.duration * 30)),
				duration: c.duration,
				fps: 30,
				loop: true,
			};
		}
		const clipMeta: Record<string, ClipSummary> = managed.motionPack ? {} : localActorClips;
		if (managed.motionPack) {
			for (const [name, entry] of Object.entries(managed.motionPack.hdr.clips)) {
				clipMeta[name] = {
					frames: entry.frames,
					duration: entry.duration,
					fps: entry.fps,
					loop: entry.loop,
					humanoid: entry.humanoid,
				};
			}
		}

		const sourceBones = managed.motionPack
			? [...managed.motionPack.hdr.bones]
			: [...managed.instance.bonePaths];

		useStudioStore.getState().updateSlotRuntime(managed.id, {
			status: "ready",
			progress: 1,
			error: undefined,
			actorClips,
			localActorClips,
			motionClips,
			clipMeta,
			bones: [...managed.instance.bonePaths],
			sourceBones,
			meshRoles: [...managed.instance.meshRoles],
			companionRigs: managed.animator ? [...managed.animator.getCompanionRigs()] : [],
			stowedProps: managed.animator ? [...managed.animator.getStowedProps()] : [],
			springBoneCount: managed.spring?.count ?? 0,
		});
	}

	private syncTimelineDuration(state: ReturnType<typeof useStudioStore.getState>): void {
		const activeSlot = state.slots.find((s) => s.id === state.activeId);
		const managed = activeSlot ? this.managedSlots.get(activeSlot.id) : undefined;
		if (!activeSlot || !managed?.animator) return;

		const d = state.director;
		const dirEndSig = [
			d.drawerOpen ? 1 : 0,
			d.durationSec ?? "auto",
			d.durationFixed,
			...directorEndTimes(d),
		].join(",");

		const key = `${activeSlot.id}|${activeSlot.motion}|${activeSlot.clip}|${activeSlot.clipChain.join(",")}|${state.timeline.chainSequence}|${managed.motionPack?.variantId ?? ""}|${managed.animator.getCustomDance()?.danceId ?? ""}|${activeSlot.walkPath.enabled ? 1 : 0}|${activeSlot.walkPath.waypoints.length}|${activeSlot.walkPath.speed}|${activeSlot.walkPath.loopMode}|${dirEndSig}`;
		if (key === this.lastDurationKey) return;
		this.lastDurationKey = key;

		// Clips on the track say how long it is. Whichever one is playing mustn't change that.
		const baseDuration = d.danceCues.some((c) => c.slotId === activeSlot.id)
			? 0
			: managed.animator.getTotalDuration(activeSlot, state.timeline.chainSequence);
		const duration = computeDirectorDuration(
			state.slots,
			state.activeId,
			state.director,
			baseDuration,
		);
		const prevTl = state.timeline;
		const wasFullTrim = Math.abs(prevTl.trimEnd - prevTl.duration) < 0.05 || prevTl.trimEnd <= 0;
		const nextTrimEnd = wasFullTrim ? duration : Math.min(prevTl.trimEnd, duration);
		const nextTrimStart = Math.min(prevTl.trimStart, Math.max(0, nextTrimEnd - 1 / 30));
		const nextTime = Math.min(prevTl.time, duration);

		useStudioStore.setState((s) => ({
			timeline: {
				...s.timeline,
				duration,
				trimStart: nextTrimStart,
				trimEnd: Math.max(nextTrimStart + 1 / 30, nextTrimEnd),
				time: nextTime,
			},
		}));
	}

	private getTrackedWorldPoint(
		state: ReturnType<typeof useStudioStore.getState>,
	): THREE.Vector3 | null {
		if (state.stage.cameraRig.trackMode === "off") return null;
		const managed = this.managedSlots.get(state.activeId);
		if (!managed?.instance) return null;

		const bonePref = state.stage.cameraRig.trackBone;
		if (bonePref === "head") {
			const node = findCanonicalBone(managed.instance, HEAD_KEY);
			if (node) {
				node.updateWorldMatrix(true, false);
				return this.tmpTrackVec.setFromMatrixPosition(node.matrixWorld);
			}
		} else if (bonePref === "hips" && managed.instance.hipsNode) {
			managed.instance.hipsNode.updateWorldMatrix(true, false);
			return this.tmpTrackVec.setFromMatrixPosition(managed.instance.hipsNode.matrixWorld);
		}
		managed.slotGroup.updateWorldMatrix(true, false);
		this.tmpTrackVec.setFromMatrixPosition(managed.slotGroup.matrixWorld);
		this.tmpTrackVec.y += 0.96;
		return this.tmpTrackVec;
	}

	private resolveLookAtWorld(
		slot: ReturnType<typeof useStudioStore.getState>["slots"][number],
	): THREE.Vector3 | null {
		if (slot.rig.lookAt === "off") return null;
		if (slot.rig.lookAt === "camera") {
			return this.tmpLookAtVec.copy(this.camera.position);
		}
		if (typeof slot.rig.lookAt === "number" && slot.rig.lookAt !== slot.id) {
			const targetManaged = this.managedSlots.get(slot.rig.lookAt);
			if (targetManaged?.instance) {
				const headNode = findCanonicalBone(targetManaged.instance, HEAD_KEY);
				if (headNode) {
					headNode.updateWorldMatrix(true, false);
					return this.tmpLookAtVec.setFromMatrixPosition(headNode.matrixWorld);
				}
				return this.tmpLookAtVec
					.setFromMatrixPosition(targetManaged.slotGroup.matrixWorld)
					.add(new THREE.Vector3(0, 1.32, 0));
			}
		}
		return null;
	}

	private evaluateAllSlots(
		globalTime: number,
		dtSec: number,
		warmupPhysics: boolean,
		isCapture: boolean,
	): void {
		const state = useStudioStore.getState();
		const has3DStage = state.stage.background === "stage3d" && Boolean(state.stage.stage3d.activeId);
		const { perf } = this;
		const groundFn = (x: number, z: number, maxY?: number) =>
			perf
				? perf.timeFloor(() => this.stageManager.groundAt(x, z, maxY))
				: this.stageManager.groundAt(x, z, maxY);
		const activeSongBpm = state.beatSync.sourceBpm ?? state.beatSync.manualBpm ?? 128;

		for (const slot of state.slots) {
			const managed = this.managedSlots.get(slot.id);
			if (!managed) continue;

			// Sync slot root transform (walk path OR static position + pickup offset)
			const draggingThis =
				this.gizmoDragging &&
				this.gizmoTargetKind === "slot" &&
				this.gizmoTargetId === slot.id;

			const walkSample = sampleWalkPath(slot.walkPath, globalTime, slot.position);
			const kfTransform = evaluateSlotTransformTrack(
				state.director.slotKeyframes[slot.id],
				globalTime,
			);
			const slotPos = kfTransform ? kfTransform.position : slot.position;
			const slotRot = kfTransform ? kfTransform.rotation : slot.rotation;
			const slotScale = kfTransform ? kfTransform.scale : slot.scale;

			if (!draggingThis) {
				// Combine slot spatial position with pickup offset (3D drag or AdjustInspector sliders)
				this.pickupDrag.getWorldOffset(slot.id, this.tmpVec);
				const rtOffset = state.runtime[slot.id]?.pickupOffset;
				const useSliderOffset =
					!this.pickupDrag.isDragging &&
					rtOffset &&
					(Math.abs(rtOffset[0]) > 1e-4 || Math.abs(rtOffset[1]) > 1e-4) &&
					this.tmpVec.lengthSq() < 1e-8;

				const baseX = walkSample.active ? walkSample.position[0] : slotPos[0];
				const baseZ = walkSample.active ? walkSample.position[2] : slotPos[2];
				const groundMaxY = walkSample.active ? walkSample.position[1] + 0.65 : 1.2;
				const stageFloorY = has3DStage ? groundFn(baseX, baseZ, groundMaxY) : 0;
				const baseY = walkSample.active
					? has3DStage
						? stageFloorY
						: walkSample.position[1]
					: slotPos[1] + stageFloorY;

				const px = baseX + (useSliderOffset ? rtOffset[0] : this.tmpVec.x);
				const py = baseY + (useSliderOffset ? rtOffset[1] : this.tmpVec.y);
				const pz = baseZ + (useSliderOffset ? 0 : this.tmpVec.z);

				managed.slotGroup.position.set(px, py, pz);
				const yawRad =
					walkSample.active && slot.walkPath.facePath
						? walkSample.yawRad
						: slotRot[1] * DEG2RAD;
				managed.slotGroup.rotation.set(
					slotRot[0] * DEG2RAD,
					yawRad,
					slotRot[2] * DEG2RAD,
					"XYZ",
				);
				managed.slotGroup.scale.set(
					slotScale[0] || 0.01,
					slotScale[1] || 0.01,
					slotScale[2] || 0.01,
				);
			}

			if (!managed.animator || !managed.instance) continue;

			// Restore spring overrides before fresh clip sampling
			managed.spring?.restoreBasePose();

			const { motionId, evaluation, inGap } = this.motionAt(slot, state, globalTime);
			this.applyMotion(managed, slot, state, motionId);
			const cue = evaluation.activeCue;

			// The clip to play stands in for the character's own while the timeline is in charge.
			let playing = slot;
			if (cue) {
				playing = { ...slot, clip: cue.clip, clipChain: cue.chain ?? [] };
			} else if (inGap) {
				const clips = managed.instance.pack
					? Object.keys(managed.instance.pack.hdr.clips)
					: managed.instance.glbAnimations.map((c) => c.name);
				playing = { ...slot, clip: pickDefaultIdleClip(slot.actor, clips), clipChain: [] };
			}
			const chainSequence = playing === slot && state.timeline.chainSequence;

			// Determine timeScale (walk cadence OR beat-sync tempo lock for custom dances)
			const activeDance = isCustomDanceId(motionId) ? managed.animator.getCustomDance() : null;
			const useAutoGait = walkSample.active && slot.walkPath.autoGait;
			let timeScale = 1;
			if (useAutoGait) {
				timeScale = walkSample.cadenceRate;
			} else if (activeDance && state.beatSync.enabled) {
				timeScale = computeBeatSyncRate(activeDance.bpm, activeSongBpm);
			}

			// Repeat the clip for as long as it's wanted. A walk's steps repeat by themselves.
			let slotTime = cue ? evaluation.cueLocalTime : globalTime;
			if (!useAutoGait) {
				const loopSec = Math.max(
					managed.animator.getTotalDuration(playing, chainSequence) / timeScale,
					1 / 30,
				);
				const isActive = slot.id === state.activeId;
				const loops = cue ? evaluation.cueLoop : inGap || isActive || state.director.drawerOpen || state.timeline.loop;
				// Outside Director the timeline is one loop of the active character's clip, up to its very last frame.
				const wholeTimeline = playing === slot && isActive && state.timeline.duration <= loopSec + 1e-3;
				if (!wholeTimeline) slotTime = loops ? slotTime % loopSec : Math.min(slotTime, loopSec - 1e-3);
			}

			// Motion Studio takes over the active character's pose while it's open
			const studioMode =
				!isCapture && slot.id === state.activeId ? this.motionStudio.baseMode : null;

			// Reset spring physics cleanly whenever clip/motion/facing/mirror changes
			const clipOverride = useAutoGait ? walkSample.recommendedClip : undefined;
			const clipKey = `${motionId}|${clipOverride ?? playing.clip}|${playing.clipChain.join(",")}|${slot.rig.alignFront}|${slot.rig.mirror ? 1 : 0}|${slot.rig.danceRigTarget ?? "body"}|${studioMode ?? ""}`;
			const clipChanged = managed.lastClipKey !== clipKey;
			managed.lastClipKey = clipKey;

			const isCross = motionId !== slot.actor || Boolean(activeDance) || studioMode !== null;
			const evalDt = clipChanged || warmupPhysics ? 0 : dtSec;
			const lookAtWorld = this.resolveLookAtWorld(slot);

			managed.animator.evaluate(slotTime, playing, chainSequence, evalDt, {
				clipOverride,
				timeScale,
				lookAtWorld,
				groundAt: has3DStage ? groundFn : undefined,
				footIk: slot.walkPath.footIk && (walkSample.active || has3DStage),
			});

			if (studioMode) {
				this.motionStudio.applyPose(managed.instance);
				// Nothing holds the weapon in a pose built from rest, so put it away as dances do
				if (studioMode === "rest") managed.animator.applyVisibility(slot, null, true, true);
			}

			// Secondary hair/skirt/cloth spring physics + cross-retarget anatomical clearance
			if (managed.spring) {
				managed.spring.updateSettings(slot.rig.spring);
				managed.spring.setAnimatedPaths(
					studioMode === "rest" ? NO_BONES : managed.animator.getActivelyAnimatedBones(),
				);
				this.tmpMutedSet.clear();
				for (const path in slot.rig.overrides) {
					if (slot.rig.overrides[path]?.muted) this.tmpMutedSet.add(path);
				}
				managed.spring.setExcluded(this.tmpMutedSet);

				if (clipChanged || warmupPhysics) {
					managed.spring.warmup(isCapture ? 24 : 10, isCross);
				} else {
					managed.spring.step(dtSec, isCross);
				}
			}

			managed.slotGroup.updateWorldMatrix(true, true);
		}

		// Evaluate Director keyframed transforms/visibility on mounted props
		for (const prop of state.props) {
			const draggingProp =
				this.gizmoDragging &&
				this.gizmoTargetKind === "prop" &&
				this.gizmoTargetId === prop.id;
			if (draggingProp) continue;
			const propKf = evaluatePropTransformTrack(
				state.director.propKeyframes[prop.id],
				globalTime,
			);
			if (!propKf) continue;
			const obj = this.propManager.getPropObject(prop.id);
			if (!obj) continue;
			obj.visible = propKf.visible;
			obj.position.set(propKf.position[0], propKf.position[1], propKf.position[2]);
			obj.rotation.set(
				propKf.rotation[0] * DEG2RAD,
				propKf.rotation[1] * DEG2RAD,
				propKf.rotation[2] * DEG2RAD,
				"XYZ",
			);
			obj.scale.set(
				propKf.scale[0] || 0.01,
				propKf.scale[1] || 0.01,
				propKf.scale[2] || 0.01,
			);
			obj.updateWorldMatrix(true, true);
		}
	}

	private applyDirectorStageOverrides(
		state: ReturnType<typeof useStudioStore.getState>,
		timeSec: number,
	): void {
		const ov = evaluateStageTrack(state.director.stageKeyframes, timeSec);
		if (!ov) return;

		computeAnimeLightDirection(ov.animeAngle, this.tmpLightDir);
		this.keyLight.position.copy(this.tmpLightDir).multiplyScalar(6.5);
		this.keyLight.position.y = Math.max(2.2, this.keyLight.position.y);

		if (state.stage.shading === "animeCel") {
			const stageWithAngle = { ...state.stage, animeAngle: ov.animeAngle };
			for (const managed of this.managedSlots.values()) {
				if (managed.instance) updateShadingUniforms(managed.instance, stageWithAngle);
			}
		}

		if (state.stage.background === "stage3d" && state.stage.stage3d.activeId) {
			this.stageManager.applySettings(
				{
					...state.stage.stage3d,
					exposure: ov.exposure,
					fogDensity: ov.fogDensity,
				},
				this.scene,
			);
		}
	}

	private syncStageElements(settings: StageSettings["stage3d"]): void {
		const prev = this.lastElementSettings;
		const sceneChanged = prev?.activeSceneId !== settings.activeSceneId;
		if (
			!prev ||
			sceneChanged ||
			prev.discoveredScenes !== settings.discoveredScenes ||
			prev.elements !== settings.elements ||
			prev.animPlaying !== settings.animPlaying ||
			prev.animSpeed !== settings.animSpeed
		) {
			this.stageManager.applyElementOverrides(settings);
			if (sceneChanged && prev?.activeSceneId != null) {
				this.stageClockSec = 0;
			}
			this.lastElementSettings = settings;
		}
	}

	private syncGizmo(state: ReturnType<typeof useStudioStore.getState>): void {
		const mode = state.ui.gizmo;
		if (mode === "off" || this.capturing || this.motionStudio.open) {
			if (this.transformControls.object) {
				this.transformControls.detach();
			}
			this.transformHelper.visible = false;
			this.gizmoTargetKind = null;
			this.gizmoTargetId = null;
			return;
		}

		const elementId = state.stage.background === "stage3d" ? state.stage.stage3d.selectedElementId : null;
		const item = elementId ? null : selectedSceneItem(state);
		const cam = elementId ? null : selectedCamera(state);
		// Lamps only move, and cameras don't scale.
		const movesOnly = item?.kind === "light" || (cam && mode === "scale");
		const threeMode =
			mode === "move" || movesOnly ? "translate" : mode === "rotate" ? "rotate" : "scale";
		if (this.transformControls.mode !== threeMode) {
			this.transformControls.setMode(threeMode);
		}

		let targetObj: THREE.Object3D | null = null;
		let kind: Picked["kind"] | null = null;
		let id: number | string | null = null;

		if (elementId) {
			targetObj = this.stageManager.getElementObject(elementId);
			kind = "stageElement";
			id = elementId;
		}
		if (cam) {
			targetObj = cam.vmd ? null : this.cameraBodies.getObject(cam.id);
			kind = "camera";
			id = cam.id;
		}
		if (item) {
			targetObj = this.sceneItems.getObject(item.id);
			if (targetObj) {
				kind = "item";
				id = item.id;
			}
		}
		if (!elementId && !targetObj && !cam && state.selectedProp) {
			targetObj = this.propManager.getPropObject(state.selectedProp);
			if (targetObj) {
				kind = "prop";
				id = state.selectedProp;
			}
		}
		if (!elementId && !targetObj && !cam) {
			const managed = this.managedSlots.get(state.activeId);
			if (managed) {
				targetObj = managed.slotGroup;
				kind = "slot";
				id = managed.id;
			}
		}

		this.gizmoTargetKind = kind;
		this.gizmoTargetId = id;

		if (targetObj) {
			if (this.transformControls.object !== targetObj) {
				this.transformControls.attach(targetObj);
			}
			this.transformHelper.visible = true;
		} else {
			if (this.transformControls.object) this.transformControls.detach();
			this.transformHelper.visible = false;
		}
	}

	private commitGizmoToStore(): void {
		if (!this.gizmoDragging || !this.transformControls.object || !this.gizmoTargetKind) return;
		const obj = this.transformControls.object;
		const pos: Vec3 = [
			round3(obj.position.x),
			round3(obj.position.y),
			round3(obj.position.z),
		];
		const rot: Vec3 = [
			round1(obj.rotation.x * RAD2DEG),
			round1(obj.rotation.y * RAD2DEG),
			round1(obj.rotation.z * RAD2DEG),
		];
		const clampScale = (v: number) =>
			Math.abs(v) < 0.05 ? (v < 0 ? -0.05 : 0.05) : round3(v);
		const scl: Vec3 = [
			clampScale(obj.scale.x),
			clampScale(obj.scale.y),
			clampScale(obj.scale.z),
		];

		const store = useStudioStore.getState();
		if (this.gizmoTargetKind === "stageElement" && typeof this.gizmoTargetId === "string") {
			if (store.stage.stage3d.selectedElementId !== this.gizmoTargetId ||
				this.stageManager.getElementObject(this.gizmoTargetId) !== obj) return;
			store.updateStageElement(this.gizmoTargetId, { position: pos, rotation: rot, scale: scl });
		} else if (this.gizmoTargetKind === "item") {
			const item = store.director.items.find((i) => i.id === this.gizmoTargetId);
			if (!item || !isSceneItem(item)) return;
			const t = store.timeline.time;
			const now = evaluateItemPose<Record<string, number>>(item, t);
			store.poseDirectorItem(item.id, poseFromObject(item, obj, this.transformControls.mode, now), t);
		} else if (this.gizmoTargetKind === "camera") {
			const t = store.timeline.time;
			const cam = store.director.cameras.find((c) => c.id === this.gizmoTargetId);
			const now = cam && evaluateCamera(cam, t, this.followTrack);
			if (!now) return;
			const next =
				this.transformControls.mode === "rotate"
					? withCameraAngles(now, anglesFromQuaternion(obj.quaternion))
					: withCameraPosition(now, pos);
			store.poseDirectorCamera(cam.id, this.withoutRide(cam, next), t);
		} else if (this.gizmoTargetKind === "slot" && typeof this.gizmoTargetId === "number") {
			store.setSlotTransform(this.gizmoTargetId, {
				position: pos,
				rotation: rot,
				scale: scl,
			});
		} else if (this.gizmoTargetKind === "prop" && typeof this.gizmoTargetId === "string") {
			store.updatePropTransform(this.gizmoTargetId, {
				position: pos,
				rotation: rot,
				scale: scl,
			});
		}
	}

	private syncSkeletonOverlay(state: ReturnType<typeof useStudioStore.getState>): void {
		const visible = state.ui.skeleton && !this.capturing;
		this.skeletonOverlay.setVisible(visible);
		if (!visible) return;

		const activeSlot = state.slots.find((s) => s.id === state.activeId);
		const managed = activeSlot ? this.managedSlots.get(activeSlot.id) : undefined;
		const studioBone =
			this.motionStudio.open && managed?.instance
				? this.motionStudio.selectedBonePath(managed.instance)
				: null;
		this.skeletonOverlay.update(
			managed?.instance ?? null,
			studioBone ?? activeSlot?.rig.selectedBone ?? null,
		);
	}

	private computeSubjectsBounds(allSlots: boolean): THREE.Box3 {
		const box = this.tmpBox.makeEmpty();
		const state = useStudioStore.getState();
		const ids = allSlots ? state.slots.map((s) => s.id) : [state.activeId];

		for (const id of ids) {
			const managed = this.managedSlots.get(id);
			if (!managed?.instance) continue;
			managed.slotGroup.updateWorldMatrix(true, true);

			// Compute robust bounds from core body bone positions (skip hidden weapon mounts like talk_2 Prop1 at -107m!)
			const bonePos = this.tmpVec;
			let addedBones = 0;
			const slotOrigin = managed.slotGroup.position;
			for (const path of managed.instance.bonePaths) {
				if (isWeaponBone(path)) continue;
				const node = managed.instance.boneMap[path];
				if (!node) continue;
				bonePos.setFromMatrixPosition(node.matrixWorld);
				if (bonePos.distanceToSquared(slotOrigin) > 16) continue;
				box.expandByPoint(bonePos);
				addedBones++;
			}
			if (addedBones > 0) {
				// Pad slightly for head crown, boots, and weapon silhouette
				box.min.x -= 0.42;
				box.max.x += 0.42;
				box.min.z -= 0.38;
				box.max.z += 0.38;
				box.max.y += 0.52;
				box.min.y = Math.min(box.min.y, managed.slotGroup.position.y);
			} else {
				box.expandByObject(managed.slotGroup);
			}
		}

		if (box.isEmpty()) {
			box.set(new THREE.Vector3(-0.7, 0, -0.6), new THREE.Vector3(0.7, 2.3, 0.6));
		}
		return box;
	}

	focusStageElement(elementId: string): void {
		if (this.capturing) return;
		const box = this.stageManager.getElementWorldBounds(elementId);
		if (!box) return;
		this.focusWorldBox(box);
	}

	focusStageScene(sceneId: string): void {
		if (this.capturing) return;
		const box = this.stageManager.getSceneWorldBounds(sceneId);
		if (!box) return;
		this.focusWorldBox(box);
	}

	private focusWorldBox(box: THREE.Box3): void {
		const { center, radius } = box.getBoundingSphere(new THREE.Sphere());
		const halfFov = this.camera.getEffectiveFOV() * DEG2RAD / 2;
		const angle = Math.min(halfFov, Math.atan(Math.tan(halfFov) * this.camera.aspect));
		const distance = Math.max(this.controls.minDistance, radius * 1.15 / Math.sin(angle));
		const dir = this.camera.position.clone().sub(this.controls.target);
		if (dir.lengthSq() < 1e-8) dir.set(0, 0, 1);
		this.controls.resetPitch();
		this.aimPending = false;
		const state = useStudioStore.getState();
		// Inspection must never keyframe or move a director camera.
		if (state.cameraView.kind === "camera" || (state.cameraView.kind === "live" && state.director.cameraTrackEnabled)) {
			state.setCameraView({ kind: "free" });
		}
		this.stageFocus = {
			elapsed: 0, from: this.camera.position.clone(), to: dir.setLength(distance).add(center),
			fromTarget: this.controls.target.clone(), toTarget: center,
		};
	}

	private stepStageFocus(dt: number): void {
		const focus = this.stageFocus;
		if (!focus) return;
		focus.elapsed += dt;
		const t = THREE.MathUtils.smoothstep(focus.elapsed, 0, 0.36);
		this.camera.position.lerpVectors(focus.from, focus.to, t);
		this.controls.target.lerpVectors(focus.fromTarget, focus.toTarget, t);
		if (t === 1) this.stageFocus = undefined;
	}

	applyCameraPreset(preset: CameraPreset): void {
		this.stageFocus = undefined;
		const state = useStudioStore.getState();
		this.controls.resetPitch();
		if (preset === "reset" && state.stage.cameraRig.fov !== 38) {
			state.updateCameraRig({ fov: 38 });
			this.camera.fov = 38;
			this.camera.updateProjectionMatrix();
		}

		if (preset === "face") {
			const managed = this.managedSlots.get(state.activeId);
			let focus = new THREE.Vector3(0, 1.48, 0);
			if (managed?.instance) {
				managed.slotGroup.updateWorldMatrix(true, true);
				const headNode = findCanonicalBone(managed.instance, HEAD_KEY);
				if (headNode) {
					focus.setFromMatrixPosition(headNode.matrixWorld);
					focus.y += 0.14;
				} else {
					const b = this.computeSubjectsBounds(false);
					b.getCenter(focus);
					focus.y = b.min.y + (b.max.y - b.min.y) * 0.72;
				}
			}
			this.controls.target.copy(focus);
			this.camera.position.set(focus.x + 0.16, focus.y + 0.04, focus.z + 1.95);
			this.controls.update();
			return;
		}

		const frameAll =
			preset === "squad" ||
			preset === "fitCrop" ||
			(preset !== "frame" && state.slots.length > 1);
		const box = this.computeSubjectsBounds(frameAll);
		box.getSize(this.tmpSize);
		box.getCenter(this.tmpCenter);

		const vFovRad = this.camera.fov * DEG2RAD;
		let effectiveAspect = this.camera.aspect;

		// If Fit Crop is requested, compute tight distance inside the active crop rectangle!
		let cropFractionH = 1;
		if (preset === "fitCrop") {
			const crop = computeCropRect(
				state.viewport.width,
				state.viewport.height,
				state.exportSettings,
			);
			cropFractionH = Math.max(0.2, crop.height / Math.max(1, state.viewport.height));
			effectiveAspect = crop.width / Math.max(1, crop.height);
		}

		const halfH = Math.max(0.6, this.tmpSize.y * 0.5) / cropFractionH;
		const halfW = Math.max(0.55, this.tmpSize.x * 0.5) / cropFractionH;
		const hFovRad = 2 * Math.atan(Math.tan(vFovRad / 2) * effectiveAspect);

		const distV = halfH / Math.tan(vFovRad / 2);
		const distH = halfW / Math.tan(hFovRad / 2);
		const dist = Math.max(distV, distH) * 1.18 + this.tmpSize.z * 0.35;

		const prevDir = this.tmpVec
			.subVectors(this.camera.position, this.controls.target);
		if (prevDir.lengthSq() < 1e-4) {
			prevDir.set(0.32, 0.08, 0.94);
		}
		prevDir.normalize();

		this.controls.target.copy(this.tmpCenter);

		switch (preset) {
			case "front":
				this.camera.position.set(this.tmpCenter.x, this.tmpCenter.y + 0.08, this.tmpCenter.z + dist);
				break;
			case "side":
				this.camera.position.set(this.tmpCenter.x + dist, this.tmpCenter.y + 0.1, this.tmpCenter.z);
				break;
			case "back":
				this.camera.position.set(this.tmpCenter.x, this.tmpCenter.y + 0.1, this.tmpCenter.z - dist);
				break;
			case "squad":
				this.camera.position.set(
					this.tmpCenter.x,
					this.tmpCenter.y + dist * 0.12,
					this.tmpCenter.z + dist * 1.05,
				);
				break;
			case "frame":
			case "fitCrop": {
				this.camera.position.copy(this.tmpCenter).addScaledVector(prevDir, dist);
				break;
			}
			case "threeQuarter":
			case "reset":
			default:
				this.camera.position.set(
					this.tmpCenter.x + dist * 0.36,
					this.tmpCenter.y + dist * 0.12,
					this.tmpCenter.z + dist * 0.93,
				);
				break;
		}
		this.controls.update();
	}

	// ─── Deterministic Export Capture Bridge ────────────────────────────────────

	private async beginCapture(
		width: number,
		height: number,
		transparent: boolean,
		solidColor?: string,
		asSeen = false,
	): Promise<void> {
		const state = useStudioStore.getState();
		await mediaPlayback.ready(state.director.items);
		await Promise.all([...this.managedSlots.values()].flatMap((m) => [...m.motionLoads.values()]));
		const currentSize = this.renderer.getSize(new THREE.Vector2());

		this.savedCapture = {
			width: currentSize.x,
			height: currentSize.y,
			dpr: this.renderer.getPixelRatio(),
			aspect: this.camera.aspect,
			background: this.scene.background,
			clearAlpha: this.renderer.getClearAlpha(),
			skeletonVisible: this.skeletonOverlay.group.visible,
			gizmoVisible: this.transformHelper.visible,
			gridVisible: state.stage.floorGrid,
			shadowVisible: state.stage.shadow,
			wasPlaying: state.timeline.playing,
			cameraPosition: this.camera.position.clone(),
			cameraTarget: this.controls.target.clone(),
		};
		this.captureAsSeen = asSeen;

		this.capturing = true;
		this.captureTransparent = transparent;
		this.captureStageTimeSec = this.stageClockSec;
		this.captureFrameCount = 0;

		// Hide editor overlays cleanly during export
		this.skeletonOverlay.setVisible(false);
		this.transformHelper.visible = false;
		this.cameraBodies.group.visible = false;
		this.motionStudio.hideOverlays();
		this.pathDraw.syncOverlay(undefined, false, true);

		if (transparent) {
			this.scene.background = null;
			this.renderer.setClearColor(0x000000, 0);
			this.floorGrid.setGridVisible(false);
			this.stageManager.group.visible = false;
		} else if (solidColor) {
			this.scene.background = new THREE.Color(solidColor);
			this.renderer.setClearColor(solidColor, 1);
		}

		// Render directly at target export resolution & aspect ratio
		this.renderer.setPixelRatio(1);
		this.renderer.setSize(width, height, false);
		this.camera.aspect = width / Math.max(1, height);
		this.camera.updateProjectionMatrix();
		this.updateGalleryBackgroundFit(width, height);

		// Warm up spring bones deterministically at the start time
		this.evaluateAllSlots(state.timeline.trimStart, 1 / 60, true, true);
	}

	private async sampleAndRender(timeSec: number, dtSec: number): Promise<HTMLCanvasElement> {
		const state = useStudioStore.getState();
		this.syncStageElements(state.stage.stage3d);
		this.evaluateAllSlots(timeSec, dtSec, false, true);

		const beatBpm = state.beatSync.sourceBpm ?? state.beatSync.manualBpm ?? 128;
		const beatClock = computeBeatClock(timeSec, beatBpm, state.beatSync.offsetSec);
		const trackPt = this.getTrackedWorldPoint(state);

		if (!this.captureAsSeen) {
			const pose = evaluateLiveCamera(state.director, timeSec, this.followTrack);
			this.viewFov = pose?.fov ?? null;
			this.viewRoll = pose?.roll ?? 0;
			if (pose) this.placeCamera(pose);
		}

		this.cameraRig.apply(
			timeSec,
			state.timeline.duration,
			beatClock.pulse,
			this.rigWithLens(state.stage.cameraRig),
			this.camera,
			this.controls,
			trackPt,
			true,
		);
		if (this.viewRoll !== 0) this.camera.rotateZ(-this.viewRoll * DEG2RAD);
		this.shakeView(state, timeSec, beatClock.pulse);
		this.applyDirectorStageOverrides(state, timeSec);
		const effectiveFx = evaluateStageFxTrack(
			state.director.fxKeyframes,
			state.stage.fx,
			timeSec,
		);
		const stageTimeSec = this.resolveStageTime(state, timeSec, dtSec, true);
		this.stageManager.update(stageTimeSec, beatClock.pulse, this.camera);
		this.stageFx.update(
			timeSec,
			beatClock.pulse,
			effectiveFx,
			this.camera,
			this.captureTransparent,
		);

		await mediaPlayback.stepTo(state.director.items, timeSec);
		this.sceneItems.update(state.director, timeSec, {
			beatPulse: beatClock.pulse,
			selectedId: null,
			editing: false,
			eye: this.camera.position,
		});

		this.renderer.render(this.scene, this.camera);
		return this.renderer.domElement;
	}

	private resolveStageTime(
		state: ReturnType<typeof useStudioStore.getState>,
		timelineTimeSec: number,
		dtSec: number,
		isCapture: boolean,
	): number {
		if (state.director.drawerOpen) {
			return timelineTimeSec;
		}
		if (!isCapture) {
			return this.stageClockSec;
		}
		if (this.captureFrameCount > 0 && state.stage.stage3d.animPlaying !== false) {
			this.captureStageTimeSec += Math.max(0, dtSec) * Math.max(0, state.timeline.speed || 1);
		}
		this.captureFrameCount++;
		return this.captureStageTimeSec;
	}

	private endCapture(): void {
		const saved = this.savedCapture;
		this.savedCapture = null;
		this.capturing = false;
		this.captureTransparent = false;
		this.stageManager.group.visible = true;
		if (!saved || this.disposed) return;

		this.renderer.setPixelRatio(saved.dpr);
		this.renderer.setSize(saved.width, saved.height, false);
		this.camera.aspect = saved.aspect;
		this.camera.updateProjectionMatrix();
		this.scene.background = saved.background;
		this.renderer.setClearAlpha(saved.clearAlpha);
		this.skeletonOverlay.setVisible(saved.skeletonVisible);
		this.transformHelper.visible = saved.gizmoVisible;
		this.floorGrid.setGridVisible(saved.gridVisible);
		this.floorGrid.setShadowVisible(saved.shadowVisible);
		this.updateGalleryBackgroundFit(saved.width, saved.height);
		this.lastBgSig = "";
		this.lastFrameMs = performance.now();

		// Hand the viewport back as it was, whatever the export's cameras did meanwhile.
		this.camera.position.copy(saved.cameraPosition);
		this.controls.target.copy(saved.cameraTarget);
		this.cameraRig.captureBase(this.camera, this.controls);
	}

	// ─── 3D GLB Export (Stage / Full Scene) ─────────────────────────────────────

	private async serializeObjectsToGlb(objects: THREE.Object3D[]): Promise<Blob> {
		const valid = objects.filter((o) => o.visible && o.children.length > 0);
		if (valid.length === 0) {
			throw new Error("Nothing visible to export.");
		}
		const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
		const exporter = new GLTFExporter();
		const restore = prepareExportMaterials(valid);
		try {
			const input = valid.length === 1 ? valid[0] : valid;
			const result = await exporter.parseAsync(input, {
				binary: true,
				onlyVisible: true,
			});
			if (!(result instanceof ArrayBuffer)) {
				throw new Error("Expected binary GLB output from GLTFExporter.");
			}
			return new Blob([result], { type: "model/gltf-binary" });
		} finally {
			restore();
		}
	}

	async exportStage3DGlb(): Promise<Blob> {
		if (this.stageManager.group.children.length === 0) {
			throw new Error("No 3D stage is currently loaded.");
		}
		this.scene.updateMatrixWorld(true);
		return this.serializeObjectsToGlb([this.stageManager.group]);
	}

	async exportStageElementGlb(elementId: string): Promise<{
		blob: Blob;
		fileName: string;
		name: string;
		worldPosition: Vec3;
		isHumanoid: boolean;
	}> {
		this.scene.updateMatrixWorld(true);
		const extracted = this.stageManager.extractElementForExport(elementId);
		if (!extracted) {
			throw new Error("Stage element not found.");
		}
		try {
			const blob = await this.serializeObjectsToGlb([extracted.root]);
			return {
				blob,
				fileName: extracted.fileName,
				name: extracted.name,
				worldPosition: extracted.worldPosition,
				isHumanoid: extracted.isHumanoid,
			};
		} finally {
			extracted.dispose();
		}
	}

	async exportSceneGlb(opts?: { includeStage?: boolean; includeProps?: boolean }): Promise<Blob> {
		const includeStage = opts?.includeStage ?? true;
		const includeProps = opts?.includeProps ?? true;
		this.scene.updateMatrixWorld(true);

		const targets: THREE.Object3D[] = [];
		for (const managed of this.managedSlots.values()) {
			if (managed.instance && managed.slotGroup.visible) {
				targets.push(managed.slotGroup);
			}
		}
		if (includeProps) {
			const propRoot = this.propManager.getWorldRoot();
			if (propRoot.children.length > 0) {
				targets.push(propRoot);
			}
		}
		if (includeStage && this.stageManager.group.visible && this.stageManager.group.children.length > 0) {
			targets.push(this.stageManager.group);
		}
		return this.serializeObjectsToGlb(targets);
	}

	// ─── Cleanup & Disposal ─────────────────────────────────────────────────────

	private clearSlotInstance(managed: ManagedSlot): void {
		// Dances are fitted to one body, so they go with it.
		managed.motions.clear();
		managed.motionLoads.clear();
		if (managed.spring) {
			managed.spring.dispose();
			managed.spring = null;
		}
		if (managed.animator) {
			managed.animator.dispose();
			managed.animator = null;
		}
		if (managed.instance) {
			detachOutlines(managed.instance);
			disposeShading(managed.instance);
			managed.instance.scene.removeFromParent();
			managed.instance.dispose();
			managed.instance = null;
		}
	}

	private disposeManagedSlot(managed: ManagedSlot): void {
		managed.actorAbort?.abort();
		this.clearSlotInstance(managed);
		managed.slotGroup.removeFromParent();
	}

	dispose(): void {
		if (this.disposed) return;
		this.disposed = true;
		if (this.rafId !== null) cancelAnimationFrame(this.rafId);

		useStudioStore.getState().setSceneBridge(null);
		if (window.enikkStudio === this) {
			delete window.enikkStudio;
		}

		this.eventAbort.abort();
		this.resizeObserver.disconnect();
		this.pickupDrag.dispose();
		this.pathDraw.dispose();
		this.stageFx.dispose();
		this.sceneItems.dispose();
		this.cameraBodies.dispose();
		this.stageManager.dispose(this.scene);
		this.propManager.dispose();
		this.skeletonOverlay.dispose();
		this.motionStudio.dispose();
		this.floorGrid.dispose();
		this.transformControls.dispose();
		this.controls.dispose();

		for (const managed of this.managedSlots.values()) {
			this.disposeManagedSlot(managed);
		}
		this.managedSlots.clear();

		if (this.galleryTexture) {
			this.galleryTexture.dispose();
			this.galleryTexture = null;
		}

		this.perf?.dispose();
		this.renderer.dispose();
		this.renderer.domElement.remove();
	}
}
