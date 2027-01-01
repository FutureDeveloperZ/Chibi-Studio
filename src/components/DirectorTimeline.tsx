import { readTime, useTimelineClock, useTransport } from "./useTimelineClock";
import {
	Activity,
	Box,
	Check,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Clapperboard,
	Diamond,
	Flag,
	Frame,
	Magnet,
	Maximize2,
	Minus,
	Music2,
	Pause,
	Play,
	Plus,
	Repeat,
	Route,
	Scissors,
	SkipBack,
	SkipForward,
	Sparkles,
	Trash2,
} from "lucide-react";
import {
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type PointerEvent as ReactPointerEvent,
	type WheelEvent as ReactWheelEvent,
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import { getBuiltInDanceMeta, isCustomDanceId } from "../engine/BuiltInDances";
import { isCameraPlaced, itemEnd, KEYFRAME_EASES } from "../engine/DirectorEngine";
import { clipLoopSeconds, restingClip } from "../engine/directorClips";
import { addClips, cameraInUse, keyCamera } from "../services/directorActions";
import { useAudioStore } from "../store/useAudioStore";
import { editableCues, MAX_TIMELINE_SEC, useStudioStore } from "../store/useStudioStore";
import type {
	DirectorDanceCue,
	DirectorItem,
	DirectorSelection,
	KeyframeEase,
	PropTransformKeyframe,
	SlotTransformKeyframe,
	StageFxKeyframe,
	StageKeyframe,
	TimelineMarker,
} from "../types/studio";
import { VariantAvatar } from "./ActorPicker";
import { AddMenu } from "./director/AddMenu";
import { CameraRow, LiveRow } from "./director/CameraRows";
import {
	ClipBlock,
	computeIdleGaps,
	formatClipDuration,
	formatRepeatCount,
} from "./director/ClipBlock";
import { PortalPopover } from "./director/fields";
import { ItemRow, itemLabel } from "./director/ItemRow";
import { HEAD_WIDTH, type Lane } from "./director/lane";

const TIMELINE_FPS = 30;
const MIN_TIMELINE_SEC = 0.5;
const LENGTH_PRESETS = [5, 10, 20, 30, 60] as const;
const MIN_PANEL_HEIGHT = 196;
const DEFAULT_PANEL_HEIGHT = 320;
const SLOT_RING_COLORS = ["#efcf62", "#22b3fa", "#ff6fb5", "#3ee8c8", "#f59e0b"];

type ActiveTrackTarget =
	| { kind: "slot"; slotId: number }
	| { kind: "camera"; cameraId: string }
	| { kind: "item"; itemId: string }
	| { kind: "prop"; propId: string }
	| { kind: "stage" }
	| { kind: "fx" };

interface ClipDragReadout {
	cueId: string;
	edge: "left" | "right";
	durationSec: number;
	loopSec: number | null;
	loop: boolean;
	anchorX: number;
	anchorY: number;
}

function formatTimecode(sec: number): string {
	const clamped = Math.max(0, sec);
	const mins = Math.floor(clamped / 60);
	const rem = clamped - mins * 60;
	const wholeSec = Math.floor(rem);
	const frames = Math.floor((rem - wholeSec) * TIMELINE_FPS + 1e-4);
	return `${mins}:${String(wholeSec).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
}

function formatRulerTick(sec: number, showFrames: boolean): string {
	const mins = Math.floor(sec / 60);
	const s = Math.floor(sec % 60);
	if (!showFrames) return `${mins}:${String(s).padStart(2, "0")}`;
	const f = Math.round((sec - Math.floor(sec)) * TIMELINE_FPS);
	return `${mins}:${String(s).padStart(2, "0")}:${String(f).padStart(2, "0")}`;
}

function roundFrame(sec: number): number {
	return Math.max(0, Math.round(sec * TIMELINE_FPS) / TIMELINE_FPS);
}

function clamp(v: number, lo: number, hi: number): number {
	return Math.max(lo, Math.min(hi, v));
}

function parseLengthText(raw: string): number | null {
	const cleaned = raw.trim().replace(/s$/i, "").trim();
	if (!cleaned) return null;
	if (cleaned.includes(":")) {
		const parts = cleaned.split(":").map((part) => Number(part.trim()));
		if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
		if (parts.length === 2) return parts[0] * 60 + parts[1];
		if (parts.length === 3) return parts[0] * 60 + parts[1] + parts[2] / TIMELINE_FPS;
		return null;
	}
	const parsed = Number(cleaned);
	return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function formatLengthShort(sec: number): string {
	const rounded = Number(sec.toFixed(1));
	if (rounded >= 60) {
		const mins = Math.floor(rounded / 60);
		const rem = Number((rounded - mins * 60).toFixed(1));
		const whole = Math.floor(rem);
		const frac = rem > whole ? `.${Math.round((rem - whole) * 10)}` : "";
		return `${mins}:${String(whole).padStart(2, "0")}${frac}`;
	}
	return `${rounded}s`;
}

function maxPanelHeight(): number {
	if (typeof window === "undefined") return 560;
	return Math.round(Math.max(360, window.innerHeight * 0.72));
}

function tallPanelHeight(): number {
	if (typeof window === "undefined") return 480;
	return clamp(Math.round(Math.max(460, window.innerHeight * 0.56)), DEFAULT_PANEL_HEIGHT + 80, maxPanelHeight());
}

const OVERLAY_CURVES = [
	{ name: "Across %", of: "x", color: "#ff6b6b" },
	{ name: "Down %", of: "y", color: "#4ade80" },
	{ name: "Size %", of: "size", color: "#efcf62" },
] as const;

/** Which of an item's numbers are worth seeing as curves. */
const ITEM_CURVES: Record<DirectorItem["kind"], ReadonlyArray<{ name: string; of: string; color: string }>> = {
	light: [
		{ name: "X", of: "x", color: "#ff6b6b" },
		{ name: "Y", of: "y", color: "#4ade80" },
		{ name: "Z", of: "z", color: "#38bdf8" },
		{ name: "Brightness", of: "intensity", color: "#efcf62" },
	],
	text: OVERLAY_CURVES,
	image: OVERLAY_CURVES,
	video: OVERLAY_CURVES,
	screen: [
		{ name: "X", of: "x", color: "#ff6b6b" },
		{ name: "Y", of: "y", color: "#4ade80" },
		{ name: "Z", of: "z", color: "#38bdf8" },
		{ name: "Width", of: "size", color: "#efcf62" },
	],
	sound: [{ name: "Volume", of: "volume", color: "#34d399" }],
};

const RULER_STEPS = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60];

export function DirectorTimeline() {
	const timeline = useTransport();
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const props = useStudioStore((s) => s.props);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const userDances = useStudioStore((s) => s.userDances);
	const stage = useStudioStore((s) => s.stage);
	const beatSync = useStudioStore((s) => s.beatSync);
	const director = useStudioStore((s) => s.director);
	const walkDrawMode = useStudioStore((s) => s.ui.walkDrawMode);
	const selection = useStudioStore((s) => s.directorSelection);
	const setSelection = useStudioStore((s) => s.setDirectorSelection);
	const deleteSelection = useStudioStore((s) => s.removeDirectorSelection);

	const activeTrack = useAudioStore((s) => s.activeTrack);
	const bgmMuted = useAudioStore((s) => s.muted);
	const setBgmMuted = useAudioStore((s) => s.setMuted);

	const updateTimeline = useStudioStore((s) => s.updateTimeline);
	const seekTimeline = useStudioStore((s) => s.seekTimeline);
	const stepTimelineFrame = useStudioStore((s) => s.stepTimelineFrame);
	const setActiveId = useStudioStore((s) => s.setActiveId);
	const setWalkDrawMode = useStudioStore((s) => s.setWalkDrawMode);
	const updateDirector = useStudioStore((s) => s.updateDirector);
	const setTimelineLength = useStudioStore((s) => s.setTimelineLength);
	const setDirectorDrawerOpen = useStudioStore((s) => s.setDirectorDrawerOpen);
	const resizeDirectorDanceCue = useStudioStore((s) => s.resizeDirectorDanceCue);
	const runtime = useStudioStore((s) => s.runtime);
	const updateDirectorDanceCue = useStudioStore((s) => s.updateDirectorDanceCue);
	const splitDirectorDanceCue = useStudioStore((s) => s.splitDirectorDanceCue);
	const upsertSlotKeyframe = useStudioStore((s) => s.upsertSlotKeyframe);
	const updateSlotKeyframe = useStudioStore((s) => s.updateSlotKeyframe);
	const upsertPropKeyframe = useStudioStore((s) => s.upsertPropKeyframe);
	const updatePropKeyframe = useStudioStore((s) => s.updatePropKeyframe);
	const upsertStageKeyframe = useStudioStore((s) => s.upsertStageKeyframe);
	const updateStageKeyframe = useStudioStore((s) => s.updateStageKeyframe);
	const upsertFxKeyframe = useStudioStore((s) => s.upsertFxKeyframe);
	const updateFxKeyframe = useStudioStore((s) => s.updateFxKeyframe);
	const keyDirectorItem = useStudioStore((s) => s.keyDirectorItem);
	const addTimelineMarker = useStudioStore((s) => s.addTimelineMarker);
	const updateTimelineMarker = useStudioStore((s) => s.updateTimelineMarker);
	const removeTimelineMarker = useStudioStore((s) => s.removeTimelineMarker);

	const [panelHeight, setPanelHeight] = useState(DEFAULT_PANEL_HEIGHT);
	const [viewMode, setViewMode] = useState<"timeline" | "curves">("timeline");
	const [pps, setPps] = useState(56);
	const [scrollLeftSec, setScrollLeftSec] = useState(0);
	const [laneViewportWidth, setLaneViewportWidth] = useState(0);
	const [expandedSlots, setExpandedSlots] = useState<Record<number, boolean>>({});
	const [focusedTrack, setFocusedTrack] = useState<ActiveTrackTarget>({
		kind: "slot",
		slotId: activeId,
	});
	const [addMenuOpen, setAddMenuOpen] = useState(false);
	const [lengthMenuOpen, setLengthMenuOpen] = useState(false);
	const [lengthDraft, setLengthDraft] = useState<string | null>(null);
	const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
	const [editingMarkerId, setEditingMarkerId] = useState<string | null>(null);
	const [clipDrag, setClipDrag] = useState<ClipDragReadout | null>(null);

	const lanesViewportRef = useRef<HTMLDivElement | null>(null);
	const addMenuRef = useRef<HTMLDivElement | null>(null);
	const lengthMenuBtnRef = useRef<HTMLButtonElement | null>(null);
	const cancelLengthRef = useRef(false);
	const minimapRef = useRef<HTMLDivElement | null>(null);

	const duration =
		director.durationFixed && director.durationSec !== null
			? clamp(director.durationSec, MIN_TIMELINE_SEC, MAX_TIMELINE_SEC)
			: Math.max(timeline.duration, director.durationSec ?? 0, MIN_TIMELINE_SEC);
	const getTime = useCallback(() => clamp(readTime(), 0, duration), [duration]);
	const trimStart = clamp(timeline.trimStart, 0, duration);
	const trimEnd = clamp(timeline.trimEnd, trimStart, duration);
	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];

	// Measure lane viewport width
	useEffect(() => {
		const el = lanesViewportRef.current;
		if (!el) return;
		const update = () => {
			const w = Math.max(200, el.clientWidth - HEAD_WIDTH);
			setLaneViewportWidth(w);
		};
		update();
		const ro = new ResizeObserver(update);
		ro.observe(el);
		return () => ro.disconnect();
	}, []);

	// What's selected decides which track the keyframe button and the curves work on
	useEffect(() => {
		if (selection?.kind === "camera") setFocusedTrack({ kind: "camera", cameraId: selection.id });
		else if (selection?.kind === "camKf") setFocusedTrack({ kind: "camera", cameraId: selection.cameraId });
		else if (selection?.kind === "item") setFocusedTrack({ kind: "item", itemId: selection.id });
		else if (selection?.kind === "itemKf") setFocusedTrack({ kind: "item", itemId: selection.itemId });
	}, [selection]);

	// Fit timeline nicely on initial open, keeping room on the right to grab end handles
	const fitView = useCallback(() => {
		const targetSpan = Math.max(duration, 2);
		const nextPps = clamp((laneViewportWidth - 44) / targetSpan, 4, 240);
		setPps(nextPps);
		setScrollLeftSec(0);
	}, [duration, laneViewportWidth]);

	useEffect(() => {
		if (laneViewportWidth > 200) {
			const targetSpan = Math.max(duration, 2);
			setPps(clamp((laneViewportWidth - 44) / targetSpan, 4, 180));
			setScrollLeftSec(0);
		}
		// Fit cleanly once when viewport first measures
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [laneViewportWidth > 200]);

	// Coordinate conversions
	const secToPx = useCallback((t: number) => (t - scrollLeftSec) * pps, [scrollLeftSec, pps]);
	const pxToSec = useCallback((px: number) => scrollLeftSec + px / pps, [scrollLeftSec, pps]);

	// Beat grid positions
	const bpm = beatSync.sourceBpm ?? beatSync.manualBpm ?? 128;
	const beatSec = 60 / Math.max(40, Math.min(240, bpm));
	const visibleBeats = useMemo(() => {
		if (pps < 18) return [];
		const startSec = Math.max(0, scrollLeftSec - beatSec);
		const endSec = Math.min(duration + 2, scrollLeftSec + laneViewportWidth / pps + beatSec);
		const offset = beatSync.offsetSec ?? 0;
		const firstIdx = Math.max(0, Math.floor((startSec - offset) / beatSec));
		const lastIdx = Math.min(firstIdx + 400, Math.ceil((endSec - offset) / beatSec));
		const out: Array<{ t: number; isBar: boolean }> = [];
		for (let i = firstIdx; i <= lastIdx; i++) {
			const t = offset + i * beatSec;
			if (t < 0 || t > duration + 0.01) continue;
			const isBar = i % 4 === 0;
			if (!isBar && pps < 40) continue;
			out.push({ t, isBar });
		}
		return out;
	}, [pps, scrollLeftSec, laneViewportWidth, duration, beatSec, beatSync.offsetSec]);

	// Gather snap targets (playhead, clip edges, keyframes, markers, beats)
	const snapTime = useCallback(
		(rawSec: number, bypassSnap: boolean, excludeIds?: Set<string>, excludeEnd = false): number => {
			const upper = Math.max(duration, MAX_TIMELINE_SEC);
			if (!director.snap || bypassSnap) {
				setSnapGuideSec(null);
				return clamp(roundFrame(rawSec), 0, upper);
			}
			const candidates: number[] = excludeEnd
				? [0, getTime(), trimStart]
				: [0, duration, getTime(), trimStart, trimEnd];
			for (const c of director.danceCues) {
				if (excludeIds?.has(c.id)) continue;
				candidates.push(c.startSec, c.startSec + c.durationSec);
			}
			for (const list of Object.values(director.slotKeyframes)) {
				for (const k of list) if (!excludeIds?.has(k.id)) candidates.push(k.t);
			}
			for (const list of Object.values(director.propKeyframes)) {
				for (const k of list) if (!excludeIds?.has(k.id)) candidates.push(k.t);
			}
			for (const cam of director.cameras) {
				for (const k of cam.keyframes) if (!excludeIds?.has(k.id)) candidates.push(k.t);
			}
			for (const c of director.cameraCuts) if (!excludeIds?.has(c.id)) candidates.push(c.t);
			for (const item of director.items) {
				if (!excludeIds?.has(item.id)) candidates.push(item.startSec, itemEnd(item, duration));
				for (const k of item.keyframes) if (!excludeIds?.has(k.id)) candidates.push(k.t);
			}
			for (const k of director.stageKeyframes) if (!excludeIds?.has(k.id)) candidates.push(k.t);
			for (const k of director.fxKeyframes) if (!excludeIds?.has(k.id)) candidates.push(k.t);
			for (const m of director.markers) if (!excludeIds?.has(m.id)) candidates.push(m.t);
			for (const b of visibleBeats) candidates.push(b.t);

			const threshSec = 8 / Math.max(pps, 1);
			let bestDist = threshSec;
			let bestVal: number | null = null;
			for (const c of candidates) {
				const d = Math.abs(c - rawSec);
				if (d < bestDist) {
					bestDist = d;
					bestVal = c;
				}
			}
			if (bestVal !== null) {
				setSnapGuideSec(bestVal);
				return clamp(roundFrame(bestVal), 0, upper);
			}
			setSnapGuideSec(null);
			return clamp(roundFrame(rawSec), 0, upper);
		},
		[director, duration, getTime, trimStart, trimEnd, visibleBeats, pps],
	);

	// ─── Quick Creation Actions ────────────────────────────────────────────────

	const resolveCueLabel = useCallback(
		(motionId: string, clip: string, customLabel?: string) => {
			if (customLabel) return customLabel;
			if (isCustomDanceId(motionId)) {
				return (
					getBuiltInDanceMeta(motionId)?.name ??
					userDances.find((d) => d.id === motionId)?.name ??
					clip
				);
			}
			const v = variantMap[motionId];
			return v ? `${v.baseName || v.name}: ${clip}` : clip;
		},
		[userDances, variantMap],
	);

	const pinCurrentCueOnSlot = useCallback(
		(slotId: number, startAtSec = getTime()) => {
			const slot = slots.find((s) => s.id === slotId);
			if (!slot) return;
			const { chainSequence } = useStudioStore.getState().timeline;
			const current = restingClip(slot, duration, { variantMap, runtime }, chainSequence);
			const { motionId, clip, chain } = current;
			const seconds = Math.max(1.5, clipLoopSeconds(current, useStudioStore.getState()) ?? 3);
			addClips([slotId], [{ motionId, clip, chain, label: clip, seconds }], roundFrame(startAtSec));
			setFocusedTrack({ kind: "slot", slotId });
		},
		[slots, getTime, duration, variantMap, runtime],
	);

	const pinDanceByIdOnSlot = useCallback(
		(slotId: number, danceId: string, startAtSec = getTime()) => {
			const meta = getBuiltInDanceMeta(danceId) ?? userDances.find((d) => d.id === danceId);
			if (!meta) return;
			addClips(
				[slotId],
				[{ motionId: meta.id, clip: meta.name, label: meta.name, seconds: Math.max(1.2, meta.duration) }],
				roundFrame(startAtSec),
			);
			setFocusedTrack({ kind: "slot", slotId });
		},
		[getTime, userDances],
	);

	const addSlotTransformKeyAt = useCallback(
		(slotId: number, atSec = getTime()) => {
			const slot = slots.find((s) => s.id === slotId);
			if (!slot) return;
			upsertSlotKeyframe(slotId, {
				t: roundFrame(atSec),
				position: [...slot.position],
				rotation: [...slot.rotation],
				scale: [...slot.scale],
				ease: "smooth",
			});
			setExpandedSlots((prev) => ({ ...prev, [slotId]: true }));
			setFocusedTrack({ kind: "slot", slotId });
		},
		[slots, getTime, upsertSlotKeyframe],
	);

	const addPropKeyAt = useCallback(
		(propId: string, atSec = getTime()) => {
			const prop = props.find((p) => p.id === propId);
			if (!prop) return;
			upsertPropKeyframe(propId, {
				t: roundFrame(atSec),
				position: [...prop.transform.position],
				rotation: [...prop.transform.rotation],
				scale: [...prop.transform.scale],
				visible: prop.visible,
				ease: "smooth",
			});
			setFocusedTrack({ kind: "prop", propId });
		},
		[props, getTime, upsertPropKeyframe],
	);

	const addStageKeyAt = useCallback(
		(atSec = getTime()) => {
			upsertStageKeyframe({
				t: roundFrame(atSec),
				animeAngle: stage.animeAngle,
				exposure: stage.stage3d.exposure,
				fogDensity: stage.stage3d.fogDensity,
				ease: "smooth",
			});
			setFocusedTrack({ kind: "stage" });
		},
		[getTime, stage.animeAngle, stage.stage3d.exposure, stage.stage3d.fogDensity, upsertStageKeyframe],
	);

	const addFxKeyAt = useCallback(
		(atSec = getTime()) => {
			upsertFxKeyframe({
				t: roundFrame(atSec),
				spotlights: stage.fx.spotlights,
				lasers: stage.fx.lasers,
				equalizer: stage.fx.equalizer,
				beatRings: stage.fx.beatRings,
				ledFloor: stage.fx.ledFloor,
				discoBall: stage.fx.discoBall,
				particles: stage.fx.particles,
				intensity: stage.fx.intensity,
				ease: "ease",
			});
			setFocusedTrack({ kind: "fx" });
		},
		[getTime, stage.fx, upsertFxKeyframe],
	);

	const handleToolbarAddKeyframe = () => {
		if (focusedTrack.kind === "camera") {
			keyCamera(focusedTrack.cameraId, getTime());
		} else if (focusedTrack.kind === "item") {
			keyDirectorItem(focusedTrack.itemId, getTime());
		} else if (focusedTrack.kind === "prop") {
			addPropKeyAt(focusedTrack.propId, getTime());
		} else if (focusedTrack.kind === "stage") {
			addStageKeyAt(getTime());
		} else if (focusedTrack.kind === "fx") {
			addFxKeyAt(getTime());
		} else if (activeSlot) {
			addSlotTransformKeyAt(focusedTrack.slotId ?? activeSlot.id, getTime());
		}
	};

	const handleAddMarker = () => {
		addTimelineMarker({
			t: roundFrame(getTime()),
			label: `Cue ${director.markers.length + 1}`,
		});
	};

	// Keyboard Delete for selected clip/keyframe/marker inside Director
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (!selection) return;
			if (e.key !== "Delete" && e.key !== "Backspace") return;
			const target = e.target as HTMLElement | null;
			if (
				target &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			e.preventDefault();
			deleteSelection();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [selection, deleteSelection]);

	// ─── Pointer Drag Helpers ──────────────────────────────────────────────────

	const startResizePanel = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.preventDefault();
		const startY = e.clientY;
		const startH = panelHeight;
		const limit = maxPanelHeight();
		const onMove = (ev: PointerEvent) => {
			setPanelHeight(clamp(startH + (startY - ev.clientY), MIN_PANEL_HEIGHT, limit));
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const toggleTallPanel = () => {
		setPanelHeight((prev) =>
			prev > DEFAULT_PANEL_HEIGHT + 40 ? DEFAULT_PANEL_HEIGHT : tallPanelHeight(),
		);
	};

	const handleResizeKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
		const step = e.shiftKey ? 64 : 24;
		const limit = maxPanelHeight();
		if (e.key === "ArrowUp") {
			e.preventDefault();
			setPanelHeight((prev) => clamp(prev + step, MIN_PANEL_HEIGHT, limit));
		} else if (e.key === "ArrowDown") {
			e.preventDefault();
			setPanelHeight((prev) => clamp(prev - step, MIN_PANEL_HEIGHT, limit));
		} else if (e.key === "Home") {
			e.preventDefault();
			setPanelHeight(MIN_PANEL_HEIGHT);
		} else if (e.key === "End") {
			e.preventDefault();
			setPanelHeight(limit);
		} else if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			toggleTallPanel();
		}
	};

	const startDragEndHandle = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		const x0 = e.clientX;
		const origDur = duration;
		const fixedPps = Math.max(pps, 1);

		const onMove = (ev: PointerEvent) => {
			const raw = origDur + (ev.clientX - x0) / fixedPps;
			const snapped = snapTime(raw, ev.altKey, undefined, true);
			setTimelineLength(clamp(roundFrame(snapped), MIN_TIMELINE_SEC, MAX_TIMELINE_SEC));
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			setSnapGuideSec(null);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const handleEndHandleKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
		const step = e.shiftKey ? 5 : 1;
		if (e.key === "ArrowRight" || e.key === "ArrowUp") {
			e.preventDefault();
			setTimelineLength(clamp(roundFrame(duration + step), MIN_TIMELINE_SEC, MAX_TIMELINE_SEC));
		} else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
			e.preventDefault();
			setTimelineLength(clamp(roundFrame(duration - step), MIN_TIMELINE_SEC, MAX_TIMELINE_SEC));
		}
	};

	const startScrubRuler = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.preventDefault();
		const rect = e.currentTarget.getBoundingClientRect();
		const wasPlaying = useStudioStore.getState().timeline.playing;
		if (wasPlaying) updateTimeline({ playing: false });

		const apply = (clientX: number, altKey: boolean) => {
			const raw = pxToSec(clientX - rect.left);
			const next = clamp(altKey ? roundFrame(raw) : roundFrame(raw), 0, duration);
			seekTimeline(next);
		};
		apply(e.clientX, e.altKey);

		const onMove = (ev: PointerEvent) => apply(ev.clientX, ev.altKey);
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			setSnapGuideSec(null);
			if (wasPlaying) updateTimeline({ playing: true });
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	const startDragCue = (
		e: ReactPointerEvent<HTMLElement>,
		cue: DirectorDanceCue,
		mode: "move" | "left" | "right",
	) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		setSelection({ kind: "cue", id: cue.id });
		setFocusedTrack({ kind: "slot", slotId: cue.slotId });
		setActiveId(cue.slotId);

		const x0 = e.clientX;
		const origStart = cue.startSec;
		const origDur = cue.durationSec;
		const origOffset = cue.offsetSec ?? 0;
		let moved = false;
		const speed = cue.speed ?? 1;
		const skip = new Set([cue.id]);
		const origCues = editableCues(useStudioStore.getState());
		const loopSec = clipLoopSeconds(cue, useStudioStore.getState());
		const clipEl = e.currentTarget.closest<HTMLElement>("[data-clip-id]") ?? e.currentTarget;
		const laneEl = clipEl.parentElement;
		const laneLeft = laneEl ? laneEl.getBoundingClientRect().left : 0;
		const clipTop = clipEl.getBoundingClientRect().top;

		const onMove = (ev: PointerEvent) => {
			// A click that wobbles isn't an edit, and would turn a resting clip into a real one.
			if (!moved && Math.abs(ev.clientX - x0) < 3) return;
			moved = true;
			const dt = (ev.clientX - x0) / pps;
			if (mode === "move") {
				const rawStart = Math.max(0, origStart + dt);
				const snapped = snapTime(rawStart, ev.altKey, skip);
				updateDirectorDanceCue(cue.id, { startSec: Math.max(0, snapped) });
			} else if (mode === "right") {
				const rawEnd = Math.max(origStart + 0.2, origStart + origDur + dt);
				const snappedEnd = snapTime(rawEnd, ev.altKey, skip);
				const nextDur = Math.max(0.2, Number((snappedEnd - origStart).toFixed(3)));
				resizeDirectorDanceCue(cue.id, nextDur, origCues);
				setClipDrag({
					cueId: cue.id,
					edge: "right",
					durationSec: nextDur,
					loopSec,
					loop: cue.loop !== false,
					anchorX: laneLeft + secToPx(origStart + nextDur),
					anchorY: clipTop,
				});
			} else {
				const maxStart = origStart + origDur - 0.2;
				const rawStart = clamp(origStart + dt, 0, maxStart);
				const snappedStart = clamp(snapTime(rawStart, ev.altKey, skip), 0, maxStart);
				const shift = snappedStart - origStart;
				const nextDur = Math.max(0.2, Number((origDur - shift).toFixed(3)));
				updateDirectorDanceCue(cue.id, {
					startSec: snappedStart,
					durationSec: nextDur,
					offsetSec: Math.max(0, Number((origOffset + shift * speed).toFixed(3))),
				});
				setClipDrag({
					cueId: cue.id,
					edge: "left",
					durationSec: nextDur,
					loopSec,
					loop: cue.loop !== false,
					anchorX: laneLeft + secToPx(snappedStart),
					anchorY: clipTop,
				});
			}
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			setSnapGuideSec(null);
			setClipDrag(null);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	/** Follows the pointer in seconds from where it went down, or counts as a click if it stays put. */
	const startDrag: Lane["startDrag"] = (e, onMove, onClick) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		const x0 = e.clientX;
		let moved = false;
		const move = (ev: PointerEvent) => {
			if (!moved && Math.abs(ev.clientX - x0) < 3) return;
			moved = true;
			onMove((ev.clientX - x0) / pps, ev.altKey);
		};
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
			setSnapGuideSec(null);
			if (!moved) onClick?.();
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};

	const startDragTimedItem = (
		e: ReactPointerEvent<HTMLElement>,
		id: string,
		origT: number,
		sel: DirectorSelection,
		onUpdateT: (nextT: number) => void,
	) => {
		if (e.button === 0) setSelection(sel);
		startDrag(
			e,
			(dt, bypass) => onUpdateT(snapTime(Math.max(0, origT + dt), bypass, new Set([id]))),
			() => seekTimeline(clamp(origT, 0, duration)),
		);
	};

	const contentEndSec = useMemo(
		() =>
			director.danceCues.reduce(
				(max, c) => Math.max(max, c.startSec + c.durationSec),
				duration,
			),
		[director.danceCues, duration],
	);
	const rightPadSec = Math.max(1.5, 48 / Math.max(pps, 1));

	const handleLaneWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
		if (e.ctrlKey || e.metaKey || e.altKey) {
			e.preventDefault();
			const rect = e.currentTarget.getBoundingClientRect();
			const localX = Math.max(0, e.clientX - rect.left - HEAD_WIDTH);
			const anchorSec = pxToSec(localX);
			const factor = Math.exp(-e.deltaY * 0.0022);
			const nextPps = clamp(pps * factor, 4, 320);
			setPps(nextPps);
			setScrollLeftSec(Math.max(0, anchorSec - localX / nextPps));
		} else if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
			e.preventDefault();
			const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
			const maxLeft = Math.max(0, contentEndSec + rightPadSec - laneViewportWidth / pps);
			setScrollLeftSec((prev) => clamp(prev + delta / pps, 0, maxLeft));
		}
	};

	const handleRulerWheel = (e: ReactWheelEvent<HTMLDivElement>) => {
		e.preventDefault();
		const rect = e.currentTarget.getBoundingClientRect();
		const localX = Math.max(0, e.clientX - rect.left);
		if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
			const maxLeft = Math.max(0, contentEndSec + rightPadSec - laneViewportWidth / pps);
			setScrollLeftSec((prev) => clamp(prev + (e.deltaX || e.deltaY) / pps, 0, maxLeft));
		} else {
			const anchorSec = pxToSec(localX);
			const nextPps = clamp(pps * Math.exp(-e.deltaY * 0.0022), 4, 320);
			setPps(nextPps);
			setScrollLeftSec(Math.max(0, anchorSec - localX / nextPps));
		}
	};

	// Minimap scrollbar drag & zoom
	const totalSpanSec = Math.max(contentEndSec + rightPadSec, scrollLeftSec + laneViewportWidth / pps);
	const viewSpanSec = Math.min(totalSpanSec, laneViewportWidth / Math.max(pps, 1));
	const thumbLeftPct = (scrollLeftSec / totalSpanSec) * 100;
	const thumbWidthPct = Math.max(6, (viewSpanSec / totalSpanSec) * 100);

	const startMinimapDrag = (
		e: ReactPointerEvent<HTMLElement>,
		kind: "track" | "body" | "left" | "right",
	) => {
		e.stopPropagation();
		e.preventDefault();
		const bar = minimapRef.current;
		if (!bar) return;
		const rect = bar.getBoundingClientRect();
		if (rect.width <= 0) return;

		if (kind === "track") {
			const centerSec = ((e.clientX - rect.left) / rect.width) * totalSpanSec;
			setScrollLeftSec(clamp(centerSec - viewSpanSec / 2, 0, Math.max(0, totalSpanSec - viewSpanSec)));
			return;
		}

		const x0 = e.clientX;
		const origA = scrollLeftSec;
		const origB = scrollLeftSec + viewSpanSec;

		const onMove = (ev: PointerEvent) => {
			const dSec = ((ev.clientX - x0) / rect.width) * totalSpanSec;
			if (kind === "body") {
				setScrollLeftSec(clamp(origA + dSec, 0, Math.max(0, totalSpanSec - viewSpanSec)));
			} else if (kind === "left") {
				const nextA = clamp(origA + dSec, 0, origB - 0.8);
				setPps(clamp(laneViewportWidth / Math.max(0.8, origB - nextA), 12, 320));
				setScrollLeftSec(nextA);
			} else {
				const nextB = clamp(origB + dSec, origA + 0.8, Math.max(duration + 4, origB + 4));
				setPps(clamp(laneViewportWidth / Math.max(0.8, nextB - origA), 12, 320));
			}
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	// Ruler tick marks
	const rulerTicks = useMemo(() => {
		const majorStep = RULER_STEPS.find((s) => s * pps >= 70) ?? 60;
		const minorDiv = majorStep >= 1 ? (majorStep % 5 === 0 ? 5 : 4) : 2;
		const minorStep = majorStep / minorDiv;
		const startIdx = Math.max(0, Math.floor(scrollLeftSec / minorStep));
		const endSec = scrollLeftSec + laneViewportWidth / pps + minorStep;
		const ticks: Array<{ t: number; x: number; major: boolean; label: string }> = [];
		for (let i = startIdx; i * minorStep <= endSec && ticks.length < 400; i++) {
			const t = i * minorStep;
			const major = Math.abs(t / majorStep - Math.round(t / majorStep)) < 1e-4;
			ticks.push({
				t,
				x: secToPx(t),
				major,
				label: major ? formatRulerTick(t, majorStep < 1) : "",
			});
		}
		return ticks;
	}, [pps, scrollLeftSec, laneViewportWidth, secToPx]);

	// Resolve selected entity for inline inspector & Curves view
	const cues = useMemo(
		() => editableCues({ slots, director, timeline: useStudioStore.getState().timeline, variantMap, runtime }),
		// eslint-disable-next-line react-hooks/exhaustive-deps
		[slots, director.danceCues, timeline.duration, timeline.chainSequence, variantMap, runtime],
	);
	const realCueIds = useMemo(
		() => new Set(director.danceCues.map((c) => c.id)),
		[director.danceCues],
	);
	const realSlotIds = useMemo(
		() => new Set(director.danceCues.map((c) => c.slotId)),
		[director.danceCues],
	);
	const clipCatalog = useMemo(
		() => ({ variantMap, runtime, userDances, beatSync }),
		[variantMap, runtime, userDances, beatSync],
	);
	const selectedCue: DirectorDanceCue | null =
		selection?.kind === "cue"
			? (cues.find((c) => c.id === selection.id) ?? null)
			: null;

	const selectedKfInfo = useMemo(() => {
		if (!selection) return null;
		if (selection.kind === "slotKf") {
			const k = (director.slotKeyframes[selection.slotId] ?? []).find((x) => x.id === selection.id);
			return k ? { label: `Slot #${selection.slotId} Transform`, kf: k, ease: k.ease, t: k.t } : null;
		}
		if (selection.kind === "propKf") {
			const k = (director.propKeyframes[selection.propId] ?? []).find((x) => x.id === selection.id);
			const p = props.find((x) => x.id === selection.propId);
			return k ? { label: `${p?.label ?? "Prop"} Key`, kf: k, ease: k.ease, t: k.t } : null;
		}
		if (selection.kind === "stageKf") {
			const k = director.stageKeyframes.find((x) => x.id === selection.id);
			return k ? { label: "Stage Key", kf: k, ease: k.ease, t: k.t } : null;
		}
		if (selection.kind === "fxKf") {
			const k = director.fxKeyframes.find((x) => x.id === selection.id);
			return k ? { label: "Stage FX Key", kf: k, ease: k.ease, t: k.t } : null;
		}
		return null;
	}, [selection, director, props]);

	const updateSelectedEase = (ease: KeyframeEase) => {
		if (!selection) return;
		if (selection.kind === "slotKf") updateSlotKeyframe(selection.slotId, selection.id, { ease });
		else if (selection.kind === "propKf") updatePropKeyframe(selection.propId, selection.id, { ease });
		else if (selection.kind === "stageKf") updateStageKeyframe(selection.id, { ease });
		else if (selection.kind === "fxKf") updateFxKeyframe(selection.id, { ease });
	};

	const canSplitCue = useStudioStore(({ timeline }) => {
		const t = clamp(timeline.time, 0, duration);
		return selectedCue !== null && t > selectedCue.startSec + 0.16 &&
			t < selectedCue.startSec + selectedCue.durationSec - 0.16;
	});

	const handleTogglePlay = () => {
		if (!timeline.playing && getTime() >= trimEnd - 0.005) {
			seekTimeline(trimStart);
		}
		updateTimeline({ playing: !timeline.playing });
	};

	const stepTimelineLength = (dir: -1 | 1, shiftKey: boolean) => {
		const step = shiftKey ? 5 : 1;
		const next = clamp(Number((duration + dir * step).toFixed(2)), MIN_TIMELINE_SEC, MAX_TIMELINE_SEC);
		setTimelineLength(next);
	};

	const commitLengthDraft = (raw: string) => {
		const parsed = parseLengthText(raw);
		if (parsed !== null) {
			setTimelineLength(clamp(parsed, MIN_TIMELINE_SEC, MAX_TIMELINE_SEC));
		}
	};

	const cap = useRef<HTMLDivElement>(null);
	const needle = useRef<HTMLDivElement>(null);
	const clock = useRef<HTMLSpanElement>(null);
	const menuClock = useRef<HTMLSpanElement>(null);
	useTimelineClock((time) => {
		const t = clamp(time, 0, duration);
		const x = secToPx(t);
		for (const [el, margin] of [[cap.current, 6], [needle.current, 2]] as const) {
			if (!el) continue;
			el.hidden = x < -margin || x > laneViewportWidth + margin;
			el.style.left = `${x}px`;
		}
		const text = formatTimecode(t);
		if (clock.current) clock.current.textContent = text;
		if (menuClock.current) menuClock.current.textContent = text;
	});
	const endHandleX = secToPx(duration);

	const lane: Lane = {
		pps,
		width: laneViewportWidth,
		duration,
		get currentTime() { return getTime(); },
		selection,
		secToPx,
		secAt: (e) =>
			clamp(roundFrame(pxToSec(e.clientX - e.currentTarget.getBoundingClientRect().left)), 0, duration),
		seek: seekTimeline,
		select: setSelection,
		snap: snapTime,
		startDrag,
		startDragKey: startDragTimedItem,
	};

	// ─── Curves Editor Data (when Curves tab is selected) ──────────────────────
	const curvesSeries = useMemo(() => {
		if (viewMode !== "curves") return null;
		if (focusedTrack.kind === "camera") {
			const cam = director.cameras.find((c) => c.id === focusedTrack.cameraId) ?? director.cameras[0];
			const keys = cam.keyframes;
			return {
				title: `${cam.name}: position and lens`,
				keys: keys.map((k) => ({ id: k.id, t: k.t, ease: k.ease })),
				channels: [
					{ name: "Cam X", color: "#ff6b6b", pts: keys.map((k) => ({ t: k.t, v: k.position[0] })) },
					{ name: "Cam Y", color: "#4ade80", pts: keys.map((k) => ({ t: k.t, v: k.position[1] })) },
					{ name: "Cam Z", color: "#38bdf8", pts: keys.map((k) => ({ t: k.t, v: k.position[2] })) },
					{ name: "FOV/10", color: "#efcf62", pts: keys.map((k) => ({ t: k.t, v: k.fov / 10 })) },
				],
			};
		}
		if (focusedTrack.kind === "item") {
			const item = director.items.find((i) => i.id === focusedTrack.itemId);
			if (item) {
				const keys: Array<{ id: string; t: number; ease: KeyframeEase; pose: Record<string, number> }> =
					item.keyframes;
				return {
					title: itemLabel(item),
					keys,
					channels: ITEM_CURVES[item.kind].map(({ name, of, color }) => ({
						name,
						color,
						pts: keys.map((k) => ({ t: k.t, v: k.pose[of] })),
					})),
				};
			}
		}
		if (focusedTrack.kind === "fx") {
			const keys = director.fxKeyframes;
			return {
				title: "Stage Effects — Intensity (%)",
				keys: keys.map((k) => ({ id: k.id, t: k.t, ease: k.ease })),
				channels: [
					{ name: "Intensity", color: "#38bdf8", pts: keys.map((k) => ({ t: k.t, v: k.intensity })) },
				],
			};
		}
		if (focusedTrack.kind === "stage") {
			const keys = director.stageKeyframes;
			return {
				title: "Stage — Exposure & Fog Density",
				keys: keys.map((k) => ({ id: k.id, t: k.t, ease: k.ease })),
				channels: [
					{ name: "Exposure×50", color: "#efcf62", pts: keys.map((k) => ({ t: k.t, v: k.exposure * 50 })) },
					{ name: "Fog %", color: "#ff72b6", pts: keys.map((k) => ({ t: k.t, v: k.fogDensity })) },
				],
			};
		}
		const targetSlotId =
			focusedTrack.kind === "slot" ? focusedTrack.slotId : (activeSlot?.id ?? 1);
		const keys = director.slotKeyframes[targetSlotId] ?? [];
		const sl = slots.find((s) => s.id === targetSlotId);
		const v = sl ? variantMap[sl.actor] : undefined;
		return {
			title: `${v?.baseName ?? `Slot #${targetSlotId}`} — Position X/Y/Z`,
			keys: keys.map((k) => ({ id: k.id, t: k.t, ease: k.ease })),
			channels: [
				{ name: "Pos X", color: "#ff6b6b", pts: keys.map((k) => ({ t: k.t, v: k.position[0] })) },
				{ name: "Pos Y", color: "#4ade80", pts: keys.map((k) => ({ t: k.t, v: k.position[1] })) },
				{ name: "Pos Z", color: "#38bdf8", pts: keys.map((k) => ({ t: k.t, v: k.position[2] })) },
			],
		};
	}, [viewMode, focusedTrack, director, activeSlot, slots, variantMap]);

	return (
		<section
			className="director-nle-dock relative flex flex-none flex-col border-t border-[var(--card-border)] bg-[var(--panel)] select-none"
			style={{ height: `${panelHeight}px` }}
			aria-label="Director multi-track timeline"
		>
			{/* Top Draggable Resize Handle */}
			<div
				role="separator"
				aria-orientation="horizontal"
				aria-label="Resize timeline height"
				aria-valuemin={MIN_PANEL_HEIGHT}
				aria-valuemax={maxPanelHeight()}
				aria-valuenow={Math.round(panelHeight)}
				tabIndex={0}
				onPointerDown={startResizePanel}
				onDoubleClick={toggleTallPanel}
				onKeyDown={handleResizeKeyDown}
				title="Drag to resize timeline height. Double-click to toggle tall view."
				className="group flex h-2.5 flex-none cursor-ns-resize items-center justify-center bg-[var(--surface)] transition-colors hover:bg-[var(--panel-subtle)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:-outline-offset-2"
			>
				<span
					aria-hidden="true"
					className="h-1 w-10 rounded-full bg-[var(--muted)]/45 transition-colors group-hover:bg-[var(--accent)] group-focus-visible:bg-[var(--accent)]"
				/>
			</div>

			{/* ─── Top Director Transport & Tools Bar ─── */}
			<div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5">
				{/* Left: Auto-keyframe, Snap, Keyframe, Split, Marker, Walk */}
				<div className="flex items-center gap-1">
					<button
						type="button"
						onClick={() => updateDirector({ autoKeyframe: !director.autoKeyframe })}
						aria-pressed={director.autoKeyframe}
						title="Auto-keyframe: automatically record transform keyframes when moving characters or props"
						className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[11px] font-bold transition ${
							director.autoKeyframe
								? "border-[#ff4f8b] bg-[#ff4f8b]/18 text-[#ff8cb4]"
								: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<span
							className={`h-2 w-2 rounded-full ${
								director.autoKeyframe
									? "bg-[#ff4f8b] shadow-[0_0_8px_#ff4f8b]"
									: "bg-[var(--muted)]/60"
							}`}
						/>
						<span>Auto-keyframe</span>
					</button>

					<button
						type="button"
						onClick={() => updateDirector({ snap: !director.snap })}
						aria-pressed={director.snap}
						title="Snap clips & keyframes to beats, edges, and playhead (hold Alt to bypass)"
						className={`grid h-7 w-7 place-items-center rounded-[5px] border transition ${
							director.snap
								? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
								: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<Magnet size={13} />
					</button>

					<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

					<button
						type="button"
						onClick={handleToolbarAddKeyframe}
						title="Add keyframe on focused track at playhead"
						className="grid h-7 w-7 place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
					>
						<Diamond size={13} />
					</button>

					<button
						type="button"
						disabled={!canSplitCue}
						onClick={() => {
							if (selectedCue) splitDirectorDanceCue(selectedCue.id, getTime());
						}}
						title={
							canSplitCue
								? "Split selected clip at playhead"
								: "Select a clip under the playhead to split"
						}
						className="grid h-7 w-7 place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--cyan)] hover:text-[var(--cyan)] disabled:opacity-35"
					>
						<Scissors size={13} />
					</button>

					<button
						type="button"
						onClick={handleAddMarker}
						title="Drop named marker flag at playhead"
						className="grid h-7 w-7 place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
					>
						<Flag size={13} />
					</button>

					<button
						type="button"
						onClick={() => setWalkDrawMode(!walkDrawMode)}
						aria-pressed={walkDrawMode}
						title="Draw 3D walk path on floor / stage for active character"
						className={`inline-flex h-7 items-center gap-1 rounded-[5px] border px-2 text-[11px] font-bold transition ${
							walkDrawMode
								? "border-[var(--cyan)] bg-[var(--cyan)] text-black"
								: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<Route size={12} />
						<span className="hidden xl:inline">Walk</span>
					</button>
				</div>

				{/* Center: Transport Controls + Timecode */}
				<div className="flex items-center gap-1">
					<button
						type="button"
						onClick={() => seekTimeline(trimStart)}
						title="Jump to start"
						className="grid h-7 w-7 place-items-center rounded text-[var(--muted)] transition hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					>
						<SkipBack size={13} />
					</button>
					<button
						type="button"
						onClick={() => stepTimelineFrame(-1)}
						title="Step back 1 frame (←)"
						className="grid h-7 w-6 place-items-center rounded text-[var(--muted)] transition hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					>
						<ChevronLeft size={14} />
					</button>

					<button
						type="button"
						onClick={handleTogglePlay}
						aria-pressed={timeline.playing}
						title={timeline.playing ? "Pause (Space)" : "Play (Space)"}
						className="mx-0.5 grid h-8 w-8 place-items-center rounded-full bg-[var(--accent)] text-[var(--accent-ink)] shadow-[0_2px_10px_rgba(239,207,98,0.35)] transition hover:brightness-110"
					>
						{timeline.playing ? (
							<Pause size={15} fill="currentColor" />
						) : (
							<Play size={15} fill="currentColor" className="translate-x-[1px]" />
						)}
					</button>

					<button
						type="button"
						onClick={() => stepTimelineFrame(1)}
						title="Step forward 1 frame (→)"
						className="grid h-7 w-6 place-items-center rounded text-[var(--muted)] transition hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					>
						<ChevronRight size={14} />
					</button>
					<button
						type="button"
						onClick={() => seekTimeline(trimEnd)}
						title="Jump to end"
						className="grid h-7 w-7 place-items-center rounded text-[var(--muted)] transition hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					>
						<SkipForward size={13} />
					</button>

					<button
						type="button"
						onClick={() => updateTimeline({ loop: !timeline.loop })}
						aria-pressed={timeline.loop}
						title="Loop playback"
						className={`grid h-7 w-7 place-items-center rounded-[5px] border transition ${
							timeline.loop
								? "border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[var(--accent)]"
								: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
						}`}
					>
						<Repeat size={13} />
					</button>

					<div className="enikk-mono ml-1.5 flex items-center gap-1 text-[12px] font-bold">
						<span className="text-[var(--accent)]" ref={clock} />
						<span className="text-[var(--muted)]" aria-hidden="true">
							/
						</span>
						<div
							role="group"
							aria-label="Timeline length"
							className="inline-flex h-7 items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)]"
						>
							<button
								type="button"
								disabled={duration <= MIN_TIMELINE_SEC}
								onClick={(e) => stepTimelineLength(-1, e.shiftKey)}
								aria-label="Decrease timeline length by 1 second"
								title="Decrease length by 1 s (Shift: 5 s)"
								className="grid h-full w-6 place-items-center text-[var(--muted)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35"
							>
								<Minus size={11} />
							</button>
							<input
								type="text"
								inputMode="decimal"
								aria-label="Timeline length in seconds"
								title={
									director.durationFixed
										? "Timeline length (enter seconds like 12, 12.5 or 0:12)"
										: "Auto timeline length (type seconds like 12, 12.5 or 0:12 to set)"
								}
								value={lengthDraft !== null ? lengthDraft : formatLengthShort(duration)}
								onFocus={(e) => e.currentTarget.select()}
								onChange={(e) => setLengthDraft(e.target.value)}
								onBlur={() => {
									if (lengthDraft !== null && !cancelLengthRef.current) commitLengthDraft(lengthDraft);
									cancelLengthRef.current = false;
									setLengthDraft(null);
								}}
								onKeyDown={(e) => {
									e.stopPropagation();
									if (e.key === "Enter") {
										e.currentTarget.blur();
									} else if (e.key === "Escape") {
										cancelLengthRef.current = true;
										e.currentTarget.blur();
									} else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
										e.preventDefault();
										const dir = e.key === "ArrowUp" ? 1 : -1;
										const step = e.shiftKey ? 5 : 1;
										const base = parseLengthText(e.currentTarget.value) ?? duration;
										const next = clamp(
											Number((base + dir * step).toFixed(2)),
											MIN_TIMELINE_SEC,
											MAX_TIMELINE_SEC,
										);
										setTimelineLength(next);
										setLengthDraft(null);
									}
								}}
								className="enikk-mono h-full w-[52px] border-x border-[var(--line)] bg-transparent px-1 text-center text-[11.5px] font-bold text-[var(--text)] outline-none focus:bg-[var(--panel)]"
							/>
							<button
								type="button"
								disabled={duration >= MAX_TIMELINE_SEC}
								onClick={(e) => stepTimelineLength(1, e.shiftKey)}
								aria-label="Increase timeline length by 1 second"
								title="Increase length by 1 s (Shift: 5 s)"
								className="grid h-full w-6 place-items-center text-[var(--muted)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--text)] disabled:cursor-not-allowed disabled:opacity-35"
							>
								<Plus size={11} />
							</button>
							<button
								ref={lengthMenuBtnRef}
								type="button"
								aria-haspopup="menu"
								aria-expanded={lengthMenuOpen}
								aria-label="Timeline length presets"
								title="Timeline length presets"
								onClick={() => setLengthMenuOpen((prev) => !prev)}
								className="grid h-full w-5 place-items-center border-l border-[var(--line)] text-[var(--muted)] transition-colors hover:bg-[var(--panel)] hover:text-[var(--text)]"
							>
								<ChevronDown size={11} />
							</button>
						</div>
						{lengthMenuOpen && (
							<PortalPopover
								anchor={lengthMenuBtnRef}
								onClose={() => setLengthMenuOpen(false)}
								align="right"
								minWidth={152}
								ariaLabel="Timeline length presets"
							>
								{LENGTH_PRESETS.map((sec) => {
									const active = director.durationFixed && Math.abs(duration - sec) < 0.01;
									return (
										<button
											key={sec}
											type="button"
											role="menuitem"
											onClick={() => {
												setTimelineLength(sec);
												setLengthMenuOpen(false);
											}}
											className={`flex h-7 w-full items-center justify-between rounded-[5px] px-2 text-left text-[12px] font-semibold transition-colors ${
												active
													? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
													: "text-[var(--text)] hover:bg-[var(--panel-subtle)]"
											}`}
										>
											<span>{sec} s</span>
											{active && <Check size={12} />}
										</button>
									);
								})}
								<div className="my-1 border-t border-[var(--line)]" />
								<button
									type="button"
									role="menuitem"
									onClick={() => {
										setTimelineLength(null);
										setLengthMenuOpen(false);
									}}
									className={`flex h-7 w-full items-center justify-between rounded-[5px] px-2 text-left text-[12px] font-semibold transition-colors ${
										!director.durationFixed
											? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
											: "text-[var(--text)] hover:bg-[var(--panel-subtle)]"
									}`}
								>
									<span>Fit to content</span>
									{!director.durationFixed && <Check size={12} />}
								</button>
							</PortalPopover>
						)}
					</div>
				</div>

				{/* Right: Timeline / Curves Toggle + Zoom + Fit + Collapse */}
				<div className="flex items-center gap-1.5">
					<div className="flex items-center rounded-full border border-[var(--line)] bg-[var(--panel-subtle)] p-0.5">
						<button
							type="button"
							onClick={() => setViewMode("timeline")}
							className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition ${
								viewMode === "timeline"
									? "bg-[var(--panel)] text-[var(--text)] shadow-xs"
									: "text-[var(--muted)] hover:text-[var(--text)]"
							}`}
						>
							<Clapperboard size={11} />
							<span>Timeline</span>
						</button>
						<button
							type="button"
							onClick={() => setViewMode("curves")}
							className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-bold transition ${
								viewMode === "curves"
									? "bg-[var(--panel)] text-[var(--cyan)] shadow-xs"
									: "text-[var(--muted)] hover:text-[var(--text)]"
							}`}
						>
							<Activity size={11} />
							<span>Curves</span>
						</button>
					</div>

					<input
						type="range"
						min={14}
						max={240}
						step={2}
						value={Math.round(pps)}
						onChange={(e) => setPps(Number(e.target.value))}
						title={`Timeline zoom (${Math.round(pps)} px/s)`}
						className="enikk-range hidden w-16 sm:block"
					/>

					<button
						type="button"
						onClick={fitView}
						title="Fit entire timeline in view"
						className="grid h-7 w-7 place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] transition hover:text-[var(--text)]"
					>
						<Maximize2 size={12} />
					</button>

					<button
						type="button"
						onClick={() => setDirectorDrawerOpen(false)}
						title="Collapse Director timeline back to compact scrub bar"
						aria-label="Collapse Director timeline"
						className="grid h-7 w-7 place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
					>
						<ChevronDown size={15} />
					</button>
				</div>
			</div>

			{/* ─── Contextual Inline Inspector Strip (for selected keyframe) ─── */}
			{selectedKfInfo && (
				<div className="flex flex-none flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-1 text-[11px]">
					<div className="flex flex-wrap items-center gap-2">
						<span className="inline-flex items-center gap-1 font-bold text-[var(--accent)]">
							<Diamond size={11} />
							{selectedKfInfo.label}
						</span>
						<span className="enikk-mono text-[10.5px] text-[var(--muted)]">
							@ {selectedKfInfo.t.toFixed(2)}s
						</span>
						<label className="inline-flex items-center gap-1 text-[10.5px] text-[var(--muted)]">
							<span>Easing</span>
							<select
								value={selectedKfInfo.ease}
								onChange={(e) => {
									const next = KEYFRAME_EASES.find((ez) => ez.id === e.target.value);
									if (next) updateSelectedEase(next.id);
								}}
								className="rounded border border-[var(--line)] bg-[var(--panel)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--text)]"
							>
								{KEYFRAME_EASES.map((ez) => (
									<option key={ez.id} value={ez.id}>
										{ez.label}
									</option>
								))}
							</select>
						</label>
					</div>
					<div className="flex items-center gap-1">
						<button
							type="button"
							onClick={() => seekTimeline(selectedKfInfo.t)}
							className="enikk-btn enikk-btn-sm !min-h-[22px] !px-2 !text-[10px]"
						>
							Jump
						</button>
						<button
							type="button"
							onClick={deleteSelection}
							className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[22px] !px-2 !text-[10px]"
						>
							<Trash2 size={10} />
							Delete
						</button>
					</div>
				</div>
			)}

			{/* ─── Main Body: Multi-Track NLE OR Curves Graph ─── */}
			<div className="relative flex min-h-0 flex-1">
			{viewMode === "curves" && curvesSeries ? (
				<div className="flex min-h-0 min-w-0 flex-1 flex-col gap-1.5 overflow-hidden bg-[var(--panel)] p-2.5">
					<div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
						<div className="flex items-center gap-2">
							<span className="font-bold text-[var(--text)]">{curvesSeries.title}</span>
							<div className="flex items-center gap-2">
								{curvesSeries.channels.map((ch) => (
									<span
										key={ch.name}
										className="inline-flex items-center gap-1 text-[10px] font-semibold text-[var(--muted)]"
									>
										<span
											className="h-2 w-2 rounded-full"
											style={{ backgroundColor: ch.color }}
										/>
										{ch.name}
									</span>
								))}
							</div>
						</div>
						<span className="enikk-mono text-[10px] text-[var(--muted)]">
							{curvesSeries.keys.length} keyframe{curvesSeries.keys.length === 1 ? "" : "s"}
						</span>
					</div>

					<div className="relative min-h-0 flex-1 overflow-hidden rounded border border-[var(--line)] bg-[#0b0d12]">
						{curvesSeries.keys.length < 2 ? (
							<div className="grid h-full place-items-center text-center text-[11.5px] text-[var(--muted)]">
								Add at least 2 keyframes on the focused track to see its curve.
							</div>
						) : (
							<CurveGraphSvg
								channels={curvesSeries.channels}
								duration={duration}
								onScrub={(t) => seekTimeline(t)}
							/>
						)}
					</div>
				</div>
			) : (
				<div
					ref={lanesViewportRef}
					onWheel={handleLaneWheel}
					className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
				>
					{/* Sticky Header Row: + Add Corner + Time Ruler */}
					<div className="flex flex-none border-b border-[var(--line)] bg-[var(--surface)]">
						{/* Top-Left + Add Button */}
						<div
							ref={addMenuRef}
							className="relative flex flex-none items-center justify-between border-r border-[var(--line)] px-2 py-1"
							style={{ width: `${HEAD_WIDTH}px` }}
						>
							<button
								type="button"
								aria-haspopup="menu"
								aria-expanded={addMenuOpen}
								onClick={() => setAddMenuOpen((o) => !o)}
								className="inline-flex h-6 items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--panel-subtle)] px-2.5 text-[11px] font-bold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
							>
								<Plus size={12} />
								<span>Add</span>
							</button>

							<span className="enikk-mono text-[10px] text-[var(--muted)]">
								{Math.round(bpm)} BPM
							</span>

							{addMenuOpen && (
								<AddMenu
									anchor={addMenuRef}
									timecode={<span ref={menuClock} />}
									onClose={() => setAddMenuOpen(false)}
									onPinCue={() => activeSlot && pinCurrentCueOnSlot(activeSlot.id, getTime())}
									onPinDance={(id) => activeSlot && pinDanceByIdOnSlot(activeSlot.id, id, getTime())}
									onCameraKey={() => {
										const camera = cameraInUse();
										setFocusedTrack({ kind: "camera", cameraId: camera.id });
										keyCamera(camera.id, roundFrame(getTime()));
									}}
									onTransformKey={() => activeSlot && addSlotTransformKeyAt(activeSlot.id, getTime())}
									onStageKey={() => addStageKeyAt(getTime())}
									onFxKey={() => addFxKeyAt(getTime())}
									onMarker={handleAddMarker}
								/>
							)}
						</div>

						{/* Time Ruler */}
						<div
							onPointerDown={startScrubRuler}
							onWheel={handleRulerWheel}
							className="relative h-7 flex-1 cursor-ew-resize overflow-clip bg-[#0c0e13]"
						>
							{/* Active Trim Bar at top of ruler */}
							<div
								className="pointer-events-none absolute top-0 h-[3px] bg-[var(--cyan)]/65"
								style={{
									left: `${Math.max(0, secToPx(trimStart))}px`,
									width: `${Math.max(2, secToPx(trimEnd) - Math.max(0, secToPx(trimStart)))}px`,
								}}
							/>

							{/* Ruler Ticks */}
							{rulerTicks.map((tk) => (
								<div
									key={tk.t}
									className="pointer-events-none absolute bottom-0"
									style={{ left: `${tk.x}px` }}
								>
									<div
										className={`w-px ${
											tk.major ? "h-2.5 bg-white/45" : "h-1.5 bg-white/20"
										}`}
									/>
									{tk.major && (
										<span className="enikk-mono absolute bottom-2.5 left-1 whitespace-nowrap text-[10px] text-[var(--muted)]">
											{tk.label}
										</span>
									)}
								</div>
							))}

							{/* Draggable Markers */}
							{director.markers.map((m: TimelineMarker) => {
								const mx = secToPx(m.t);
								if (mx < -40 || mx > laneViewportWidth + 40) return null;
								const isSel = selection?.kind === "marker" && selection.id === m.id;
								return (
									<div
										key={m.id}
										onPointerDown={(e) =>
											startDragTimedItem(
												e,
												m.id,
												m.t,
												{ kind: "marker", id: m.id },
												(nextT) => updateTimelineMarker(m.id, { t: nextT }),
											)
										}
										onDoubleClick={(e) => {
											e.stopPropagation();
											setEditingMarkerId(m.id);
										}}
										onContextMenu={(e) => {
											e.preventDefault();
											removeTimelineMarker(m.id);
										}}
										title={`${m.label} @ ${m.t.toFixed(2)}s (Drag to move · Double-click rename · Right-click delete)`}
										className="absolute top-0.5 z-20 flex cursor-grab items-center gap-1"
										style={{ left: `${mx - 5}px` }}
									>
										<span
											className={`h-2.5 w-2.5 rounded-full border-2 ${
												isSel
													? "border-[var(--accent)] bg-white"
													: "border-[#ef4444] bg-white"
											}`}
										/>
										{editingMarkerId === m.id ? (
											<input
												type="text"
												autoFocus
												defaultValue={m.label}
												onBlur={(e) => {
													updateTimelineMarker(m.id, {
														label: e.target.value.trim() || m.label,
													});
													setEditingMarkerId(null);
												}}
												onKeyDown={(e) => {
													if (e.key === "Enter") (e.target as HTMLInputElement).blur();
													if (e.key === "Escape") setEditingMarkerId(null);
												}}
												className="w-20 rounded bg-[var(--panel)] px-1 text-[10px] text-[var(--text)] outline-none ring-1 ring-[var(--accent)]"
											/>
										) : (
											<span className="rounded bg-black/75 px-1 text-[9.5px] font-bold text-white/90">
												{m.label}
											</span>
										)}
									</div>
								);
							})}

							{/* Draggable Timeline End Handle */}
							{endHandleX >= -14 && endHandleX <= laneViewportWidth + 14 && (
								<div
									role="slider"
									tabIndex={0}
									aria-label="Timeline end"
									aria-valuemin={MIN_TIMELINE_SEC}
									aria-valuemax={MAX_TIMELINE_SEC}
									aria-valuenow={Number(duration.toFixed(2))}
									onPointerDown={startDragEndHandle}
									onKeyDown={handleEndHandleKeyDown}
									title={`Timeline end (${formatLengthShort(duration)}). Drag to resize length.`}
									className="group/end absolute inset-y-0 z-25 flex w-3 -translate-x-1/2 cursor-ew-resize items-center justify-center focus-visible:outline-2 focus-visible:outline-[var(--accent)]"
									style={{ left: `${endHandleX}px` }}
								>
									<span
										aria-hidden="true"
										className="flex h-5 w-2.5 flex-col items-center justify-center gap-[2px] rounded-[3px] border border-[var(--cyan)] bg-[var(--panel)] shadow-xs transition-colors group-hover/end:bg-[var(--cyan)]"
									>
										<span className="h-[1px] w-1 bg-[var(--cyan)] group-hover/end:bg-[var(--accent-ink)]" />
										<span className="h-[1px] w-1 bg-[var(--cyan)] group-hover/end:bg-[var(--accent-ink)]" />
										<span className="h-[1px] w-1 bg-[var(--cyan)] group-hover/end:bg-[var(--accent-ink)]" />
									</span>
								</div>
							)}

							{/* Playhead Cap */}
							<div
								className="pointer-events-none absolute bottom-0 z-30 -translate-x-1/2"
								ref={cap}
							>
								<div className="h-3 w-3 rounded-full border-2 border-[var(--accent)] bg-white shadow" />
							</div>
						</div>
					</div>

					{/* Scrollable Track Rows + Global Playhead / Beat Grid / Snap Guide Overlay */}
					<div className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-[#101218]">
						{/* Background Beat Grid + Markers + End Shading (aligned to lanes column) */}
						<div
							className="pointer-events-none absolute inset-y-0 right-0 overflow-clip"
							style={{ left: `${HEAD_WIDTH}px` }}
						>
							{visibleBeats.map((b) => (
								<div
									key={b.t}
									className={`absolute inset-y-0 w-px ${
										b.isBar ? "bg-white/[0.08]" : "bg-white/[0.03]"
									}`}
									style={{ left: `${secToPx(b.t)}px` }}
								/>
							))}

							{/* Past-end shaded area */}
							<div
								className="absolute inset-y-0 right-0 border-l border-[var(--cyan)]/45 bg-black/35"
								style={{ left: `${Math.max(0, secToPx(duration))}px` }}
							/>

							{/* Marker guide lines */}
							{director.markers.map((m) => (
								<div
									key={m.id}
									className="absolute inset-y-0 w-px bg-[#ef4444]/35"
									style={{ left: `${secToPx(m.t)}px` }}
								/>
							))}

							{/* Active Snap Guide */}
							{snapGuideSec !== null && (
								<div
									className="absolute inset-y-0 z-20 w-[1.5px] bg-[var(--cyan)] shadow-[0_0_8px_var(--cyan)]"
									style={{ left: `${secToPx(snapGuideSec)}px` }}
								/>
							)}

							{/* Vertical Playhead Needle */}
							<div
								className="absolute inset-y-0 z-30 w-[1.5px] bg-[var(--accent)] shadow-[0_0_8px_rgba(239,207,98,0.65)]"
								ref={needle}
							/>
						</div>

						{/* ── 1. Character Slot Rows ── */}
						{slots.map((slot, idx) => {
							const variant = variantMap[slot.actor];
							const local = slot.actor.startsWith("local:")
								? localModels[slot.actor]
								: undefined;
							const slotName = variant?.baseName ?? variant?.name ?? local?.name ?? `Slot #${slot.id}`;
							const ringColor = SLOT_RING_COLORS[idx % SLOT_RING_COLORS.length];
							const slotCues = cues.filter((c) => c.slotId === slot.id);
							const slotKfs: SlotTransformKeyframe[] = director.slotKeyframes[slot.id] ?? [];
							const isExpanded = Boolean(expandedSlots[slot.id]);
							const isFocused = focusedTrack.kind === "slot" && focusedTrack.slotId === slot.id;

							return (
								<div key={slot.id} className="flex flex-col">
									{/* Main Character Cue Row */}
									<div
										className={`flex h-[42px] border-b border-white/[0.07] ${
											isFocused ? "bg-[var(--accent)]/[0.06]" : "bg-transparent"
										}`}
									>
										{/* Left Track Header */}
										<div
											onClick={() => {
												setActiveId(slot.id);
												setFocusedTrack({ kind: "slot", slotId: slot.id });
											}}
											className={`group flex flex-none cursor-pointer items-center gap-1.5 border-r border-[var(--line)] px-2 ${
												isFocused ? "bg-[var(--accent)]/12" : "bg-[var(--surface)]/80 hover:bg-[var(--panel-subtle)]"
											}`}
											style={{ width: `${HEAD_WIDTH}px` }}
										>
											<button
												type="button"
												onClick={(e) => {
													e.stopPropagation();
													setExpandedSlots((prev) => ({
														...prev,
														[slot.id]: !prev[slot.id],
													}));
												}}
												title="Expand transform keyframes"
												className="grid h-4 w-4 shrink-0 place-items-center text-[var(--muted)] hover:text-[var(--text)]"
											>
												{isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
											</button>

											<div
												className="shrink-0 rounded-full p-[1.5px]"
												style={{ backgroundColor: ringColor }}
											>
												<VariantAvatar
													variant={variant}
													localName={local?.name}
													size={24}
													className="!rounded-full !border-0"
												/>
											</div>

											<span
												className="min-w-0 flex-1 truncate text-[12px] font-bold"
												style={{ color: isFocused ? ringColor : "var(--text)" }}
											>
												{slotName}
											</span>

											<button
												type="button"
												onClick={(e) => {
													e.stopPropagation();
													pinCurrentCueOnSlot(slot.id, getTime());
												}}
												title={`Add ${slotName}'s current clip at playhead`}
												className="grid h-5 w-5 shrink-0 place-items-center rounded border border-transparent text-[var(--muted)] opacity-70 transition hover:border-[var(--cyan)] hover:bg-[var(--cyan-soft)] hover:text-[var(--cyan)] group-hover:opacity-100"
											>
												<Plus size={12} />
											</button>
										</div>

										{/* Character Clip Lane */}
										<div
											onClick={(e: ReactMouseEvent<HTMLDivElement>) => {
												if (e.target !== e.currentTarget) return;
												const rect = e.currentTarget.getBoundingClientRect();
												setActiveId(slot.id);
												setFocusedTrack({ kind: "slot", slotId: slot.id });
												setSelection(null);
												seekTimeline(clamp(roundFrame(pxToSec(e.clientX - rect.left)), 0, duration));
											}}
											onDoubleClick={(e: ReactMouseEvent<HTMLDivElement>) => {
												if (e.target !== e.currentTarget) return;
												const rect = e.currentTarget.getBoundingClientRect();
												const atSec = clamp(roundFrame(pxToSec(e.clientX - rect.left)), 0, duration);
												pinCurrentCueOnSlot(slot.id, atSec);
											}}
											className="relative flex-1 overflow-clip"
										>
											{realSlotIds.has(slot.id) &&
												computeIdleGaps(slotCues, duration).map((gap) => {
													const gx = secToPx(gap.startSec);
													const gw = (gap.endSec - gap.startSec) * pps;
													if (gw < 4 || gx > laneViewportWidth + 20 || gx + gw < -20) return null;
													return (
														<div
															key={`${gap.startSec}-${gap.endSec}`}
															data-idle-gap="true"
															aria-hidden="true"
															className="pointer-events-none absolute top-[6px] flex h-[29px] items-center justify-center overflow-hidden rounded-[6px] border border-dashed border-white/[0.13] bg-white/[0.035] px-1.5 select-none"
															style={{ left: `${gx}px`, width: `${gw}px` }}
														>
															{gw >= 34 && (
																<span className="truncate text-[10px] font-semibold tracking-wide text-white/32">
																	Idle
																</span>
															)}
														</div>
													);
												})}

											{slotCues.map((cue) => {
												const x = secToPx(cue.startSec);
												const w = Math.max(20, cue.durationSec * pps);
												if (x > laneViewportWidth + 20 || x + w < -20) return null;
												const isSel = selection?.kind === "cue" && selection.id === cue.id;
												const isDance = isCustomDanceId(cue.motionId);
												const label = resolveCueLabel(cue.motionId, cue.clip, cue.label);
												const cueVariant = !isDance ? variantMap[cue.motionId] : undefined;
												const resting = !realCueIds.has(cue.id);
												const loopSec = clipLoopSeconds(cue, clipCatalog);

												return (
													<ClipBlock
														key={cue.id}
														cue={cue}
														resting={resting}
														selected={isSel}
														draggingEdge={clipDrag?.cueId === cue.id ? clipDrag.edge : null}
														label={label}
														isDance={isDance}
														variant={cueVariant}
														loopSec={loopSec}
														x={x}
														w={w}
														pps={pps}
														laneWidth={laneViewportWidth}
														onStartDrag={(ev, mode) => startDragCue(ev, cue, mode)}
													/>
												);
											})}

											{/* Summary Keyframe Diamonds when collapsed */}
											{!isExpanded &&
												slotKfs.map((kf) => {
													const kx = secToPx(kf.t);
													if (kx < -8 || kx > laneViewportWidth + 8) return null;
													return (
														<div
															key={kf.id}
															onPointerDown={(e) =>
																startDragTimedItem(
																	e,
																	kf.id,
																	kf.t,
																	{ kind: "slotKf", slotId: slot.id, id: kf.id },
																	(nextT) => updateSlotKeyframe(slot.id, kf.id, { t: nextT }),
																)
															}
															title={`Transform key @ ${kf.t.toFixed(2)}s (${kf.ease})`}
															className="absolute bottom-[2px] z-20 h-2 w-2 -translate-x-1/2 rotate-45 cursor-pointer border border-black bg-[var(--accent)]"
															style={{ left: `${kx}px` }}
														/>
													);
												})}
										</div>
									</div>

									{/* Expanded Character Transform Keyframes Sub-Row */}
									{isExpanded && (
										<div className="flex h-[26px] border-b border-white/[0.06] bg-black/25">
											<div
												className="flex flex-none items-center justify-between border-r border-[var(--line)] pl-7 pr-2 text-[10.5px] text-[var(--muted)]"
												style={{ width: `${HEAD_WIDTH}px` }}
											>
												<span>Transform</span>
												<button
													type="button"
													onClick={() => addSlotTransformKeyAt(slot.id, getTime())}
													title="Keyframe Position / Rotation / Scale at playhead"
													className="grid h-4 w-4 place-items-center rounded text-[var(--accent)] hover:bg-[var(--panel-subtle)]"
												>
													<Diamond size={10} />
												</button>
											</div>
											<div
												onDoubleClick={(e) => {
													const rect = e.currentTarget.getBoundingClientRect();
													addSlotTransformKeyAt(
														slot.id,
														clamp(roundFrame(pxToSec(e.clientX - rect.left)), 0, duration),
													);
												}}
												className="relative flex-1 overflow-clip"
											>
												{slotKfs.length >= 2 && (
													<div
														className="pointer-events-none absolute top-1/2 h-[2px] -translate-y-1/2 bg-[var(--accent)]/45"
														style={{
															left: `${secToPx(slotKfs[0].t)}px`,
															width: `${Math.max(0, secToPx(slotKfs[slotKfs.length - 1].t) - secToPx(slotKfs[0].t))}px`,
														}}
													/>
												)}
												{slotKfs.map((kf) => {
													const kx = secToPx(kf.t);
													if (kx < -10 || kx > laneViewportWidth + 10) return null;
													const isSel =
														selection?.kind === "slotKf" &&
														selection.slotId === slot.id &&
														selection.id === kf.id;
													return (
														<button
															key={kf.id}
															type="button"
															onPointerDown={(e) =>
																startDragTimedItem(
																	e,
																	kf.id,
																	kf.t,
																	{ kind: "slotKf", slotId: slot.id, id: kf.id },
																	(nextT) => updateSlotKeyframe(slot.id, kf.id, { t: nextT }),
																)
															}
															title={`Transform @ ${kf.t.toFixed(2)}s (${kf.ease})`}
															className={`absolute top-1/2 z-20 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${
																isSel
																	? "scale-125 border-white bg-[#ff5fae]"
																	: "border-black bg-[var(--accent)] hover:scale-115"
															}`}
															style={{ left: `${kx}px` }}
														/>
													);
												})}
											</div>
										</div>
									)}
								</div>
							);
						})}

						{/* ── 2. Live picture, cameras, then lights / overlays / sounds ── */}
						{director.cameras.some(isCameraPlaced) && <LiveRow lane={lane} />}
						{director.cameras.map((camera) => (
							<CameraRow
								key={camera.id}
								camera={camera}
								lane={lane}
								focused={focusedTrack.kind === "camera" && focusedTrack.cameraId === camera.id}
								onFocus={() => setFocusedTrack({ kind: "camera", cameraId: camera.id })}
							/>
						))}
						{director.items.map((item) => (
							<ItemRow
								key={item.id}
								item={item}
								lane={lane}
								focused={focusedTrack.kind === "item" && focusedTrack.itemId === item.id}
								onFocus={() => setFocusedTrack({ kind: "item", itemId: item.id })}
							/>
						))}

						{/* ── 3. Mounted Props Rows ── */}
						{props.map((prop) => {
							const pkfs: PropTransformKeyframe[] = director.propKeyframes[prop.id] ?? [];
							const isFocused = focusedTrack.kind === "prop" && focusedTrack.propId === prop.id;
							return (
								<div
									key={prop.id}
									className={`flex h-[32px] border-b border-white/[0.07] ${
										isFocused ? "bg-amber-400/[0.06]" : ""
									}`}
								>
									<div
										onClick={() => setFocusedTrack({ kind: "prop", propId: prop.id })}
										className="flex flex-none cursor-pointer items-center gap-2 border-r border-[var(--line)] bg-[var(--surface)]/80 px-2.5 hover:bg-[var(--panel-subtle)]"
										style={{ width: `${HEAD_WIDTH}px` }}
									>
										<span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-orange-400/60 bg-orange-500/20 text-orange-400">
											<Box size={11} />
										</span>
										<span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text)]">
											{prop.label}
										</span>
										<button
											type="button"
											onClick={(e) => {
												e.stopPropagation();
												addPropKeyAt(prop.id, getTime());
											}}
											title={`Keyframe ${prop.label} at playhead`}
											className="grid h-5 w-5 place-items-center rounded text-[var(--muted)] hover:text-orange-400"
										>
											<Plus size={12} />
										</button>
									</div>
									<div
										onDoubleClick={(e) => {
											const rect = e.currentTarget.getBoundingClientRect();
											addPropKeyAt(
												prop.id,
												clamp(roundFrame(pxToSec(e.clientX - rect.left)), 0, duration),
											);
										}}
										className="relative flex-1 overflow-clip"
									>
										{pkfs.map((kf) => {
											const kx = secToPx(kf.t);
											if (kx < -10 || kx > laneViewportWidth + 10) return null;
											const isSel =
												selection?.kind === "propKf" &&
												selection.propId === prop.id &&
												selection.id === kf.id;
											return (
												<button
													key={kf.id}
													type="button"
													onPointerDown={(e) =>
														startDragTimedItem(
															e,
															kf.id,
															kf.t,
															{ kind: "propKf", propId: prop.id, id: kf.id },
															(nextT) => updatePropKeyframe(prop.id, kf.id, { t: nextT }),
														)
													}
													title={`${prop.label} key @ ${kf.t.toFixed(2)}s (${kf.visible ? "Visible" : "Hidden"})`}
													className={`absolute top-1/2 z-20 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${
														isSel
															? "scale-125 border-white bg-[#ff5fae]"
															: "border-black bg-orange-400 hover:scale-115"
													}`}
													style={{ left: `${kx}px` }}
												/>
											);
										})}
									</div>
								</div>
							);
						})}

						{/* ── 4. Stage Row ── */}
						<div
							className={`flex h-[32px] border-b border-white/[0.07] ${
								focusedTrack.kind === "stage" ? "bg-rose-400/[0.06]" : ""
							}`}
						>
							<div
								onClick={() => setFocusedTrack({ kind: "stage" })}
								className="flex flex-none cursor-pointer items-center gap-2 border-r border-[var(--line)] bg-[var(--surface)]/80 px-2.5 hover:bg-[var(--panel-subtle)]"
								style={{ width: `${HEAD_WIDTH}px` }}
							>
								<span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-rose-500/60 bg-rose-500/20 text-rose-400">
									<Frame size={11} />
								</span>
								<span
									className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text)]"
									title={stage.stage3d.activeName || stage.background}
								>
									Stage
								</span>
								<button
									type="button"
									onClick={(e) => {
										e.stopPropagation();
										addStageKeyAt(getTime());
									}}
									title="Keyframe Stage light angle, exposure & fog at playhead"
									className="grid h-5 w-5 place-items-center rounded text-[var(--muted)] hover:text-rose-400"
								>
									<Plus size={12} />
								</button>
							</div>
							<div
								onDoubleClick={(e) => {
									const rect = e.currentTarget.getBoundingClientRect();
									addStageKeyAt(clamp(roundFrame(pxToSec(e.clientX - rect.left)), 0, duration));
								}}
								className="relative flex-1 overflow-clip"
							>
								{director.stageKeyframes.map((kf: StageKeyframe, i) => {
									const next = director.stageKeyframes[i + 1];
									const kx = secToPx(kf.t);
									const isSel = selection?.kind === "stageKf" && selection.id === kf.id;
									return (
										<div key={kf.id}>
											{next && (
												<div
													className="pointer-events-none absolute top-1/2 h-[2px] -translate-y-1/2 bg-rose-400/50"
													style={{
														left: `${kx}px`,
														width: `${Math.max(0, secToPx(next.t) - kx)}px`,
													}}
												/>
											)}
											<button
												type="button"
												onPointerDown={(e) =>
													startDragTimedItem(
														e,
														kf.id,
														kf.t,
														{ kind: "stageKf", id: kf.id },
														(nextT) => updateStageKeyframe(kf.id, { t: nextT }),
													)
												}
												title={`Stage key @ ${kf.t.toFixed(2)}s · Exp ${kf.exposure.toFixed(2)} · Fog ${Math.round(kf.fogDensity)}%`}
												className={`absolute top-1/2 z-20 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${
													isSel
														? "scale-125 border-white bg-[#ff5fae]"
														: "border-black bg-rose-400 hover:scale-115"
												}`}
												style={{ left: `${kx}px` }}
											/>
										</div>
									);
								})}
							</div>
						</div>

						{/* ── 5. Stage Effects Row ── */}
						<div
							className={`flex h-[32px] border-b border-white/[0.07] ${
								focusedTrack.kind === "fx" ? "bg-sky-400/[0.06]" : ""
							}`}
						>
							<div
								onClick={() => setFocusedTrack({ kind: "fx" })}
								className="flex flex-none cursor-pointer items-center gap-2 border-r border-[var(--line)] bg-[var(--surface)]/80 px-2.5 hover:bg-[var(--panel-subtle)]"
								style={{ width: `${HEAD_WIDTH}px` }}
							>
								<span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-sky-400/60 bg-sky-500/20 text-sky-400">
									<Sparkles size={11} />
								</span>
								<span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text)]">
									Stage effects
								</span>
								<button
									type="button"
									onClick={(e) => {
										e.stopPropagation();
										addFxKeyAt(getTime());
									}}
									title="Snapshot current 3D Stage FX state at playhead"
									className="grid h-5 w-5 place-items-center rounded text-[var(--muted)] hover:text-sky-400"
								>
									<Plus size={12} />
								</button>
							</div>
							<div
								onDoubleClick={(e) => {
									const rect = e.currentTarget.getBoundingClientRect();
									addFxKeyAt(clamp(roundFrame(pxToSec(e.clientX - rect.left)), 0, duration));
								}}
								className="relative flex-1 overflow-clip"
							>
								{director.fxKeyframes.map((kf: StageFxKeyframe, i) => {
									const next = director.fxKeyframes[i + 1];
									const kx = secToPx(kf.t);
									const spanEndX = next ? secToPx(next.t) : secToPx(duration);
									const anyOn =
										kf.spotlights ||
										kf.lasers ||
										kf.equalizer ||
										kf.beatRings ||
										kf.ledFloor ||
										kf.discoBall ||
										kf.particles !== "off";
									const isSel = selection?.kind === "fxKf" && selection.id === kf.id;
									return (
										<div key={kf.id}>
											{anyOn && (
												<div
													className="pointer-events-none absolute top-[6px] flex h-[19px] items-center overflow-hidden rounded bg-sky-500/22 px-2 text-[9.5px] font-bold text-sky-300"
													style={{
														left: `${kx}px`,
														width: `${Math.max(4, spanEndX - kx)}px`,
													}}
												>
													<span className="truncate">
														FX {Math.round(kf.intensity)}%
														{kf.lasers ? " · Lasers" : ""}
														{kf.spotlights ? " · Spots" : ""}
														{kf.particles !== "off" ? ` · ${kf.particles}` : ""}
													</span>
												</div>
											)}
											<button
												type="button"
												onPointerDown={(e) =>
													startDragTimedItem(
														e,
														kf.id,
														kf.t,
														{ kind: "fxKf", id: kf.id },
														(nextT) => updateFxKeyframe(kf.id, { t: nextT }),
													)
												}
												title={`FX key @ ${kf.t.toFixed(2)}s (${anyOn ? `ON ${Math.round(kf.intensity)}%` : "All FX OFF"})`}
												className={`absolute top-1/2 z-20 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${
													isSel
														? "scale-125 border-white bg-[#ff5fae]"
														: "border-black bg-sky-400 hover:scale-115"
												}`}
												style={{ left: `${kx}px` }}
											/>
										</div>
									);
								})}
							</div>
						</div>

						{/* ── 6. Active Jukebox BGM Audio Track ── */}
						{activeTrack && (
							<div className="flex h-[32px] border-b border-white/[0.07]">
								<div
									className="flex flex-none items-center gap-2 border-r border-[var(--line)] bg-[var(--surface)]/80 px-2.5"
									style={{ width: `${HEAD_WIDTH}px` }}
								>
									<span className="grid h-5 w-5 shrink-0 place-items-center rounded-full border border-emerald-400/60 bg-emerald-500/20 text-emerald-400">
										<Music2 size={11} />
									</span>
									<span
										className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text)]"
										title={activeTrack.name}
									>
										{activeTrack.name}
									</span>
									<button
										type="button"
										onClick={() => setBgmMuted(!bgmMuted)}
										title={bgmMuted ? "Unmute BGM" : "Mute BGM"}
										className="text-[10px] font-bold text-emerald-400 hover:opacity-80"
									>
										{bgmMuted ? "MUTE" : "ON"}
									</button>
								</div>
								<div className="relative flex-1 overflow-clip">
									<div
										className="absolute top-[5px] flex h-[21px] items-center gap-2 overflow-hidden rounded-[6px] bg-emerald-400/25 px-2 text-[10px] font-bold text-emerald-200 ring-1 ring-emerald-400/40"
										style={{
											left: `${Math.max(0, secToPx(0))}px`,
											width: `${Math.max(40, secToPx(duration) - Math.max(0, secToPx(0)))}px`,
										}}
									>
										<Music2 size={10} className="shrink-0 text-emerald-300" />
										<span className="truncate">
											{activeTrack.name} · {Math.round(bpm)} BPM
										</span>
									</div>
								</div>
							</div>
						)}
					</div>

					{/* ─── Bottom Horizontal Minimap Scroll / Zoom Bar ─── */}
					<div className="flex h-5 flex-none items-center border-t border-[var(--line)] bg-[var(--surface)]">
						<div
							className="flex-none border-r border-[var(--line)] px-2 text-[9.5px] text-[var(--muted)]"
							style={{ width: `${HEAD_WIDTH}px` }}
						>
							Ctrl+Wheel zoom · Shift+Wheel pan
						</div>
						<div
							ref={minimapRef}
							onPointerDown={(e) => startMinimapDrag(e, "track")}
							className="relative mx-2 h-2 flex-1 cursor-pointer rounded-full bg-white/[0.08]"
						>
							<div
								onPointerDown={(e) => startMinimapDrag(e, "body")}
								className="absolute inset-y-0 flex cursor-grab items-center justify-between rounded-full bg-[var(--accent)]/60 active:cursor-grabbing"
								style={{
									left: `${thumbLeftPct}%`,
									width: `${Math.min(100 - thumbLeftPct, thumbWidthPct)}%`,
								}}
							>
								<span
									onPointerDown={(e) => startMinimapDrag(e, "left")}
									className="-ml-1 h-2.5 w-2.5 cursor-ew-resize rounded-full bg-[var(--accent)] ring-1 ring-black/60"
								/>
								<span
									onPointerDown={(e) => startMinimapDrag(e, "right")}
									className="-mr-1 h-2.5 w-2.5 cursor-ew-resize rounded-full bg-[var(--accent)] ring-1 ring-black/60"
								/>
							</div>
						</div>
					</div>
				</div>
			)}
			</div>

			{clipDrag &&
				createPortal(
					<div
						data-clip-drag-readout="true"
						className="enikk-mono pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-[5px] border border-[var(--accent)] bg-[var(--panel)] px-2 py-0.5 text-[11px] font-bold text-[var(--text)] shadow-[var(--shadow-panel)]"
						style={{
							left: `${clamp(clipDrag.anchorX, 44, window.innerWidth - 44)}px`,
							top: `${Math.max(8, clipDrag.anchorY - 6)}px`,
						}}
					>
						{formatClipDuration(clipDrag.durationSec)}
						{clipDrag.loop &&
							clipDrag.loopSec !== null &&
							clipDrag.loopSec > 1e-3 &&
							Math.round((clipDrag.durationSec / clipDrag.loopSec) * 10) > 10 && (
								<span className="ml-1.5 text-[var(--accent)]">
									×{formatRepeatCount(clipDrag.durationSec / clipDrag.loopSec)}
								</span>
							)}
					</div>,
					document.querySelector(".redesign") ?? document.body,
				)}
		</section>
	);
}

interface CurveGraphSvgProps {
	channels: Array<{ name: string; color: string; pts: Array<{ t: number; v: number }> }>;
	duration: number;
	onScrub: (t: number) => void;
}

function CurveGraphSvg({ channels, duration, onScrub }: CurveGraphSvgProps) {
	const allVals = channels.flatMap((c) => c.pts.map((p) => p.v));
	let minV = Math.min(...allVals);
	let maxV = Math.max(...allVals);
	if (Math.abs(maxV - minV) < 0.05) {
		minV -= 1;
		maxV += 1;
	}
	const pad = (maxV - minV) * 0.14;
	const lo = minV - pad;
	const hi = maxV + pad;
	const span = Math.max(hi - lo, 0.01);

	const mapX = (t: number) => (clamp(t, 0, duration) / Math.max(duration, 0.01)) * 1000;
	const line = useRef<SVGLineElement>(null);
	useTimelineClock((time) => {
		const x = String(mapX(time));
		line.current?.setAttribute("x1", x);
		line.current?.setAttribute("x2", x);
	});
	const mapY = (v: number) => 180 - ((v - lo) / span) * 160;

	return (
		<svg
			viewBox="0 0 1000 200"
			preserveAspectRatio="none"
			onClick={(e) => {
				const rect = e.currentTarget.getBoundingClientRect();
				const ratio = clamp((e.clientX - rect.left) / Math.max(rect.width, 1), 0, 1);
				onScrub(roundFrame(ratio * duration));
			}}
			className="h-full w-full cursor-crosshair"
		>
			{/* Horizontal gridlines */}
			{[0.2, 0.5, 0.8].map((r) => (
				<line
					key={r}
					x1={0}
					x2={1000}
					y1={20 + r * 160}
					y2={20 + r * 160}
					stroke="rgba(255,255,255,0.08)"
					strokeWidth={1}
				/>
			))}

			{channels.map((ch) => {
				if (ch.pts.length === 0) return null;
				const d = ch.pts
					.map((p, idx) => `${idx === 0 ? "M" : "L"} ${mapX(p.t).toFixed(1)} ${mapY(p.v).toFixed(1)}`)
					.join(" ");
				return (
					<g key={ch.name}>
						<path d={d} fill="none" stroke={ch.color} strokeWidth={2.2} />
						{ch.pts.map((p, idx) => (
							<circle
								key={idx}
								cx={mapX(p.t)}
								cy={mapY(p.v)}
								r={4.2}
								fill={ch.color}
								stroke="#0b0d12"
								strokeWidth={1.5}
							/>
						))}
					</g>
				);
			})}

			{/* Playhead */}
			<line
				ref={line}
				y1={0}
				y2={200}
				stroke="#efcf62"
				strokeWidth={1.6}
			/>
		</svg>
	);
}
