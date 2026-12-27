export type SiteTheme = "black" | "light";
export type LeftMode = "characters" | "motions" | "dances" | "lineup" | "props" | "gallery";
export type RightTab = "adjust" | "stage" | "export";
export type GizmoMode = "off" | "move" | "rotate" | "scale";
export type CameraPreset =
	| "front"
	| "threeQuarter"
	| "side"
	| "back"
	| "face"
	| "squad"
	| "reset"
	| "fitCrop"
	| "frame";
export type ShadingMode = "unlit" | "softLit" | "animeCel" | "wireframe";
export type StageBackground =
	| "studio"
	| "transparent"
	| "solid"
	| "chroma"
	| "gallery"
	| "stage3d";
export type LookAtTarget = "off" | "camera" | number;
export type WalkPathLoopMode = "loop" | "pingpong" | "once";
export type DanceFormat = "builtin" | "vmd" | "bvh" | "fbx" | "glb";
export type BuiltInStage3DId =
	| "ark-concert"
	| "outpost-deck"
	| "starlight-rooftop"
	| "cyber-dome";
export type StageParticleMode = "off" | "sparkles" | "snow" | "confetti" | "hearts";
export type CameraMotionMode =
	| "off"
	| "orbit"
	| "sway"
	| "crane"
	| "spiral"
	| "breathe"
	| "path";
export type CameraShakeMode = "off" | "handheld" | "beatKick" | "quake";
export type CameraTrackMode = "off" | "aim" | "ride";
export type BodyRegion =
	| "head"
	| "face"
	| "leftArm"
	| "rightArm"
	| "torso"
	| "legs"
	| "weapon";
export type RegionSource = "motionB" | "actorA" | "rest";
export type RootMode = "ground-scaled" | "prop-locked";
export type DanceRigTarget = "body" | "companion" | "both";
export type AlignFrontMode = "clip" | "character";
export type PartSourceKind = "actorA" | "motionB" | "donorC" | "hidden";
export type ExportFormat = "still" | "gif" | "png" | "mp4" | "webm";
export type ExportAspect = "free" | "1:1" | "4:3" | "16:9" | "9:16" | "custom";
export type GifQuality = "fast" | "balanced" | "crisp";

export type Vec3 = [number, number, number];

export interface Transform3D {
	position: Vec3;
	rotation: Vec3; // Euler degrees
	scale: Vec3;
}

export interface BoneOverride {
	source?: string;
	muted?: boolean;
	rotation?: Vec3; // Euler degrees offset
}

export interface SpringSettings {
	enabled: boolean;
	stiffness: number; // 0..100
	damping: number; // 0..100
	wind: number; // 0..100
}

export interface RigSettings {
	rootMode: RootMode;
	danceRigTarget: DanceRigTarget;
	alignFront: AlignFrontMode;
	mirror: boolean;
	offset: Vec3;
	armSpread: number; // 0..30 deg
	lookAt: LookAtTarget;
	lookAtStrength: number; // 0..100
	regions: Record<BodyRegion, RegionSource>;
	secondaryClip: string;
	spring: SpringSettings;
	overrides: Record<string, BoneOverride>;
	selectedBone: string | null;
}

export interface WalkPathConfig {
	enabled: boolean;
	waypoints: Vec3[]; // world-space control points (snapped to stage ground Y)
	speed: number; // m/s (0.3 .. 4.0)
	autoGait: boolean; // auto switch/blend walk vs run & match cadence to ground speed
	facePath: boolean; // smoothly turn to face path tangent
	loopMode: WalkPathLoopMode;
	footIk: boolean; // 2-bone analytical leg IK grounding on slopes/stages
}

export interface CustomDanceEntry {
	id: string; // "dance:builtin:<slug>" or "dance:user:<hash>"
	name: string;
	category: "builtin" | "imported";
	format: DanceFormat;
	bpm: number;
	duration: number;
	tags: string[];
	energy: number; // 0..1
	bytes?: number;
	createdAt?: number;
}

export interface BeatSyncState {
	enabled: boolean;
	sourceBpm: number | null;
	manualBpm: number;
	offsetSec: number;
	confidence: number;
	detecting: boolean;
	activeTrackKey: string | null;
}

export interface Stage3DSpawn {
	id: string;
	name: string;
	pos: Vec3;
	facingDeg: number;
	cameraMaxDist?: number;
}

export interface Stage3DPackMeta {
	schemaVersion: 1;
	id: string;
	name: string;
	game?: string;
	credit?: string;
	glb: string;
	scale?: number;
	spawns?: Stage3DSpawn[];
	bounds?: { walkRadius?: number; ceilingY?: number; far?: number };
	lighting?: {
		mode?: "unlit" | "baked" | "pbr";
		night?: boolean;
		exposure?: number;
		characterTint?: Vec3;
		sunDir?: Vec3;
		ambient?: Vec3;
	};
	fog?: { enabled?: boolean; color?: string; near?: number; far?: number };
	skybox?: { type?: "equirect" | "glb-node" | "none"; file?: string; node?: string; radius?: number };
	grounding?: {
		walkableNames?: string[];
		ignoreNames?: string[];
		ignoreMaterials?: string[];
		maxSlopeDeg?: number;
	};
}

export interface CustomStage3DEntry {
	id: string; // "stage3d:user:<hash>"
	name: string;
	game: string;
	format: "glb" | "fbx" | "obj" | "pack";
	bytes: number;
	createdAt: number;
	meta?: Stage3DPackMeta;
}

export interface Stage3DSettings {
	activeId: string | null; // BuiltInStage3DId | "stage3d:user:<hash>" | null
	scale: number;
	floorOffset: number;
	rotationY: number;
	exposure: number;
	fogEnabled: boolean;
	fogColor: string;
	fogDensity: number; // 0..100
	activeSpawnId: string | null;
	activeName?: string;
	loadedBytes?: number;
	totalBytes?: number;
	status: "idle" | "loading" | "ready" | "error";
	error?: string;
}

export interface StageFxSettings {
	spotlights: boolean;
	lasers: boolean;
	equalizer: boolean;
	beatRings: boolean;
	ledFloor: boolean;
	discoBall: boolean;
	particles: StageParticleMode;
	intensity: number; // 0..100
	beatReactive: boolean;
}

export interface CameraPathKeyframe {
	id: string;
	label: string;
	t: number; // normalized 0..1 along timeline duration
	position: Vec3;
	target: Vec3;
	fov: number;
}

export interface CameraRigSettings {
	fov: number; // 12..100 deg (default 38)
	motion: CameraMotionMode;
	motionSpeed: number; // 0.1 .. 3.0
	shake: CameraShakeMode;
	shakeIntensity: number; // 0..100
	trackMode: CameraTrackMode;
	trackBone: "body" | "head" | "hips";
	keepSize: boolean;
	pathKeyframes: CameraPathKeyframe[];
}

export type KeyframeEase =
	| "smooth"
	| "ease"
	| "linear"
	| "in"
	| "out"
	| "hold"
	| "back"
	| "bounce"
	| "elastic";

export interface DirectorDanceCue {
	id: string;
	slotId: number;
	startSec: number;
	durationSec: number;
	motionId: string; // NKAS variantId or "dance:..."
	clip: string;
	label?: string;
	speed?: number; // 0.25..2.5 (default 1)
	offsetSec?: number; // trim start offset into clip/dance
	loop?: boolean; // default true
	blendSec: number;
}

export interface SlotTransformKeyframe {
	id: string;
	t: number; // seconds
	position: Vec3;
	rotation: Vec3;
	scale: Vec3;
	ease: KeyframeEase;
}

export interface PropTransformKeyframe {
	id: string;
	t: number; // seconds
	position: Vec3;
	rotation: Vec3;
	scale: Vec3;
	visible: boolean;
	ease: KeyframeEase;
}

export interface DirectorCameraKeyframe {
	id: string;
	t: number; // seconds
	label: string;
	position: Vec3;
	target: Vec3;
	fov: number;
	ease: KeyframeEase;
}

export interface StageKeyframe {
	id: string;
	t: number; // seconds
	animeAngle: number;
	exposure: number;
	fogDensity: number;
	ease: KeyframeEase;
}

export interface StageFxKeyframe {
	id: string;
	t: number; // seconds
	spotlights: boolean;
	lasers: boolean;
	equalizer: boolean;
	beatRings: boolean;
	ledFloor: boolean;
	discoBall: boolean;
	particles: StageParticleMode;
	intensity: number; // 10..100
	ease: KeyframeEase;
}

export interface TimelineMarker {
	id: string;
	t: number; // seconds
	label: string;
	color?: string;
}

export interface DirectorState {
	/** Hidden by default — clicking Director opens the multi-track NLE timeline */
	drawerOpen: boolean;
	/** Optional fixed timeline length in seconds (null = auto-fit from active clips/cues/keyframes) */
	durationSec: number | null;
	autoKeyframe: boolean;
	snap: boolean;
	cameraTrackEnabled: boolean;
	danceCues: DirectorDanceCue[];
	slotKeyframes: Record<number, SlotTransformKeyframe[]>;
	propKeyframes: Record<string, PropTransformKeyframe[]>;
	cameraKeyframes: DirectorCameraKeyframe[];
	stageKeyframes: StageKeyframe[];
	fxKeyframes: StageFxKeyframe[];
	markers: TimelineMarker[];
}

export interface PartSwapConfig {
	source: PartSourceKind;
	donorId: string | null;
	position: Vec3;
	rotation: Vec3;
	scale: number;
}

export interface Slot {
	id: number;
	actor: string; // variantId (e.g. "c010_00") or "local:<id>"
	motion: string; // variantId providing animation
	clip: string; // active clip name
	clipChain: string[]; // optional ordered chain of clips
	position: Vec3;
	rotation: Vec3; // Euler degrees
	scale: Vec3;
	embedded: Record<string, boolean>; // mesh role -> visible
	weapon: PartSwapConfig;
	accessory: PartSwapConfig;
	rig: RigSettings;
	walkPath: WalkPathConfig;
	locked: boolean;
}

export interface ClipSummary {
	frames: number;
	duration: number;
	fps: number;
	loop: boolean;
	humanoid?: boolean;
}

export interface MeshRoleInfo {
	name: string;
	role: string;
	verts: number;
	tris: number;
}

export interface CompanionRigInfo {
	prefix: string;
	label: string;
	hipsPath: string;
	meshRole?: string;
}

export interface StowedPropInfo {
	key: string;
	bonePath: string;
	label: string;
	stowedPos?: Vec3;
	/** True when native hands-free clips shrink this bone away (auto-hides during dances). */
	autoStow?: boolean;
}

export interface SlotRuntime {
	status: "idle" | "loading" | "ready" | "error";
	progress: number;
	loadedBytes: number;
	totalBytes: number;
	error?: string;
	actorClips: string[];
	localActorClips?: Record<string, ClipSummary>;
	motionClips: string[];
	clipMeta: Record<string, ClipSummary>;
	bones: string[];
	sourceBones: string[];
	meshRoles: MeshRoleInfo[];
	companionRigs: CompanionRigInfo[];
	stowedProps: StowedPropInfo[];
	springBoneCount: number;
	pickupOffset: [number, number]; // [across, height]
}

export interface MountedProp {
	id: string;
	label: string;
	sourceType: "nkas" | "local";
	variantId?: string;
	meshRole?: string; // role or node name, or "all"
	localFileId?: string;
	slotId: number | null; // null = world origin
	bone: string; // "" = slot root or world
	visible: boolean;
	transform: Transform3D;
	status: "loading" | "ready" | "error";
	error?: string;
}

export interface NkasPartManifest {
	role: string;
	node: string;
	verts: number;
	tris: number;
	bones: number;
	material: string;
	skinned: boolean;
}

export interface NkasChibiVariant {
	id: string;
	character: string;
	variant: string;
	name: string;
	baseName: string;
	costumeName: string | null;
	isCostume: boolean;
	isNew: boolean;
	pack: string;
	packBytes: number;
	root: string;
	hips: string | null;
	frontYaw: number;
	clips: Record<string, ClipSummary>;
	parts: NkasPartManifest[];
	manufacturer: string;
	manufacturerOs: boolean;
	squad: string;
	weapon: string;
	element: string;
	burst: string;
	className: string;
	rarity: string;
	colorPrimary: string;
	colorSecondary: string;
	thumbUrl: string;
	thumbFallbackUrl: string;
	portraitUrl: string;
	searchText: string;
}

export interface SquadGroup {
	name: string;
	manufacturer: string;
	memberIds: string[]; // base variantIds ("_00" preferred)
}

export interface GalleryAlbum {
	name: string;
	category: string;
	images: string[];
}

export interface JukeboxTrack {
	id: number;
	bgm: string;
	name: string;
	artist: string;
	theme: number;
	isLoop: boolean;
	playTime: number;
	albumName: string;
	coverUrl: string;
	bgColor: string;
}

export interface ActorFilters {
	manufacturers: string[];
	weapons: string[];
	elements: string[];
	bursts: string[];
	squad: string;
	variantMode: "all" | "base" | "costumes";
}

export interface StageSettings {
	shading: ShadingMode;
	animeAngle: number;
	animeShade: number;
	animeShine: number;
	animeRim: number;
	animeExposure: number;
	outline: boolean;
	outlineWidth: number;
	outlineColor: string;
	background: StageBackground;
	solidColor: string;
	galleryUrl: string | null;
	galleryLabel: string | null;
	floorGrid: boolean;
	shadow: boolean;
	stage3d: Stage3DSettings;
	fx: StageFxSettings;
	cameraRig: CameraRigSettings;
}

export interface TimelineState {
	playing: boolean;
	loop: boolean;
	speed: number;
	time: number;
	duration: number;
	trimStart: number;
	trimEnd: number;
	chainSequence: boolean;
	seekRevision: number;
}

export interface ExportSettings {
	aspect: ExportAspect;
	customWidth: number;
	customHeight: number;
	resolution: "original" | number;
	fps: 15 | 24 | 30 | 60;
	background: "stage" | "transparent" | "solid";
	solidColor: string;
	alphaCutoff: number;
	quality: GifQuality;
	showViewfinder: boolean;
	includeAudio: boolean;
}

export interface ViewportMetrics {
	width: number;
	height: number;
	dpr: number;
}

export interface PoseExportJson {
	schema: "enikk-chibi-pose/v1";
	exportedAt: string;
	actor: string;
	motion: string;
	clip: string;
	time: number;
	rig: RigSettings;
}

export interface SceneExportJson {
	schema: "enikk-chibi-scene/v1";
	exportedAt: string;
	slots: Slot[];
	props: Omit<MountedProp, "status" | "error">[];
	stage: StageSettings;
	timeline: Pick<TimelineState, "time" | "trimStart" | "trimEnd" | "speed" | "loop" | "chainSequence">;
	director?: DirectorState;
}

export interface LocalModelEntry {
	id: string; // "local:<uuid>"
	name: string;
	file: File;
	size: number;
}

export type FormationPresetId =
	| "solo"
	| "duo"
	| "trio"
	| "vSquad"
	| "coverLine"
	| "circle";

export interface CaptureFrameCallbacks {
	beginCapture: (width: number, height: number, transparent: boolean, solidColor?: string) => Promise<void>;
	sampleAndRender: (timeSec: number, dtSec: number) => Promise<HTMLCanvasElement>;
	endCapture: () => void;
	getViewportCanvas: () => HTMLCanvasElement | null;
	fitCrop: () => void;
	applyCameraPreset: (preset: CameraPreset) => void;
	getCameraSnapshot?: () => { position: Vec3; target: Vec3; fov: number } | null;
}
