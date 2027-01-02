import { create } from "zustand";
import { isMobileViewport } from "../hooks/useIsMobileViewport";
import { evaluateItemPose, hasDirectorContent } from "../engine/DirectorEngine";
import { clearSpan, idleClipOf, type NewClip, placeClips, resizeClip, restingClip } from "../engine/directorClips";
import {
	createDefaultDirector,
	duplicateItem,
	newId,
	removeCamera,
	restoreDirector,
	sortByTime,
	upsertByTime,
} from "../engine/directorDefaults";
import type {
	ActorFilters,
	BeatSyncState,
	BodyRegion,
	BoneOverride,
	CameraPathKeyframe,
	CameraPreset,
	CameraRigSettings,
	CameraView,
	CaptureFrameCallbacks,
	CustomDanceEntry,
	CustomStage3DEntry,
	CameraPose,
	DirectorCamera,
	DirectorCameraCut,
	DirectorCameraKeyframe,
	DirectorDanceCue,
	DirectorItem,
	DirectorSelection,
	DirectorState,
	ExportSettings,
	ExportSubject,
	FormationPresetId,
	GalleryAlbum,
	GizmoMode,
	ItemKeyframe,
	LeftMode,
	LocalModelEntry,
	MobileUiMode,
	MountedProp,
	NkasChibiVariant,
	PartSwapConfig,
	PoseExportJson,
	PropTransformKeyframe,
	RegionSource,
	RightTab,
	RigSettings,
	SceneExportJson,
	SiteTheme,
	Slot,
	SlotRuntime,
	SlotTransformKeyframe,
	SquadGroup,
	Stage3DSettings,
	StageElementOverride,
	StageFxKeyframe,
	StageFxSettings,
	StageKeyframe,
	StageSettings,
	TimelineMarker,
	TimelineState,
	Transform3D,
	Vec3,
	ViewportMetrics,
	WalkPathConfig,
} from "../types/studio";

const THEME_KEY = "enikk-site-theme";
const FAVORITES_KEY = "enikk-chibi-favorites";
const RECENTS_KEY = "enikk-chibi-recents";
export const MOBILE_UI_MODE_STORAGE_KEY = "enikk-mobile-ui-mode";

export const BODY_REGIONS: BodyRegion[] = [
	"head",
	"face",
	"leftArm",
	"rightArm",
	"torso",
	"legs",
	"weapon",
];

export const DEFAULT_ACTOR_ID = "c010_00"; // Rapi

function loadStoredTheme(): SiteTheme {
	try {
		return localStorage.getItem(THEME_KEY) === "light" ? "light" : "black";
	} catch {
		return "black";
	}
}

export function loadStoredMobileMode(): MobileUiMode {
	try {
		return localStorage.getItem(MOBILE_UI_MODE_STORAGE_KEY) === "advanced" ? "advanced" : "simple";
	} catch {
		return "simple";
	}
}

function loadStringList(key: string): string[] {
	try {
		const raw = localStorage.getItem(key);
		if (!raw) return [];
		const parsed = JSON.parse(raw);
		return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
	} catch {
		return [];
	}
}

function saveStringList(key: string, list: string[]) {
	try {
		localStorage.setItem(key, JSON.stringify(list));
	} catch {
		// ignore storage quota errors
	}
}

export function createDefaultPartSwap(): PartSwapConfig {
	return {
		source: "actorA",
		donorId: null,
		position: [0, 0, 0],
		rotation: [0, 0, 0],
		scale: 1,
	};
}

export function createDefaultWalkPath(): WalkPathConfig {
	return {
		enabled: false,
		waypoints: [],
		speed: 1.15,
		autoGait: true,
		facePath: true,
		loopMode: "loop",
		footIk: true,
	};
}

export function createDefaultStageElementOverride(): StageElementOverride {
	return {
		visible: true, paused: false, speed: 1, timeOffset: 0, clipName: null,
		position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1],
	};
}

function stageElementDefaults() {
	return {
		animPlaying: true,
		animSpeed: 1,
		selectedElementId: null,
		elements: {},
		discoveredElements: [],
		activeSceneId: null,
		discoveredScenes: [],
	};
}

function clearElementSelection(stage: StageSettings): StageSettings {
	return stage.stage3d.selectedElementId
		? { ...stage, stage3d: { ...stage.stage3d, selectedElementId: null } }
		: stage;
}

const STAGE_FOG_STORAGE_KEY = "enikk-stage-fog-enabled";

function readSavedStageFogEnabled(): boolean {
	try {
		if (typeof localStorage === "undefined") return true;
		const saved = localStorage.getItem(STAGE_FOG_STORAGE_KEY);
		if (saved === "0" || saved === "false") return false;
		if (saved === "1" || saved === "true") return true;
	} catch {
		// Ignore restricted storage environments.
	}
	return true;
}

function saveStageFogEnabled(enabled: boolean): void {
	try {
		if (typeof localStorage === "undefined") return;
		localStorage.setItem(STAGE_FOG_STORAGE_KEY, enabled ? "1" : "0");
	} catch {
		// Ignore restricted storage environments.
	}
}

export function createDefaultStage3D(): Stage3DSettings {
	return {
		...stageElementDefaults(),
		activeId: null,
		scale: 1,
		floorOffset: 0,
		rotationY: 0,
		exposure: 1,
		fogEnabled: readSavedStageFogEnabled(),
		fogColor: "#0e121c",
		fogDensity: 35,
		activeSpawnId: null,
		status: "idle",
	};
}

export function createDefaultStageFx(): StageFxSettings {
	return {
		spotlights: false,
		lasers: false,
		equalizer: false,
		beatRings: false,
		ledFloor: false,
		discoBall: false,
		particles: "off",
		intensity: 75,
		beatReactive: true,
	};
}

export function createDefaultCameraRig(): CameraRigSettings {
	return {
		fov: 38,
		motion: "off",
		motionSpeed: 0.6,
		shake: "off",
		shakeIntensity: 45,
		trackMode: "off",
		trackBone: "body",
		keepSize: false,
		pathKeyframes: [],
	};
}

export function createDefaultRig(): RigSettings {
	return {
		rootMode: "ground-scaled",
		danceRigTarget: "body",
		alignFront: "clip",
		mirror: false,
		offset: [0, 0, 0],
		armSpread: 0,
		lookAt: "off",
		lookAtStrength: 85,
		regions: {
			head: "motionB",
			face: "motionB",
			leftArm: "motionB",
			rightArm: "motionB",
			torso: "motionB",
			legs: "motionB",
			weapon: "motionB",
		},
		secondaryClip: "idle",
		spring: {
			enabled: true,
			stiffness: 65,
			damping: 55,
			wind: 0,
		},
		overrides: {},
		selectedBone: null,
	};
}

export function createDefaultSlot(
	id: number,
	actor = DEFAULT_ACTOR_ID,
	position: Vec3 = [0, 0, 0],
	clip = "idle",
): Slot {
	return {
		id,
		actor,
		motion: actor,
		clip,
		clipChain: [],
		position,
		rotation: [0, 0, 0],
		scale: [1, 1, 1],
		embedded: {},
		weapon: createDefaultPartSwap(),
		accessory: createDefaultPartSwap(),
		rig: createDefaultRig(),
		walkPath: createDefaultWalkPath(),
		locked: false,
	};
}

export function createDefaultRuntime(): SlotRuntime {
	return {
		status: "idle",
		progress: 0,
		loadedBytes: 0,
		totalBytes: 0,
		actorClips: [],
		motionClips: [],
		clipMeta: {},
		bones: [],
		sourceBones: [],
		meshRoles: [],
		companionRigs: [],
		stowedProps: [],
		springBoneCount: 0,
		pickupOffset: [0, 0],
	};
}

export const FORMATION_POSITIONS: Record<FormationPresetId, Vec3[]> = {
	solo: [[0, 0, 0]],
	duo: [
		[-0.78, 0, 0],
		[0.78, 0, 0],
	],
	trio: [
		[0, 0, 0.25],
		[-1.15, 0, -0.35],
		[1.15, 0, -0.35],
	],
	vSquad: [
		[0, 0, 0.55],
		[-0.95, 0, 0.05],
		[0.95, 0, 0.05],
		[-1.85, 0, -0.55],
		[1.85, 0, -0.55],
	],
	coverLine: [
		[-2.2, 0, 0],
		[-1.1, 0, 0],
		[0, 0, 0],
		[1.1, 0, 0],
		[2.2, 0, 0],
	],
	circle: [
		[0, 0, 1.35],
		[1.28, 0, 0.42],
		[0.79, 0, -1.09],
		[-0.79, 0, -1.09],
		[-1.28, 0, 0.42],
	],
};

function defaultSinglePanel(): boolean {
	if (typeof window === "undefined") return false;
	return window.matchMedia("(max-width: 900px), (max-width: 1180px) and (pointer: coarse)").matches;
}

export const MAX_TIMELINE_SEC = 600;

function isObjectSelection(sel: DirectorSelection | null): boolean {
	return (
		sel?.kind === "item" || sel?.kind === "itemKf" || sel?.kind === "camera" || sel?.kind === "camKf"
	);
}

/**
 * The clips to edit. A character with nothing on their track shows what they're doing anyway, so
 * the first change to that clip has to put it on the track.
 */
export function editableCues(
	s: Pick<StudioStore, "slots" | "director" | "timeline" | "variantMap" | "runtime">,
): DirectorDanceCue[] {
	const used = new Set(s.director.danceCues.map((c) => c.slotId));
	const resting = s.slots
		.filter((slot) => !used.has(slot.id))
		.map((slot) => restingClip(slot, s.timeline.duration, s, s.timeline.chainSequence));
	return [...s.director.danceCues, ...resting];
}

/** Keeps other characters' resting clips off their tracks: only the edited one becomes real. */
function withCues(
	s: Pick<StudioStore, "director">,
	slotId: number,
	cues: DirectorDanceCue[],
): Pick<StudioStore, "director"> {
	const danceCues = [
		...s.director.danceCues.filter((c) => c.slotId !== slotId),
		...cues.filter((c) => c.slotId === slotId),
	].sort((a, b) => a.startSec - b.startSec);
	return { director: { ...s.director, danceCues } };
}

/** Scenes are saved with the Director drawer as it was, but simple mode has no way to close it. */
function closedInSimpleMode(ui: StudioStore["ui"], director: DirectorState): DirectorState {
	return ui.mobileMode === "simple" && isMobileViewport() ? { ...director, drawerOpen: false } : director;
}

/** A Director scene is a finished shot with its own stage; a character is mostly cut out for use elsewhere. */
function subjectOf(director: DirectorState): ExportSubject {
	return director.drawerOpen || hasDirectorContent(director) ? "director" : "character";
}

function exportSettingsFor(s: StudioStore, subject: ExportSubject): Partial<StudioStore> {
	const { exportSettings: now, otherExportSettings } = s;
	const next: ExportSettings = otherExportSettings ?? {
		...now,
		format: "mp4",
		aspect: now.aspect === "1:1" ? "16:9" : now.aspect,
		resolution: 1080,
		fps: 30,
		background: "stage",
		loops: 1,
		fileName: "",
	};
	return {
		exportSubject: subject,
		exportSettings: { ...next, showViewfinder: now.showViewfinder },
		otherExportSettings: now,
	};
}

/** Cameras, cuts, clips and items have their settings in the Adjust panel, so selecting one brings it up. */
function showSettings(ui: StudioStore["ui"], sel: DirectorSelection | null): StudioStore["ui"] {
	if (!isObjectSelection(sel) && sel?.kind !== "cut" && sel?.kind !== "cue") return ui;
	return { ...ui, right: "adjust", rightOpen: ui.rightOpen || !defaultSinglePanel() };
}

// Every item's pose is a flat bag of numbers, so moving and keyframing work the same for all of them.
// The casts re-join a pose with the item kind it was just read from.
function withRestingPose(item: DirectorItem, patch: Record<string, number>): DirectorItem {
	return { ...item, pose: { ...item.pose, ...patch } } as DirectorItem;
}

function withItemKey(item: DirectorItem, patch: Record<string, number>, t: number): DirectorItem {
	const now = evaluateItemPose<Record<string, number>>(item, t);
	const at = item.keyframes.find((k) => Math.abs(k.t - t) < 1 / 60);
	const next = { t, ease: at?.ease ?? "smooth", pose: { ...now, ...patch } };
	return { ...item, keyframes: upsertByTime<ItemKeyframe<Record<string, number>>>(item.keyframes, next, "ikf") } as DirectorItem;
}

function withoutItemKey(item: DirectorItem, keyId: string): DirectorItem {
	const gone = item.keyframes.find((k) => k.id === keyId);
	const keyframes = item.keyframes.filter((k) => k.id !== keyId);
	return { ...item, keyframes, pose: keyframes.length === 0 && gone ? gone.pose : item.pose } as DirectorItem;
}

export interface StudioStore {
	// Theme & preferences
	theme: SiteTheme;
	favorites: string[];
	recents: string[];

	// NKAS Catalog
	catalogStatus: "idle" | "loading" | "ready" | "error";
	catalogError: string | null;
	manifestVersion: string;
	variants: NkasChibiVariant[];
	variantMap: Record<string, NkasChibiVariant>;
	squads: SquadGroup[];
	galleryStatus: "idle" | "loading" | "ready" | "error";
	galleryAlbums: GalleryAlbum[];

	// Local imported GLB models
	localModels: Record<string, LocalModelEntry>;

	// Custom dances (built-in + user imported .vmd/.fbx/.bvh/.glb) & beat sync
	userDances: CustomDanceEntry[];
	beatSync: BeatSyncState;

	// User imported 3D stages (.glb/.gltf/.fbx/.obj/.zip Stage Pack)
	userStages: CustomStage3DEntry[];

	// Headless director / hidden timeline state
	director: DirectorState;
	directorSelection: DirectorSelection | null;
	cameraView: CameraView;
	tetherCameraId: string | null;
	/** Latest message for the viewport toast; `seq` tells repeats apart. */
	notice: { seq: number; kind: "ok" | "error"; message: string } | null;

	// UI state
	ui: {
		left: LeftMode;
		right: RightTab;
		leftOpen: boolean;
		rightOpen: boolean;
		target: "actor" | "motion";
		skeleton: boolean;
		gizmo: GizmoMode;
		pickupMode: boolean;
		walkDrawMode: boolean;
		flyMode: boolean;
		guideOpen: boolean;
		musicOpen: boolean;
		widen: boolean;
		/** Only matters on small screens; desktop ignores it. */
		mobileMode: MobileUiMode;
		actorFilters: ActorFilters;
		searchTrigger: number;
	};

	// Slots & runtime
	slots: Slot[];
	activeId: number;
	runtime: Record<number, SlotRuntime>;

	// Mounted props
	props: MountedProp[];
	selectedProp: string | null;

	// Stage, camera, timeline, export
	stage: StageSettings;
	camera: { preset: CameraPreset; revision: number };
	timeline: TimelineState;
	viewport: ViewportMetrics;
	/** The settings for what's being exported now. Each subject keeps its own. */
	exportSettings: ExportSettings;
	exportSubject: ExportSubject;
	otherExportSettings: ExportSettings | null;

	// Imperative engine hook registration
	sceneBridge: CaptureFrameCallbacks | null;

	// Actions — Theme & Catalog
	setTheme: (theme: SiteTheme) => void;
	toggleTheme: () => void;
	setCatalogLoading: () => void;
	setCatalogReady: (version: string, variants: NkasChibiVariant[], squads: SquadGroup[]) => void;
	setCatalogError: (error: string) => void;
	setGalleryStatus: (status: "idle" | "loading" | "ready" | "error", albums?: GalleryAlbum[]) => void;
	toggleFavorite: (variantId: string) => void;
	pushRecent: (variantId: string) => void;
	registerLocalModel: (file: File) => LocalModelEntry;
	/** Puts back a model from an opened scene under its own id, so what refers to it still does. */
	restoreLocalModel: (entry: LocalModelEntry) => void;

	// Actions — UI
	setLeftMode: (mode: LeftMode) => void;
	setRightTab: (tab: RightTab) => void;
	setLeftOpen: (open: boolean) => void;
	setRightOpen: (open: boolean) => void;
	setTarget: (target: "actor" | "motion") => void;
	setSkeleton: (on: boolean) => void;
	setGizmo: (mode: GizmoMode) => void;
	setPickupMode: (on: boolean) => void;
	setWalkDrawMode: (on: boolean) => void;
	setFlyMode: (on: boolean) => void;
	setGuideOpen: (open: boolean) => void;
	setMusicOpen: (open: boolean) => void;
	setWiden: (widen: boolean) => void;
	setMobileMode: (mode: MobileUiMode) => void;
	setActorFilters: (patch: Partial<ActorFilters>) => void;
	resetActorFilters: () => void;
	triggerSearchFocus: () => void;

	// Actions — Slots & Casting
	setActiveId: (id: number) => void;
	addSlot: (actor?: string) => number | null;
	removeSlot: (id: number) => void;
	swapSlotActors: (idA: number, idB: number) => void;
	setSlotActor: (id: number, actor: string, syncMotionIfSame?: boolean) => void;
	setSlotMotion: (id: number, motion: string, clip?: string) => void;
	setSlotClip: (id: number, clip: string, chain?: string[]) => void;
	setSlotTransform: (id: number, patch: Partial<Pick<Slot, "position" | "rotation" | "scale">>) => void;
	updateEmbedded: (id: number, roles: string[], visible: boolean | undefined) => void;
	setSlotWeapon: (id: number, patch: Partial<PartSwapConfig>) => void;
	setSlotAccessory: (id: number, patch: Partial<PartSwapConfig>) => void;
	setSlotLocked: (id: number, locked: boolean) => void;
	updateSlotRig: (id: number, patch: Partial<RigSettings>) => void;
	updateSlotWalkPath: (id: number, patch: Partial<WalkPathConfig>) => void;
	clearSlotWalkPath: (id: number) => void;
	setRegionSource: (id: number, region: BodyRegion, source: RegionSource) => void;
	setBoneOverride: (id: number, bonePath: string, patch: Partial<BoneOverride> | null) => void;
	resetBoneOverrides: (id: number) => void;
	updateSlotRuntime: (id: number, patch: Partial<SlotRuntime>) => void;
	applyFormation: (preset: FormationPresetId, memberIds?: string[], clipOverride?: string) => void;
	loadCanonicalSquad: (squad: SquadGroup) => void;
	randomizeCast: (slotId?: number) => void;
	restoreSlotMotionToActor: (id: number) => void;

	// Actions — Props
	addProp: (prop: Omit<MountedProp, "id" | "status">) => string;
	updateProp: (id: string, patch: Partial<MountedProp>) => void;
	updatePropTransform: (id: string, patch: Partial<Transform3D>) => void;
	removeProp: (id: string) => void;
	setSelectedProp: (id: string | null) => void;

	// Actions — Custom Dances, Beat Sync, 3D Stages, FX, Camera Rig & Director
	setUserDances: (dances: CustomDanceEntry[]) => void;
	addUserDance: (dance: CustomDanceEntry) => void;
	removeUserDance: (id: string) => void;
	updateBeatSync: (patch: Partial<BeatSyncState>) => void;
	setUserStages: (stages: CustomStage3DEntry[]) => void;
	addUserStage: (stage: CustomStage3DEntry) => void;
	removeUserStage: (id: string) => void;
	updateStage3D: (patch: Partial<Stage3DSettings>) => void;
	selectStage3D: (stageId: string | null) => void;
	selectStageElement: (elementId: string | null) => void;
	setActiveStageScene: (sceneId: string | null) => void;
	updateStageElement: (elementId: string, patch: Partial<StageElementOverride>) => void;
	resetStageElement: (elementId: string) => void;
	resetAllStageElements: () => void;
	setAllStageElementsVisible: (visible: boolean, filter?: "all" | "animated") => void;
	updateStageFx: (patch: Partial<StageFxSettings>) => void;
	updateCameraRig: (patch: Partial<CameraRigSettings>) => void;
	addCameraKeyframe: (kf: Omit<CameraPathKeyframe, "id">) => void;
	removeCameraKeyframe: (id: string) => void;
	clearCameraKeyframes: () => void;
	setDirectorDrawerOpen: (open: boolean) => void;
	updateDirector: (patch: Partial<DirectorState>) => void;
	/** Puts clips on a character's track one after another, over anything already there. */
	placeDirectorClips: (slotId: number, clips: NewClip[], startSec: number) => string[];
	updateDirectorDanceCue: (id: string, patch: Partial<Omit<DirectorDanceCue, "id">>) => void;
	/** Growing a clip pushes the ones after it along. A drag passes the clips it started from. */
	resizeDirectorDanceCue: (id: string, durationSec: number, from?: DirectorDanceCue[]) => void;
	splitDirectorDanceCue: (id: string, atSec: number) => void;
	duplicateDirectorDanceCue: (id: string) => void;
	removeDirectorDanceCue: (id: string) => void;
	clearDirectorDanceCues: (slotId?: number) => void;
	upsertSlotKeyframe: (slotId: number, kf: Omit<SlotTransformKeyframe, "id">) => void;
	updateSlotKeyframe: (slotId: number, id: string, patch: Partial<Omit<SlotTransformKeyframe, "id">>) => void;
	removeSlotKeyframe: (slotId: number, id: string) => void;
	upsertPropKeyframe: (propId: string, kf: Omit<PropTransformKeyframe, "id">) => void;
	updatePropKeyframe: (propId: string, id: string, patch: Partial<Omit<PropTransformKeyframe, "id">>) => void;
	removePropKeyframe: (propId: string, id: string) => void;
	setDirectorSelection: (selection: DirectorSelection | null) => void;
	setCameraView: (view: CameraView) => void;
	notify: (kind: "ok" | "error", message: string) => void;
	addDirectorCamera: (camera: DirectorCamera) => void;
	/** Moves a camera: at `t` if it's keyframed (or Auto-keyframe is on), else for good. */
	poseDirectorCamera: (id: string, pose: CameraPose, t: number) => void;
	/** While set, the next thing clicked in the viewport is what this camera tracks. */
	setTetherCamera: (id: string | null) => void;
	/** `null` fits the timeline to what's on it. */
	setTimelineLength: (sec: number | null) => void;
	updateDirectorCamera: (id: string, patch: Partial<Omit<DirectorCamera, "id">>) => void;
	removeDirectorCamera: (id: string) => void;
	upsertDirectorCameraKeyframe: (cameraId: string, kf: Omit<DirectorCameraKeyframe, "id">) => void;
	updateDirectorCameraKeyframe: (
		cameraId: string,
		id: string,
		patch: Partial<Omit<DirectorCameraKeyframe, "id">>,
	) => void;
	removeDirectorCameraKeyframe: (cameraId: string, id: string) => void;
	cutToCamera: (cameraId: string, t: number) => void;
	updateCameraCut: (id: string, patch: Partial<Omit<DirectorCameraCut, "id">>) => void;
	removeCameraCut: (id: string) => void;
	addDirectorItem: (item: DirectorItem) => void;
	updateDirectorItem: (id: string, change: (item: DirectorItem) => DirectorItem) => void;
	/** Moves part of an item: writes a keyframe at `t` once it has any (or Auto-keyframe is on). */
	poseDirectorItem: (id: string, patch: Record<string, number>, t: number) => void;
	keyDirectorItem: (id: string, t: number) => void;
	duplicateDirectorItem: (id: string) => void;
	removeDirectorItem: (id: string) => void;
	removeDirectorSelection: () => void;
	upsertStageKeyframe: (kf: Omit<StageKeyframe, "id">) => void;
	updateStageKeyframe: (id: string, patch: Partial<Omit<StageKeyframe, "id">>) => void;
	removeStageKeyframe: (id: string) => void;
	upsertFxKeyframe: (kf: Omit<StageFxKeyframe, "id">) => void;
	updateFxKeyframe: (id: string, patch: Partial<Omit<StageFxKeyframe, "id">>) => void;
	removeFxKeyframe: (id: string) => void;
	addTimelineMarker: (marker: Omit<TimelineMarker, "id">) => void;
	updateTimelineMarker: (id: string, patch: Partial<Omit<TimelineMarker, "id">>) => void;
	removeTimelineMarker: (id: string) => void;
	clearAllDirectorTracks: () => void;

	// Actions — Stage, Camera, Timeline, Export
	updateStage: (patch: Partial<StageSettings>) => void;
	triggerCameraPreset: (preset: CameraPreset) => void;
	updateTimeline: (patch: Partial<TimelineState>) => void;
	seekTimeline: (time: number) => void;
	stepTimelineFrame: (deltaFrames: number) => void;
	setViewport: (metrics: ViewportMetrics) => void;
	updateExportSettings: (patch: Partial<ExportSettings>) => void;
	setSceneBridge: (bridge: CaptureFrameCallbacks | null) => void;

	// Save / Load Pose & Scene JSON
	exportActivePoseJson: () => PoseExportJson | null;
	importActivePoseJson: (pose: PoseExportJson) => void;
	exportSceneJson: () => SceneExportJson;
	importSceneJson: (scene: SceneExportJson) => void;
}

const initialSingle = defaultSinglePanel();

export const useStudioStore = create<StudioStore>((set, get) => ({
	theme: loadStoredTheme(),
	favorites: loadStringList(FAVORITES_KEY),
	recents: loadStringList(RECENTS_KEY),

	catalogStatus: "idle",
	catalogError: null,
	manifestVersion: "",
	variants: [],
	variantMap: {},
	squads: [],
	galleryStatus: "idle",
	galleryAlbums: [],

	localModels: {},

	userDances: [],
	beatSync: {
		enabled: false,
		sourceBpm: null,
		manualBpm: 128,
		offsetSec: 0,
		confidence: 0,
		detecting: false,
		activeTrackKey: null,
	},
	userStages: [],
	director: createDefaultDirector(),
	directorSelection: null,
	cameraView: { kind: "live" },
	tetherCameraId: null,
	notice: null,

	ui: {
		left: "characters",
		right: "adjust",
		leftOpen: !initialSingle,
		rightOpen: !initialSingle,
		target: "actor",
		skeleton: false,
		gizmo: "off",
		pickupMode: false,
		walkDrawMode: false,
		flyMode: false,
		guideOpen: false,
		musicOpen: false,
		widen: false,
		mobileMode: loadStoredMobileMode(),
		actorFilters: {
			manufacturers: [],
			weapons: [],
			elements: [],
			bursts: [],
			squad: "",
			variantMode: "all",
		},
		searchTrigger: 0,
	},

	slots: [createDefaultSlot(1, DEFAULT_ACTOR_ID)],
	activeId: 1,
	runtime: { 1: createDefaultRuntime() },

	props: [],
	selectedProp: null,

	stage: {
		shading: "unlit",
		animeAngle: 55,
		animeShade: 64,
		animeShine: 48,
		animeRim: 55,
		animeExposure: 106,
		outline: false,
		outlineWidth: 22,
		outlineColor: "#1b1424",
		background: "studio",
		solidColor: "#101112",
		galleryUrl: null,
		galleryLabel: null,
		floorGrid: true,
		shadow: true,
		stage3d: createDefaultStage3D(),
		fx: createDefaultStageFx(),
		cameraRig: createDefaultCameraRig(),
	},

	camera: { preset: "threeQuarter", revision: 0 },

	timeline: {
		playing: true,
		loop: true,
		speed: 1,
		time: 0,
		duration: 1.2,
		trimStart: 0,
		trimEnd: 1.2,
		chainSequence: false,
		seekRevision: 0,
	},

	viewport: { width: 1280, height: 720, dpr: 1 },

	exportSettings: {
		aspect: "1:1",
		customWidth: 1080,
		customHeight: 1080,
		resolution: 720,
		fps: 25,
		background: "transparent",
		solidColor: "#101112",
		alphaCutoff: 128,
		quality: "balanced",
		showViewfinder: false,
		includeAudio: true,
		format: "gif",
		fileName: "",
		loops: 1,
		gifColors: 256,
		gifDither: "none",
		gifPlays: 0,
	},
	exportSubject: "character",
	otherExportSettings: null,

	sceneBridge: null,

	setTheme: (theme) => {
		if (typeof document !== "undefined") {
			document.documentElement.dataset.theme = theme;
		}
		try {
			localStorage.setItem(THEME_KEY, theme);
		} catch {
			// ignore
		}
		set({ theme });
	},

	toggleTheme: () => {
		const next: SiteTheme = get().theme === "black" ? "light" : "black";
		get().setTheme(next);
	},

	setCatalogLoading: () => set({ catalogStatus: "loading", catalogError: null }),

	setCatalogReady: (manifestVersion, variants, squads) => {
		const variantMap: Record<string, NkasChibiVariant> = {};
		for (const v of variants) variantMap[v.id] = v;
		set({
			catalogStatus: "ready",
			catalogError: null,
			manifestVersion,
			variants,
			variantMap,
			squads,
		});
	},

	setCatalogError: (error) => set({ catalogStatus: "error", catalogError: error }),

	setGalleryStatus: (galleryStatus, albums) =>
		set((s) => ({
			galleryStatus,
			galleryAlbums: albums ?? s.galleryAlbums,
		})),

	toggleFavorite: (variantId) => {
		const current = get().favorites;
		const exists = current.includes(variantId);
		const next = exists ? current.filter((id) => id !== variantId) : [variantId, ...current];
		saveStringList(FAVORITES_KEY, next);
		set({ favorites: next });
	},

	pushRecent: (variantId) => {
		if (variantId.startsWith("local:")) return;
		const current = get().recents.filter((id) => id !== variantId);
		const next = [variantId, ...current].slice(0, 16);
		saveStringList(RECENTS_KEY, next);
		set({ recents: next });
	},

	registerLocalModel: (file) => {
		const id = `local:${crypto.randomUUID().slice(0, 8)}`;
		const entry: LocalModelEntry = {
			id,
			name: file.name.replace(/\.(glb|gltf)$/i, ""),
			file,
			size: file.size,
		};
		set((s) => ({
			localModels: { ...s.localModels, [id]: entry },
		}));
		return entry;
	},

	restoreLocalModel: (entry) =>
		set((s) => ({ localModels: { ...s.localModels, [entry.id]: entry } })),

	setLeftMode: (left) =>
		set((s) => ({
			ui: {
				...s.ui,
				left,
				leftOpen: true,
				rightOpen: defaultSinglePanel() ? false : s.ui.rightOpen,
			},
		})),

	setRightTab: (right) =>
		set((s) => ({
			ui: {
				...s.ui,
				right,
				rightOpen: true,
				leftOpen: defaultSinglePanel() ? false : s.ui.leftOpen,
			},
		})),

	setLeftOpen: (leftOpen) =>
		set((s) => ({
			ui: {
				...s.ui,
				leftOpen,
				rightOpen: leftOpen && defaultSinglePanel() ? false : s.ui.rightOpen,
			},
		})),

	setRightOpen: (rightOpen) =>
		set((s) => ({
			ui: {
				...s.ui,
				rightOpen,
				leftOpen: rightOpen && defaultSinglePanel() ? false : s.ui.leftOpen,
			},
		})),

	setTarget: (target) => set((s) => ({ ui: { ...s.ui, target } })),
	setSkeleton: (skeleton) => set((s) => ({ ui: { ...s.ui, skeleton } })),
	setGizmo: (gizmo) =>
		set((s) => ({
			ui: {
				...s.ui,
				gizmo: s.ui.gizmo === gizmo && gizmo !== "off" ? "off" : gizmo,
				pickupMode: gizmo !== "off" ? false : s.ui.pickupMode,
				walkDrawMode: gizmo !== "off" ? false : s.ui.walkDrawMode,
			},
		})),
	setPickupMode: (pickupMode) =>
		set((s) => ({
			ui: {
				...s.ui,
				pickupMode,
				gizmo: pickupMode ? "off" : s.ui.gizmo,
				walkDrawMode: pickupMode ? false : s.ui.walkDrawMode,
			},
		})),
	setWalkDrawMode: (walkDrawMode) =>
		set((s) => ({
			ui: {
				...s.ui,
				walkDrawMode,
				gizmo: walkDrawMode ? "off" : s.ui.gizmo,
				pickupMode: walkDrawMode ? false : s.ui.pickupMode,
			},
		})),
	setFlyMode: (flyMode) =>
		set((s) => ({
			ui: {
				...s.ui,
				flyMode,
			},
		})),
	setGuideOpen: (guideOpen) => set((s) => ({ ui: { ...s.ui, guideOpen } })),
	setMusicOpen: (musicOpen) => set((s) => ({ ui: { ...s.ui, musicOpen } })),
	setWiden: (widen) => set((s) => ({ ui: { ...s.ui, widen } })),

	setMobileMode: (mobileMode) => {
		try {
			localStorage.setItem(MOBILE_UI_MODE_STORAGE_KEY, mobileMode);
		} catch {
			// ignore
		}
		if (mobileMode === "advanced") {
			set((s) => ({ ui: { ...s.ui, mobileMode, leftOpen: false, rightOpen: false } }));
			return;
		}
		// Simple mode has no controls to leave any of these, so they can't stay on.
		if (get().director.drawerOpen) get().setDirectorDrawerOpen(false);
		set((s) => ({
			ui: {
				...s.ui,
				mobileMode,
				leftOpen: false,
				rightOpen: false,
				widen: false,
				skeleton: false,
				gizmo: "off",
				pickupMode: false,
				walkDrawMode: false,
				flyMode: false,
			},
			tetherCameraId: null,
			// Moving the view while looking through a scene camera would move that camera.
			cameraView: s.cameraView.kind === "camera" ? { kind: "live" } : s.cameraView,
		}));
	},

	setActorFilters: (patch) =>
		set((s) => ({
			ui: {
				...s.ui,
				actorFilters: { ...s.ui.actorFilters, ...patch },
			},
		})),

	resetActorFilters: () =>
		set((s) => ({
			ui: {
				...s.ui,
				actorFilters: {
					manufacturers: [],
					weapons: [],
					elements: [],
					bursts: [],
					squad: "",
					variantMode: "all",
				},
			},
		})),

	triggerSearchFocus: () =>
		set((s) => ({ ui: { ...s.ui, searchTrigger: s.ui.searchTrigger + 1 } })),

	setActiveId: (activeId) =>
		set((s) => ({
			stage: clearElementSelection(s.stage),
			activeId,
			selectedProp: null,
			directorSelection: isObjectSelection(s.directorSelection) ? null : s.directorSelection,
		})),

	addSlot: (actor) => {
		const { slots, variants } = get();
		if (slots.length >= 5) return null;
		const usedIds = new Set(slots.map((s) => s.id));
		let nextId = 1;
		while (usedIds.has(nextId)) nextId++;

		const fallbackActors = ["c012_00", "c011_00", "c233_00", "c470_00", "c511_00"];
		const usedActors = new Set(slots.map((s) => s.actor));
		const chosen =
			actor ??
			fallbackActors.find((a) => !usedActors.has(a) && variants.some((v) => v.id === a)) ??
			variants.find((v) => !usedActors.has(v.id))?.id ??
			DEFAULT_ACTOR_ID;

		const spreadX = slots.length % 2 === 1 ? 1.15 * Math.ceil(slots.length / 2) : -1.15 * (slots.length / 2);
		const newSlot = createDefaultSlot(nextId, chosen, [spreadX, 0, 0]);
		set((s) => ({
			slots: [...s.slots, newSlot],
			stage: clearElementSelection(s.stage),
			activeId: nextId,
			runtime: { ...s.runtime, [nextId]: createDefaultRuntime() },
		}));
		get().pushRecent(chosen);
		return nextId;
	},

	removeSlot: (id) => {
		const { slots, activeId } = get();
		if (slots.length <= 1) return;
		const nextSlots = slots.filter((s) => s.id !== id);
		const nextRuntime = { ...get().runtime };
		delete nextRuntime[id];
		set((s) => ({
			slots: nextSlots,
			activeId: activeId === id ? nextSlots[0].id : activeId,
			runtime: nextRuntime,
			props: s.props.map((p) => (p.slotId === id ? { ...p, slotId: null, bone: "" } : p)),
			...withCues(s, id, []),
		}));
	},

	swapSlotActors: (idA, idB) => {
		if (idA === idB) return;
		set((s) => {
			const slotA = s.slots.find((x) => x.id === idA);
			const slotB = s.slots.find((x) => x.id === idB);
			if (!slotA || !slotB) return s;
			return {
				slots: s.slots.map((slot) => {
					if (slot.id === idA) return { ...slot, actor: slotB.actor, embedded: {} };
					if (slot.id === idB) return { ...slot, actor: slotA.actor, embedded: {} };
					return slot;
				}),
			};
		});
	},

	setSlotActor: (id, actor, syncMotionIfSame = true) => {
		get().pushRecent(actor);
		set((s) => ({
			slots: s.slots.map((slot) => {
				if (slot.id !== id) return slot;
				const wasSame = slot.actor === slot.motion;
				const nextMotion = syncMotionIfSame && wasSame ? actor : slot.motion;
				return {
					...slot,
					actor,
					motion: nextMotion,
					embedded: {},
					rig: {
						...slot.rig,
						danceRigTarget: "body",
						overrides: {},
						selectedBone: null,
					},
				};
			}),
			// Their own moves on the timeline carry over to whoever takes their place.
			director: {
				...s.director,
				danceCues: s.director.danceCues.map((c) =>
					syncMotionIfSame &&
					c.slotId === id &&
					c.motionId === s.slots.find((x) => x.id === id)?.actor
						? { ...c, motionId: actor }
						: c,
				),
			},
		}));
	},

	setSlotMotion: (id, motion, clip) => {
		get().pushRecent(motion);
		set((s) => ({
			slots: s.slots.map((slot) => {
				if (slot.id !== id) return slot;
				return {
					...slot,
					motion,
					clip: clip ?? slot.clip,
					clipChain: [],
				};
			}),
		}));
	},

	setSlotClip: (id, clip, chain) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id
					? {
							...slot,
							clip,
							clipChain: chain ?? [],
						}
					: slot,
			),
			timeline: {
				...s.timeline,
				time: 0,
				trimStart: 0,
				seekRevision: s.timeline.seekRevision + 1,
			},
		})),

	setSlotTransform: (id, patch) =>
		set((s) => {
			let updatedSlot: Slot | undefined;
			const nextSlots = s.slots.map((slot) => {
				if (slot.id !== id) return slot;
				updatedSlot = { ...slot, ...patch };
				return updatedSlot;
			});
			if (!s.director.autoKeyframe || !updatedSlot) {
				return { slots: nextSlots };
			}
			const t = Math.round(s.timeline.time * 30) / 30;
			const existing = s.director.slotKeyframes[id] ?? [];
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - t) < 1 / 60);
			const nextKf: SlotTransformKeyframe = {
				id: hitIdx >= 0 ? existing[hitIdx].id : `skf-${crypto.randomUUID().slice(0, 8)}`,
				t,
				position: [...updatedSlot.position],
				rotation: [...updatedSlot.rotation],
				scale: [...updatedSlot.scale],
				ease: hitIdx >= 0 ? existing[hitIdx].ease : "smooth",
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				slots: nextSlots,
				director: {
					...s.director,
					slotKeyframes: { ...s.director.slotKeyframes, [id]: nextList },
				},
			};
		}),

	updateEmbedded: (id, roles, visible) =>
		set((s) => ({
			slots: s.slots.map((slot) => {
				if (slot.id !== id) return slot;
				const embedded = { ...slot.embedded };
				for (const role of roles) {
					if (visible === undefined) delete embedded[role];
					else embedded[role] = visible;
				}
				return { ...slot, embedded };
			}),
		})),

	setSlotWeapon: (id, patch) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id ? { ...slot, weapon: { ...slot.weapon, ...patch } } : slot,
			),
		})),

	setSlotAccessory: (id, patch) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id
					? { ...slot, accessory: { ...slot.accessory, ...patch } }
					: slot,
			),
		})),

	setSlotLocked: (id, locked) =>
		set((s) => ({
			slots: s.slots.map((slot) => (slot.id === id ? { ...slot, locked } : slot)),
		})),

	updateSlotRig: (id, patch) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id ? { ...slot, rig: { ...slot.rig, ...patch } } : slot,
			),
		})),

	setRegionSource: (id, region, source) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id
					? {
							...slot,
							rig: {
								...slot.rig,
								regions: { ...slot.rig.regions, [region]: source },
							},
						}
					: slot,
			),
		})),

	setBoneOverride: (id, bonePath, patch) =>
		set((s) => ({
			slots: s.slots.map((slot) => {
				if (slot.id !== id) return slot;
				const next = { ...slot.rig.overrides };
				if (patch === null) {
					delete next[bonePath];
				} else {
					next[bonePath] = { ...next[bonePath], ...patch };
				}
				return { ...slot, rig: { ...slot.rig, overrides: next } };
			}),
		})),

	resetBoneOverrides: (id) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id
					? { ...slot, rig: { ...slot.rig, overrides: {}, selectedBone: null } }
					: slot,
			),
		})),

	updateSlotRuntime: (id, patch) =>
		set((s) => ({
			runtime: {
				...s.runtime,
				[id]: { ...(s.runtime[id] ?? createDefaultRuntime()), ...patch },
			},
		})),

	applyFormation: (preset, memberIds, clipOverride) => {
		const positions = FORMATION_POSITIONS[preset];
		const { slots, variants } = get();
		const targetCount = memberIds ? Math.min(memberIds.length, 5) : positions.length;
		const pool = variants.filter((v) => !v.isCostume);
		const used = new Set<string>();

		const nextSlots: Slot[] = [];
		const nextRuntime: Record<number, SlotRuntime> = {};
		for (let i = 0; i < targetCount; i++) {
			const id = i + 1;
			const existing = slots[i];
			let actorId = memberIds?.[i] ?? existing?.actor;
			if (!actorId || used.has(actorId)) {
				const pick = pool.find((v) => !used.has(v.id)) ?? variants.find((v) => !used.has(v.id));
				actorId = pick?.id ?? DEFAULT_ACTOR_ID;
			}
			used.add(actorId);
			const pos: Vec3 = positions[i] ? [...positions[i]] : [i * 1.1 - 2.2, 0, 0];
			const slot = createDefaultSlot(
				id,
				actorId,
				pos,
				clipOverride ?? (preset === "coverLine" ? "cover_idle" : "idle"),
			);
			if (preset === "circle") {
				slot.rotation = [0, Math.round((Math.atan2(-pos[0], -pos[2]) * 180) / Math.PI), 0];
			}
			nextSlots.push(slot);
			nextRuntime[id] = get().runtime[id] ?? createDefaultRuntime();
		}

		set((s) => ({
			stage: clearElementSelection(s.stage),
			slots: nextSlots,
			activeId: 1,
			runtime: nextRuntime,
			camera: {
				preset: nextSlots.length > 1 ? "squad" : "threeQuarter",
				revision: s.camera.revision + 1,
			},
		}));
	},

	loadCanonicalSquad: (squad) => {
		const members = squad.memberIds.slice(0, 5);
		if (members.length === 0) return;
		const preset: FormationPresetId =
			members.length === 1
				? "solo"
				: members.length === 2
					? "duo"
					: members.length === 3
						? "trio"
						: "vSquad";
		get().applyFormation(preset, members, "idle");
	},

	randomizeCast: (slotId) => {
		const { variants, slots } = get();
		if (variants.length === 0) return;
		const used = new Set(slots.filter((s) => s.locked).map((s) => s.actor));
		const pickRandom = (): string => {
			const available = variants.filter((v) => !used.has(v.id));
			const list = available.length > 0 ? available : variants;
			const chosen = list[Math.floor(Math.random() * list.length)].id;
			used.add(chosen);
			return chosen;
		};

		set((s) => ({
			slots: s.slots.map((slot) => {
				if (slotId !== undefined && slot.id !== slotId) return slot;
				if (slot.locked) return slot;
				const nextActor = pickRandom();
				return {
					...slot,
					actor: nextActor,
					motion: slot.actor === slot.motion ? nextActor : slot.motion,
					embedded: {},
					rig: { ...slot.rig, overrides: {}, selectedBone: null },
				};
			}),
		}));
	},

	restoreSlotMotionToActor: (id) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id ? { ...slot, motion: slot.actor, clipChain: [] } : slot,
			),
		})),

	addProp: (prop) => {
		const id = `prop-${crypto.randomUUID().slice(0, 8)}`;
		const full: MountedProp = { ...prop, id, status: "loading" };
		set((s) => ({ props: [...s.props, full], selectedProp: id, stage: clearElementSelection(s.stage) }));
		return id;
	},

	updateProp: (id, patch) =>
		set((s) => ({
			props: s.props.map((p) => (p.id === id ? { ...p, ...patch } : p)),
		})),

	updatePropTransform: (id, patch) =>
		set((s) => {
			let updatedProp: MountedProp | undefined;
			const nextProps = s.props.map((p) => {
				if (p.id !== id) return p;
				updatedProp = { ...p, transform: { ...p.transform, ...patch } };
				return updatedProp;
			});
			if (!s.director.autoKeyframe || !updatedProp) {
				return { props: nextProps };
			}
			const t = Math.round(s.timeline.time * 30) / 30;
			const existing = s.director.propKeyframes[id] ?? [];
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - t) < 1 / 60);
			const nextKf: PropTransformKeyframe = {
				id: hitIdx >= 0 ? existing[hitIdx].id : `pkf-${crypto.randomUUID().slice(0, 8)}`,
				t,
				position: [...updatedProp.transform.position],
				rotation: [...updatedProp.transform.rotation],
				scale: [...updatedProp.transform.scale],
				visible: updatedProp.visible,
				ease: hitIdx >= 0 ? existing[hitIdx].ease : "smooth",
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				props: nextProps,
				director: {
					...s.director,
					propKeyframes: { ...s.director.propKeyframes, [id]: nextList },
				},
			};
		}),

	removeProp: (id) =>
		set((s) => ({
			props: s.props.filter((p) => p.id !== id),
			selectedProp: s.selectedProp === id ? null : s.selectedProp,
		})),

	setSelectedProp: (selectedProp) =>
		set((s) => ({
			selectedProp,
			stage: selectedProp ? clearElementSelection(s.stage) : s.stage,
			directorSelection: isObjectSelection(s.directorSelection) ? null : s.directorSelection,
		})),

	updateSlotWalkPath: (id, patch) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id
					? { ...slot, walkPath: { ...slot.walkPath, ...patch } }
					: slot,
			),
		})),

	clearSlotWalkPath: (id) =>
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === id
					? { ...slot, walkPath: { ...createDefaultWalkPath() } }
					: slot,
			),
		})),

	setUserDances: (userDances) => set({ userDances }),

	addUserDance: (dance) =>
		set((s) => ({
			userDances: [dance, ...s.userDances.filter((d) => d.id !== dance.id)],
		})),

	removeUserDance: (id) =>
		set((s) => ({
			userDances: s.userDances.filter((d) => d.id !== id),
			slots: s.slots.map((sl) =>
				sl.motion === id ? { ...sl, motion: sl.actor, clip: "idle" } : sl,
			),
		})),

	updateBeatSync: (patch) =>
		set((s) => ({ beatSync: { ...s.beatSync, ...patch } })),

	setUserStages: (userStages) => set({ userStages }),

	addUserStage: (stage) =>
		set((s) => ({
			userStages: [stage, ...s.userStages.filter((st) => st.id !== stage.id)],
		})),

	removeUserStage: (id) =>
		set((s) => ({
			userStages: s.userStages.filter((st) => st.id !== id),
			stage:
				s.stage.stage3d.activeId === id
					? {
							...s.stage,
							background: "studio",
							stage3d: { ...s.stage.stage3d, ...stageElementDefaults(), activeId: null, status: "idle" },
						}
					: s.stage,
		})),

	updateStage3D: (patch) => {
		if (typeof patch.fogEnabled === "boolean") {
			saveStageFogEnabled(patch.fogEnabled);
		}
		set((s) => ({
			stage: {
				...s.stage,
				stage3d: { ...s.stage.stage3d, ...patch },
			},
		}));
	},

	selectStage3D: (stageId) =>
		set((s) => ({
			stage: {
				...s.stage,
				background: stageId ? "stage3d" : "studio",
				stage3d: {
					...s.stage.stage3d,
					...(s.stage.stage3d.activeId !== stageId && {
						...stageElementDefaults(),
						activeId: stageId,
						activeSpawnId: null,
						status: stageId ? "loading" : "idle",
						error: undefined,
					}),
				},
			},
		})),

	selectStageElement: (selectedElementId) =>
		set((s) => ({
			stage: { ...s.stage, stage3d: { ...s.stage.stage3d, selectedElementId } },
			selectedProp: selectedElementId ? null : s.selectedProp,
			directorSelection: selectedElementId && isObjectSelection(s.directorSelection) ? null : s.directorSelection,
		})),

	updateStageElement: (id, patch) => {
		const { stage, updateStage3D } = get();
		const elements = stage.stage3d.elements;
		const next = { ...createDefaultStageElementOverride(), ...elements?.[id], ...patch };
		next.speed = Math.max(0, Math.min(3, next.speed));
		updateStage3D({ elements: { ...elements, [id]: next } });
	},

	resetStageElement: (id) => {
		const elements = { ...get().stage.stage3d.elements };
		delete elements[id];
		get().updateStage3D({ elements });
	},

	resetAllStageElements: () =>
		get().updateStage3D({
			elements: {},
			selectedElementId: null,
			animPlaying: true,
			animSpeed: 1,
		}),

	setActiveStageScene: (sceneId) =>
		get().updateStage3D({ activeSceneId: sceneId, selectedElementId: null }),

	setAllStageElementsVisible: (visible, filter = "all") => {
		const { stage, updateStage3D } = get();
		const elements = { ...stage.stage3d.elements };
		for (const { id, animated } of stage.stage3d.discoveredElements ?? []) {
			if (filter === "animated" && !animated) continue;
			elements[id] = { ...(elements[id] ?? createDefaultStageElementOverride()), visible };
		}
		updateStage3D({ elements });
	},

	updateStageFx: (patch) =>
		set((s) => ({
			stage: {
				...s.stage,
				fx: { ...s.stage.fx, ...patch },
			},
		})),

	updateCameraRig: (patch) =>
		set((s) => ({
			stage: {
				...s.stage,
				cameraRig: { ...s.stage.cameraRig, ...patch },
			},
		})),

	addCameraKeyframe: (kf) =>
		set((s) => {
			const next: CameraPathKeyframe = {
				...kf,
				id: `camkf-${crypto.randomUUID().slice(0, 8)}`,
			};
			const list = [...s.stage.cameraRig.pathKeyframes, next].sort((a, b) => a.t - b.t);
			return {
				stage: {
					...s.stage,
					cameraRig: { ...s.stage.cameraRig, pathKeyframes: list },
				},
			};
		}),

	removeCameraKeyframe: (id) =>
		set((s) => ({
			stage: {
				...s.stage,
				cameraRig: {
					...s.stage.cameraRig,
					pathKeyframes: s.stage.cameraRig.pathKeyframes.filter((k) => k.id !== id),
				},
			},
		})),

	clearCameraKeyframes: () =>
		set((s) => ({
			stage: {
				...s.stage,
				cameraRig: {
					...s.stage.cameraRig,
					motion: s.stage.cameraRig.motion === "path" ? "off" : s.stage.cameraRig.motion,
					pathKeyframes: [],
				},
			},
		})),

	setDirectorDrawerOpen: (drawerOpen) =>
		set((s) => {
			const { durationSec, durationFixed } = s.director;
			const keeps = durationFixed || (!drawerOpen && hasDirectorContent(s.director));
			const director: DirectorState = {
				...s.director,
				drawerOpen,
				durationSec: keeps
					? durationSec
					: !drawerOpen
						? null
						: durationSec === null && s.timeline.duration < 8
							? 20
							: durationSec,
			};
			return { director };
		}),

	updateDirector: (patch) =>
		set((s) => ({ director: { ...s.director, ...patch } })),

	placeDirectorClips: (slotId, clips, startSec) => {
		const st = get();
		// A resting clip gives way to what's added: it stops there instead of coming back afterwards.
		const resting = !st.director.danceCues.some((c) => c.slotId === slotId);
		const track = resting ? clearSpan(editableCues(st), slotId, startSec, Infinity) : st.director.danceCues;
		const placed = placeClips(track, slotId, clips, startSec);
		set((s) => withCues(s, slotId, placed.cues));
		return placed.ids;
	},

	updateDirectorDanceCue: (id, patch) =>
		set((s) => {
			const cues = editableCues(s);
			const target = cues.find((c) => c.id === id);
			if (!target) return {};
			return withCues(s, target.slotId, cues.map((c) => (c === target ? { ...c, ...patch } : c)));
		}),

	resizeDirectorDanceCue: (id, durationSec, from) =>
		set((s) => {
			const cues = from ?? editableCues(s);
			const target = cues.find((c) => c.id === id);
			return target ? withCues(s, target.slotId, resizeClip(cues, id, durationSec)) : {};
		}),

	splitDirectorDanceCue: (id, atSec) =>
		set((s) => {
			const cues = editableCues(s);
			const target = cues.find((c) => c.id === id);
			if (!target) return {};
			const minPiece = 0.15;
			if (
				atSec <= target.startSec + minPiece ||
				atSec >= target.startSec + target.durationSec - minPiece
			) {
				return {};
			}
			const leftDur = Number((atSec - target.startSec).toFixed(3));
			const right: DirectorDanceCue = {
				...target,
				id: newId("cue"),
				startSec: Number(atSec.toFixed(3)),
				durationSec: Number((target.durationSec - leftDur).toFixed(3)),
				offsetSec: Number(((target.offsetSec ?? 0) + leftDur * (target.speed ?? 1)).toFixed(3)),
			};
			const left = { ...target, durationSec: leftDur };
			return withCues(s, target.slotId, [...cues.filter((c) => c !== target), left, right]);
		}),

	duplicateDirectorDanceCue: (id) =>
		set((s) => {
			const cues = editableCues(s);
			const target = cues.find((c) => c.id === id);
			if (!target) return {};
			const copy: DirectorDanceCue = {
				...target,
				id: newId("cue"),
				startSec: Number((target.startSec + target.durationSec).toFixed(3)),
			};
			return withCues(s, target.slotId, [...cues, copy]);
		}),

	removeDirectorDanceCue: (id) => {
		const st = get();
		const cues = editableCues(st);
		const target = cues.find((c) => c.id === id);
		const slot = st.slots.find((x) => x.id === target?.slotId);
		if (!target || !slot) return;
		const left = cues.filter((c) => c !== target && c.slotId === slot.id);
		const idle = idleClipOf(slot, st);
		if (left.length === 0 && target.motionId === slot.actor && target.clip === idle && !st.director.danceCues.includes(target)) {
			st.notify("ok", "The idle plays whenever nothing else does. Add a dance or motion to replace it.");
			return;
		}
		set((s) => ({
			...withCues(s, slot.id, left),
			// With an empty track they'd go back to the motion picked outside Director, which may well be
			// the one that was just deleted.
			...(left.length === 0 && {
				slots: s.slots.map((x) =>
					x.id === slot.id ? { ...x, motion: x.actor, clip: idle, clipChain: [] } : x,
				),
			}),
		}));
	},

	clearDirectorDanceCues: (slotId) =>
		set((s) => ({
			director: {
				...s.director,
				danceCues:
					slotId === undefined
						? []
						: s.director.danceCues.filter((c) => c.slotId !== slotId),
			},
		})),

	upsertSlotKeyframe: (slotId, kf) =>
		set((s) => {
			const existing = s.director.slotKeyframes[slotId] ?? [];
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - kf.t) < 1 / 60);
			const nextKf: SlotTransformKeyframe = {
				...kf,
				id: hitIdx >= 0 ? existing[hitIdx].id : `skf-${crypto.randomUUID().slice(0, 8)}`,
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				director: {
					...s.director,
					slotKeyframes: { ...s.director.slotKeyframes, [slotId]: nextList },
				},
			};
		}),

	updateSlotKeyframe: (slotId, id, patch) =>
		set((s) => {
			const existing = s.director.slotKeyframes[slotId] ?? [];
			const nextList = existing
				.map((k) => (k.id === id ? { ...k, ...patch } : k))
				.sort((a, b) => a.t - b.t);
			return {
				director: {
					...s.director,
					slotKeyframes: { ...s.director.slotKeyframes, [slotId]: nextList },
				},
			};
		}),

	removeSlotKeyframe: (slotId, id) =>
		set((s) => ({
			director: {
				...s.director,
				slotKeyframes: {
					...s.director.slotKeyframes,
					[slotId]: (s.director.slotKeyframes[slotId] ?? []).filter((k) => k.id !== id),
				},
			},
		})),

	upsertPropKeyframe: (propId, kf) =>
		set((s) => {
			const existing = s.director.propKeyframes[propId] ?? [];
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - kf.t) < 1 / 60);
			const nextKf: PropTransformKeyframe = {
				...kf,
				id: hitIdx >= 0 ? existing[hitIdx].id : `pkf-${crypto.randomUUID().slice(0, 8)}`,
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				director: {
					...s.director,
					propKeyframes: { ...s.director.propKeyframes, [propId]: nextList },
				},
			};
		}),

	updatePropKeyframe: (propId, id, patch) =>
		set((s) => {
			const existing = s.director.propKeyframes[propId] ?? [];
			const nextList = existing
				.map((k) => (k.id === id ? { ...k, ...patch } : k))
				.sort((a, b) => a.t - b.t);
			return {
				director: {
					...s.director,
					propKeyframes: { ...s.director.propKeyframes, [propId]: nextList },
				},
			};
		}),

	removePropKeyframe: (propId, id) =>
		set((s) => ({
			director: {
				...s.director,
				propKeyframes: {
					...s.director.propKeyframes,
					[propId]: (s.director.propKeyframes[propId] ?? []).filter((k) => k.id !== id),
				},
			},
		})),

	setDirectorSelection: (directorSelection) =>
		set((s) => ({
			directorSelection,
			stage: isObjectSelection(directorSelection) ? clearElementSelection(s.stage) : s.stage,
			selectedProp: isObjectSelection(directorSelection) ? null : s.selectedProp,
			ui: showSettings(s.ui, directorSelection),
		})),

	setCameraView: (cameraView) => set({ cameraView }),

	notify: (kind, message) =>
		set((s) => ({ notice: { seq: (s.notice?.seq ?? 0) + 1, kind, message } })),

	addDirectorCamera: (camera) =>
		set((s) => ({
			director: { ...s.director, cameras: [...s.director.cameras, camera] },
			stage: clearElementSelection(s.stage),
			directorSelection: { kind: "camera", id: camera.id },
			selectedProp: null,
			ui: showSettings(s.ui, { kind: "camera", id: camera.id }),
		})),

	poseDirectorCamera: (id, pose, t) => {
		const cam = get().director.cameras.find((c) => c.id === id);
		if (!cam || cam.vmd) return;
		if (cam.keyframes.length === 0 && !get().director.autoKeyframe) {
			get().updateDirectorCamera(id, { pose });
			return;
		}
		const at = cam.keyframes.find((k) => Math.abs(k.t - t) < 1 / 60);
		get().upsertDirectorCameraKeyframe(id, {
			...pose,
			t,
			label: at?.label ?? `Shot ${cam.keyframes.length + 1}`,
			ease: at?.ease ?? "smooth",
		});
	},

	setTetherCamera: (tetherCameraId) => set({ tetherCameraId }),

	setTimelineLength: (sec) =>
		set((s) => ({
			director: {
				...s.director,
				durationSec: sec === null ? null : Math.max(0.5, Math.min(MAX_TIMELINE_SEC, sec)),
				durationFixed: sec !== null,
			},
		})),

	updateDirectorCamera: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				cameras: s.director.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)),
			},
		})),

	removeDirectorCamera: (id) =>
		set((s) => ({
			director: { ...s.director, ...removeCamera(s.director, id) },
			directorSelection: null,
			cameraView:
				s.cameraView.kind === "camera" && s.cameraView.id === id ? { kind: "live" } : s.cameraView,
		})),

	upsertDirectorCameraKeyframe: (cameraId, kf) =>
		set((s) => ({
			director: {
				...s.director,
				cameras: s.director.cameras.map((c) =>
					c.id === cameraId ? { ...c, keyframes: upsertByTime(c.keyframes, kf, "dcam") } : c,
				),
			},
		})),

	updateDirectorCameraKeyframe: (cameraId, id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				cameras: s.director.cameras.map((c) =>
					c.id === cameraId
						? {
								...c,
								keyframes: sortByTime(c.keyframes.map((k) => (k.id === id ? { ...k, ...patch } : k))),
							}
						: c,
				),
			},
		})),

	removeDirectorCameraKeyframe: (cameraId, id) =>
		set((s) => ({
			director: {
				...s.director,
				cameras: s.director.cameras.map((c) => {
					if (c.id !== cameraId) return c;
					const gone = c.keyframes.find((k) => k.id === id);
					const keyframes = c.keyframes.filter((k) => k.id !== id);
					// Losing its last keyframe leaves the camera standing where that keyframe was.
					const pose =
						keyframes.length === 0 && gone
							? { position: gone.position, target: gone.target, fov: gone.fov, roll: gone.roll }
							: c.pose;
					return { ...c, keyframes, pose };
				}),
			},
		})),

	cutToCamera: (cameraId, t) =>
		set((s) => ({
			director: {
				...s.director,
				cameraTrackEnabled: true,
				cameraCuts: upsertByTime(s.director.cameraCuts, { t, cameraId, blendSec: 0 }, "cut"),
			},
		})),

	updateCameraCut: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				cameraCuts: sortByTime(
					s.director.cameraCuts.map((c) => (c.id === id ? { ...c, ...patch } : c)),
				),
			},
		})),

	removeCameraCut: (id) =>
		set((s) => ({
			director: { ...s.director, cameraCuts: s.director.cameraCuts.filter((c) => c.id !== id) },
		})),

	addDirectorItem: (item) =>
		set((s) => ({
			director: { ...s.director, items: [...s.director.items, item] },
			stage: clearElementSelection(s.stage),
			directorSelection: { kind: "item", id: item.id },
			selectedProp: null,
			ui: showSettings(s.ui, { kind: "item", id: item.id }),
		})),

	updateDirectorItem: (id, change) =>
		set((s) => ({
			director: {
				...s.director,
				items: s.director.items.map((i) => (i.id === id ? change(i) : i)),
			},
		})),

	poseDirectorItem: (id, patch, t) =>
		get().updateDirectorItem(id, (item) =>
			item.keyframes.length > 0 || get().director.autoKeyframe
				? withItemKey(item, patch, t)
				: withRestingPose(item, patch),
		),

	keyDirectorItem: (id, t) => get().updateDirectorItem(id, (item) => withItemKey(item, {}, t)),

	duplicateDirectorItem: (id) => {
		const item = get().director.items.find((i) => i.id === id);
		if (item) get().addDirectorItem(duplicateItem(item));
	},

	removeDirectorItem: (id) =>
		set((s) => ({
			director: { ...s.director, items: s.director.items.filter((i) => i.id !== id) },
			directorSelection: isObjectSelection(s.directorSelection) ? null : s.directorSelection,
		})),

	removeDirectorSelection: () => {
		const st = get();
		const sel = st.directorSelection;
		if (!sel) return;
		set({ directorSelection: null });
		switch (sel.kind) {
			case "cue":
				return st.removeDirectorDanceCue(sel.id);
			case "slotKf":
				return st.removeSlotKeyframe(sel.slotId, sel.id);
			case "propKf":
				return st.removePropKeyframe(sel.propId, sel.id);
			case "camera":
				return st.removeDirectorCamera(sel.id);
			case "camKf":
				return st.removeDirectorCameraKeyframe(sel.cameraId, sel.id);
			case "cut":
				return st.removeCameraCut(sel.id);
			case "item":
				return st.removeDirectorItem(sel.id);
			case "itemKf":
				return st.updateDirectorItem(sel.itemId, (item) => withoutItemKey(item, sel.id));
			case "stageKf":
				return st.removeStageKeyframe(sel.id);
			case "fxKf":
				return st.removeFxKeyframe(sel.id);
			case "marker":
				return st.removeTimelineMarker(sel.id);
			default: {
				const _exhaustive: never = sel;
				return _exhaustive;
			}
		}
	},

	upsertStageKeyframe: (kf) =>
		set((s) => {
			const existing = s.director.stageKeyframes;
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - kf.t) < 1 / 60);
			const nextKf: StageKeyframe = {
				...kf,
				id: hitIdx >= 0 ? existing[hitIdx].id : `stgkf-${crypto.randomUUID().slice(0, 8)}`,
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				director: { ...s.director, stageKeyframes: nextList },
			};
		}),

	updateStageKeyframe: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				stageKeyframes: s.director.stageKeyframes
					.map((k) => (k.id === id ? { ...k, ...patch } : k))
					.sort((a, b) => a.t - b.t),
			},
		})),

	removeStageKeyframe: (id) =>
		set((s) => ({
			director: {
				...s.director,
				stageKeyframes: s.director.stageKeyframes.filter((k) => k.id !== id),
			},
		})),

	upsertFxKeyframe: (kf) =>
		set((s) => {
			const existing = s.director.fxKeyframes;
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - kf.t) < 1 / 60);
			const nextKf: StageFxKeyframe = {
				...kf,
				id: hitIdx >= 0 ? existing[hitIdx].id : `fxkf-${crypto.randomUUID().slice(0, 8)}`,
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				director: { ...s.director, fxKeyframes: nextList },
			};
		}),

	updateFxKeyframe: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				fxKeyframes: s.director.fxKeyframes
					.map((k) => (k.id === id ? { ...k, ...patch } : k))
					.sort((a, b) => a.t - b.t),
			},
		})),

	removeFxKeyframe: (id) =>
		set((s) => ({
			director: {
				...s.director,
				fxKeyframes: s.director.fxKeyframes.filter((k) => k.id !== id),
			},
		})),

	addTimelineMarker: (marker) =>
		set((s) => ({
			director: {
				...s.director,
				markers: [
					...s.director.markers,
					{ ...marker, id: `mrk-${crypto.randomUUID().slice(0, 8)}` },
				].sort((a, b) => a.t - b.t),
			},
		})),

	updateTimelineMarker: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				markers: s.director.markers
					.map((m) => (m.id === id ? { ...m, ...patch } : m))
					.sort((a, b) => a.t - b.t),
			},
		})),

	removeTimelineMarker: (id) =>
		set((s) => ({
			director: {
				...s.director,
				markers: s.director.markers.filter((m) => m.id !== id),
			},
		})),

	clearAllDirectorTracks: () =>
		set((s) => ({
			director: {
				...createDefaultDirector(),
				drawerOpen: s.director.drawerOpen,
			},
			directorSelection: null,
			cameraView: { kind: "live" },
		})),

	updateStage: (patch) =>
		set((s) => ({ stage: { ...s.stage, ...patch } })),

	triggerCameraPreset: (preset) =>
		set((s) => ({ camera: { preset, revision: s.camera.revision + 1 } })),

	updateTimeline: (patch) =>
		set((s) => ({ timeline: { ...s.timeline, ...patch } })),

	seekTimeline: (time) =>
		set((s) => {
			const clamped = Math.max(0, Math.min(s.timeline.duration, time));
			return {
				timeline: {
					...s.timeline,
					time: clamped,
					seekRevision: s.timeline.seekRevision + 1,
				},
			};
		}),

	stepTimelineFrame: (deltaFrames) => {
		const { timeline } = get();
		const step = deltaFrames / 30;
		const minT = timeline.trimStart;
		const maxT = Math.max(minT, timeline.trimEnd);
		const next = Math.max(minT, Math.min(maxT, timeline.time + step));
		set((s) => ({
			timeline: {
				...s.timeline,
				playing: false,
				time: next,
				seekRevision: s.timeline.seekRevision + 1,
			},
		}));
	},

	setViewport: (viewport) => set({ viewport }),

	updateExportSettings: (patch) =>
		set((s) => ({ exportSettings: { ...s.exportSettings, ...patch } })),

	setSceneBridge: (sceneBridge) => set({ sceneBridge }),

	exportActivePoseJson: () => {
		const { slots, activeId, timeline } = get();
		const slot = slots.find((s) => s.id === activeId);
		if (!slot) return null;
		return {
			schema: "enikk-chibi-pose/v1",
			exportedAt: new Date().toISOString(),
			actor: slot.actor,
			motion: slot.motion,
			clip: slot.clip,
			time: timeline.time,
			rig: structuredClone(slot.rig),
		};
	},

	importActivePoseJson: (pose) => {
		if (pose.schema !== "enikk-chibi-pose/v1") return;
		const { activeId } = get();
		set((s) => ({
			slots: s.slots.map((slot) =>
				slot.id === activeId
					? {
							...slot,
							motion: pose.motion || slot.motion,
							clip: pose.clip || slot.clip,
							rig: { ...createDefaultRig(), ...pose.rig },
						}
					: slot,
			),
			timeline: {
				...s.timeline,
				playing: false,
				time: typeof pose.time === "number" ? pose.time : s.timeline.time,
				seekRevision: s.timeline.seekRevision + 1,
			},
		}));
	},

	exportSceneJson: () => {
		const { slots, props, stage, timeline, director } = get();
		const {
			discoveredElements: _runtime,
			discoveredScenes: _runtimeScenes,
			selectedElementId: _selectedEl,
			...stage3d
		} = stage.stage3d;
		return {
			schema: "enikk-chibi-scene/v1",
			exportedAt: new Date().toISOString(),
			slots: structuredClone(slots),
			props: props.map(({ status: _s, error: _e, ...rest }) => structuredClone(rest)),
			stage: structuredClone({ ...stage, stage3d }),
			timeline: {
				time: timeline.time,
				trimStart: timeline.trimStart,
				trimEnd: timeline.trimEnd,
				speed: timeline.speed,
				loop: timeline.loop,
				chainSequence: timeline.chainSequence,
			},
			director: structuredClone(director),
		};
	},

	importSceneJson: (scene) => {
		if (scene.schema !== "enikk-chibi-scene/v1" || !Array.isArray(scene.slots) || scene.slots.length === 0) {
			return;
		}
		const runtime: Record<number, SlotRuntime> = {};
		for (const slot of scene.slots) {
			runtime[slot.id] = createDefaultRuntime();
		}
		set((s) => ({
			slots: scene.slots.map((slot) => ({
				...createDefaultSlot(slot.id, slot.actor),
				...slot,
				rig: { ...createDefaultRig(), ...slot.rig },
				walkPath: { ...createDefaultWalkPath(), ...slot.walkPath },
			})),
			activeId: scene.slots[0].id,
			runtime,
			props: (scene.props ?? []).map((p) => ({ ...p, status: "loading" })),
			stage: {
				...s.stage,
				...scene.stage,
				stage3d: {
					...createDefaultStage3D(),
					...scene.stage?.stage3d,
					discoveredElements: s.stage.stage3d.activeId === scene.stage?.stage3d?.activeId
						? s.stage.stage3d.discoveredElements : [],
					discoveredScenes: s.stage.stage3d.activeId === scene.stage?.stage3d?.activeId
						? s.stage.stage3d.discoveredScenes : [],
				},
				fx: { ...createDefaultStageFx(), ...scene.stage?.fx },
				cameraRig: { ...createDefaultCameraRig(), ...scene.stage?.cameraRig },
			},
			timeline: {
				...s.timeline,
				...scene.timeline,
				seekRevision: s.timeline.seekRevision + 1,
			},
			director: closedInSimpleMode(s.ui, restoreDirector(scene.director)),
			directorSelection: null,
			cameraView: { kind: "live" },
		}));
	},
}));

// Opening Director, adding to it, clearing it or loading a scene can all change what an export is of.
useStudioStore.subscribe((s, before) => {
	if (s.director === before.director) return;
	const subject = subjectOf(s.director);
	if (subject !== s.exportSubject) useStudioStore.setState(exportSettingsFor(s, subject));
});
