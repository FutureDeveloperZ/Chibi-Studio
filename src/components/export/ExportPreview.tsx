import { readTime, useTimelineClock } from "../useTimelineClock";
import { Loader2, Music2, Volume2, VolumeX } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { estimateExportBytes, type ExportPlan } from "../../export/exportPlan";
import { exportExtension, formatBytes } from "../../export/exportSpec";
import { renderExportPreview } from "../../export/StudioExporter";
import { useAudioStore } from "../../store/useAudioStore";
import { useExportStore } from "../../store/useExportStore";
import { useStudioStore } from "../../store/useStudioStore";
import {
	CHECKERBOARD_STYLE,
	formatLength,
	pluralize,
	stripExtension,
} from "./exportOptions";

interface ExportPreviewProps {
	open: boolean;
	plan: ExportPlan;
	hasAnySound: boolean;
	sceneSoundCount: number;
}

export function ExportPreview({
	open,
	plan,
	hasAnySound,
	sceneSoundCount,
}: ExportPreviewProps) {
	const exportSettings = useStudioStore((s) => s.exportSettings);
	const updateExportSettings = useStudioStore((s) => s.updateExportSettings);
	const duration = useStudioStore((s) => s.timeline.duration);
	const seekTimeline = useStudioStore((s) => s.seekTimeline);
	const stage = useStudioStore((s) => s.stage);
	const director = useStudioStore((s) => s.director);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const viewport = useStudioStore((s) => s.viewport);
	const theme = useStudioStore((s) => s.theme);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);

	const activeTrack = useAudioStore((s) => s.activeTrack);
	const audioMuted = useAudioStore((s) => s.muted);
	const exportRunning = useExportStore((s) => s.running);

	const fileNameId = useId();
	const scrubberId = useId();
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const lastBitmapRef = useRef<HTMLCanvasElement | null>(null);

	const [localTime, setLocalTime] = useState(plan.timing.startSec);
	const [hasPreview, setHasPreview] = useState(false);
	const [rendering, setRendering] = useState(false);
	const [measuredFrame, setMeasuredFrame] = useState<{
		kind: "gif" | "png";
		bytes: number;
	} | null>(null);

	const isStill = plan.format === "still";
	const isWav = plan.format === "wav";
	const isVideo = plan.format === "mp4" || plan.format === "webm";
	const gifKey =
		plan.format === "gif"
			? `${exportSettings.gifColors}:${exportSettings.gifDither}:${exportSettings.quality}:${exportSettings.alphaCutoff}`
			: "";

	// Restore the last rendered frame immediately if switching back from the Sound tab.
	useEffect(() => {
		if (isWav) return;
		const cached = lastBitmapRef.current;
		const target = canvasRef.current;
		if (!cached || !target) return;
		target.width = cached.width;
		target.height = cached.height;
		const ctx = target.getContext("2d");
		if (ctx) {
			ctx.clearRect(0, 0, target.width, target.height);
			ctx.drawImage(cached, 0, 0);
		}
	}, [isWav]);

	// Keep local preview time clamped to the export range without touching the real playhead.
	useEffect(() => {
		if (!open) return;
		setLocalTime((prev) => {
			if (prev < plan.timing.startSec || prev > plan.timing.endSec) {
				return Math.max(
					plan.timing.startSec,
					Math.min(plan.timing.endSec, readTime()),
				);
			}
			return prev;
		});
	}, [open, plan.timing.startSec, plan.timing.endSec]);

	const sampleTime = Math.max(plan.timing.startSec, Math.min(plan.timing.endSec, localTime));
	const scrubber = useRef<HTMLInputElement>(null);
	const label = useRef<HTMLSpanElement>(null);
	useTimelineClock(open && isStill ? (time) => {
		const t = Math.max(0, Math.min(duration, time));
		if (scrubber.current) scrubber.current.value = String(t);
		if (label.current) label.current.textContent = formatLength(t);
	} : null);

	// Debounced offscreen preview render. Keeps the old frame visible while updating.
	useEffect(() => {
		if (!open || exportRunning || isWav || !sceneBridge) {
			setRendering(false);
			return;
		}
		const schedule = (time: number) => {
			const controller = new AbortController();
			setRendering(true);

			const timer = window.setTimeout(() => {
				void renderExportPreview(time, controller.signal)
					.then((result) => {
						if (controller.signal.aborted) return;
						if (result) {
							lastBitmapRef.current = result.canvas;
							const target = canvasRef.current;
							if (target) {
								target.width = result.canvas.width;
								target.height = result.canvas.height;
								const ctx = target.getContext("2d");
								if (ctx) {
									ctx.clearRect(0, 0, target.width, target.height);
									ctx.drawImage(result.canvas, 0, 0);
								}
							}
							setMeasuredFrame({
								kind: plan.format === "gif" ? "gif" : "png",
								bytes: result.frameBytes,
							});
							setHasPreview(true);
						}
					})
					.catch(() => {
						// Ignore aborted or transient preview failures; previous frame stays visible.
					})
					.finally(() => {
						if (!controller.signal.aborted) setRendering(false);
					});
			}, 250);

			return () => {
				window.clearTimeout(timer);
				controller.abort();
			};
		};
		if (!isStill) return schedule(sampleTime);
		const sample = () => schedule(Math.max(0, Math.min(duration, readTime())));
		let cancel = sample();
		const unsubscribe = useStudioStore.subscribe((state, prev) => {
			if (state.timeline.time === prev.timeline.time) return;
			cancel();
			cancel = sample();
		});
		return () => {
			unsubscribe();
			cancel();
		};
	}, [
		open,
		exportRunning,
		isWav,
		sceneBridge,
		sampleTime,
		isStill,
		duration,
		plan.format,
		plan.width,
		plan.height,
		exportSettings.aspect,
		exportSettings.customWidth,
		exportSettings.customHeight,
		exportSettings.resolution,
		exportSettings.background,
		exportSettings.solidColor,
		gifKey,
		stage.background,
		stage.solidColor,
		stage.galleryUrl,
		stage.shading,
		theme,
		viewport.width,
		viewport.height,
		viewport.dpr,
		director.items,
		director.cameras,
		director.cameraCuts,
		director.cameraTrackEnabled,
		director.danceCues,
		slots,
		activeId,
	]);

	const scrubberMin = isStill ? 0 : plan.timing.startSec;
	const scrubberMax = isStill
		? Math.max(0.05, duration)
		: Math.max(plan.timing.startSec + 0.01, plan.timing.endSec);
	const scrubberDisabled = scrubberMax - scrubberMin <= 0.015;

	const expectedFrameKind = plan.format === "gif" ? "gif" : "png";
	const estimatedBytes = isWav
		? hasAnySound && !audioMuted
			? estimateExportBytes(plan, { exportSettings, stage }, 0)
			: null
		: isVideo
			? estimateExportBytes(plan, { exportSettings, stage }, 0)
			: measuredFrame && measuredFrame.kind === expectedFrameKind
				? estimateExportBytes(plan, { exportSettings, stage }, measuredFrame.bytes)
				: null;

	const ext = exportExtension(plan.format);
	const automaticStem = stripExtension(plan.filename);

	return (
		<div className="flex flex-col gap-3">
			{/* Preview surface */}
			<div className="enikk-subcard p-2.5 flex flex-col gap-2">
				{isWav ? (
					<div className="h-[140px] md:h-[184px] rounded-[5px] border border-[var(--line)] bg-[var(--panel)] p-4 flex flex-col items-center justify-center gap-2 text-center">
						<div
							className={`grid h-11 w-11 place-items-center rounded-full border ${
								hasAnySound && !audioMuted
									? "border-[var(--cyan)]/60 bg-[var(--cyan-soft)] text-[var(--cyan)]"
									: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)]"
							}`}
						>
							{audioMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
						</div>
						<div className="text-[13px] font-bold text-[var(--text)]">
							{audioMuted
								? "Sound is muted"
								: hasAnySound
									? "48 kHz stereo WAV"
									: "No sound in scene"}
						</div>
						<div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] text-[var(--muted)]">
							{activeTrack && (
								<span className="inline-flex items-center gap-1 rounded-full border border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-0.5 max-w-full truncate">
									<Music2 className="w-3 h-3 shrink-0 text-[var(--accent)]" />
									<span className="truncate">{activeTrack.name}</span>
								</span>
							)}
							{sceneSoundCount > 0 && (
								<span className="rounded-full border border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-0.5">
									{pluralize(sceneSoundCount, "scene sound")}
								</span>
							)}
						</div>
					</div>
				) : (
					<>
						<div className="relative h-[144px] md:h-[186px] rounded-[5px] border border-[var(--line)] bg-[var(--ink)]/55 flex items-center justify-center p-2 overflow-hidden">
							<canvas
								ref={canvasRef}
								aria-label="Export frame preview"
								style={CHECKERBOARD_STYLE}
								className={`max-w-full max-h-full object-contain rounded-[3px] border border-[var(--card-border)] shadow-xs transition-opacity duration-150 ${
									hasPreview ? "opacity-100" : "opacity-0 absolute"
								}`}
							/>
							{!hasPreview && (
								<div
									style={{
										...CHECKERBOARD_STYLE,
										aspectRatio: `${Math.max(1, plan.width)} / ${Math.max(1, plan.height)}`,
									}}
									className="max-w-full max-h-full h-full rounded-[3px] border border-[var(--card-border)] flex items-center justify-center px-3 text-center"
								>
									<span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--card-border)] bg-[var(--panel)]/90 px-2.5 py-1 text-[11px] font-semibold text-[var(--muted)]">
										<Loader2 className="w-3 h-3 animate-spin text-[var(--cyan)]" />
										{sceneBridge ? "Rendering preview..." : "Waiting for stage..."}
									</span>
								</div>
							)}
							{hasPreview && rendering && (
								<span className="pointer-events-none absolute right-2 top-2 inline-flex items-center gap-1 rounded-full border border-[var(--card-border)] bg-[var(--panel)]/90 px-2 py-0.5 text-[10.5px] font-semibold text-[var(--muted)]">
									<Loader2 className="w-2.5 h-2.5 animate-spin text-[var(--cyan)]" />
									Updating
								</span>
							)}
						</div>

						{/* Preview moment scrubber */}
						<div className="flex items-center gap-2 px-0.5">
							<label
								htmlFor={scrubberId}
								className="text-[11px] font-semibold text-[var(--muted)] shrink-0"
							>
								{isStill ? "Moment" : "Preview"}
							</label>
							<input
								id={scrubberId}
								type="range"
								className="enikk-range min-w-0 flex-1"
								min={scrubberMin}
								max={scrubberMax}
								step={0.01}
								disabled={scrubberDisabled}
								ref={scrubber}
								key={isStill ? "still" : "clip"}
								value={isStill ? undefined : sampleTime}
								onChange={(e) => {
									const next = Number.parseFloat(e.target.value);
									if (!Number.isFinite(next)) return;
									if (isStill) {
										seekTimeline(next);
									} else {
										setLocalTime(next);
									}
								}}
							/>
							<span className="enikk-mono text-[11px] text-[var(--muted)] shrink-0">
								{isStill ? <span ref={label} /> : formatLength(sampleTime)}
							</span>
						</div>
					</>
				)}
			</div>

			{/* Facts list */}
			<dl className="m-0 flex flex-col gap-1.5 px-1 text-[12.5px]">
				{!isWav && (
					<div className="flex items-center justify-between gap-2">
						<dt className="text-[var(--muted)]">Size</dt>
						<dd className="m-0 enikk-mono font-bold text-[var(--text)]">
							{plan.width} × {plan.height}
						</dd>
					</div>
				)}
				{!isStill && !isWav && (
					<>
						<div className="flex items-center justify-between gap-2">
							<dt className="text-[var(--muted)]">Frame rate</dt>
							<dd className="m-0 enikk-mono font-bold text-[var(--text)]">
								{plan.timing.fps} fps
							</dd>
						</div>
						<div className="flex items-center justify-between gap-2">
							<dt className="text-[var(--muted)]">Frames</dt>
							<dd className="m-0 enikk-mono font-bold text-[var(--text)]">
								{plan.timing.frames.toLocaleString()}
							</dd>
						</div>
					</>
				)}
				{!isStill && (
					<div className="flex items-center justify-between gap-2">
						<dt className="text-[var(--muted)]">Length</dt>
						<dd className="m-0 enikk-mono font-bold text-[var(--text)]">
							{formatLength(plan.timing.durationSec)}
						</dd>
					</div>
				)}
				<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
					<dt className="text-[var(--muted)]">Estimated size</dt>
					<dd className="m-0 enikk-mono font-bold text-[var(--accent)]">
						{estimatedBytes !== null
							? `about ${formatBytes(estimatedBytes)}`
							: isWav
								? "—"
								: "Estimating..."}
					</dd>
				</div>
			</dl>

			{/* File name field with extension */}
			<div className="flex flex-col gap-1">
				<label
					htmlFor={fileNameId}
					className="text-[11.5px] font-semibold text-[var(--muted)] px-0.5"
				>
					File name
				</label>
				<div className="flex items-stretch rounded-[5px] border border-[var(--card-border)] bg-[var(--panel-subtle)] focus-within:border-[var(--accent)] focus-within:ring-1 focus-within:ring-[var(--accent)] overflow-hidden">
					<input
						id={fileNameId}
						type="text"
						value={exportSettings.fileName}
						placeholder={automaticStem}
						onChange={(e) => updateExportSettings({ fileName: e.target.value })}
						className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)]/75 focus:outline-none"
					/>
					<span
						aria-hidden="true"
						className="enikk-mono flex items-center border-l border-[var(--line)] bg-[var(--panel)] px-2 text-[11.5px] font-bold text-[var(--muted)] select-none"
					>
						.{ext}
					</span>
				</div>
			</div>
		</div>
	);
}
