import {
	Camera,
	ChevronDown,
	Crop,
	Eye,
	FileArchive,
	Film,
	Image as ImageIcon,
	Music2,
	RotateCcw,
	Scissors,
	Sparkles,
	Video,
} from "lucide-react";
import { computeOutputSize } from "../export/exportSpec";
import { runStudioExport } from "../export/StudioExporter";
import { useAudioStore } from "../store/useAudioStore";
import { useExportStore } from "../store/useExportStore";
import { useStudioStore } from "../store/useStudioStore";
import type { ExportAspect, ExportFormat, GifQuality } from "../types/studio";

const ASPECT_OPTIONS: { id: ExportAspect; label: string }[] = [
	{ id: "1:1", label: "1:1" },
	{ id: "4:3", label: "4:3" },
	{ id: "16:9", label: "16:9" },
	{ id: "9:16", label: "9:16" },
	{ id: "free", label: "Free" },
	{ id: "custom", label: "Custom" },
];

const RESOLUTION_OPTIONS: { value: "original" | number; label: string }[] = [
	{ value: "original", label: "Original" },
	{ value: 480, label: "480p" },
	{ value: 720, label: "720p" },
	{ value: 1080, label: "1080p" },
	{ value: 1440, label: "1440p" },
	{ value: 1920, label: "1920" },
	{ value: 3840, label: "3840 (4K)" },
];

const FPS_OPTIONS: (15 | 24 | 30 | 60)[] = [15, 24, 30, 60];

const BG_OPTIONS: { id: "transparent" | "stage" | "solid"; label: string }[] = [
	{ id: "transparent", label: "Transparent" },
	{ id: "stage", label: "Match Stage" },
	{ id: "solid", label: "Solid" },
];

const GIF_QUALITIES: { id: GifQuality; label: string }[] = [
	{ id: "fast", label: "Fast" },
	{ id: "balanced", label: "Balanced" },
	{ id: "crisp", label: "Crisp" },
];

export function ExportInspector() {
	const exportSettings = useStudioStore((s) => s.exportSettings);
	const viewport = useStudioStore((s) => s.viewport);
	const timeline = useStudioStore((s) => s.timeline);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);

	const updateExportSettings = useStudioStore((s) => s.updateExportSettings);
	const updateTimeline = useStudioStore((s) => s.updateTimeline);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);

	const activeTrack = useAudioStore((s) => s.activeTrack);
	const exportRunning = useExportStore((s) => s.running);

	const outputSize = computeOutputSize(viewport, exportSettings, "mp4");
	const trimDuration = Math.max(0, timeline.trimEnd - timeline.trimStart);
	const effectiveDuration = trimDuration > 0 ? trimDuration : Math.max(0.1, timeline.duration);
	const estimatedFrames = Math.max(1, Math.round(effectiveDuration * exportSettings.fps));

	const handleFitCrop = () => {
		if (sceneBridge) {
			sceneBridge.fitCrop();
		} else {
			triggerCameraPreset("fitCrop");
		}
	};

	const handleExport = (format: ExportFormat) => {
		if (exportRunning) return;
		void runStudioExport(format);
	};

	const clampTrimStart = (raw: number) => {
		if (!Number.isFinite(raw)) return;
		const start = Math.max(0, Math.min(timeline.duration, raw));
		const end = Math.max(start, timeline.trimEnd);
		updateTimeline({ trimStart: Number(start.toFixed(2)), trimEnd: Number(end.toFixed(2)) });
	};

	const clampTrimEnd = (raw: number) => {
		if (!Number.isFinite(raw)) return;
		const end = Math.max(0, Math.min(timeline.duration, raw));
		const start = Math.min(timeline.trimStart, end);
		updateTimeline({ trimStart: Number(start.toFixed(2)), trimEnd: Number(end.toFixed(2)) });
	};

	return (
		<div className="flex flex-col gap-3">
			{/* Framing & Aspect Ratio */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Crop className="w-3.5 h-3.5 text-[var(--accent)]" />
						Frame &amp; Aspect
					</span>
					<button
						type="button"
						onClick={handleFitCrop}
						className="enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px]"
						title="Fit camera to crop frame"
					>
						Fit Crop
					</button>
				</div>

				<div className="grid grid-cols-3 gap-1.5">
					{ASPECT_OPTIONS.map((opt) => (
						<button
							key={opt.id}
							type="button"
							aria-pressed={exportSettings.aspect === opt.id}
							onClick={() => updateExportSettings({ aspect: opt.id })}
							className={`enikk-btn enikk-btn-sm ${
								exportSettings.aspect === opt.id ? "enikk-btn-cyan" : ""
							}`}
						>
							{opt.label}
						</button>
					))}
				</div>

				{exportSettings.aspect === "custom" && (
					<div className="enikk-subcard p-2 grid grid-cols-2 gap-2">
						<div className="flex flex-col gap-1">
							<label className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Width (px)
							</label>
							<input
								type="number"
								className="enikk-input enikk-mono !min-h-[28px] !py-1 !text-[12px]"
								min={64}
								max={3840}
								step={2}
								value={exportSettings.customWidth}
								onChange={(e) => {
									const v = Number.parseInt(e.target.value, 10);
									if (Number.isFinite(v)) {
										updateExportSettings({
											customWidth: Math.max(64, Math.min(3840, v)),
										});
									}
								}}
							/>
						</div>
						<div className="flex flex-col gap-1">
							<label className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Height (px)
							</label>
							<input
								type="number"
								className="enikk-input enikk-mono !min-h-[28px] !py-1 !text-[12px]"
								min={64}
								max={3840}
								step={2}
								value={exportSettings.customHeight}
								onChange={(e) => {
									const v = Number.parseInt(e.target.value, 10);
									if (Number.isFinite(v)) {
										updateExportSettings({
											customHeight: Math.max(64, Math.min(3840, v)),
										});
									}
								}}
							/>
						</div>
					</div>
				)}

				{/* Resolution & FPS */}
				<div className="grid grid-cols-2 gap-2 pt-1 border-t border-[var(--line)]">
					<div className="flex flex-col gap-1">
						<label className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Resolution
						</label>
						<select
							className="enikk-select !min-h-[30px] !py-1 !text-[12px]"
							value={String(exportSettings.resolution)}
							onChange={(e) => {
								const raw = e.target.value;
								updateExportSettings({
									resolution: raw === "original" ? "original" : Number.parseInt(raw, 10),
								});
							}}
						>
							{RESOLUTION_OPTIONS.map((opt) => (
								<option key={String(opt.value)} value={String(opt.value)}>
									{opt.label}
								</option>
							))}
						</select>
					</div>

					<div className="flex flex-col gap-1">
						<label className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							FPS
						</label>
						<div className="grid grid-cols-4 gap-1">
							{FPS_OPTIONS.map((fps) => (
								<button
									key={fps}
									type="button"
									aria-pressed={exportSettings.fps === fps}
									onClick={() => updateExportSettings({ fps })}
									className={`enikk-btn enikk-btn-sm !px-0 !min-h-[30px] enikk-mono !text-[11px] ${
										exportSettings.fps === fps ? "enikk-btn-cyan" : ""
									}`}
								>
									{fps}
								</button>
							))}
						</div>
					</div>
				</div>

				{/* Background Override */}
				<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
					<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
						Background Override
					</span>
					<div className="grid grid-cols-3 gap-1">
						{BG_OPTIONS.map((opt) => (
							<button
								key={opt.id}
								type="button"
								aria-pressed={exportSettings.background === opt.id}
								onClick={() => updateExportSettings({ background: opt.id })}
								className={`enikk-btn enikk-btn-sm !px-1 !text-[11px] ${
									exportSettings.background === opt.id ? "enikk-btn-cyan" : ""
								}`}
							>
								{opt.label}
							</button>
						))}
					</div>

					{exportSettings.background === "solid" && (
						<div className="enikk-subcard px-2.5 py-1.5 flex items-center justify-between gap-2">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Matte Color
							</span>
							<label className="inline-flex items-center gap-2 cursor-pointer">
								<span className="enikk-mono text-[11.5px]">
									{exportSettings.solidColor.toUpperCase()}
								</span>
								<input
									type="color"
									value={exportSettings.solidColor}
									onChange={(e) =>
										updateExportSettings({ solidColor: e.target.value })
									}
									className="w-7 h-7 rounded border border-[var(--card-border)] bg-transparent cursor-pointer p-0.5"
								/>
							</label>
						</div>
					)}
				</div>
			</section>

			{/* Trim Controls */}
			<section className="enikk-card p-2.5 flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Scissors className="w-3.5 h-3.5 text-[var(--cyan)]" />
						Clip Trim
					</span>
					<span className="enikk-mono text-[10.5px] text-[var(--muted)]">
						Total: {timeline.duration.toFixed(2)}s
					</span>
				</div>

				<div className="grid grid-cols-2 gap-2">
					<div className="flex flex-col gap-1">
						<label className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Start (s)
						</label>
						<input
							type="number"
							className="enikk-input enikk-mono !min-h-[28px] !py-1 !text-[12px]"
							min={0}
							max={timeline.duration}
							step={0.05}
							value={Number(timeline.trimStart.toFixed(2))}
							onChange={(e) => clampTrimStart(Number.parseFloat(e.target.value))}
						/>
					</div>
					<div className="flex flex-col gap-1">
						<label className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
							End (s)
						</label>
						<input
							type="number"
							className="enikk-input enikk-mono !min-h-[28px] !py-1 !text-[12px]"
							min={0}
							max={timeline.duration}
							step={0.05}
							value={Number(timeline.trimEnd.toFixed(2))}
							onChange={(e) => clampTrimEnd(Number.parseFloat(e.target.value))}
						/>
					</div>
				</div>

				<div className="grid grid-cols-2 gap-1.5">
					<button
						type="button"
						onClick={() => {
							const end = Math.min(timeline.duration, timeline.trimStart + 3);
							updateTimeline({ trimEnd: Number(end.toFixed(2)) });
						}}
						className="enikk-btn enikk-btn-sm"
					>
						<Scissors className="w-3.5 h-3.5" />
						Trim 3s
					</button>
					<button
						type="button"
						onClick={() =>
							updateTimeline({
								trimStart: 0,
								trimEnd: Number(timeline.duration.toFixed(2)),
							})
						}
						className="enikk-btn enikk-btn-sm"
					>
						<RotateCcw className="w-3.5 h-3.5" />
						Reset Trim
					</button>
				</div>
			</section>

			{/* Advanced Disclosure */}
			<details className="enikk-details">
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
						Advanced Options
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">
					<div className="flex flex-col gap-1">
						<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							GIF Palette Quality
						</span>
						<div className="grid grid-cols-3 gap-1">
							{GIF_QUALITIES.map((q) => (
								<button
									key={q.id}
									type="button"
									aria-pressed={exportSettings.quality === q.id}
									onClick={() => updateExportSettings({ quality: q.id })}
									className={`enikk-btn enikk-btn-sm ${
										exportSettings.quality === q.id ? "enikk-btn-cyan" : ""
									}`}
								>
									{q.label}
								</button>
							))}
						</div>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex justify-between text-[11px]">
							<span className="font-bold uppercase tracking-wider text-[var(--muted)]">
								GIF Alpha Cutoff
							</span>
							<span className="enikk-mono">{exportSettings.alphaCutoff}</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={0}
							max={255}
							step={1}
							value={exportSettings.alphaCutoff}
							onChange={(e) =>
								updateExportSettings({
									alphaCutoff: Number.parseInt(e.target.value, 10),
								})
							}
						/>
					</div>

					<button
						type="button"
						aria-pressed={exportSettings.showViewfinder}
						onClick={() =>
							updateExportSettings({
								showViewfinder: !exportSettings.showViewfinder,
							})
						}
						className={`enikk-btn enikk-btn-sm justify-between w-full ${
							exportSettings.showViewfinder ? "enikk-btn-cyan" : ""
						}`}
					>
						<span className="inline-flex items-center gap-1.5">
							<Eye className="w-3.5 h-3.5" />
							Show Viewfinder
						</span>
						<span className="enikk-mono text-[10px]">
							{exportSettings.showViewfinder ? "VISIBLE" : "OFF"}
						</span>
					</button>

					<div className="enikk-subcard p-2 flex flex-col gap-1.5">
						<button
							type="button"
							aria-pressed={exportSettings.includeAudio}
							onClick={() =>
								updateExportSettings({
									includeAudio: !exportSettings.includeAudio,
								})
							}
							className={`enikk-btn enikk-btn-sm justify-between w-full ${
								exportSettings.includeAudio ? "enikk-btn-cyan" : ""
							}`}
						>
							<span className="inline-flex items-center gap-1.5">
								<Music2 className="w-3.5 h-3.5" />
								Include Jukebox BGM Audio
							</span>
							<span className="enikk-mono text-[10px]">
								{exportSettings.includeAudio ? "ON" : "OFF"}
							</span>
						</button>
						<div className="flex items-center justify-between gap-2 px-0.5 text-[11px]">
							<span className="text-[var(--muted)] truncate">
								{activeTrack
									? `Track: ${activeTrack.name}`
									: "No Jukebox track selected"}
							</span>
							<button
								type="button"
								onClick={() => setMusicOpen(true)}
								className="text-[var(--cyan)] font-bold hover:underline shrink-0"
							>
								{activeTrack ? "Change" : "Pick BGM"}
							</button>
						</div>
					</div>
				</div>
			</details>

			{/* Live Output Summary Badge */}
			<div className="enikk-subcard px-3 py-2 flex items-center justify-between gap-2 border-[var(--cyan)]/40">
				<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
					Output
				</span>
				<span className="enikk-mono text-[11.5px] font-bold text-[var(--text)]">
					{outputSize.width}×{outputSize.height} px · {estimatedFrames} frames ·{" "}
					{effectiveDuration.toFixed(2)}s
				</span>
			</div>

			{/* 5 Export Action Buttons */}
			<section className="enikk-card p-2.5 flex flex-col gap-2">
				<span className="diamond-heading">Capture &amp; Export</span>

				{/* Primary: Still PNG & Animated GIF */}
				<div className="grid grid-cols-2 gap-1.5">
					<button
						type="button"
						disabled={exportRunning}
						onClick={() => handleExport("still")}
						className="enikk-btn enikk-btn-accent"
					>
						<Camera className="w-4 h-4" />
						Still PNG
					</button>
					<button
						type="button"
						disabled={exportRunning}
						onClick={() => handleExport("gif")}
						className="enikk-btn enikk-btn-accent"
					>
						<ImageIcon className="w-4 h-4" />
						Animated GIF
					</button>
				</div>

				{/* Video & Sequence */}
				<div className="grid grid-cols-2 gap-1.5">
					<button
						type="button"
						disabled={exportRunning}
						onClick={() => handleExport("mp4")}
						className="enikk-btn enikk-btn-sm"
					>
						<Film className="w-3.5 h-3.5 text-[var(--cyan)]" />
						MP4 (H.264)
					</button>
					<button
						type="button"
						disabled={exportRunning}
						onClick={() => handleExport("webm")}
						className="enikk-btn enikk-btn-sm"
					>
						<Video className="w-3.5 h-3.5 text-[var(--cyan)]" />
						WebM (Alpha)
					</button>
				</div>

				<button
					type="button"
					disabled={exportRunning}
					onClick={() => handleExport("png")}
					className="enikk-btn enikk-btn-sm w-full"
				>
					<FileArchive className="w-3.5 h-3.5 text-[var(--accent)]" />
					PNG Sequence ZIP
				</button>
			</section>
		</div>
	);
}
