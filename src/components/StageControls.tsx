import {
	Box,
	Camera,
	ChevronDown,
	Database,
	Download,
	Grid3X3,
	Image as ImageIcon,
	Loader2,
	Palette,
	Plus,
	RefreshCw,
	RotateCcw,
	Sliders,
	Sparkles,
	Sun,
	Trash2,
	Video,
	X,
	Zap,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { downloadActiveStage3D } from "../services/assetDownload";
import {
	CACHE_LIMIT_BYTES,
	clearPackCache,
	getCacheStats,
	type CacheStats,
} from "../services/modelCache";
import { useStudioStore } from "../store/useStudioStore";
import { StageElementsPanel } from "./StageElementsPanel";
import type {
	CameraMotionMode,
	CameraPreset,
	CameraShakeMode,
	CameraTrackMode,
	ShadingMode,
	StageBackground,
	StageParticleMode,
} from "../types/studio";

const SHADING_OPTIONS: { id: ShadingMode; label: string }[] = [
	{ id: "unlit", label: "Unlit" },
	{ id: "softLit", label: "Soft Lit" },
	{ id: "animeCel", label: "Anime Cel" },
	{ id: "wireframe", label: "Wireframe" },
];

const BACKGROUND_OPTIONS: { id: StageBackground; label: string }[] = [
	{ id: "studio", label: "Studio" },
	{ id: "transparent", label: "Transparent" },
	{ id: "solid", label: "Solid" },
	{ id: "chroma", label: "Chroma" },
	{ id: "stage3d", label: "3D Stage" },
	{ id: "gallery", label: "2D Gallery" },
];

const PARTICLE_OPTIONS: { id: StageParticleMode; label: string }[] = [
	{ id: "off", label: "Off" },
	{ id: "sparkles", label: "Sparkles" },
	{ id: "snow", label: "Snow" },
	{ id: "confetti", label: "Confetti" },
	{ id: "hearts", label: "Hearts" },
];

const CAMERA_MOTION_OPTIONS: { id: CameraMotionMode; label: string }[] = [
	{ id: "off", label: "Off" },
	{ id: "orbit", label: "Orbit" },
	{ id: "sway", label: "Sway" },
	{ id: "crane", label: "Crane" },
	{ id: "spiral", label: "Spiral" },
	{ id: "breathe", label: "Breathe" },
	{ id: "path", label: "Path" },
];

const CAMERA_TRACK_OPTIONS: { id: CameraTrackMode; label: string }[] = [
	{ id: "off", label: "Off" },
	{ id: "aim", label: "Aim" },
	{ id: "ride", label: "Ride" },
];

const CAMERA_SHAKE_OPTIONS: { id: CameraShakeMode; label: string }[] = [
	{ id: "off", label: "Off" },
	{ id: "handheld", label: "Handheld" },
	{ id: "beatKick", label: "Beat Kick" },
	{ id: "quake", label: "Quake" },
];

const CAMERA_PRESETS: { id: CameraPreset; label: string }[] = [
	{ id: "front", label: "Front" },
	{ id: "threeQuarter", label: "3/4" },
	{ id: "side", label: "Side" },
	{ id: "back", label: "Back" },
	{ id: "face", label: "Face" },
	{ id: "squad", label: "Squad" },
	{ id: "reset", label: "Reset" },
	{ id: "fitCrop", label: "Fit Crop" },
];

const SOLID_SWATCHES = ["#101112", "#0f172a", "#ffffff", "#1d78d6", "#00b140"];

export function StageControls() {
	const stage = useStudioStore((s) => s.stage);
	const userStages = useStudioStore((s) => s.userStages);
	const cameraPreset = useStudioStore((s) => s.camera.preset);
	const flyMode = useStudioStore((s) => s.ui.flyMode);
	const setFlyMode = useStudioStore((s) => s.setFlyMode);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);
	const readySlotsSig = useStudioStore((s) =>
		Object.values(s.runtime)
			.map((r) => r.status)
			.join(","),
	);

	const updateStage = useStudioStore((s) => s.updateStage);
	const updateStage3D = useStudioStore((s) => s.updateStage3D);
	const selectStage3D = useStudioStore((s) => s.selectStage3D);
	const updateStageFx = useStudioStore((s) => s.updateStageFx);
	const updateCameraRig = useStudioStore((s) => s.updateCameraRig);
	const addCameraKeyframe = useStudioStore((s) => s.addCameraKeyframe);
	const removeCameraKeyframe = useStudioStore((s) => s.removeCameraKeyframe);
	const clearCameraKeyframes = useStudioStore((s) => s.clearCameraKeyframes);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);

	const [cacheStats, setCacheStats] = useState<CacheStats>({
		count: 0,
		bytes: 0,
		limitBytes: CACHE_LIMIT_BYTES,
	});
	const [cacheBusy, setCacheBusy] = useState(false);
	const [downloadingStage, setDownloadingStage] = useState(false);

	const is3DStageActive = stage.background === "stage3d" && Boolean(stage.stage3d.activeId);
	const activeUserStageEntry = userStages.find((u) => u.id === stage.stage3d.activeId);
	const activeSpawns = activeUserStageEntry?.meta?.spawns ?? [];

	const handleDownloadActiveStage = async () => {
		if (downloadingStage) return;
		setDownloadingStage(true);
		try {
			const res = await downloadActiveStage3D();
			useStudioStore.getState().notify("ok", `Downloaded ${res.fileName}`);
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Stage download failed.");
		} finally {
			setDownloadingStage(false);
		}
	};

	const refreshCacheStats = useCallback(async () => {
		setCacheBusy(true);
		try {
			const stats = await getCacheStats();
			setCacheStats(stats);
		} finally {
			setCacheBusy(false);
		}
	}, []);

	useEffect(() => {
		void refreshCacheStats();
	}, [refreshCacheStats, readySlotsSig]);

	const handleClearCache = async () => {
		setCacheBusy(true);
		try {
			await clearPackCache();
			const stats = await getCacheStats();
			setCacheStats(stats);
		} finally {
			setCacheBusy(false);
		}
	};

	const showLightControls = stage.shading === "animeCel" || stage.shading === "softLit";
	const usedMb = cacheStats.bytes / (1024 * 1024);
	const limitMb = cacheStats.limitBytes / (1024 * 1024);
	const cachePct = Math.min(100, (cacheStats.bytes / Math.max(1, cacheStats.limitBytes)) * 100);

	return (
		<div className="flex flex-col gap-3">
			{/* 3D Stage Tuning (when a 3D Stage is active) */}
			{is3DStageActive && (
				<section className="enikk-card p-2.5 flex flex-col gap-2">
					<div className="flex items-center justify-between gap-2">
						<span className="diamond-heading">
							<Sliders className="w-3.5 h-3.5 text-[var(--accent)]" />
							3D Stage Tuning
						</span>
						<div className="flex items-center gap-2">
							<button
								type="button"
								disabled={downloadingStage}
								onClick={() => void handleDownloadActiveStage()}
								title="Download active 3D stage (.glb)"
								className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--cyan)] hover:underline disabled:opacity-50"
							>
								{downloadingStage ? (
									<Loader2 size={10} className="animate-spin" />
								) : (
									<Download size={10} />
								)}
								Download
							</button>
							<button
								type="button"
								onClick={() =>
									updateStage3D({
										scale: 1,
										floorOffset: 0,
										rotationY: 0,
										exposure: 1,
										fogDensity: 35,
									})
								}
								className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
							>
								<RotateCcw size={10} />
								Reset
							</button>
						</div>
					</div>

					{stage.stage3d.status === "loading" && (
						<div className="flex items-center gap-1.5 text-[11px] text-[var(--cyan)]">
							<Loader2 size={12} className="animate-spin" />
							<span>Loading 3D stage geometry...</span>
						</div>
					)}

					{stage.stage3d.status === "error" && stage.stage3d.error && (
						<div className="rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] p-1.5 text-[10.5px] text-[var(--danger)]">
							{stage.stage3d.error}
						</div>
					)}

					{activeSpawns.length > 1 && (
						<div className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Stage Spawn Point
							</span>
							<select
								value={stage.stage3d.activeSpawnId ?? activeSpawns[0].id}
								onChange={(e) => updateStage3D({ activeSpawnId: e.target.value })}
								className="enikk-select !min-h-[28px] !py-0.5 text-[11.5px]"
							>
								{activeSpawns.map((sp) => (
									<option key={sp.id} value={sp.id}>
										{sp.name}
									</option>
								))}
							</select>
						</div>
					)}

					<div className="flex flex-col gap-1">
						<div className="flex justify-between text-[10.5px]">
							<span className="text-[var(--muted)]">Scale</span>
							<span className="enikk-mono">{stage.stage3d.scale.toFixed(2)}×</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={0.25}
							max={3.5}
							step={0.05}
							value={stage.stage3d.scale}
							onChange={(e) =>
								updateStage3D({ scale: Number.parseFloat(e.target.value) })
							}
						/>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex justify-between text-[10.5px]">
							<span className="text-[var(--muted)]">Floor Offset Y</span>
							<span className="enikk-mono">
								{stage.stage3d.floorOffset.toFixed(2)} m
							</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={-2}
							max={2}
							step={0.02}
							value={stage.stage3d.floorOffset}
							onChange={(e) =>
								updateStage3D({ floorOffset: Number.parseFloat(e.target.value) })
							}
						/>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex justify-between text-[10.5px]">
							<span className="text-[var(--muted)]">Rotate Y</span>
							<span className="enikk-mono">{Math.round(stage.stage3d.rotationY)}°</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={-180}
							max={180}
							step={1}
							value={stage.stage3d.rotationY}
							onChange={(e) =>
								updateStage3D({ rotationY: Number.parseInt(e.target.value, 10) })
							}
						/>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex justify-between text-[10.5px]">
							<span className="text-[var(--muted)]">Stage Exposure</span>
							<span className="enikk-mono">{stage.stage3d.exposure.toFixed(2)}×</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={0.35}
							max={2.0}
							step={0.05}
							value={stage.stage3d.exposure}
							onChange={(e) =>
								updateStage3D({ exposure: Number.parseFloat(e.target.value) })
							}
						/>
					</div>

					<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
						<button
							type="button"
							aria-pressed={stage.stage3d.fogEnabled}
							onClick={() =>
								updateStage3D({ fogEnabled: !stage.stage3d.fogEnabled })
							}
							className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10px] ${
								stage.stage3d.fogEnabled ? "enikk-btn-cyan" : ""
							}`}
						>
							Fog: {stage.stage3d.fogEnabled ? "ON" : "OFF"}
						</button>
						<input
							type="color"
							disabled={!stage.stage3d.fogEnabled}
							value={stage.stage3d.fogColor}
							onChange={(e) => updateStage3D({ fogColor: e.target.value })}
							className="h-6 w-7 cursor-pointer rounded border border-[var(--card-border)] bg-transparent p-0.5 disabled:opacity-40"
						/>
						<input
							type="range"
							className="enikk-range flex-1"
							min={0}
							max={100}
							step={1}
							disabled={!stage.stage3d.fogEnabled}
							value={stage.stage3d.fogDensity}
							onChange={(e) =>
								updateStage3D({ fogDensity: Number.parseInt(e.target.value, 10) })
							}
						/>
					</div>
				</section>
			)}

			{/* Editable 3D Stage Actors & Props (when a 3D Stage is active) */}
			<StageElementsPanel />

			{/* Shading Pipeline */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Sun className="w-3.5 h-3.5 text-[var(--accent)]" />
						Shading Pipeline
					</span>
					<span className="enikk-mono text-[10.5px] uppercase text-[var(--muted)]">
						{stage.shading}
					</span>
				</div>

				<div className="grid grid-cols-2 gap-1.5">
					{SHADING_OPTIONS.map((opt) => (
						<button
							key={opt.id}
							type="button"
							aria-pressed={stage.shading === opt.id}
							onClick={() => updateStage({ shading: opt.id })}
							className={`enikk-btn enikk-btn-sm ${
								stage.shading === opt.id ? "enikk-btn-cyan" : ""
							}`}
						>
							{opt.label}
						</button>
					))}
				</div>

				{showLightControls && (
					<div className="enikk-subcard p-2.5 flex flex-col gap-2">
						<div className="flex items-center justify-between">
							<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
								{stage.shading === "animeCel" ? "Light & Cel Controls" : "Light Direction"}
							</span>
							<button
								type="button"
								onClick={() =>
									updateStage({
										animeAngle: 55,
										animeShade: 64,
										animeShine: 48,
										animeRim: 55,
										animeExposure: 106,
									})
								}
								className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
							>
								<RotateCcw className="w-3 h-3" />
								Reset
							</button>
						</div>

						{/* Light Angle */}
						<div className="flex flex-col gap-1">
							<div className="flex justify-between text-[11px]">
								<span className="text-[var(--muted)]">Light Angle</span>
								<span className="enikk-mono">{stage.animeAngle}°</span>
							</div>
							<input
								type="range"
								className="enikk-range"
								min={-180}
								max={180}
								step={1}
								value={stage.animeAngle}
								onChange={(e) =>
									updateStage({ animeAngle: Number.parseInt(e.target.value, 10) })
								}
							/>
						</div>

						{stage.shading === "animeCel" && (
							<>
								<div className="flex flex-col gap-1">
									<div className="flex justify-between text-[11px]">
										<span className="text-[var(--muted)]">Shade</span>
										<span className="enikk-mono">{stage.animeShade}%</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={0}
										max={100}
										step={1}
										value={stage.animeShade}
										onChange={(e) =>
											updateStage({ animeShade: Number.parseInt(e.target.value, 10) })
										}
									/>
								</div>

								<div className="flex flex-col gap-1">
									<div className="flex justify-between text-[11px]">
										<span className="text-[var(--muted)]">Shine</span>
										<span className="enikk-mono">{stage.animeShine}%</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={0}
										max={100}
										step={1}
										value={stage.animeShine}
										onChange={(e) =>
											updateStage({ animeShine: Number.parseInt(e.target.value, 10) })
										}
									/>
								</div>

								<div className="flex flex-col gap-1">
									<div className="flex justify-between text-[11px]">
										<span className="text-[var(--muted)]">Rim</span>
										<span className="enikk-mono">{stage.animeRim}%</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={0}
										max={100}
										step={1}
										value={stage.animeRim}
										onChange={(e) =>
											updateStage({ animeRim: Number.parseInt(e.target.value, 10) })
										}
									/>
								</div>

								<div className="flex flex-col gap-1">
									<div className="flex justify-between text-[11px]">
										<span className="text-[var(--muted)]">Exposure</span>
										<span className="enikk-mono">{stage.animeExposure}%</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={50}
										max={160}
										step={1}
										value={stage.animeExposure}
										onChange={(e) =>
											updateStage({
												animeExposure: Number.parseInt(e.target.value, 10),
											})
										}
									/>
								</div>
							</>
						)}
					</div>
				)}
			</section>

			{/* Smooth Outline */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Sparkles className="w-3.5 h-3.5 text-[var(--cyan)]" />
						Smooth Outline
					</span>
					<button
						type="button"
						aria-pressed={stage.outline}
						onClick={() => updateStage({ outline: !stage.outline })}
						className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2.5 ${
							stage.outline ? "enikk-btn-accent" : ""
						}`}
					>
						{stage.outline ? "ON" : "OFF"}
					</button>
				</div>

				<div className="flex flex-col gap-1">
					<div className="flex justify-between text-[11px]">
						<span className="text-[var(--muted)]">Width</span>
						<span className="enikk-mono">{stage.outlineWidth}%</span>
					</div>
					<input
						type="range"
						className="enikk-range"
						min={0}
						max={200}
						step={1}
						disabled={!stage.outline}
						value={stage.outlineWidth}
						onChange={(e) =>
							updateStage({ outlineWidth: Number.parseInt(e.target.value, 10) })
						}
					/>
				</div>

				<div className="flex items-center justify-between gap-2">
					<span className="text-[11px] text-[var(--muted)] font-bold uppercase tracking-wider">
						Color
					</span>
					<label className="inline-flex items-center gap-2 cursor-pointer">
						<span className="enikk-mono text-[11.5px] text-[var(--text)]">
							{stage.outlineColor.toUpperCase()}
						</span>
						<input
							type="color"
							disabled={!stage.outline}
							value={stage.outlineColor}
							onChange={(e) => updateStage({ outlineColor: e.target.value })}
							className="w-7 h-7 rounded border border-[var(--card-border)] bg-transparent cursor-pointer p-0.5 disabled:opacity-40"
						/>
					</label>
				</div>
			</section>

			{/* Background & Environment */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<span className="diamond-heading">
					<Palette className="w-3.5 h-3.5 text-[var(--accent)]" />
					Background &amp; Environment
				</span>

				<div className="grid grid-cols-2 gap-1.5">
					{BACKGROUND_OPTIONS.map((opt) => {
						const active = stage.background === opt.id;
						const isGallery = opt.id === "gallery";
						const isStage3D = opt.id === "stage3d";
						return (
							<button
								key={opt.id}
								type="button"
								aria-pressed={active}
								onClick={() => {
									if (isStage3D) {
										selectStage3D(stage.stage3d.activeId ?? "ark-concert");
										setLeftMode("gallery");
									} else {
										updateStage({ background: opt.id });
										if (isGallery) {
											setLeftMode("gallery");
										}
									}
								}}
								className={`enikk-btn enikk-btn-sm ${
									active ? (isStage3D ? "enikk-btn-accent" : "enikk-btn-cyan") : ""
								}`}
							>
								{isStage3D && <Box className="w-3.5 h-3.5" />}
								{isGallery && <ImageIcon className="w-3.5 h-3.5" />}
								{opt.label}
							</button>
						);
					})}
				</div>

				{stage.background === "solid" && (
					<div className="enikk-subcard p-2 flex flex-col gap-2">
						<div className="flex items-center justify-between gap-2">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Solid Color
							</span>
							<label className="inline-flex items-center gap-2 cursor-pointer">
								<span className="enikk-mono text-[11.5px]">
									{stage.solidColor.toUpperCase()}
								</span>
								<input
									type="color"
									value={stage.solidColor}
									onChange={(e) => updateStage({ solidColor: e.target.value })}
									className="w-7 h-7 rounded border border-[var(--card-border)] bg-transparent cursor-pointer p-0.5"
								/>
							</label>
						</div>
						<div className="flex items-center gap-1.5">
							{SOLID_SWATCHES.map((hex) => (
								<button
									key={hex}
									type="button"
									onClick={() => updateStage({ solidColor: hex })}
									title={hex}
									className="w-6 h-6 rounded border border-[var(--card-border)] hover:scale-110 transition-transform"
									style={{ backgroundColor: hex }}
								/>
							))}
						</div>
					</div>
				)}

				{stage.background === "gallery" && (
					<div className="enikk-subcard p-2 flex items-center justify-between gap-2">
						<div className="min-w-0">
							<div className="text-[10px] font-bold uppercase tracking-wider text-[var(--cyan)]">
								Active Backdrop
							</div>
							<div className="text-[12px] font-bold truncate">
								{stage.galleryLabel ?? (stage.galleryUrl ? "Custom Gallery Image" : "None selected")}
							</div>
						</div>
						<div className="flex items-center gap-1 shrink-0">
							<button
								type="button"
								onClick={() => setLeftMode("gallery")}
								className="enikk-btn enikk-btn-sm !text-[11px]"
							>
								Browse
							</button>
							{stage.galleryUrl && (
								<button
									type="button"
									title="Clear backdrop"
									onClick={() =>
										updateStage({
											galleryUrl: null,
											galleryLabel: null,
											background: "studio",
										})
									}
									className="enikk-btn enikk-btn-sm enikk-btn-danger !px-1.5"
								>
									<X className="w-3.5 h-3.5" />
								</button>
							)}
						</div>
					</div>
				)}

				<div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[var(--line)]">
					<button
						type="button"
						aria-pressed={stage.floorGrid}
						onClick={() => updateStage({ floorGrid: !stage.floorGrid })}
						className={`enikk-btn enikk-btn-sm ${stage.floorGrid ? "enikk-btn-cyan" : ""}`}
					>
						<Grid3X3 className="w-3.5 h-3.5" />
						Floor Grid
					</button>
					<button
						type="button"
						aria-pressed={stage.shadow}
						onClick={() => updateStage({ shadow: !stage.shadow })}
						className={`enikk-btn enikk-btn-sm ${stage.shadow ? "enikk-btn-cyan" : ""}`}
					>
						Ground Shadow
					</button>
				</div>
			</section>

			{/* Camera Presets, Lens FOV & Free-Fly */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Camera className="w-3.5 h-3.5 text-[var(--cyan)]" />
						Camera &amp; Lens
					</span>
					<button
						type="button"
						aria-pressed={flyMode}
						onClick={() => setFlyMode(!flyMode)}
						title="WASD/Arrows move · E/Space up · Q/C down · Shift fast (V)"
						className={`enikk-btn enikk-btn-sm !min-h-[22px] !px-2 !text-[10.5px] ${
							flyMode ? "enikk-btn-cyan" : ""
						}`}
					>
						Fly Cam {flyMode ? "ON" : "OFF"}
					</button>
				</div>
				<div className="grid grid-cols-4 gap-1.5">
					{CAMERA_PRESETS.map((preset) => {
						const active = cameraPreset === preset.id;
						return (
							<button
								key={preset.id}
								type="button"
								onClick={() => {
									if (preset.id === "fitCrop" && sceneBridge) {
										sceneBridge.fitCrop();
									} else {
										triggerCameraPreset(preset.id);
									}
								}}
								className={`enikk-btn enikk-btn-sm !px-1 !text-[11px] ${
									active ? "enikk-btn-accent" : ""
								}`}
							>
								{preset.label}
							</button>
						);
					})}
				</div>
				<div className="flex flex-col gap-1 pt-1 border-t border-[var(--line)]">
					<div className="flex items-center justify-between text-[11px]">
						<span className="text-[var(--muted)]">Lens FOV</span>
						<div className="flex items-center gap-1.5">
							<span className="enikk-mono">{Math.round(stage.cameraRig.fov ?? 38)}°</span>
							{(stage.cameraRig.fov ?? 38) !== 38 && (
								<button
									type="button"
									onClick={() => updateCameraRig({ fov: 38 })}
									className="text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
								>
									Reset
								</button>
							)}
						</div>
					</div>
					<input
						type="range"
						className="enikk-range"
						min={12}
						max={100}
						step={1}
						value={Math.round(stage.cameraRig.fov ?? 38)}
						onDoubleClick={() => updateCameraRig({ fov: 38 })}
						onChange={(e) =>
							updateCameraRig({ fov: Number.parseInt(e.target.value, 10) })
						}
					/>
				</div>
			</section>

			{/* 3D Stage FX & Concert Lighting */}
			<details className="enikk-details">
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Zap className="w-3.5 h-3.5 text-[var(--accent)]" />
						3D Stage FX
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">
					<div className="flex items-center gap-1.5">
						<button
							type="button"
							onClick={() =>
								updateStageFx({
									spotlights: true,
									lasers: true,
									equalizer: true,
									beatRings: true,
									ledFloor: true,
									particles: "sparkles",
									beatReactive: true,
								})
							}
							className="enikk-btn enikk-btn-sm enikk-btn-accent flex-1 !text-[10.5px]"
						>
							Concert Preset
						</button>
						<button
							type="button"
							onClick={() =>
								updateStageFx({
									spotlights: false,
									lasers: false,
									equalizer: false,
									beatRings: false,
									ledFloor: false,
									discoBall: false,
									particles: "off",
								})
							}
							className="enikk-btn enikk-btn-sm !text-[10.5px]"
						>
							Clear FX
						</button>
					</div>

					<div className="grid grid-cols-2 gap-1.5">
						{(
							[
								["spotlights", "Spotlights"],
								["lasers", "Lasers"],
								["equalizer", "EQ Wall"],
								["beatRings", "Beat Rings"],
								["ledFloor", "LED Floor"],
								["discoBall", "Disco Ball"],
							] as const
						).map(([key, label]) => (
							<button
								key={key}
								type="button"
								aria-pressed={stage.fx[key]}
								onClick={() => updateStageFx({ [key]: !stage.fx[key] })}
								className={`enikk-btn enikk-btn-sm !min-h-[26px] !text-[11px] ${
									stage.fx[key] ? "enikk-btn-cyan" : ""
								}`}
							>
								{label}
							</button>
						))}
					</div>

					<div className="flex flex-col gap-1">
						<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							3D Particles
						</span>
						<div className="grid grid-cols-3 gap-1">
							{PARTICLE_OPTIONS.map((opt) => (
								<button
									key={opt.id}
									type="button"
									onClick={() => updateStageFx({ particles: opt.id })}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
										stage.fx.particles === opt.id ? "enikk-btn-accent" : ""
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex justify-between text-[11px]">
							<span className="text-[var(--muted)]">FX Intensity</span>
							<span className="enikk-mono">{stage.fx.intensity}%</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={10}
							max={100}
							step={1}
							value={stage.fx.intensity}
							onChange={(e) =>
								updateStageFx({ intensity: Number.parseInt(e.target.value, 10) })
							}
						/>
					</div>

					<button
						type="button"
						aria-pressed={stage.fx.beatReactive}
						onClick={() => updateStageFx({ beatReactive: !stage.fx.beatReactive })}
						className={`enikk-btn enikk-btn-sm w-full justify-between ${
							stage.fx.beatReactive ? "enikk-btn-cyan" : ""
						}`}
					>
						<span>Beat-Reactive Pulse</span>
						<span className="enikk-mono text-[10px]">
							{stage.fx.beatReactive ? "ON" : "OFF"}
						</span>
					</button>
				</div>
			</details>

			{/* Camera Motion, Tracking & Path */}
			<details className="enikk-details">
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Video className="w-3.5 h-3.5 text-[var(--cyan)]" />
						Camera Motion &amp; Path
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">
					<div className="flex flex-col gap-1">
						<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Camera Motion
						</span>
						<div className="grid grid-cols-4 gap-1">
							{CAMERA_MOTION_OPTIONS.map((opt) => (
								<button
									key={opt.id}
									type="button"
									disabled={
										opt.id === "path" &&
										stage.cameraRig.pathKeyframes.length < 2
									}
									onClick={() => updateCameraRig({ motion: opt.id })}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
										stage.cameraRig.motion === opt.id ? "enikk-btn-accent" : ""
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>
					</div>

					{stage.cameraRig.motion !== "off" && stage.cameraRig.motion !== "path" && (
						<div className="flex flex-col gap-1">
							<div className="flex justify-between text-[11px]">
								<span className="text-[var(--muted)]">Motion Speed</span>
								<span className="enikk-mono">
									{stage.cameraRig.motionSpeed.toFixed(2)}×
								</span>
							</div>
							<input
								type="range"
								className="enikk-range"
								min={0.1}
								max={2.5}
								step={0.05}
								value={stage.cameraRig.motionSpeed}
								onChange={(e) =>
									updateCameraRig({
										motionSpeed: Number.parseFloat(e.target.value),
									})
								}
							/>
						</div>
					)}

					{/* Target Tracking */}
					<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
						<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Follow Active Character
						</span>
						<div className="grid grid-cols-3 gap-1">
							{CAMERA_TRACK_OPTIONS.map((opt) => (
								<button
									key={opt.id}
									type="button"
									onClick={() => updateCameraRig({ trackMode: opt.id })}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10.5px] ${
										stage.cameraRig.trackMode === opt.id ? "enikk-btn-cyan" : ""
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>

						{stage.cameraRig.trackMode !== "off" && (
							<div className="flex items-center gap-1">
								{(["body", "head", "hips"] as const).map((bone) => (
									<button
										key={bone}
										type="button"
										onClick={() => updateCameraRig({ trackBone: bone })}
										className={`enikk-btn enikk-btn-sm flex-1 !min-h-[22px] !px-1 !text-[10px] capitalize ${
											stage.cameraRig.trackBone === bone ? "enikk-btn-cyan" : ""
										}`}
									>
										{bone}
									</button>
								))}
								<button
									type="button"
									aria-pressed={stage.cameraRig.keepSize}
									onClick={() =>
										updateCameraRig({ keepSize: !stage.cameraRig.keepSize })
									}
									className={`enikk-btn enikk-btn-sm !min-h-[22px] !px-1.5 !text-[10px] ${
										stage.cameraRig.keepSize ? "enikk-btn-accent" : ""
									}`}
								>
									Keep Size
								</button>
							</div>
						)}
					</div>

					{/* Camera Shake */}
					<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
						<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Camera Shake
						</span>
						<div className="grid grid-cols-2 gap-1">
							{CAMERA_SHAKE_OPTIONS.map((opt) => (
								<button
									key={opt.id}
									type="button"
									onClick={() => updateCameraRig({ shake: opt.id })}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10.5px] ${
										stage.cameraRig.shake === opt.id ? "enikk-btn-cyan" : ""
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>

						{stage.cameraRig.shake !== "off" && (
							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[11px]">
									<span className="text-[var(--muted)]">Shake Intensity</span>
									<span className="enikk-mono">
										{stage.cameraRig.shakeIntensity}%
									</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={5}
									max={100}
									step={1}
									value={stage.cameraRig.shakeIntensity}
									onChange={(e) =>
										updateCameraRig({
											shakeIntensity: Number.parseInt(e.target.value, 10),
										})
									}
								/>
							</div>
						)}
					</div>

					{/* Camera Path Angles (Spherical Cubic) */}
					<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
						<div className="flex items-center justify-between gap-1">
							<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Camera Path ({stage.cameraRig.pathKeyframes.length})
							</span>
							<div className="flex items-center gap-1">
								{stage.cameraRig.pathKeyframes.length > 0 && (
									<button
										type="button"
										onClick={() => clearCameraKeyframes()}
										className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[22px] !px-1.5 !text-[10px]"
									>
										Clear
									</button>
								)}
								<button
									type="button"
									onClick={() => {
										const snap = sceneBridge?.getCameraSnapshot?.();
										if (!snap) return;
										const existing = stage.cameraRig.pathKeyframes;
										const nextIdx = existing.length + 1;
										const tl = useStudioStore.getState().timeline;
										const t =
											existing.length === 0
												? 0
												: Math.min(
														1,
														Math.max(
															0.05,
															tl.duration > 0.05
																? tl.time / tl.duration
																: 1,
														),
													);
										addCameraKeyframe({
											label: `Angle ${nextIdx}`,
											t: existing.some((k) => Math.abs(k.t - t) < 0.03)
												? Math.min(1, existing.length / (existing.length + 1))
												: t,
											position: snap.position,
											target: snap.target,
											fov: snap.fov,
										});
										if (existing.length + 1 >= 2) {
											updateCameraRig({ motion: "path" });
										}
									}}
									className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[22px] !px-2 !text-[10px]"
								>
									<Plus className="w-3 h-3" />
									Angle
								</button>
							</div>
						</div>

						{stage.cameraRig.pathKeyframes.length > 0 && (
							<div className="flex flex-col gap-1">
								{stage.cameraRig.pathKeyframes.map((kf) => (
									<div
										key={kf.id}
										className="flex items-center justify-between gap-1.5 rounded border border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-1 text-[10.5px]"
									>
										<span className="font-bold text-[var(--text)]">
											{kf.label}
										</span>
										<span className="enikk-mono text-[10px] text-[var(--cyan)]">
											{Math.round(kf.t * 100)}%
										</span>
										<button
											type="button"
											onClick={() => removeCameraKeyframe(kf.id)}
											className="text-[var(--muted)] hover:text-[var(--danger)]"
											title="Delete angle"
										>
											<X size={12} />
										</button>
									</div>
								))}
							</div>
						)}
					</div>
				</div>
			</details>

			{/* Browser Cache (IndexedDB) */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Database className="w-3.5 h-3.5 text-[var(--accent)]" />
						Browser Cache (IDB)
					</span>
					<span className="enikk-mono text-[10.5px] text-[var(--muted)]">
						{cacheStats.count} {cacheStats.count === 1 ? "pack" : "packs"}
					</span>
				</div>

				<div className="flex flex-col gap-1">
					<div className="flex items-center justify-between text-[11px]">
						<span className="text-[var(--muted)]">Cached .sdp packs</span>
						<span className="enikk-mono text-[var(--text)]">
							{usedMb.toFixed(1)} / {Math.round(limitMb)} MiB
						</span>
					</div>
					<div className="h-2 rounded-full bg-[var(--panel-subtle)] border border-[var(--line)] overflow-hidden">
						<div
							className="h-full bg-[var(--cyan)] transition-all duration-300"
							style={{ width: `${cachePct}%` }}
						/>
					</div>
				</div>

				<div className="grid grid-cols-2 gap-1.5">
					<button
						type="button"
						disabled={cacheBusy}
						onClick={() => void refreshCacheStats()}
						className="enikk-btn enikk-btn-sm"
					>
						<RefreshCw className={`w-3.5 h-3.5 ${cacheBusy ? "animate-spin" : ""}`} />
						Refresh
					</button>
					<button
						type="button"
						disabled={cacheBusy || cacheStats.count === 0}
						onClick={() => void handleClearCache()}
						className="enikk-btn enikk-btn-sm enikk-btn-danger"
					>
						<Trash2 className="w-3.5 h-3.5" />
						Clear Cache
					</button>
				</div>
			</section>
		</div>
	);
}
