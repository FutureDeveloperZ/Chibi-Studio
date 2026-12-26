export type SiteTheme = "black" | "light";
export type LeftMode = "characters" | "motions" | "lineup" | "props" | "gallery";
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
	| "fitCrop";
export type ShadingMode = "unlit" | "softLit" | "animeCel" | "wireframe";
export type StageBackground =
	| "studio"
	| "transparent"
	| "solid"
	| "chroma"
	| "gallery";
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
	alignFront: AlignFrontMode;
	mirror: boolean;
	offset: Vec3;
	armSpread: number; // 0..30 deg
	regions: Record<BodyRegion, RegionSource>;
	secondaryClip: string;
	spring: SpringSettings;
	overrides: Record<string, BoneOverride>;
	selectedBone: string | null;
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

export interface SlotRuntime {
	status: "idle" | "loading" | "ready" | "error";
	progress: number;
	loadedBytes: number;
	totalBytes: number;
	error?: string;
	actorClips: string[];
	motionClips: string[];
	clipMeta: Record<string, ClipSummary>;
	bones: string[];
	sourceBones: string[];
	meshRoles: MeshRoleInfo[];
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
}
