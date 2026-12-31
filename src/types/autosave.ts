import type { CstudioAudioState, CstudioScene } from "../services/cstudioArchive";

export type AutosaveStatus = "idle" | "dirty" | "saving" | "saved" | "paused" | "error";

export type AutosaveReason = "auto" | "manual" | "checkpoint" | "pagehide";

export interface AutosaveSnapshotMeta {
	/** `"latest"` for the rolling live autosave, or `"cp-<id>"` for a recovery checkpoint. */
	id: string;
	kind: "latest" | "checkpoint";
	label: string;
	savedAt: number;
	reason: AutosaveReason;
	bytes: number;
	castCount: number;
	propCount: number;
	directorCueCount: number;
	directorItemCount: number;
	jukeboxTrackName: string | null;
	stageName: string | null;
	localModelIds: string[];
	hasThumbnail: boolean;
}

export interface AutosaveSnapshotRecord {
	meta: AutosaveSnapshotMeta;
	scene: CstudioScene;
	audio: CstudioAudioState | null;
	thumbnailBlob: Blob | null;
}

export interface AutosaveLocalModelRecord {
	id: string;
	name: string;
	fileName: string;
	mime: string;
	blob: Blob;
	bytes: number;
	updatedAt: number;
}

export interface AutosaveStorageStats {
	snapshotCount: number;
	localModelCount: number;
	totalBytes: number;
}

export interface AutosaveRestoreResult {
	meta: AutosaveSnapshotMeta;
	restoredLocalModels: number;
	warnings: string[];
}

export interface AutosaveStorageAdapter {
	isAvailable: () => boolean;
	saveCurrentState: (options?: {
		kind?: "latest" | "checkpoint";
		label?: string;
		reason?: AutosaveReason;
		captureThumbnail?: boolean;
	}) => Promise<AutosaveSnapshotMeta>;
	getSnapshot: (id: string) => Promise<AutosaveSnapshotRecord | null>;
	listSnapshots: () => Promise<AutosaveSnapshotMeta[]>;
	deleteSnapshot: (id: string) => Promise<void>;
	clearAll: () => Promise<void>;
	getStats: () => Promise<AutosaveStorageStats>;
	restoreSnapshot: (
		id: string,
		options?: { autoPlayAudio?: boolean },
	) => Promise<AutosaveRestoreResult>;
}
