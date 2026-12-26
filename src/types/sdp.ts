import type * as THREE from "three";
import type { MeshRoleInfo } from "./studio";

export interface SdpClipEntry {
	fps: number;
	frames: number;
	duration: number;
	loop: boolean;
	humanoid: boolean;
	off: number;
	len: number;
	channels: [boneIdx: number, prop: 0 | 1 | 2, isConst: 0 | 1, floatOff: number][];
	hide?: string[];
	frontYaw?: number | null;
}

export interface SdpHeader {
	variant: string;
	glb: [offset: number, length: number];
	bones: string[];
	clips: Record<string, SdpClipEntry>;
	root: string;
	hips: string | null;
	frontYaw?: number | null;
	frontFrom?: string;
	groundDelta?: number;
	parts?: {
		role: string;
		node: string;
		verts: number;
		tris: number;
		bones: number;
		material: string;
		skinned: boolean;
	}[];
	skippedParts?: string[];
	hide?: Record<string, string[]>;
}

export interface LoadedSdpPack {
	variantId: string;
	hdr: SdpHeader;
	baseOffset: number;
	rawBuffer: ArrayBuffer;
	glbOffset: number;
	glbLength: number;
}

export interface BoneRestPose {
	node: THREE.Object3D;
	path: string;
	position: THREE.Vector3;
	quaternion: THREE.Quaternion;
	scale: THREE.Vector3;
}

export interface ParsedChibiInstance {
	variantId: string;
	scene: THREE.Group;
	root: THREE.Object3D;
	hipsNode: THREE.Object3D | null;
	hipsRestHeight: number;
	boneMap: Record<string, THREE.Object3D>;
	bonePaths: string[];
	restPoses: BoneRestPose[];
	skinnedMeshes: THREE.SkinnedMesh[];
	allMeshes: THREE.Mesh[];
	meshRoles: MeshRoleInfo[];
	frontYaw: number;
	pack: LoadedSdpPack | null;
	/** Optional embedded glTF AnimationClips when loaded from a local .glb */
	glbAnimations: THREE.AnimationClip[];
	dispose: () => void;
}
