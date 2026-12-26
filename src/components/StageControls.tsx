import {
	Camera,
	Database,
	Grid3X3,
	Image as ImageIcon,
	Palette,
	RefreshCw,
	RotateCcw,
	Sparkles,
	Sun,
	Trash2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
	CACHE_LIMIT_BYTES,
	clearPackCache,
	getCacheStats,
	type CacheStats,
} from "../services/modelCache";
import { useStudioStore } from "../store/useStudioStore";
import type { CameraPreset, ShadingMode, StageBackground } from "../types/studio";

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
	{ id: "gallery", label: "NKAS Gallery" },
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
	const cameraPreset = useStudioStore((s) => s.camera.preset);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);
	const readySlotsSig = useStudioStore((s) =>
		Object.values(s.runtime)
			.map((r) => r.status)
			.join(","),
	);

	const updateStage = useStudioStore((s) => s.updateStage);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);

	const [cacheStats, setCacheStats] = useState<CacheStats>({
		count: 0,
		bytes: 0,
		limitBytes: CACHE_LIMIT_BYTES,
	});
	const [cacheBusy, setCacheBusy] = useState(false);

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
						return (
							<button
								key={opt.id}
								type="button"
								aria-pressed={active}
								onClick={() => {
									updateStage({ background: opt.id });
									if (isGallery) {
										setLeftMode("gallery");
									}
								}}
								className={`enikk-btn enikk-btn-sm ${isGallery ? "col-span-2" : ""} ${
									active ? "enikk-btn-cyan" : ""
								}`}
							>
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

			{/* Camera Presets */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<span className="diamond-heading">
					<Camera className="w-3.5 h-3.5 text-[var(--cyan)]" />
					Camera Presets
				</span>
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
			</section>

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
