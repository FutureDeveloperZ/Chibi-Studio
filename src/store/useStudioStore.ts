import { create } from "zustand";
import type {
	ActorFilters,
	BeatSyncState,
	BodyRegion,
	BoneOverride,
	CameraPathKeyframe,
	CameraPreset,
	CameraRigSettings,
	CaptureFrameCallbacks,
	CustomDanceEntry,
	CustomStage3DEntry,
	DirectorCameraKeyframe,
	DirectorDanceCue,
	DirectorState,
	ExportSettings,
	FormationPresetId,
	GalleryAlbum,
	GizmoMode,
	LeftMode,
	LocalModelEntry,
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

export function createDefaultStage3D(): Stage3DSettings {
	return {
		activeId: null,
		scale: 1,
		floorOffset: 0,
		rotationY: 0,
		exposure: 1,
		fogEnabled: true,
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

export function createDefaultDirector(): DirectorState {
	return {
		drawerOpen: false,
		durationSec: null,
		autoKeyframe: false,
		snap: true,
		cameraTrackEnabled: true,
		danceCues: [],
		slotKeyframes: {},
		propKeyframes: {},
		cameraKeyframes: [],
		stageKeyframes: [],
		fxKeyframes: [],
		markers: [],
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
	exportSettings: ExportSettings;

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
	updateStageFx: (patch: Partial<StageFxSettings>) => void;
	updateCameraRig: (patch: Partial<CameraRigSettings>) => void;
	addCameraKeyframe: (kf: Omit<CameraPathKeyframe, "id">) => void;
	removeCameraKeyframe: (id: string) => void;
	clearCameraKeyframes: () => void;
	setDirectorDrawerOpen: (open: boolean) => void;
	updateDirector: (patch: Partial<DirectorState>) => void;
	addDirectorDanceCue: (cue: Omit<DirectorDanceCue, "id">) => string;
	updateDirectorDanceCue: (id: string, patch: Partial<Omit<DirectorDanceCue, "id">>) => void;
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
	upsertDirectorCameraKeyframe: (kf: Omit<DirectorCameraKeyframe, "id">) => void;
	updateDirectorCameraKeyframe: (id: string, patch: Partial<Omit<DirectorCameraKeyframe, "id">>) => void;
	removeDirectorCameraKeyframe: (id: string) => void;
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
		fps: 30,
		background: "transparent",
		solidColor: "#101112",
		alphaCutoff: 128,
		quality: "balanced",
		showViewfinder: false,
		includeAudio: true,
	},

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

	setActiveId: (activeId) => set({ activeId, selectedProp: null }),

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
		set((s) => ({ props: [...s.props, full], selectedProp: id }));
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

	setSelectedProp: (selectedProp) => set({ selectedProp }),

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
							stage3d: { ...s.stage.stage3d, activeId: null, status: "idle" },
						}
					: s.stage,
		})),

	updateStage3D: (patch) =>
		set((s) => ({
			stage: {
				...s.stage,
				stage3d: { ...s.stage.stage3d, ...patch },
			},
		})),

	selectStage3D: (stageId) =>
		set((s) => ({
			stage: {
				...s.stage,
				background: stageId ? "stage3d" : "studio",
				stage3d: {
					...s.stage.stage3d,
					activeId: stageId,
					activeSpawnId: null,
					status: stageId ? "loading" : "idle",
					error: undefined,
				},
			},
		})),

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
			const hasAny =
				s.director.danceCues.length > 0 ||
				s.director.cameraKeyframes.length > 0 ||
				s.director.stageKeyframes.length > 0 ||
				s.director.fxKeyframes.length > 0 ||
				s.director.markers.length > 0 ||
				Object.values(s.director.slotKeyframes).some((l) => l.length > 0) ||
				Object.values(s.director.propKeyframes).some((l) => l.length > 0);
			return {
				director: {
					...s.director,
					drawerOpen,
					durationSec: drawerOpen
						? s.director.durationSec === null && s.timeline.duration < 8
							? 20
							: s.director.durationSec
						: hasAny
							? s.director.durationSec
							: null,
				},
			};
		}),

	updateDirector: (patch) =>
		set((s) => ({ director: { ...s.director, ...patch } })),

	addDirectorDanceCue: (cue) => {
		const id = `cue-${crypto.randomUUID().slice(0, 8)}`;
		set((s) => {
			const next: DirectorDanceCue = { ...cue, id };
			return {
				director: {
					...s.director,
					danceCues: [...s.director.danceCues, next].sort((a, b) => a.startSec - b.startSec),
				},
			};
		});
		return id;
	},

	updateDirectorDanceCue: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				danceCues: s.director.danceCues
					.map((c) => (c.id === id ? { ...c, ...patch } : c))
					.sort((a, b) => a.startSec - b.startSec),
			},
		})),

	splitDirectorDanceCue: (id, atSec) =>
		set((s) => {
			const target = s.director.danceCues.find((c) => c.id === id);
			if (!target) return {};
			const minPiece = 0.15;
			if (
				atSec <= target.startSec + minPiece ||
				atSec >= target.startSec + target.durationSec - minPiece
			) {
				return {};
			}
			const leftDur = Number((atSec - target.startSec).toFixed(3));
			const rightDur = Number((target.durationSec - leftDur).toFixed(3));
			const speed = target.speed ?? 1;
			const leftCue: DirectorDanceCue = { ...target, durationSec: leftDur };
			const rightCue: DirectorDanceCue = {
				...target,
				id: `cue-${crypto.randomUUID().slice(0, 8)}`,
				startSec: Number(atSec.toFixed(3)),
				durationSec: rightDur,
				offsetSec: Number(((target.offsetSec ?? 0) + leftDur * speed).toFixed(3)),
			};
			return {
				director: {
					...s.director,
					danceCues: [
						...s.director.danceCues.filter((c) => c.id !== id),
						leftCue,
						rightCue,
					].sort((a, b) => a.startSec - b.startSec),
				},
			};
		}),

	duplicateDirectorDanceCue: (id) =>
		set((s) => {
			const target = s.director.danceCues.find((c) => c.id === id);
			if (!target) return {};
			const copy: DirectorDanceCue = {
				...target,
				id: `cue-${crypto.randomUUID().slice(0, 8)}`,
				startSec: Number((target.startSec + target.durationSec).toFixed(3)),
			};
			return {
				director: {
					...s.director,
					danceCues: [...s.director.danceCues, copy].sort((a, b) => a.startSec - b.startSec),
				},
			};
		}),

	removeDirectorDanceCue: (id) =>
		set((s) => ({
			director: {
				...s.director,
				danceCues: s.director.danceCues.filter((c) => c.id !== id),
			},
		})),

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

	upsertDirectorCameraKeyframe: (kf) =>
		set((s) => {
			const existing = s.director.cameraKeyframes;
			const hitIdx = existing.findIndex((k) => Math.abs(k.t - kf.t) < 1 / 60);
			const nextKf: DirectorCameraKeyframe = {
				...kf,
				id: hitIdx >= 0 ? existing[hitIdx].id : `dcam-${crypto.randomUUID().slice(0, 8)}`,
			};
			const nextList =
				hitIdx >= 0
					? existing.map((k, idx) => (idx === hitIdx ? nextKf : k))
					: [...existing, nextKf].sort((a, b) => a.t - b.t);
			return {
				director: {
					...s.director,
					cameraTrackEnabled: true,
					cameraKeyframes: nextList,
				},
			};
		}),

	updateDirectorCameraKeyframe: (id, patch) =>
		set((s) => ({
			director: {
				...s.director,
				cameraKeyframes: s.director.cameraKeyframes
					.map((k) => (k.id === id ? { ...k, ...patch } : k))
					.sort((a, b) => a.t - b.t),
			},
		})),

	removeDirectorCameraKeyframe: (id) =>
		set((s) => ({
			director: {
				...s.director,
				cameraKeyframes: s.director.cameraKeyframes.filter((k) => k.id !== id),
			},
		})),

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
		return {
			schema: "enikk-chibi-scene/v1",
			exportedAt: new Date().toISOString(),
			slots: structuredClone(slots),
			props: props.map(({ status: _s, error: _e, ...rest }) => structuredClone(rest)),
			stage: structuredClone(stage),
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
				stage3d: { ...createDefaultStage3D(), ...scene.stage?.stage3d },
				fx: { ...createDefaultStageFx(), ...scene.stage?.fx },
				cameraRig: { ...createDefaultCameraRig(), ...scene.stage?.cameraRig },
			},
			timeline: {
				...s.timeline,
				...scene.timeline,
				seekRevision: s.timeline.seekRevision + 1,
			},
			director: scene.director
				? { ...createDefaultDirector(), ...scene.director }
				: createDefaultDirector(),
		}));
	},
}));
