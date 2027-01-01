import { create } from "zustand";
import { newId } from "../engine/directorDefaults";
import { evaluateMotionPose, findAdjacentKeyframes } from "../engine/motionStudio/MotionEvaluator";
import { getPosePreset, mirrorMotionPose } from "../engine/motionStudio/PosePresets";
import { loadMotionDraft, saveMotionDraft, validateMotionProject } from "../services/motionProjectStorage";
import {
	cloneMotionPose, type MotionBoneRole, type MotionEasing, type MotionGizmoTool, type MotionIkHandleId,
	type MotionPose, type MotionProject, type PosePresetId, type ReferenceVideoState,
} from "../types/motionStudio";
import type { Vec3 } from "../types/studio";

type EditOptions = { skipHistory?: boolean; commitKey?: boolean };
type Metadata = Partial<Pick<MotionProject, "name" | "duration" | "fps" | "bpm" | "baseMode">>;

interface MotionStudioState {
	open: boolean;
	project: MotionProject;
	currentTime: number;
	playing: boolean;
	loop: boolean;
	playbackSpeed: number;
	autoKey: boolean;
	onionSkin: boolean;
	snapToFrame: boolean;
	snapToBeat: boolean;
	ikEnabled: boolean;
	activeIkHandle: MotionIkHandleId | null;
	ikTargets: Partial<Record<MotionIkHandleId, Vec3>>;
	gizmoTool: MotionGizmoTool;
	selectedBoneRole: MotionBoneRole | null;
	selectedKeyframeIds: string[];
	workingPose: MotionPose;
	isPoseDirty: boolean;
	clipboardPose: MotionPose | null;
	referenceVideo: ReferenceVideoState;
	past: MotionProject[];
	future: MotionProject[];
	lastSavedDanceId: string | null;
	statusMessage: string | null;
	openStudio(): void;
	closeStudio(): void;
	setCurrentTime(time: number): void;
	stepFrame(deltaFrames: number): void;
	jumpToKeyframe(direction: "prev" | "next"): void;
	setPlaying(playing: boolean): void;
	togglePlaying(): void;
	setLoop(loop: boolean): void;
	setPlaybackSpeed(speed: number): void;
	setAutoKey(autoKey: boolean): void;
	setOnionSkin(onionSkin: boolean): void;
	setSnapToFrame(snap: boolean): void;
	setSnapToBeat(snap: boolean): void;
	setIkEnabled(enabled: boolean): void;
	setActiveIkHandle(handle: MotionIkHandleId | null): void;
	setIkTarget(handle: MotionIkHandleId, pos: Vec3 | null): void;
	clearIkTargets(): void;
	setGizmoTool(tool: MotionGizmoTool): void;
	selectBoneRole(role: MotionBoneRole | null): void;
	setSelectedKeyframes(ids: string[]): void;
	toggleKeyframeSelection(id: string, additive: boolean): void;
	updateProjectMeta(patch: Metadata): void;
	setBoneRotation(role: MotionBoneRole, deg: Vec3, opts?: EditOptions): void;
	setHipsOffset(offset: Vec3, opts?: EditOptions): void;
	commitHistorySnapshot(): void;
	keyCurrentPose(label?: string): string;
	deleteKeyframes(ids: string[]): void;
	moveKeyframe(id: string, newTime: number): void;
	duplicateKeyframe(id: string, offsetSec?: number): string | null;
	setKeyframeEasing(ids: string[], easing: MotionEasing): void;
	applyPosePreset(preset: PosePresetId): void;
	mirrorCurrentPose(): void;
	resetBone(role: MotionBoneRole): void;
	resetCurrentPose(): void;
	copyPose(): void;
	pastePose(): void;
	undo(): void;
	redo(): void;
	newProject(name?: string): void;
	loadProject(project: MotionProject): void;
	setReferenceVideo(patch: Partial<ReferenceVideoState>): void;
	clearReferenceVideo(): void;
	setStatusMessage(msg: string | null): void;
	setLastSavedDanceId(id: string | null): void;
}

function freshProject(name = "Untitled Motion"): MotionProject {
	return {
		schemaVersion: 1, id: newId("motion"), name, duration: 4, fps: 30, bpm: 120, baseMode: "rest",
		keyframes: [{ id: newId("key"), time: 0, easing: "linear", pose: getPosePreset("rest") }],
	};
}

const defaultReference: ReferenceVideoState = {
	url: null, name: "", kind: "video", visible: true, opacity: 0.45, scale: 0.35, offsetSec: 0, x: 16, y: 68,
};

function timelineTime(s: MotionStudioState, time: number, snap: boolean) {
	const { duration, fps, bpm } = s.project;
	if (!Number.isFinite(time)) return s.currentTime;
	const rate = s.snapToBeat ? bpm / 60 : s.snapToFrame ? fps : 0;
	const value = snap && rate && time < duration ? Math.round(time * rate) / rate : time;
	return Math.min(duration, Math.max(0, value));
}

function sample(project: MotionProject, time: number, loop: boolean) {
	const currentTime = Math.min(time, project.duration);
	return { currentTime, workingPose: evaluateMotionPose(project, currentTime, loop), isPoseDirty: false };
}

function pushHistory(stack: MotionProject[], project: MotionProject) {
	return stack.at(-1) === project ? stack : [...stack.slice(-59), project];
}

export const useMotionStudioStore = create<MotionStudioState>((set, get) => {
	const initial = loadMotionDraft() ?? freshProject();
	let beforeDrag: MotionProject | undefined;

	function commit(project: MotionProject, extra: Partial<MotionStudioState> = {}, skipHistory = false) {
		const s = get();
		if (skipHistory) {
			beforeDrag ??= s.project;
			set({ project, future: [], ...extra });
			return;
		}
		const past = pushHistory(s.past, beforeDrag ?? s.project);
		beforeDrag = undefined;
		saveMotionDraft(project);
		set({ project, past, future: [], ...extra });
	}

	function replaceKeys(keyframes: MotionProject["keyframes"], selectedKeyframeIds = get().selectedKeyframeIds) {
		const s = get();
		const project = { ...s.project, keyframes: keyframes.sort((a, b) => a.time - b.time) };
		commit(project, { ...sample(project, s.currentTime, s.loop), selectedKeyframeIds });
	}

	function keyPose(pose: MotionPose, label?: string, skipHistory = false) {
		const { project, currentTime } = get();
		const keyframes = [...project.keyframes];
		const index = keyframes.findIndex((key) => Math.abs(key.time - currentTime) <= 0.005);
		const key = keyframes[index] ?? { id: newId("key"), time: currentTime, easing: "linear" };
		keyframes[index < 0 ? keyframes.length : index] = {
			...key, pose: cloneMotionPose(pose), ...(label !== undefined ? { label } : {}),
		};
		keyframes.sort((a, b) => a.time - b.time);
		commit({ ...project, keyframes }, {
			workingPose: pose, isPoseDirty: false, selectedKeyframeIds: [key.id],
		}, skipHistory);
		return key.id;
	}

	function edit(pose: MotionPose, opts?: EditOptions) {
		if (get().autoKey || opts?.commitKey) keyPose(pose, undefined, opts?.skipHistory);
		else set({ workingPose: pose, isPoseDirty: true });
	}

	function restore(undo: boolean) {
		if (beforeDrag) get().commitHistorySnapshot();
		const s = get();
		const project = (undo ? s.past : s.future).at(-1);
		if (!project) return;
		saveMotionDraft(project);
		set({
			project, ...sample(project, s.currentTime, s.loop), selectedKeyframeIds: [], ikTargets: {},
			past: undo ? s.past.slice(0, -1) : pushHistory(s.past, s.project),
			future: undo ? pushHistory(s.future, s.project) : s.future.slice(0, -1),
		});
	}

	return {
		open: false, project: initial, ...sample(initial, 0, true), playing: false, loop: true, playbackSpeed: 1,
		autoKey: true, onionSkin: true, snapToFrame: true, snapToBeat: false, ikEnabled: false,
		activeIkHandle: null, ikTargets: {}, gizmoTool: "rotate", selectedBoneRole: "hips",
		selectedKeyframeIds: [], clipboardPose: null, referenceVideo: defaultReference,
		past: [], future: [], lastSavedDanceId: null, statusMessage: null,
		openStudio: () => set((s) => ({ open: true, ...sample(s.project, s.currentTime, s.loop) })),
		closeStudio: () => {
			if (beforeDrag) get().commitHistorySnapshot();
			set({ open: false, playing: false });
		},
		setCurrentTime: (time) => set((s) => sample(s.project, timelineTime(s, time, !s.playing), s.loop)),
		stepFrame: (delta) => set((s) => ({
			playing: false, ...sample(s.project, timelineTime(s, s.currentTime + delta / s.project.fps, false), s.loop),
		})),
		jumpToKeyframe: (direction) => {
			const s = get();
			const key = findAdjacentKeyframes(s.project, s.currentTime)[direction];
			if (key) set({ playing: false, selectedKeyframeIds: [key.id], ...sample(s.project, key.time, s.loop) });
		},
		setPlaying: (playing) => set({ playing }),
		togglePlaying: () => set((s) => ({ playing: !s.playing })),
		setLoop: (loop) => set((s) => ({ loop, ...(!s.isPoseDirty && sample(s.project, s.currentTime, loop)) })),
		setPlaybackSpeed: (playbackSpeed) => {
			if (Number.isFinite(playbackSpeed)) set({ playbackSpeed });
		},
		setAutoKey: (autoKey) => set({ autoKey }),
		setOnionSkin: (onionSkin) => set({ onionSkin }),
		setSnapToFrame: (snapToFrame) => set({ snapToFrame }),
		setSnapToBeat: (snapToBeat) => set({ snapToBeat }),
		setIkEnabled: (ikEnabled) => set({ ikEnabled, ...(!ikEnabled && { activeIkHandle: null, ikTargets: {} }) }),
		setActiveIkHandle: (activeIkHandle) => set({ activeIkHandle }),
		setIkTarget: (handle, pos) => {
			const ikTargets = { ...get().ikTargets };
			if (pos) ikTargets[handle] = [...pos];
			else delete ikTargets[handle];
			set({ ikTargets });
		},
		clearIkTargets: () => set({ ikTargets: {}, activeIkHandle: null }),
		setGizmoTool: (gizmoTool) => set({ gizmoTool }),
		selectBoneRole: (selectedBoneRole) => set({ selectedBoneRole }),
		setSelectedKeyframes: (ids) => set({ selectedKeyframeIds: [...new Set(ids)] }),
		toggleKeyframeSelection: (id, additive) => {
			const ids = get().selectedKeyframeIds;
			set({ selectedKeyframeIds: !additive ? [id] : ids.includes(id) ? ids.filter((v) => v !== id) : [...ids, id] });
		},
		updateProjectMeta: (patch) => {
			const s = get();
			const project = validateMotionProject({ ...s.project, ...patch });
			if (project) commit(project, s.currentTime > project.duration ? sample(project, s.currentTime, s.loop) : {});
		},
		setBoneRotation: (role, deg, opts) => {
			const pose = get().workingPose;
			if (deg.every(Number.isFinite)) edit({ ...pose, rotations: { ...pose.rotations, [role]: [...deg] } }, opts);
		},
		setHipsOffset: (offset, opts) => {
			if (offset.every(Number.isFinite)) edit({ ...get().workingPose, hipsOffset: [...offset] }, opts);
		},
		commitHistorySnapshot: () => {
			const s = get();
			commit(s.project);
		},
		keyCurrentPose: (label) => keyPose(get().workingPose, label),
		deleteKeyframes: (ids) => {
			const s = get();
			const remove = new Set(ids);
			const keys = s.project.keyframes.filter((k) => !remove.has(k.id));
			if (keys.length !== s.project.keyframes.length) replaceKeys(keys, s.selectedKeyframeIds.filter((id) => !remove.has(id)));
		},
		moveKeyframe: (id, newTime) => {
			const s = get();
			const time = timelineTime(s, newTime, true);
			if (s.project.keyframes.some((k) => k.id === id && k.time !== time)) {
				replaceKeys(s.project.keyframes.map((k) => k.id === id ? { ...k, time } : k));
			}
		},
		duplicateKeyframe: (id, offsetSec = 0.5) => {
			const s = get();
			const source = s.project.keyframes.find((k) => k.id === id);
			if (!source) return null;
			const key = { ...source, id: newId("key"), time: timelineTime(s, source.time + offsetSec, true), pose: cloneMotionPose(source.pose) };
			replaceKeys([...s.project.keyframes, key], [key.id]);
			return key.id;
		},
		setKeyframeEasing: (ids, easing) => {
			const selected = new Set(ids);
			const keys = get().project.keyframes;
			if (keys.some((k) => selected.has(k.id) && k.easing !== easing)) {
				replaceKeys(keys.map((k) => selected.has(k.id) ? { ...k, easing } : k));
			}
		},
		applyPosePreset: (preset) => edit(getPosePreset(preset)),
		mirrorCurrentPose: () => edit(mirrorMotionPose(get().workingPose)),
		resetBone: (role) => {
			const pose = cloneMotionPose(get().workingPose);
			delete pose.rotations[role];
			edit(pose);
		},
		resetCurrentPose: () => edit(getPosePreset("rest")),
		copyPose: () => set({ clipboardPose: cloneMotionPose(get().workingPose) }),
		pastePose: () => {
			const pose = get().clipboardPose;
			if (pose) edit(cloneMotionPose(pose));
		},
		undo: () => restore(true),
		redo: () => restore(false),
		newProject: (name) => get().loadProject(freshProject(name)),
		loadProject: (input) => {
			const project = validateMotionProject(input);
			if (!project) return;
			beforeDrag = undefined;
			saveMotionDraft(project);
			set({
				project, ...sample(project, 0, get().loop), playing: false, past: [], future: [],
				selectedKeyframeIds: [], activeIkHandle: null, ikTargets: {}, lastSavedDanceId: null, statusMessage: null,
			});
		},
		setReferenceVideo: (patch) => {
			const previous = get().referenceVideo;
			const referenceVideo = { ...previous, ...patch };
			if (previous.url?.startsWith("blob:") && previous.url !== referenceVideo.url) URL.revokeObjectURL(previous.url);
			set({ referenceVideo });
		},
		clearReferenceVideo: () => get().setReferenceVideo(defaultReference),
		setStatusMessage: (statusMessage) => set({ statusMessage }),
		setLastSavedDanceId: (lastSavedDanceId) => set({ lastSavedDanceId }),
	};
});
