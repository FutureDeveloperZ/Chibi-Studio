import { readTime, useTimelineClock, useTransport } from "../useTimelineClock";
import {
	AlertTriangle,
	ChevronDown,
	Clapperboard,
	Download,
	FileArchive,
	Film,
	Image as ImageIcon,
	Music2,
	RotateCcw,
	Sparkles,
	Volume2,
	X,
} from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useMemo, useRef, useState } from "react";
import { exportPlan, sceneHasSound } from "../../export/exportPlan";
import { checkExportCapabilities, runStudioExport } from "../../export/StudioExporter";
import { useAudioStore } from "../../store/useAudioStore";
import { useExportStore } from "../../store/useExportStore";
import { useStudioStore } from "../../store/useStudioStore";
import type { ExportFormat, ExportSettings, GifColors } from "../../types/studio";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "../dialogBackdrop";
import { NumberInput } from "../director/fields";
import {
	OptionCard,
	RadioPills,
	SegmentedRadio,
	ShapePicker,
	ToggleSwitch,
} from "./controls";
import {
	DEFAULT_GIF_FPS,
	DEFAULT_VIDEO_FPS,
	describeCharacterAnimation,
	exportActionLabel,
	type ExportTabId,
	formatFromTab,
	formatLength,
	GIF_COLOR_OPTIONS,
	GIF_DITHER_OPTIONS,
	GIF_FPS_OPTIONS,
	GIF_PALETTE_OPTIONS,
	GIF_PLAYS_OPTIONS,
	LOOP_OPTIONS,
	normalizeGifQuality,
	type OptionItem,
	pluralize,
	RESOLUTION_OPTIONS,
	summarizeDirectorScene,
	TAB_META,
	tabFromFormat,
	tabsForSubject,
	VIDEO_FPS_OPTIONS,
	VIDEO_SUBTYPE_OPTIONS,
	type VideoSubtype,
} from "./exportOptions";
import { ExportPreview } from "./ExportPreview";

const TAB_ICONS: Record<ExportTabId, typeof Film> = {
	video: Film,
	gif: Sparkles,
	still: ImageIcon,
	png: FileArchive,
	wav: Volume2,
};

const GIF_COLOR_ITEMS: readonly OptionItem<GifColors>[] = GIF_COLOR_OPTIONS.map((c) => ({
	value: c,
	label: String(c),
}));

const VIDEO_FPS_ITEMS: readonly OptionItem<number>[] = VIDEO_FPS_OPTIONS.map((f) => ({
	value: f,
	label: String(f),
}));

const GIF_FPS_ITEMS: readonly OptionItem<number>[] = GIF_FPS_OPTIONS.map((f) => ({
	value: f,
	label: String(f),
}));

type TrimRangeMode = "whole" | "custom";

const RANGE_MODE_OPTIONS: readonly OptionItem<TrimRangeMode>[] = [
	{ value: "whole", label: "Whole timeline" },
	{ value: "custom", label: "Custom range" },
];

type BackgroundChoice = ExportSettings["background"];

function formatRangeBadge(trimStart: number, trimEnd: number, duration: number): string {
	const isWhole = trimStart <= 0.01 && trimEnd >= duration - 0.01;
	if (isWhole) return `Full (${formatLength(duration)})`;
	return `${formatLength(trimStart)} to ${formatLength(trimEnd)}`;
}

export function ExportWindow() {
	const setupOpen = useExportStore((s) => s.setupOpen);
	const setSetupOpen = useExportStore((s) => s.setSetupOpen);
	const exportRunning = useExportStore((s) => s.running);

	const exportSettings = useStudioStore((s) => s.exportSettings);
	const exportSubject = useStudioStore((s) => s.exportSubject);
	const updateExportSettings = useStudioStore((s) => s.updateExportSettings);
	const viewport = useStudioStore((s) => s.viewport);
	const timeline = useTransport();
	const stillTime = useRef<HTMLSpanElement>(null);
	useTimelineClock((time) => {
		if (stillTime.current) stillTime.current.textContent = formatLength(time);
	});
	const updateTimeline = useStudioStore((s) => s.updateTimeline);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const userDances = useStudioStore((s) => s.userDances);
	const stage = useStudioStore((s) => s.stage);
	const director = useStudioStore((s) => s.director);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);
	const setDirectorDrawerOpen = useStudioStore((s) => s.setDirectorDrawerOpen);

	const activeTrack = useAudioStore((s) => s.activeTrack);
	const audioMuted = useAudioStore((s) => s.muted);
	const setAudioMuted = useAudioStore((s) => s.setMuted);

	const dialogRef = useRef<HTMLDialogElement>(null);
	const tabButtonsRef = useRef<(HTMLButtonElement | null)[]>([]);
	const titleId = useId();
	const alphaCutoffId = useId();
	const solidColorId = useId();

	const [videoSubtype, setVideoSubtype] = useState<VideoSubtype>(
		exportSettings.format === "webm" ? "webm" : "mp4",
	);
	const [capabilities, setCapabilities] = useState<{ mp4: boolean; webm: boolean } | null>(null);
	const [directorCustomRange, setDirectorCustomRange] = useState(false);

	// Keep remembered video subtype aligned if store switches directly to mp4/webm.
	useEffect(() => {
		if (exportSettings.format === "mp4" || exportSettings.format === "webm") {
			setVideoSubtype(exportSettings.format);
		}
	}, [exportSettings.format]);

	// Sync native <dialog> modal state.
	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (setupOpen && !dialog.open) {
			dialog.showModal();
		} else if (!setupOpen && dialog.open) {
			dialog.close();
		}
	}, [setupOpen]);

	const plan = useMemo(
		() =>
			exportPlan({
				exportSettings,
				exportSubject,
				viewport,
				timeline: useStudioStore.getState().timeline,
				slots,
				activeId,
				variantMap,
				localModels,
			}),
		[exportSettings, exportSubject, viewport, timeline, slots, activeId, variantMap, localModels],
	);

	// Check browser MP4/WebM encoding capability at the current output size.
	useEffect(() => {
		if (!setupOpen || (plan.format !== "mp4" && plan.format !== "webm")) return;
		let cancelled = false;
		void checkExportCapabilities(plan.width, plan.height, plan.timing.fps).then((res) => {
			if (!cancelled) setCapabilities(res);
		});
		return () => {
			cancelled = true;
		};
	}, [setupOpen, plan.format, plan.width, plan.height, plan.timing.fps]);

	const activeTab = tabFromFormat(exportSettings.format);
	const tabs = tabsForSubject(exportSubject);

	const activeSlot = slots.find((x) => x.id === activeId) ?? slots[0];
	const characterName = activeSlot
		? (variantMap[activeSlot.actor]?.name ?? localModels[activeSlot.actor]?.name ?? activeSlot.actor)
		: "Character";
	const animationInfo = describeCharacterAnimation(activeSlot, userDances, timeline.chainSequence);
	const directorSummary = useMemo(
		() => summarizeDirectorScene(director),
		[director],
	);

	const hasSceneAudio = useMemo(
		() => sceneHasSound({ director, timeline: useStudioStore.getState().timeline }),
		[director, timeline],
	);
	const hasJukeboxAudio = Boolean(activeTrack);
	const hasAnySound = hasJukeboxAudio || hasSceneAudio;

	const isTrimmed =
		timeline.trimStart > 0.01 || timeline.trimEnd < Math.max(0.05, timeline.duration) - 0.01;
	const rangeMode: TrimRangeMode = isTrimmed || directorCustomRange ? "custom" : "whole";

	const effectiveGifTransparent =
		exportSettings.background === "transparent" ||
		(exportSettings.background === "stage" && stage.background === "transparent");

	const handleClose = () => {
		void closeDialogWithMotion(dialogRef.current);
	};

	const handleSelectTab = (tab: ExportTabId) => {
		const nextFormat: ExportFormat = formatFromTab(tab, videoSubtype);
		const patch: Partial<ExportSettings> = { format: nextFormat };
		if (nextFormat === "gif" && !GIF_FPS_OPTIONS.includes(exportSettings.fps)) {
			patch.fps = DEFAULT_GIF_FPS;
		} else if (
			(nextFormat === "mp4" || nextFormat === "webm" || nextFormat === "png") &&
			!VIDEO_FPS_OPTIONS.includes(exportSettings.fps)
		) {
			patch.fps = DEFAULT_VIDEO_FPS;
		}
		updateExportSettings(patch);
	};

	const handleTabKeyDown = (e: KeyboardEvent<HTMLButtonElement>, idx: number) => {
		let next = -1;
		if (e.key === "ArrowRight") next = (idx + 1) % tabs.length;
		else if (e.key === "ArrowLeft") next = (idx - 1 + tabs.length) % tabs.length;
		else if (e.key === "Home") next = 0;
		else if (e.key === "End") next = tabs.length - 1;
		if (next < 0) return;
		e.preventDefault();
		handleSelectTab(tabs[next]);
		tabButtonsRef.current[next]?.focus();
	};

	const handleSelectVideoSubtype = (next: VideoSubtype) => {
		setVideoSubtype(next);
		updateExportSettings({ format: next });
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

	const handleRangeModeChange = (mode: TrimRangeMode) => {
		if (mode === "whole") {
			setDirectorCustomRange(false);
			updateTimeline({
				trimStart: 0,
				trimEnd: Number(timeline.duration.toFixed(2)),
			});
		} else {
			setDirectorCustomRange(true);
		}
	};

	const handleOpenDirector = () => {
		setSetupOpen(false);
		setDirectorDrawerOpen(true);
	};

	// Determine whether export is currently blocked and the plain-language reason.
	let disabledReason: string | null = null;
	if (plan.format === "mp4" && capabilities && !capabilities.mp4) {
		disabledReason =
			"This browser can't encode MP4 at this size. Pick a smaller size or switch to WebM.";
	} else if (plan.format === "webm" && capabilities && !capabilities.webm) {
		disabledReason =
			"This browser can't encode WebM at this size. Pick a smaller size or switch to MP4.";
	} else if (plan.format === "wav") {
		if (audioMuted) {
			disabledReason = "Sound is muted. Unmute in Jukebox before exporting sound.";
		} else if (!hasAnySound) {
			disabledReason = "Nothing to record yet. Pick a song or add a sound in Director.";
		}
	}

	const canExport = !exportRunning && disabledReason === null;

	const backgroundOptions: readonly OptionItem<BackgroundChoice>[] = useMemo(() => {
		if (plan.format === "mp4") {
			return [
				{ value: "stage", label: "As on stage" },
				{ value: "solid", label: "Solid" },
			];
		}
		if (exportSubject === "character") {
			return [
				{ value: "transparent", label: "Transparent" },
				{ value: "stage", label: "As on stage" },
				{ value: "solid", label: "Solid" },
			];
		}
		return [
			{ value: "stage", label: "As on stage" },
			{ value: "transparent", label: "Transparent" },
			{ value: "solid", label: "Solid" },
		];
	}, [plan.format, exportSubject]);

	const gifOpaqueBgOptions: readonly OptionItem<"stage" | "solid">[] = [
		{ value: "stage", label: "As on stage" },
		{ value: "solid", label: "Solid" },
	];

	const soundSummaryText = (() => {
		if (audioMuted) return "Audio is muted in Jukebox.";
		if (activeTrack && hasSceneAudio) {
			return `Jukebox: ${activeTrack.name}, plus ${pluralize(directorSummary.sounds, "scene sound")}.`;
		}
		if (activeTrack) return `Jukebox: ${activeTrack.name}`;
		if (hasSceneAudio) return `${pluralize(directorSummary.sounds, "scene sound")} from Director.`;
		return "No song or scene sound yet.";
	})();

	const directorStatsParts: string[] = [];
	if (directorSummary.clips > 0) directorStatsParts.push(pluralize(directorSummary.clips, "clip"));
	if (directorSummary.placedCameras > 0) {
		directorStatsParts.push(pluralize(directorSummary.placedCameras, "camera"));
	}
	if (directorSummary.cuts > 0) directorStatsParts.push(pluralize(directorSummary.cuts, "cut"));
	if (directorSummary.lightsAndOverlays > 0) {
		directorStatsParts.push(
			pluralize(directorSummary.lightsAndOverlays, "light or overlay", "lights & overlays"),
		);
	}
	if (directorSummary.sounds > 0 || activeTrack) {
		const totalSounds = directorSummary.sounds + (activeTrack ? 1 : 0);
		directorStatsParts.push(pluralize(totalSounds, "sound"));
	}

	const directorCameraLine = directorSummary.cameraTrackOff
		? "Camera track is off. Export will use the current view."
		: directorSummary.placedCameras === 0 && directorSummary.cuts === 0
			? "No placed camera or cut yet. Export will use the current view."
			: directorSummary.cuts > 0
				? "Follows the camera cuts in Live."
				: "Follows the placed camera in Live.";

	const trimControls = (
		<div className="flex flex-col gap-2">
			<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
				<div className="flex flex-col gap-1">
					<div className="flex items-center justify-between gap-1">
						<span className="text-[11px] font-semibold text-[var(--muted)]">From</span>
						<button
							type="button"
							onClick={() => clampTrimStart(readTime())}
							className="text-[11px] font-bold text-[var(--cyan)] hover:underline"
						>
							Use playhead
						</button>
					</div>
					<NumberInput
						label="Trim start in seconds"
						value={timeline.trimStart}
						min={0}
						max={timeline.duration}
						step={0.05}
						decimals={2}
						suffix="s"
						onChange={clampTrimStart}
					/>
				</div>
				<div className="flex flex-col gap-1">
					<div className="flex items-center justify-between gap-1">
						<span className="text-[11px] font-semibold text-[var(--muted)]">To</span>
						<button
							type="button"
							onClick={() => clampTrimEnd(readTime())}
							className="text-[11px] font-bold text-[var(--cyan)] hover:underline"
						>
							Use playhead
						</button>
					</div>
					<NumberInput
						label="Trim end in seconds"
						value={timeline.trimEnd}
						min={0}
						max={timeline.duration}
						step={0.05}
						decimals={2}
						suffix="s"
						onChange={clampTrimEnd}
					/>
				</div>
			</div>
			{isTrimmed && (
				<div className="flex justify-end">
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
						<RotateCcw className="w-3 h-3" />
						Reset to full length
					</button>
				</div>
			)}
		</div>
	);

	const solidColorRow = (
		<div className="enikk-subcard px-2.5 py-2 flex items-center justify-between gap-2">
			<label htmlFor={solidColorId} className="text-[12px] font-semibold text-[var(--muted)]">
				Background colour
			</label>
			<div className="inline-flex items-center gap-2">
				<span className="enikk-mono text-[11.5px] text-[var(--text)]">
					{exportSettings.solidColor.toUpperCase()}
				</span>
				<input
					id={solidColorId}
					type="color"
					value={exportSettings.solidColor}
					onChange={(e) => updateExportSettings({ solidColor: e.target.value })}
					className="h-7 w-9 cursor-pointer rounded-[4px] border border-[var(--card-border)] bg-transparent p-0.5"
				/>
			</div>
		</div>
	);

	const sizeCard = (
		<OptionCard
			title="Size"
			badge={
				<span className="enikk-mono text-[11.5px] font-bold text-[var(--cyan)]">
					{plan.width} × {plan.height} px
				</span>
			}
		>
			<div className="flex flex-col gap-2">
				<div className="flex flex-col gap-1.5">
					<span className="text-[11.5px] font-semibold text-[var(--muted)]">Shape</span>
					<ShapePicker
						aspect={exportSettings.aspect}
						customWidth={exportSettings.customWidth}
						customHeight={exportSettings.customHeight}
						onChange={updateExportSettings}
					/>
				</div>

				{exportSettings.aspect !== "custom" && (
					<div className="flex flex-col gap-1.5 pt-1.5 border-t border-[var(--line)]">
						<span className="text-[11.5px] font-semibold text-[var(--muted)]">Resolution</span>
						<RadioPills
							label="Resolution"
							value={exportSettings.resolution}
							options={RESOLUTION_OPTIONS}
							onChange={(resolution) => updateExportSettings({ resolution })}
						/>
					</div>
				)}
			</div>
		</OptionCard>
	);

	const rangeOrTrimBlock =
		exportSubject === "director" ? (
			<OptionCard
				title="Part to export"
				badge={
					<span className="enikk-mono text-[11px] text-[var(--muted)]">
						{formatRangeBadge(timeline.trimStart, timeline.trimEnd, timeline.duration)}
					</span>
				}
			>
				<SegmentedRadio
					label="Part to export"
					value={rangeMode}
					options={RANGE_MODE_OPTIONS}
					onChange={handleRangeModeChange}
				/>
				{rangeMode === "custom" && trimControls}
			</OptionCard>
		) : (
			<details className="enikk-details">
				<summary className="!normal-case !tracking-normal !text-[12.5px]">
					<span className="inline-flex items-center gap-2">
						<span>Trim</span>
						{isTrimmed && (
							<span className="enikk-mono text-[11px] font-normal text-[var(--cyan)]">
								{formatRangeBadge(timeline.trimStart, timeline.trimEnd, timeline.duration)}
							</span>
						)}
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">{trimControls}</div>
			</details>
		);

	const standardBackgroundCard = (
		<OptionCard title="Background">
			<RadioPills
				label="Background"
				value={
					plan.format === "mp4" && exportSettings.background === "transparent"
						? "solid"
						: exportSettings.background
				}
				options={backgroundOptions}
				onChange={(background) => updateExportSettings({ background })}
			/>
			{plan.format === "mp4" && exportSettings.background === "transparent" && (
				<div className="enikk-subcard px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 border-[var(--accent)]/50">
					<span className="text-[11.5px] text-[var(--text)]">
						MP4 uses a solid fill instead of transparency. Switch to WebM to keep it clear.
					</span>
					<button
						type="button"
						onClick={() => {
							setVideoSubtype("webm");
							updateExportSettings({ format: "webm", background: "transparent" });
						}}
						className="enikk-btn enikk-btn-sm enikk-btn-cyan shrink-0"
					>
						Switch to WebM
					</button>
				</div>
			)}
			{plan.format === "mp4" && exportSettings.background !== "transparent" && (
				<div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--muted)]">
					<span>Need a transparent background? Use WebM instead of MP4.</span>
					<button
						type="button"
						onClick={() => {
							setVideoSubtype("webm");
							updateExportSettings({ format: "webm", background: "transparent" });
						}}
						className="text-[var(--cyan)] font-bold hover:underline shrink-0"
					>
						Use WebM
					</button>
				</div>
			)}
			{(exportSettings.background === "solid" ||
				(plan.format === "mp4" && exportSettings.background === "transparent")) &&
				solidColorRow}
		</OptionCard>
	);

	const gifBackgroundCard = (
		<OptionCard title="Background">
			<ToggleSwitch
				label="Transparent background"
				description="Cut out the stage so the character sits cleanly over anything."
				checked={effectiveGifTransparent}
				prominent={exportSubject === "character"}
				onChange={(on) =>
					updateExportSettings({
						background: on ? "transparent" : stage.background === "transparent" ? "solid" : "stage",
					})
				}
			/>
			{effectiveGifTransparent ? (
				<div className="flex flex-col gap-1 pt-1">
					<div className="flex items-center justify-between gap-2 text-[12px]">
						<label htmlFor={alphaCutoffId} className="font-semibold text-[var(--muted)]">
							Edge cutoff
						</label>
						<span className="enikk-mono text-[11.5px] font-bold text-[var(--text)]">
							{exportSettings.alphaCutoff}
						</span>
					</div>
					<input
						id={alphaCutoffId}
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
					<span className="text-[11px] text-[var(--muted)]">
						Lower keeps soft glow edges; higher trims fringe halos.
					</span>
				</div>
			) : (
				<div className="flex flex-col gap-2">
					<RadioPills
						label="Non-transparent background"
						value={exportSettings.background === "solid" ? "solid" : "stage"}
						options={gifOpaqueBgOptions}
						onChange={(background) => updateExportSettings({ background })}
					/>
					{exportSettings.background === "solid" && solidColorRow}
				</div>
			)}
		</OptionCard>
	);

	return (
		<dialog
			ref={dialogRef}
			aria-labelledby={titleId}
			className="!w-[min(920px,calc(100%-24px))] !max-h-[min(calc(100dvh-24px),688px)]"
			onClick={(e) => dismissDialogOnBackdrop(e)}
			onCancel={cancelDialogWithMotion}
			onClose={() => {
				if (useExportStore.getState().setupOpen) {
					setSetupOpen(false);
				}
			}}
		>
			<div className="flex flex-col max-h-[min(calc(100dvh-24px),688px)]">
				{/* Header */}
				<header className="shrink-0 flex items-center justify-between gap-3 px-4 py-3 bg-[var(--surface)] border-b border-[var(--line)]">
					<div className="flex items-center gap-2.5 min-w-0">
						<span
							className="inline-block h-4 w-2 -skew-x-12 bg-[var(--accent)] flex-none"
							aria-hidden="true"
						/>
						<h2
							id={titleId}
							className="m-0 truncate text-[17px] font-bold tracking-[0.01em] text-[var(--text)]"
						>
							{exportSubject === "director"
								? "Export your Director scene"
								: `Export ${characterName}`}
						</h2>
					</div>
					<button
						type="button"
						onClick={handleClose}
						aria-label="Close export window"
						className="w-8 h-8 grid place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)] hover:border-[var(--accent)] transition-colors shrink-0"
					>
						<X className="w-4 h-4" />
					</button>
				</header>

				{/* Body: two columns on desktop (right scrolls), single scroll on narrow screens */}
				<div className="flex-1 min-h-0 overflow-y-auto md:overflow-hidden grid grid-cols-1 md:grid-cols-[308px_minmax(0,1fr)]">
					{/* Left column: preview + facts + file name */}
					<div className="p-3.5 md:p-4 md:overflow-y-auto md:border-r border-b md:border-b-0 border-[var(--line)] bg-[var(--panel)]">
						<ExportPreview
							open={setupOpen}
							plan={plan}
							hasAnySound={hasAnySound}
							sceneSoundCount={directorSummary.sounds}
						/>
					</div>

					{/* Right column: subject context + format tabs + format options */}
					<div className="p-3.5 md:p-4 md:overflow-y-auto flex flex-col gap-3 min-w-0">
						{/* Subject summary strip */}
						{exportSubject === "director" ? (
							<div className="enikk-subcard px-3 py-2 flex flex-col gap-1">
								<div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-[var(--text)]">
									<span className="inline-flex items-center gap-1.5 font-bold text-[var(--accent)]">
										<Clapperboard className="w-3.5 h-3.5 shrink-0" />
										Director scene
									</span>
									{directorStatsParts.length > 0 && (
										<span className="text-[var(--muted)]">
											{directorStatsParts.join(", ")}
										</span>
									)}
								</div>
								<p className="m-0 text-[11.5px] text-[var(--muted)]">{directorCameraLine}</p>
							</div>
						) : (
							<div className="enikk-subcard px-3 py-2 flex flex-wrap items-center justify-between gap-2">
								<div className="min-w-0">
									<div className="text-[12px] font-bold text-[var(--text)] truncate">
										{animationInfo.kind === "dance" ? "Dance" : "Animation"}: {animationInfo.label}
										{slots.length > 1 ? ` (${slots.length} on stage)` : ""}
									</div>
									<div className="text-[11px] text-[var(--muted)]">
										Director is where to arrange multiple clips, camera cuts, and overlays.
									</div>
								</div>
								<button
									type="button"
									onClick={handleOpenDirector}
									className="enikk-btn enikk-btn-sm shrink-0"
								>
									<Clapperboard className="w-3.5 h-3.5 text-[var(--accent)]" />
									Open Director
								</button>
							</div>
						)}

						{/* Format tabs */}
						<div
							role="tablist"
							aria-label="Export format"
							className="grid grid-cols-5 gap-1.5"
						>
							{tabs.map((tabId, idx) => {
								const Icon = TAB_ICONS[tabId];
								const selected = activeTab === tabId;
								return (
									<button
										key={tabId}
										ref={(el) => {
											tabButtonsRef.current[idx] = el;
										}}
										type="button"
										role="tab"
										aria-selected={selected}
										tabIndex={selected ? 0 : -1}
										onClick={() => handleSelectTab(tabId)}
										onKeyDown={(e) => handleTabKeyDown(e, idx)}
										className={`relative flex flex-col items-center justify-center gap-1 rounded-[6px] border px-1.5 py-2 text-center transition-colors ${
											selected
												? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,var(--panel))] text-[var(--text)] font-bold"
												: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] font-semibold hover:border-[var(--accent)]/60 hover:text-[var(--text)]"
										}`}
									>
										<Icon
											className={`w-4 h-4 ${selected ? "text-[var(--accent)]" : ""}`}
											aria-hidden="true"
										/>
										<span className="text-[11.5px] leading-none">{TAB_META[tabId].label}</span>
										{selected && (
											<span
												aria-hidden="true"
												className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-full bg-[var(--accent)]"
											/>
										)}
									</button>
								);
							})}
						</div>

						{/* Format-specific controls */}
						<div role="tabpanel" aria-label={`${TAB_META[activeTab].label} options`} className="flex flex-col gap-3">
							{/* VIDEO */}
							{activeTab === "video" && (
								<>
									<OptionCard title="File type">
										<SegmentedRadio
											label="Video file type"
											value={videoSubtype}
											options={VIDEO_SUBTYPE_OPTIONS}
											onChange={handleSelectVideoSubtype}
										/>
									</OptionCard>

									{sizeCard}

									<OptionCard
										title="Frame rate"
										badge={
											<span className="enikk-mono text-[11.5px] text-[var(--muted)]">
												{exportSettings.fps} fps
											</span>
										}
									>
										<RadioPills
											label="Video frame rate"
											value={exportSettings.fps}
											options={VIDEO_FPS_ITEMS}
											onChange={(fps) => updateExportSettings({ fps })}
										/>
									</OptionCard>

									{exportSubject === "character" && (
										<OptionCard title="Repeat the animation">
											<RadioPills
												label="Repeat the animation"
												value={exportSettings.loops}
												options={LOOP_OPTIONS}
												onChange={(loops) => updateExportSettings({ loops })}
											/>
										</OptionCard>
									)}

									{rangeOrTrimBlock}

									<OptionCard title="Sound">
										<ToggleSwitch
											label="Include sound"
											description={soundSummaryText}
											checked={exportSettings.includeAudio}
											onChange={(includeAudio) => updateExportSettings({ includeAudio })}
										/>
										<div className="flex flex-wrap items-center justify-end gap-2">
											{audioMuted && (
												<button
													type="button"
													onClick={() => setAudioMuted(false)}
													className="enikk-btn enikk-btn-sm enikk-btn-cyan"
												>
													Unmute
												</button>
											)}
											<button
												type="button"
												onClick={() => setMusicOpen(true)}
												className="enikk-btn enikk-btn-sm"
											>
												<Music2 className="w-3.5 h-3.5 text-[var(--accent)]" />
												{activeTrack ? "Change song" : "Pick a song"}
											</button>
										</div>
									</OptionCard>

									{standardBackgroundCard}
								</>
							)}

							{/* GIF */}
							{activeTab === "gif" && (
								<>
									{exportSubject === "character" && gifBackgroundCard}

									{sizeCard}

									<OptionCard
										title="Frame rate"
										badge={
											<span className="enikk-mono text-[11.5px] text-[var(--muted)]">
												{exportSettings.fps} fps
											</span>
										}
									>
										<RadioPills
											label="GIF frame rate"
											value={exportSettings.fps}
											options={GIF_FPS_ITEMS}
											onChange={(fps) => updateExportSettings({ fps })}
										/>
									</OptionCard>

									<OptionCard title="Quality">
										<div className="flex flex-col gap-2.5">
											<div className="flex flex-col gap-1.5">
												<span className="text-[11.5px] font-semibold text-[var(--muted)]">
													Colours
												</span>
												<RadioPills
													label="GIF colours"
													value={exportSettings.gifColors}
													options={GIF_COLOR_ITEMS}
													onChange={(gifColors) => updateExportSettings({ gifColors })}
													compact
												/>
											</div>

											<div className="flex flex-col gap-1.5">
												<span className="text-[11.5px] font-semibold text-[var(--muted)]">
													Blending
												</span>
												<SegmentedRadio
													label="GIF blending"
													value={exportSettings.gifDither}
													options={GIF_DITHER_OPTIONS}
													onChange={(gifDither) => updateExportSettings({ gifDither })}
												/>
											</div>

											<div className="flex flex-col gap-1.5">
												<span className="text-[11.5px] font-semibold text-[var(--muted)]">
													Palette
												</span>
												<SegmentedRadio
													label="GIF palette"
													value={normalizeGifQuality(exportSettings.quality)}
													options={GIF_PALETTE_OPTIONS}
													onChange={(quality) => updateExportSettings({ quality })}
												/>
											</div>

											<div className="flex flex-col gap-1.5">
												<span className="text-[11.5px] font-semibold text-[var(--muted)]">
													Plays
												</span>
												<SegmentedRadio
													label="GIF plays"
													value={exportSettings.gifPlays}
													options={GIF_PLAYS_OPTIONS}
													onChange={(gifPlays) => updateExportSettings({ gifPlays })}
												/>
											</div>
										</div>
									</OptionCard>

									{exportSubject === "director" && gifBackgroundCard}

									{rangeOrTrimBlock}
								</>
							)}

							{/* PICTURE */}
							{activeTab === "still" && (
								<>
									{exportSubject === "character" && standardBackgroundCard}
									{sizeCard}
									{exportSubject === "director" && standardBackgroundCard}
									<p className="m-0 px-1 text-[11.5px] text-[var(--muted)]">
										Saves what is on screen right now at <span ref={stillTime} />. Move the
										moment slider under the preview to pick another frame.
									</p>
								</>
							)}

							{/* FRAMES */}
							{activeTab === "png" && (
								<>
									{sizeCard}

									<OptionCard
										title="Frame rate"
										badge={
											<span className="enikk-mono text-[11.5px] text-[var(--muted)]">
												{exportSettings.fps} fps
											</span>
										}
									>
										<RadioPills
											label="Frames per second"
											value={exportSettings.fps}
											options={VIDEO_FPS_ITEMS}
											onChange={(fps) => updateExportSettings({ fps })}
										/>
									</OptionCard>

									{exportSubject === "character" && (
										<OptionCard title="Repeat the animation">
											<RadioPills
												label="Repeat the animation"
												value={exportSettings.loops}
												options={LOOP_OPTIONS}
												onChange={(loops) => updateExportSettings({ loops })}
											/>
										</OptionCard>
									)}

									{rangeOrTrimBlock}

									{standardBackgroundCard}
								</>
							)}

							{/* SOUND */}
							{activeTab === "wav" && (
								<>
									<OptionCard title="Sound track">
										<p className="m-0 text-[12.5px] text-[var(--text)]">{soundSummaryText}</p>
										{!hasAnySound && !audioMuted && (
											<p className="m-0 text-[11.5px] text-[var(--muted)]">
												Exports a lossless WAV file mixing the Jukebox song and any sounds placed in
												Director. Pick a song or add a sound to enable export.
											</p>
										)}
										<div className="flex flex-wrap items-center gap-2 pt-0.5">
											<button
												type="button"
												onClick={() => setMusicOpen(true)}
												className="enikk-btn enikk-btn-sm"
											>
												<Music2 className="w-3.5 h-3.5 text-[var(--accent)]" />
												{activeTrack ? "Change song" : "Pick a song"}
											</button>
											{audioMuted && (
												<button
													type="button"
													onClick={() => setAudioMuted(false)}
													className="enikk-btn enikk-btn-sm enikk-btn-cyan"
												>
													Unmute Jukebox
												</button>
											)}
										</div>
									</OptionCard>

									{rangeOrTrimBlock}
								</>
							)}
						</div>
					</div>
				</div>

				{/* Footer */}
				<footer className="shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-4 py-3 bg-[var(--surface)] border-t border-[var(--line)]">
					{disabledReason && (
						<div
							role="status"
							className="inline-flex items-start sm:items-center gap-1.5 text-[12px] leading-snug text-[var(--danger)] min-w-0 sm:flex-1"
						>
							<AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 sm:mt-0" aria-hidden="true" />
							<span>{disabledReason}</span>
						</div>
					)}
					<div className="flex items-center justify-end gap-2 shrink-0 sm:ml-auto">
						<button type="button" onClick={handleClose} className="enikk-btn">
							Cancel
						</button>
						<button
							type="button"
							disabled={!canExport}
							onClick={() => void runStudioExport(plan.format)}
							className="enikk-btn enikk-btn-accent"
						>
							<Download className="w-4 h-4" />
							{exportActionLabel(plan.format)}
						</button>
					</div>
				</footer>
			</div>
		</dialog>
	);
}
