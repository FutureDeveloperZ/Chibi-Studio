import { readTime, useTimelineClock, useTransport } from "./useTimelineClock";
import {
	Clapperboard,
	Expand,
	Link2,
	Maximize2,
	Minimize2,
	Pause,
	Play,
	Repeat,
	RotateCcw,
	Shrink,
	SkipBack,
	SkipForward,
	Square,
} from "lucide-react";
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { getBuiltInDanceMeta, isCustomDanceId } from "../engine/BuiltInDances";
import { hasDirectorContent } from "../engine/DirectorEngine";
import { useStudioStore } from "../store/useStudioStore";

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const;
const TIMELINE_FPS = 30;

type DragKind = "head" | "start" | "end";

function formatSec(sec: number): string {
	return `${Math.max(0, sec).toFixed(2)}s`;
}

export function TimelineDock() {
	const timeline = useTransport();
	const widen = useStudioStore((s) => s.ui.widen);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const userDances = useStudioStore((s) => s.userDances);
	const director = useStudioStore((s) => s.director);
	const cameraRig = useStudioStore((s) => s.stage.cameraRig);

	const updateTimeline = useStudioStore((s) => s.updateTimeline);
	const seekTimeline = useStudioStore((s) => s.seekTimeline);
	const stepTimelineFrame = useStudioStore((s) => s.stepTimelineFrame);
	const setWiden = useStudioStore((s) => s.setWiden);
	const setDirectorDrawerOpen = useStudioStore((s) => s.setDirectorDrawerOpen);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const railRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<{ kind: DragKind; pointerId: number; wasPlaying: boolean } | null>(null);
	const [dragging, setDragging] = useState<DragKind | null>(null);
	const [isFullscreen, setIsFullscreen] = useState(false);

	useEffect(() => {
		const onFullscreenChange = () => {
			setIsFullscreen(Boolean(document.fullscreenElement));
		};
		document.addEventListener("fullscreenchange", onFullscreenChange);
		return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
	}, []);

	const duration = Math.max(timeline.duration, 0.001);
	const trimStart = Math.max(0, Math.min(timeline.trimStart, duration));
	const trimEnd = Math.max(trimStart, Math.min(timeline.trimEnd, duration));
	const getTime = () => Math.max(0, Math.min(readTime(), duration));
	const minGap = Math.min(duration, 1 / TIMELINE_FPS);

	const totalFrames = Math.max(1, Math.round(duration * TIMELINE_FPS) + 1);
	const startPct = (trimStart / duration) * 100;
	const endPct = (trimEnd / duration) * 100;
	const head = useRef<HTMLButtonElement>(null);
	const fill = useRef<HTMLDivElement>(null);
	const clock = useRef<HTMLSpanElement>(null);
	const frame = useRef<HTMLSpanElement>(null);
	useTimelineClock((time) => {
		const t = Math.max(0, Math.min(time, duration));
		const pct = (t / duration) * 100;
		const n = Math.min(totalFrames, Math.max(1, Math.floor(t * TIMELINE_FPS + 1e-4) + 1));
		const label = formatSec(t);
		if (clock.current) clock.current.textContent = label;
		if (frame.current) frame.current.textContent = `F${n}`;
		if (fill.current) {
			fill.current.style.left = `${Math.min(startPct, pct)}%`;
			fill.current.style.width = `${Math.max(0, pct - startPct)}%`;
		}
		if (head.current) {
			head.current.style.left = `${pct}%`;
			head.current.setAttribute("aria-valuenow", String(Number(t.toFixed(3))));
			head.current.setAttribute("aria-valuetext", `${label} (Frame ${n} of ${totalFrames})`);
			head.current.title = `Playhead: ${label} (F${n}/${totalFrames})`;
		}
	});
	const isTrimmed = trimStart > 0.005 || trimEnd < duration - 0.005;

	const clientXToTime = (clientX: number): number => {
		const rail = railRef.current;
		if (!rail) return getTime();
		const rect = rail.getBoundingClientRect();
		if (rect.width <= 0) return getTime();
		const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		return ratio * duration;
	};

	const applyDrag = (kind: DragKind, rawTime: number) => {
		const state = useStudioStore.getState().timeline;
		const dur = Math.max(state.duration, 0.001);
		const gap = Math.min(dur, 1 / TIMELINE_FPS);

		if (kind === "head") {
			seekTimeline(Math.max(0, Math.min(dur, rawTime)));
			return;
		}
		if (kind === "start") {
			const maxStart = Math.max(0, state.trimEnd - gap);
			const nextStart = Math.max(0, Math.min(maxStart, rawTime));
			updateTimeline({ trimStart: nextStart });
			if (state.time < nextStart) {
				seekTimeline(nextStart);
			}
			return;
		}
		const minEnd = Math.min(dur, state.trimStart + gap);
		const nextEnd = Math.max(minEnd, Math.min(dur, rawTime));
		updateTimeline({ trimEnd: nextEnd });
		if (state.time > nextEnd) {
			seekTimeline(nextEnd);
		}
	};

	const beginDrag = (kind: DragKind, e: PointerEvent<HTMLElement>) => {
		e.stopPropagation();
		e.preventDefault();
		const wasPlaying = kind === "head" && useStudioStore.getState().timeline.playing;
		if (wasPlaying) {
			updateTimeline({ playing: false });
		}
		dragRef.current = { kind, pointerId: e.pointerId, wasPlaying };
		setDragging(kind);
		railRef.current?.setPointerCapture(e.pointerId);
		applyDrag(kind, clientXToTime(e.clientX));
	};

	const handleRailPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		beginDrag("head", e);
	};

	const handleRailPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		const active = dragRef.current;
		if (!active || active.pointerId !== e.pointerId) return;
		applyDrag(active.kind, clientXToTime(e.clientX));
	};

	const finishDrag = (e: PointerEvent<HTMLDivElement>) => {
		const active = dragRef.current;
		if (!active || active.pointerId !== e.pointerId) return;
		dragRef.current = null;
		setDragging(null);
		if (railRef.current?.hasPointerCapture(e.pointerId)) {
			railRef.current.releasePointerCapture(e.pointerId);
		}
		if (active.wasPlaying) {
			updateTimeline({ playing: true });
		}
	};

	const handleThumbKeyDown = (kind: DragKind, e: KeyboardEvent<HTMLButtonElement>) => {
		const fineStep = 1 / TIMELINE_FPS;
		const coarseStep = Math.max(10 / TIMELINE_FPS, duration * 0.1);
		let nextVal: number | null = null;

		const current = kind === "head" ? getTime() : kind === "start" ? trimStart : trimEnd;
		const minBound = kind === "end" ? Math.min(duration, trimStart + minGap) : 0;
		const maxBound = kind === "start" ? Math.max(0, trimEnd - minGap) : duration;

		switch (e.key) {
			case "ArrowLeft":
			case "ArrowDown":
				nextVal = current - fineStep;
				break;
			case "ArrowRight":
			case "ArrowUp":
				nextVal = current + fineStep;
				break;
			case "PageDown":
				nextVal = current - coarseStep;
				break;
			case "PageUp":
				nextVal = current + coarseStep;
				break;
			case "Home":
				nextVal = minBound;
				break;
			case "End":
				nextVal = maxBound;
				break;
			default:
				return;
		}

		e.preventDefault();
		e.stopPropagation();
		applyDrag(kind, Math.max(minBound, Math.min(maxBound, nextVal)));
	};

	const handleTogglePlay = () => {
		if (!timeline.playing && getTime() >= trimEnd - 0.005) {
			seekTimeline(trimStart);
		}
		updateTimeline({ playing: !timeline.playing });
	};

	const handleStop = () => {
		updateTimeline({ playing: false });
		seekTimeline(trimStart);
	};

	const handleRestart = () => {
		seekTimeline(trimStart);
		updateTimeline({ playing: true });
	};

	const handleResetTrim = () => {
		updateTimeline({ trimStart: 0, trimEnd: timeline.duration });
	};

	const handleToggleFullscreen = () => {
		if (document.fullscreenElement) {
			void document.exitFullscreen().catch(() => {});
			return;
		}
		const target = document.querySelector<HTMLElement>(".studio-shell") ?? document.documentElement;
		void target.requestFullscreen().catch(() => {});
	};

	const chainLength = activeSlot?.clipChain.length ?? 0;
	const activeDanceMeta =
		activeSlot && isCustomDanceId(activeSlot.motion)
			? (getBuiltInDanceMeta(activeSlot.motion) ??
				userDances.find((d) => d.id === activeSlot.motion))
			: undefined;
	const activeClipLabel = activeDanceMeta?.name ?? (activeSlot?.clip || "idle");
	const activeWalkPts = activeSlot?.walkPath.waypoints.length ?? 0;
	const hasDirectorActivity =
		activeWalkPts >= 2 ||
		cameraRig.pathKeyframes.length >= 2 ||
		hasDirectorContent(director);

	return (
		<section className="timeline-dock" aria-label="Animation timeline">
			{/* Top Transport + Readout Row */}
			<div className="flex flex-wrap items-center justify-between gap-1.5">
				{/* Left: Playback Transport */}
				<div className="flex flex-wrap items-center gap-1">
					<button
						type="button"
						onClick={handleTogglePlay}
						aria-pressed={timeline.playing}
						title={timeline.playing ? "Pause (Space)" : "Play (Space)"}
						className={`inline-flex h-7 w-8 items-center justify-center rounded-[4px] border transition ${
							timeline.playing
								? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)] hover:border-[var(--accent)]"
						}`}
					>
						{timeline.playing ? <Pause size={14} /> : <Play size={14} />}
					</button>

					<button
						type="button"
						onClick={handleStop}
						title="Stop and jump to trim start"
						className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--accent)]"
					>
						<Square size={12} />
					</button>

					<button
						type="button"
						onClick={handleRestart}
						title="Restart from trim start"
						className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--accent)]"
					>
						<RotateCcw size={13} />
					</button>

					<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

					<button
						type="button"
						onClick={() => stepTimelineFrame(-1)}
						title="Previous frame (Left Arrow)"
						className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--accent)]"
					>
						<SkipBack size={13} />
					</button>

					<button
						type="button"
						onClick={() => stepTimelineFrame(1)}
						title="Next frame (Right Arrow)"
						className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] border border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)] transition hover:border-[var(--accent)]"
					>
						<SkipForward size={13} />
					</button>

					<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

					<button
						type="button"
						onClick={() => updateTimeline({ loop: !timeline.loop })}
						aria-pressed={timeline.loop}
						title="Toggle loop playback"
						className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-bold transition ${
							timeline.loop
								? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<Repeat size={12} />
						<span className="hidden xl:inline">Loop</span>
					</button>

					<button
						type="button"
						onClick={() => updateTimeline({ chainSequence: !timeline.chainSequence })}
						aria-pressed={timeline.chainSequence}
						title="Auto-chain clips in sequence"
						className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-bold transition ${
							timeline.chainSequence
								? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<Link2 size={12} />
						<span className="hidden xl:inline">Chain</span>
					</button>

					<label className="sr-only" htmlFor="enikk-timeline-speed">
						Playback speed
					</label>
					<select
						id="enikk-timeline-speed"
						value={timeline.speed}
						onChange={(e) => updateTimeline({ speed: Number(e.target.value) })}
						title="Playback speed"
						className="enikk-mono h-7 rounded-[4px] border border-[var(--card-border)] bg-[var(--panel-subtle)] px-1.5 text-[11px] font-bold text-[var(--text)]"
					>
						{SPEED_OPTIONS.map((spd) => (
							<option key={spd} value={spd}>
								{spd}×
							</option>
						))}
					</select>
				</div>

				{/* Center: Live Timecode + Active Clip / Chain Badge */}
				<div className="flex flex-wrap items-center gap-2">
					<span className="enikk-mono text-[11.5px] font-semibold text-[var(--text)]">
						<span ref={clock} /> <span className="text-[var(--muted)]">/</span>{" "}
						{formatSec(timeline.duration)}
						<span className="mx-1.5 text-[var(--muted)]">·</span>
						<span className="text-[var(--accent)]" ref={frame} />{" "}
						<span className="text-[var(--muted)]">/ {totalFrames}</span>
					</span>

					<span className="inline-flex max-w-[180px] items-center gap-1 truncate rounded-[4px] border border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-0.5 text-[10.5px] font-bold tracking-[0.04em] text-[var(--text)]">
						{timeline.chainSequence || chainLength > 0 ? (
							<>
								<Link2 size={10} className="shrink-0 text-[var(--accent)]" />
								<span className="truncate">
									{chainLength > 0
										? `Chain (${chainLength}): ${activeClipLabel}`
										: `Auto: ${activeClipLabel}`}
								</span>
							</>
						) : (
							<span className="truncate uppercase">{activeClipLabel}</span>
						)}
					</span>

					{isTrimmed && (
						<button
							type="button"
							onClick={handleResetTrim}
							title="Reset trim range to full clip"
							className="enikk-mono rounded-[4px] border border-[var(--cyan)] bg-[var(--cyan-soft)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--cyan)] transition hover:opacity-90"
						>
							{formatSec(trimStart)}–{formatSec(trimEnd)} ×
						</button>
					)}
				</div>

				{/* Right: Director Drawer + Widen + Fullscreen */}
				<div className="flex items-center gap-1">
					<button
						type="button"
						onClick={() => setDirectorDrawerOpen(!director.drawerOpen)}
						aria-pressed={director.drawerOpen}
						title="Open multi-track Director timeline (dance cues, camera shots, keyframes & FX)"
						className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-bold transition ${
							director.drawerOpen
								? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
								: hasDirectorActivity
									? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
									: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<Clapperboard size={12} />
						<span>Director</span>
					</button>

					<button
						type="button"
						onClick={() => setWiden(!widen)}
						aria-pressed={widen}
						title={widen ? "Restore side panels" : "Widen stage (hide drawers)"}
						className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-bold transition ${
							widen
								? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						{widen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
						<span className="hidden xl:inline">{widen ? "Panels" : "Widen"}</span>
					</button>

					<button
						type="button"
						onClick={handleToggleFullscreen}
						aria-pressed={isFullscreen}
						title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
						className={`inline-flex h-7 w-7 items-center justify-center rounded-[4px] border transition ${
							isFullscreen
								? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						{isFullscreen ? <Shrink size={13} /> : <Expand size={13} />}
					</button>
				</div>
			</div>

			{/* 3-Thumb Interactive Scrub & Trim Rail */}
			<div
				ref={railRef}
				className="timeline-rail"
				onPointerDown={handleRailPointerDown}
				onPointerMove={handleRailPointerMove}
				onPointerUp={finishDrag}
				onPointerCancel={finishDrag}
			>
				<div className="timeline-track">
					<div
						className="timeline-range-fill"
						style={{
							left: `${startPct}%`,
							width: `${Math.max(0, endPct - startPct)}%`,
						}}
					/>
					<div
						className="timeline-play-fill" ref={fill} />
				</div>

				{/* Trim Start Thumb (Cyan) */}
				<button
					type="button"
					role="slider"
					aria-label="Trim start"
					aria-valuemin={0}
					aria-valuemax={Number(Math.max(0, trimEnd - minGap).toFixed(3))}
					aria-valuenow={Number(trimStart.toFixed(3))}
					aria-valuetext={formatSec(trimStart)}
					title={`Trim start: ${formatSec(trimStart)}`}
					className={`timeline-thumb timeline-thumb-trim ${
						dragging === "start" ? "scale-110 ring-2 ring-[var(--cyan)]" : ""
					}`}
					style={{ left: `${startPct}%` }}
					onPointerDown={(e) => beginDrag("start", e)}
					onKeyDown={(e) => handleThumbKeyDown("start", e)}
				/>

				{/* Playhead Thumb (Gold Diamond) */}
				<button
					type="button"
					role="slider"
					aria-label="Timeline playhead"
					aria-valuemin={0}
					aria-valuemax={Number(duration.toFixed(3))}
					ref={head}
					className={`timeline-thumb timeline-thumb-head ${
						dragging === "head" ? "scale-110" : ""
					}`}
					onPointerDown={(e) => beginDrag("head", e)}
					onKeyDown={(e) => handleThumbKeyDown("head", e)}
				/>

				{/* Trim End Thumb (Cyan) */}
				<button
					type="button"
					role="slider"
					aria-label="Trim end"
					aria-valuemin={Number(Math.min(duration, trimStart + minGap).toFixed(3))}
					aria-valuemax={Number(duration.toFixed(3))}
					aria-valuenow={Number(trimEnd.toFixed(3))}
					aria-valuetext={formatSec(trimEnd)}
					title={`Trim end: ${formatSec(trimEnd)}`}
					className={`timeline-thumb timeline-thumb-trim ${
						dragging === "end" ? "scale-110 ring-2 ring-[var(--cyan)]" : ""
					}`}
					style={{ left: `${endPct}%` }}
					onPointerDown={(e) => beginDrag("end", e)}
					onKeyDown={(e) => handleThumbKeyDown("end", e)}
				/>
			</div>
		</section>
	);
}
