export type SiteTheme = "black" | "light";
export type LeftMode = "characters" | "motions" | "dances" | "lineup" | "props" | "gallery";
export type RightTab = "adjust" | "stage" | "export";
/** Which interface small screens get. Desktop always shows the full studio. */
export type MobileUiMode = "simple" | "advanced";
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
export type ExportFormat = "still" | "gif" | "png" | "mp4" | "webm" | "wav";
export type ExportAspect = "free" | "1:1" | "4:3" | "4:5" | "16:9" | "9:16" | "custom";
export type GifQuality = "fast" | "balanced" | "crisp";
export type GifColors = 256 | 128 | 64 | 32 | 16 | 8;
/** How in-between colours are faked: not at all, in a regular dot pattern, or by spreading the error. */
export type GifDither = "none" | "pattern" | "smooth";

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

export type StageElementKind = "animated" | "prop" | "group";

export interface StageElementInfo {
	id: string;
	name: string;
	kind: StageElementKind;
	animated: boolean;
	clipNames: string[];
	duration: number; // longest clip, in seconds
	meshCount: number;
	skinned: boolean;
	/** True when this skinned element has a humanoid biped skeleton (eligible for Make Dancer). */
	humanoid?: boolean;
	/** Optional scene/timeline group ID when the stage contains multiple story vignettes. */
	sceneId?: string;
}

export interface StageSceneInfo {
	id: string;
	name: string;
	elementIds: string[];
	actorCount: number;
	/** True when this scene shares character codes with another scene in the same stage. */
	hasOverlap: boolean;
	/** Included in the automatic "No Dupes" view when scenes overlap. */
	defaultInDedup: boolean;
}

export interface StageElementOverride {
	visible: boolean;
	paused: boolean;
	speed: number; // 0..3
	timeOffset: number; // seconds
	clipName: string | null; // null plays all, "__rest__" restores the authored pose
	position: Vec3; // local offset
	rotation: Vec3; // Euler degrees
	scale: Vec3; // multiplier
}

export interface Stage3DSettings {
	animPlaying?: boolean;
	animSpeed?: number;
	selectedElementId?: string | null;
	elements?: Record<string, StageElementOverride>;
	discoveredElements?: StageElementInfo[]; // runtime only
	/** Active stage scene/phase filter: `"__dedup__"`, `"__all__"`, `"__none__"`, or a `StageSceneInfo.id`. */
	activeSceneId?: string | null;
	/** Runtime-only list of discovered story/timeline scene groups inside the active 3D stage. */
	discoveredScenes?: StageSceneInfo[];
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
	chain?: string[]; // several clips played back to back as one, instead of `clip`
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

export interface CameraPose {
	position: Vec3;
	target: Vec3;
	fov: number;
	roll?: number; // degrees, clockwise tilt of the frame
}

export interface DirectorCameraKeyframe extends CameraPose {
	id: string;
	t: number; // seconds
	label: string;
	ease: KeyframeEase;
}

/** One key of an MMD camera motion, kept in MMD's own orbit form so its easing stays exact. */
export interface VmdCameraFrame {
	frame: number; // 30 fps
	distance: number;
	center: Vec3;
	rotation: Vec3; // radians
	fov: number;
	interp: number[]; // 24 bytes: x, y, z, rotation, distance, fov as [x1, x2, y1, y2]
}

export interface VmdCameraTrack {
	fileName: string;
	frames: VmdCameraFrame[];
	startSec: number;
	scale: number; // studio units per MMD unit
	offset: Vec3;
}

export interface DirectorCamera {
	id: string;
	name: string;
	color: string;
	/** Where it stands without keyframes. `null` until it has been placed. */
	pose: CameraPose | null;
	keyframes: DirectorCameraKeyframe[];
	vmd: VmdCameraTrack | null;
	/** What it keeps in the middle of the picture, wherever that goes. */
	track: CameraTrackTarget | null;
	/** Set while the camera also travels with what it tracks: where that stood when this was turned on. */
	rideFrom: Vec3 | null;
	shake: number; // 0..1 handheld sway
	beatShake: number; // 0..1 kick on every beat
}

export type CameraTrackTarget =
	| { kind: "slot"; slotId: number; part: "head" | "body" }
	| { kind: "prop"; propId: string }
	| { kind: "item"; itemId: string };

/** From `t` on, the live picture comes from `cameraId`. */
export interface DirectorCameraCut {
	id: string;
	t: number;
	cameraId: string;
	blendSec: number; // 0 = hard cut
}

/** What the viewport looks through. Video exports always follow the live cuts. */
export type CameraView = { kind: "live" } | { kind: "free" } | { kind: "camera"; id: string };

export interface ItemKeyframe<P> {
	id: string;
	t: number;
	ease: KeyframeEase;
	pose: P;
}

interface DirectorItemBase<K extends string, P> {
	id: string;
	kind: K;
	name: string;
	visible: boolean;
	startSec: number;
	durationSec: number | null; // null = until the end of the timeline
	pose: P;
	keyframes: ItemKeyframe<P>[];
}

// Poses are type aliases (not interfaces) so they satisfy `Record<string, number>`.
export type LightPose = {
	x: number;
	y: number;
	z: number;
	tx: number;
	ty: number;
	tz: number;
	intensity: number;
};
/** Percentages of the output frame. */
export type OverlayPose = { x: number; y: number; size: number; rotation: number; opacity: number };
export type ScreenPose = {
	x: number;
	y: number;
	z: number;
	rx: number;
	ry: number;
	rz: number;
	size: number;
	opacity: number;
};
export type SoundPose = { volume: number };

export type LightKind = "spot" | "point" | "sun";
export type TextFont = "display" | "sans" | "book" | "serif" | "mono";

export interface LightItem extends DirectorItemBase<"light", LightPose> {
	light: LightKind;
	color: string;
	range: number;
	angle: number; // degrees from the middle of the cone to its edge
	soft: number; // 0..1
	beam: number; // 0..1 visible shaft
	strobe: number; // 0..1 flash on the beat
	onCast: boolean;
	onStage: boolean;
}

export interface TextItem extends DirectorItemBase<"text", OverlayPose> {
	text: string;
	font: TextFont;
	align: "left" | "center" | "right";
	color: string;
	stroke: string;
	strokeWidth: number; // share of the letter height
	fadeIn: number;
	fadeOut: number;
}

export interface ImageItem extends DirectorItemBase<"image", OverlayPose> {
	mediaId: string;
	fadeIn: number;
	fadeOut: number;
}

export interface VideoItem extends DirectorItemBase<"video", OverlayPose> {
	mediaId: string;
	offsetSec: number;
	loop: boolean;
	volume: number;
	fadeIn: number;
	fadeOut: number;
}

export interface ScreenItem extends DirectorItemBase<"screen", ScreenPose> {
	mediaId: string;
	media: "image" | "video";
	offsetSec: number;
	loop: boolean;
	volume: number;
}

export interface SoundItem extends DirectorItemBase<"sound", SoundPose> {
	mediaId: string;
	offsetSec: number;
	loop: boolean;
	fadeIn: number;
	fadeOut: number;
}

export type OverlayItem = TextItem | ImageItem | VideoItem;
export type DirectorItem = LightItem | OverlayItem | ScreenItem | SoundItem;

export type DirectorSelection =
	| { kind: "cue"; id: string }
	| { kind: "slotKf"; slotId: number; id: string }
	| { kind: "propKf"; propId: string; id: string }
	| { kind: "camera"; id: string }
	| { kind: "camKf"; cameraId: string; id: string }
	| { kind: "cut"; id: string }
	| { kind: "item"; id: string }
	| { kind: "itemKf"; itemId: string; id: string }
	| { kind: "stageKf"; id: string }
	| { kind: "fxKf"; id: string }
	| { kind: "marker"; id: string };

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
	/** The user set the length, so it holds even when something in the scene runs longer. */
	durationFixed: boolean;
	autoKeyframe: boolean;
	snap: boolean;
	/** Off = the live picture ignores cameras and uses the free viewport angle */
	cameraTrackEnabled: boolean;
	danceCues: DirectorDanceCue[];
	slotKeyframes: Record<number, SlotTransformKeyframe[]>;
	propKeyframes: Record<string, PropTransformKeyframe[]>;
	cameras: DirectorCamera[];
	cameraCuts: DirectorCameraCut[];
	items: DirectorItem[];
	/** Brightness of the cast / stage before added lights (0..1.5) */
	castLight: number;
	stageLight: number;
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
	/** Pixels along the shorter side, so 1080 is 1920×1080 in 16:9. */
	resolution: "original" | number;
	fps: number;
	background: "stage" | "transparent" | "solid";
	solidColor: string;
	alphaCutoff: number;
	quality: GifQuality;
	showViewfinder: boolean;
	includeAudio: boolean;
	format: ExportFormat;
	/** Without the extension. Empty picks a name. */
	fileName: string;
	/** Times the animation runs in the file. Director scenes always run once. */
	loops: number;
	gifColors: GifColors;
	gifDither: GifDither;
	/** Times a GIF plays before it stops. 0 is forever. */
	gifPlays: number;
}

/** What's being exported: one character's animation, or a scene made in Director. */
export type ExportSubject = "character" | "director";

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

/** Director state from a scene file, which may predate multiple cameras. */
export type SavedDirectorState = Partial<DirectorState> & {
	cameraKeyframes?: DirectorCameraKeyframe[];
};

export interface SceneExportJson {
	schema: "enikk-chibi-scene/v1";
	exportedAt: string;
	slots: Slot[];
	props: Omit<MountedProp, "status" | "error">[];
	stage: StageSettings;
	timeline: Pick<TimelineState, "time" | "trimStart" | "trimEnd" | "speed" | "loop" | "chainSequence">;
	director?: SavedDirectorState;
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
	/** `asSeen` keeps the current viewport angle instead of following the live camera cuts. */
	beginCapture: (
		width: number,
		height: number,
		transparent: boolean,
		solidColor?: string,
		asSeen?: boolean,
	) => Promise<void>;
	sampleAndRender: (timeSec: number, dtSec: number) => Promise<HTMLCanvasElement>;
	endCapture: () => void;
	getViewportCanvas: () => HTMLCanvasElement | null;
	fitCrop: () => void;
	applyCameraPreset: (preset: CameraPreset) => void;
	focusStageElement?: (elementId: string) => void;
	focusStageScene?: (sceneId: string) => void;
	getCameraSnapshot?: () => { position: Vec3; target: Vec3; fov: number } | null;
	/** Where a camera tracking this would aim now. `null` if it isn't there. */
	getTrackPoint?: (target: CameraTrackTarget) => Vec3 | null;
	/** The same angle, moved so the whole cast fits in the export frame. */
	fitCast?: (from: CameraPose) => CameraPose;
	/** Moves the free viewport camera, and keeps the first-load framing from moving it again. */
	restoreCamera?: (pose: CameraPose) => void;
	/** Loads every character, prop and stage afresh, for after a whole scene has been replaced. */
	reloadAssets?: () => void;
	/** Exports the active 3D stage group as a binary .glb blob. */
	exportStage3DGlb?: () => Promise<Blob>;
	/** Exports a single discovered stage element (character or prop) as a clean standalone .glb. */
	exportStageElementGlb?: (elementId: string) => Promise<{
		blob: Blob;
		fileName: string;
		name: string;
		worldPosition: Vec3;
		isHumanoid: boolean;
	}>;
	/** Exports the current staged 3D scene (cast in current pose, props, and optional 3D stage) as a .glb blob. */
	exportSceneGlb?: (opts?: { includeStage?: boolean; includeProps?: boolean }) => Promise<Blob>;
}
