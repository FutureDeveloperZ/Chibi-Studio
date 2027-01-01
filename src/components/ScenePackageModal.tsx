import {
	AlertTriangle,
	Box,
	Camera,
	CheckCircle2,
	Clapperboard,
	Disc3,
	Download,
	FileArchive,
	Film,
	FolderOpen,
	Image as ImageIcon,
	Layers,
	Loader2,
	Music2,
	Package,
	RefreshCw,
	Save,
	SlidersHorizontal,
	Sparkles,
	Upload,
	Users,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	CSTUDIO_EXTENSION,
	type CstudioAssetInventory,
	type CstudioExportResult,
	type CstudioInspection,
	captureViewportThumbnail,
	collectSceneInventory,
	downloadCstudioBlob,
	exportCstudioArchive,
	importCstudioArchive,
	inspectCstudioArchive,
	isCstudioFileName,
} from "../services/cstudioArchive";
import { useAudioStore } from "../store/useAudioStore";
import { useAutosaveStore } from "../store/useAutosaveStore";
import { useScenePackageStore } from "../store/useScenePackageStore";
import { useStudioStore } from "../store/useStudioStore";
import type { SceneExportJson } from "../types/studio";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "./dialogBackdrop";

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
	if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function slugifyFileName(name: string): string {
	const cleaned = name
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9\-_]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return `${cleaned || "enikk-scene"}${CSTUDIO_EXTENSION}`;
}

function formatDate(iso: string): string {
	const d = new Date(iso);
	if (Number.isNaN(d.getTime())) return iso;
	return d.toLocaleString(undefined, {
		year: "numeric",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});
}

function suggestSceneName(): string {
	const st = useStudioStore.getState();
	const activeSlot = st.slots.find((s) => s.id === st.activeId) ?? st.slots[0];
	const actorName = activeSlot
		? (st.variantMap[activeSlot.actor]?.baseName ??
			st.variantMap[activeSlot.actor]?.name ??
			st.localModels[activeSlot.actor]?.name ??
			null)
		: null;
	const stageName = st.stage.stage3d.activeName ?? null;
	const trackName = useAudioStore.getState().activeTrack?.name ?? null;

	if (st.slots.length > 1 && stageName) return `${st.slots.length} Chibis — ${stageName}`;
	if (actorName && stageName) return `${actorName} — ${stageName}`;
	if (actorName && trackName) return `${actorName} — ${trackName}`;
	if (actorName) return `${actorName} Scene`;
	return "Enikk Studio Scene";
}

interface ToggleRowProps {
	icon: typeof Music2;
	label: string;
	detail: string;
	bytes?: number;
	checked: boolean;
	disabled?: boolean;
	warning?: boolean;
	onChange: (checked: boolean) => void;
}

function BundleToggleRow({
	icon: Icon,
	label,
	detail,
	bytes,
	checked,
	disabled = false,
	warning = false,
	onChange,
}: ToggleRowProps) {
	return (
		<label
			className={`flex items-center gap-2.5 rounded-[5px] border px-2.5 py-2 transition-colors ${
				disabled
					? "border-[var(--line)] bg-[var(--panel-subtle)]/60 opacity-55 cursor-not-allowed"
					: checked
						? "border-[var(--cyan)]/55 bg-[var(--cyan-soft)]/55 cursor-pointer"
						: "border-[var(--line)] bg-[var(--panel-subtle)]/40 hover:border-[var(--card-border)] cursor-pointer"
			}`}
		>
			<input
				type="checkbox"
				checked={checked && !disabled}
				disabled={disabled}
				onChange={(e) => onChange(e.target.checked)}
				className="h-3.5 w-3.5 accent-[var(--accent)] shrink-0"
			/>
			<div
				className={`w-7 h-7 rounded-[4px] grid place-items-center shrink-0 border ${
					warning
						? "border-[var(--danger)]/45 bg-[var(--danger-soft)] text-[var(--danger)]"
						: checked && !disabled
							? "border-[var(--cyan)]/45 bg-[var(--panel)] text-[var(--cyan)]"
							: "border-[var(--line)] bg-[var(--panel)] text-[var(--muted)]"
				}`}
			>
				<Icon className="w-3.5 h-3.5" />
			</div>
			<div className="min-w-0 flex-1">
				<div className="text-[12px] font-bold text-[var(--text)] leading-tight truncate">
					{label}
				</div>
				<div
					className={`text-[11px] leading-tight truncate mt-0.5 ${
						warning ? "text-[var(--danger)]" : "text-[var(--muted)]"
					}`}
				>
					{detail}
				</div>
			</div>
			{typeof bytes === "number" && bytes > 0 && (
				<span className="enikk-mono text-[10.5px] font-semibold text-[var(--muted)] shrink-0">
					{formatBytes(bytes)}
				</span>
			)}
		</label>
	);
}

export function ScenePackageModal() {
	const open = useScenePackageStore((s) => s.open);
	const tab = useScenePackageStore((s) => s.tab);
	const pendingFile = useScenePackageStore((s) => s.pendingFile);
	const setTab = useScenePackageStore((s) => s.setTab);
	const clearPendingFile = useScenePackageStore((s) => s.clearPendingFile);
	const closeStore = useScenePackageStore((s) => s.close);

	const dialogRef = useRef<HTMLDialogElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	// ─── Save tab state ───────────────────────────────────────────────
	const [sceneName, setSceneName] = useState("");
	const [notes, setNotes] = useState("");
	const [inventory, setInventory] = useState<CstudioAssetInventory | null>(null);
	const [inventoryLoading, setInventoryLoading] = useState(false);

	const [thumbBlob, setThumbBlob] = useState<Blob | null>(null);
	const [thumbUrl, setThumbUrl] = useState<string | null>(null);
	const [includeThumb, setIncludeThumb] = useState(true);
	const [capturingThumb, setCapturingThumb] = useState(false);

	const [includeJukebox, setIncludeJukebox] = useState(true);
	const [includeMedia, setIncludeMedia] = useState(true);
	const [includeCustomStages, setIncludeCustomStages] = useState(true);
	const [includeCustomDances, setIncludeCustomDances] = useState(true);
	const [includeLocalModels, setIncludeLocalModels] = useState(true);
	const [includeExportSettings, setIncludeExportSettings] = useState(true);

	const [saving, setSaving] = useState(false);
	const [saveStage, setSaveStage] = useState("");
	const [saveProgress, setSaveProgress] = useState(0);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [lastExport, setLastExport] = useState<CstudioExportResult | null>(null);

	// ─── Open tab state ───────────────────────────────────────────────
	const [dragOver, setDragOver] = useState(false);
	const [selectedFile, setSelectedFile] = useState<File | null>(null);
	const [inspecting, setInspecting] = useState(false);
	const [inspection, setInspection] = useState<CstudioInspection | null>(null);
	const [inspectThumbUrl, setInspectThumbUrl] = useState<string | null>(null);
	const [openError, setOpenError] = useState<string | null>(null);

	const [restoreJukebox, setRestoreJukebox] = useState(true);
	const [autoPlayAudio, setAutoPlayAudio] = useState(false);
	const [restoreMedia, setRestoreMedia] = useState(true);
	const [restoreCustomAssets, setRestoreCustomAssets] = useState(true);
	const [restoreExportSettings, setRestoreExportSettings] = useState(false);

	const [importing, setImporting] = useState(false);
	const [importStage, setImportStage] = useState("");
	const [importProgress, setImportProgress] = useState(0);

	// Clean up object URLs on change/unmount
	useEffect(() => {
		if (!thumbBlob) {
			setThumbUrl(null);
			return;
		}
		const url = URL.createObjectURL(thumbBlob);
		setThumbUrl(url);
		return () => URL.revokeObjectURL(url);
	}, [thumbBlob]);

	useEffect(() => {
		const blob = inspection?.thumbnailBlob ?? null;
		if (!blob) {
			setInspectThumbUrl(null);
			return;
		}
		const url = URL.createObjectURL(blob);
		setInspectThumbUrl(url);
		return () => URL.revokeObjectURL(url);
	}, [inspection]);

	// Sync native <dialog>
	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open]);

	const refreshSaveContext = useCallback(async () => {
		setInventoryLoading(true);
		setCapturingThumb(true);
		setSaveError(null);
		setLastExport(null);
		try {
			const [inv, snap] = await Promise.all([
				collectSceneInventory(),
				captureViewportThumbnail(),
			]);
			setInventory(inv);
			setThumbBlob(snap);
		} catch (err) {
			setSaveError(err instanceof Error ? err.message : "Could not inspect current scene.");
		} finally {
			setInventoryLoading(false);
			setCapturingThumb(false);
		}
	}, []);

	// Refresh save context whenever modal opens
	useEffect(() => {
		if (!open) return;
		setSceneName(suggestSceneName());
		setNotes("");
		setSaveError(null);
		setLastExport(null);
		void refreshSaveContext();
	}, [open, refreshSaveContext]);

	const inspectChosenFile = useCallback(async (file: File) => {
		setOpenError(null);
		setInspection(null);
		setSelectedFile(file);

		// Seamless fallback for legacy .json scene files
		if (file.name.toLowerCase().endsWith(".json")) {
			try {
				const parsed: unknown = JSON.parse(await file.text());
				if (
					parsed &&
					typeof parsed === "object" &&
					"schema" in parsed &&
					(parsed as { schema: unknown }).schema === "enikk-chibi-scene/v1"
				) {
					const scene = parsed as SceneExportJson;
					useStudioStore.getState().importSceneJson(scene);
					useStudioStore
						.getState()
						.notify(
							"ok",
							`Loaded legacy JSON scene (${scene.slots?.length ?? 0} slot${
								(scene.slots?.length ?? 0) === 1 ? "" : "s"
							})`,
						);
					void closeDialogWithMotion(dialogRef.current);
					return;
				}
				setOpenError("This JSON file isn't an Enikk Chibi scene.");
			} catch {
				setOpenError(`Couldn't read "${file.name}" as JSON.`);
			}
			return;
		}

		setInspecting(true);
		try {
			const result = await inspectCstudioArchive(file);
			setInspection(result);
			setRestoreJukebox(Boolean(result.manifest.audio?.activeTrack));
			setRestoreMedia(result.manifest.assets.media.length > 0);
			setRestoreCustomAssets(
				result.manifest.assets.stages.length > 0 ||
					result.manifest.assets.dances.length > 0 ||
					result.manifest.assets.localModels.length > 0,
			);
			setRestoreExportSettings(Boolean(result.manifest.scene.exportSettings));
		} catch (err) {
			setOpenError(err instanceof Error ? err.message : `Could not inspect "${file.name}".`);
		} finally {
			setInspecting(false);
		}
	}, []);

	// Consume a file dropped directly onto the viewport
	useEffect(() => {
		if (!open || !pendingFile) return;
		const file = pendingFile;
		clearPendingFile();
		void inspectChosenFile(file);
	}, [open, pendingFile, clearPendingFile, inspectChosenFile]);

	const handleRetakeThumb = async () => {
		setCapturingThumb(true);
		try {
			const snap = await captureViewportThumbnail();
			setThumbBlob(snap);
		} finally {
			setCapturingThumb(false);
		}
	};

	const estimatedBytes = useMemo(() => {
		if (!inventory) return 0;
		let total = 4 * 1024; // scene manifest overhead
		if (includeThumb && thumbBlob) total += thumbBlob.size;
		if (includeMedia) {
			for (const m of inventory.mediaItems) total += m.bytes;
		}
		if (includeCustomStages && inventory.customStage) {
			total += inventory.customStage.bytes;
		}
		if (includeCustomDances) {
			for (const d of inventory.customDances) total += d.bytes;
		}
		if (includeLocalModels) {
			for (const m of inventory.localModels) total += m.bytes;
		}
		return total;
	}, [
		inventory,
		includeThumb,
		thumbBlob,
		includeMedia,
		includeCustomStages,
		includeCustomDances,
		includeLocalModels,
	]);

	const missingCount = useMemo(() => {
		if (!inventory) return 0;
		let count = 0;
		for (const m of inventory.mediaItems) if (m.missing) count++;
		if (inventory.customStage?.missing) count++;
		for (const d of inventory.customDances) if (d.missing) count++;
		for (const m of inventory.localModels) if (m.missing) count++;
		return count;
	}, [inventory]);

	const handleExport = async () => {
		if (saving) return;
		setSaving(true);
		setSaveError(null);
		setSaveStage("Preparing scene…");
		setSaveProgress(0.05);
		try {
			const result = await exportCstudioArchive({
				name: sceneName.trim() || "Enikk Studio Scene",
				notes: notes.trim(),
				includeJukebox,
				includeMedia,
				includeCustomStages,
				includeCustomDances,
				includeLocalModels,
				includeExportSettings,
				thumbnailBlob: includeThumb ? thumbBlob : null,
				onProgress: (stage, progress) => {
					setSaveStage(stage);
					setSaveProgress(progress);
				},
			});
			downloadCstudioBlob(result.blob, result.fileName);
			setLastExport(result);
			useStudioStore
				.getState()
				.notify("ok", `Saved ${result.fileName} (${formatBytes(result.totalBytes)})`);
		} catch (err) {
			setSaveError(err instanceof Error ? err.message : "Failed to save .cstudio file.");
		} finally {
			setSaving(false);
		}
	};

	const handleImport = async () => {
		if (!selectedFile || !inspection || importing) return;
		setImporting(true);
		setOpenError(null);
		setImportStage("Opening archive…");
		setImportProgress(0.05);
		const autosave = useAutosaveStore.getState();
		const canPause = autosave.available;
		if (canPause) {
			try {
				autosave.pause();
			} catch {
				// autosave not initialized yet
			}
		}
		try {
			const result = await importCstudioArchive(selectedFile, {
				restoreJukebox,
				restoreMedia,
				restoreCustomAssets,
				restoreExportSettings,
				autoPlayAudio,
				onProgress: (stage, progress) => {
					setImportStage(stage);
					setImportProgress(progress);
				},
			});
			const parts: string[] = [
				`${result.restored.slots} slot${result.restored.slots === 1 ? "" : "s"}`,
			];
			const totalAssets =
				result.restored.media +
				result.restored.stages +
				result.restored.dances +
				result.restored.localModels;
			if (totalAssets > 0) {
				parts.push(`${totalAssets} bundled asset${totalAssets === 1 ? "" : "s"}`);
			}
			if (result.restored.jukeboxTrack) {
				parts.push(`♪ ${result.restored.jukeboxTrack}`);
			}
			useStudioStore
				.getState()
				.notify("ok", `Loaded "${result.manifest.name}" (${parts.join(" · ")})`);
			void closeDialogWithMotion(dialogRef.current);
		} catch (err) {
			setOpenError(err instanceof Error ? err.message : "Failed to open .cstudio file.");
		} finally {
			if (canPause) {
				try {
					useAutosaveStore.getState().resume();
				} catch {
					// ignore
				}
			}
			setImporting(false);
		}
	};

	const handleClose = () => {
		if (saving || importing) return;
		void closeDialogWithMotion(dialogRef.current);
	};

	const mediaBytes = useMemo(
		() => (inventory?.mediaItems ?? []).reduce((acc, m) => acc + m.bytes, 0),
		[inventory],
	);
	const danceBytes = useMemo(
		() => (inventory?.customDances ?? []).reduce((acc, d) => acc + d.bytes, 0),
		[inventory],
	);
	const modelBytes = useMemo(
		() => (inventory?.localModels ?? []).reduce((acc, m) => acc + m.bytes, 0),
		[inventory],
	);

	const inspectedMediaBytes = useMemo(
		() => (inspection?.manifest.assets.media ?? []).reduce((acc, m) => acc + m.bytes, 0),
		[inspection],
	);
	const inspectedCustomCount = useMemo(() => {
		if (!inspection) return 0;
		const a = inspection.manifest.assets;
		return a.stages.length + a.dances.length + a.localModels.length;
	}, [inspection]);

	return (
		<dialog
			ref={dialogRef}
			className="!w-[min(840px,calc(100%-24px))] !max-h-[min(90vh,780px)] max-sm:!max-h-[calc(100dvh-24px)]"
			onClick={(e) => {
				if (!saving && !importing) dismissDialogOnBackdrop(e);
			}}
			onCancel={(e) => {
				if (saving || importing) {
					e.preventDefault();
					return;
				}
				cancelDialogWithMotion(e);
			}}
			onClose={() => {
				if (useScenePackageStore.getState().open) {
					closeStore();
				}
			}}
		>
			<div className="flex flex-col max-h-[min(90vh,780px)] max-sm:max-h-[calc(100dvh-26px)] max-sm:[overflow-wrap:anywhere]">
				{/* Enikk Masthead */}
				<div className="enikk-masthead shrink-0">
					<div className="flex items-center gap-2.5 min-w-0">
						<Package className="w-4 h-4 text-white/90 shrink-0" />
						<h2 className="truncate">SCENE PACKAGE // .CSTUDIO</h2>
					</div>
					<button
						type="button"
						disabled={saving || importing}
						onClick={handleClose}
						aria-label="Close Scene Package dialog"
						className="w-8 h-8 max-sm:!size-11 max-sm:shrink-0 grid place-items-center rounded bg-black/25 hover:bg-black/45 text-white border border-white/25 transition-colors disabled:opacity-40"
					>
						<X className="w-4 h-4" />
					</button>
				</div>

				{/* Mode Switcher Strip */}
				<div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--surface)] border-b border-[var(--line)] shrink-0">
					<div
						role="tablist"
						aria-label="Scene package mode"
						className="inline-flex items-center gap-1 rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] p-0.5"
					>
						<button
							type="button"
							role="tab"
							aria-selected={tab === "save"}
							disabled={saving || importing}
							onClick={() => setTab("save")}
							className={`inline-flex h-8 max-sm:!px-2 items-center gap-1.5 rounded-[4px] px-3 text-[12px] font-bold transition-colors ${
								tab === "save"
									? "bg-[var(--accent)] text-[var(--accent-ink)]"
									: "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
							}`}
						>
							<Save className="w-3.5 h-3.5" />
							Save .cstudio
						</button>
						<button
							type="button"
							role="tab"
							aria-selected={tab === "open"}
							disabled={saving || importing}
							onClick={() => setTab("open")}
							className={`inline-flex h-8 max-sm:!px-2 items-center gap-1.5 rounded-[4px] px-3 text-[12px] font-bold transition-colors ${
								tab === "open"
									? "bg-[var(--accent)] text-[var(--accent-ink)]"
									: "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
							}`}
						>
							<FolderOpen className="w-3.5 h-3.5" />
							Open .cstudio
						</button>
					</div>

					<span className="enikk-mono hidden sm:inline text-[11px] text-[var(--muted)]">
						{tab === "save"
							? "Bundles cast, timeline, audio & imported assets"
							: "Inspect contents before loading into stage"}
					</span>
				</div>

				{/* ─── SAVE TAB ─────────────────────────────────────────── */}
				{tab === "save" && (
					<>
						<div className="flex-1 min-h-0 overflow-y-auto p-4 grid max-sm:grid-cols-1 md:grid-cols-[290px_1fr] gap-4">
							{/* Left Column: Snapshot + Name + Notes */}
							<div className="flex flex-col gap-3">
								{/* Viewport Snapshot */}
								<div className="enikk-subcard overflow-hidden flex flex-col">
									<div className="relative aspect-video bg-[var(--panel-subtle)] grid place-items-center overflow-hidden">
										{thumbUrl && includeThumb ? (
											<img
												src={thumbUrl}
												alt="Current viewport preview"
												className="w-full h-full object-cover"
											/>
										) : (
											<div className="flex flex-col items-center gap-1.5 text-[var(--muted)] px-4 text-center">
												<Camera className="w-6 h-6 opacity-60" />
												<span className="text-[11.5px]">
													{capturingThumb
														? "Capturing viewport…"
														: includeThumb
															? "No viewport snapshot available"
															: "Preview thumbnail omitted"}
												</span>
											</div>
										)}
										<button
											type="button"
											onClick={() => void handleRetakeThumb()}
											disabled={capturingThumb || saving}
											title="Retake snapshot from viewport"
											className="absolute bottom-2 right-2 inline-flex items-center gap-1 rounded-[4px] border border-white/25 bg-black/65 px-2 py-1 text-[10.5px] font-bold text-white backdrop-blur-sm transition hover:bg-black/80 disabled:opacity-40"
										>
											<RefreshCw
												className={`w-3 h-3 ${capturingThumb ? "animate-spin" : ""}`}
											/>
											Retake
										</button>
									</div>
									<label className="flex items-center justify-between gap-2 px-2.5 py-2 border-t border-[var(--line)] text-[11.5px] cursor-pointer">
										<span className="font-semibold text-[var(--text)]">
											Embed preview thumbnail
										</span>
										<input
											type="checkbox"
											checked={includeThumb}
											disabled={saving}
											onChange={(e) => setIncludeThumb(e.target.checked)}
											className="h-3.5 w-3.5 accent-[var(--accent)]"
										/>
									</label>
								</div>

								{/* Scene Name */}
								<div className="flex flex-col gap-1">
									<label
										htmlFor="cstudio-scene-name"
										className="text-[11.5px] font-bold text-[var(--text)]"
									>
										Scene name
									</label>
									<input
										id="cstudio-scene-name"
										type="text"
										value={sceneName}
										disabled={saving}
										onChange={(e) => setSceneName(e.target.value)}
										placeholder="e.g. Rapi — Ark Concert"
										className="enikk-input !min-h-[34px] !py-1.5 !text-[13px]"
									/>
									<span className="enikk-mono text-[10.5px] text-[var(--muted)] truncate">
										File: {slugifyFileName(sceneName)}
									</span>
								</div>

								{/* Notes */}
								<div className="flex flex-col gap-1">
									<label
										htmlFor="cstudio-scene-notes"
										className="text-[11.5px] font-bold text-[var(--text)]"
									>
										Notes <span className="font-normal text-[var(--muted)]">(optional)</span>
									</label>
									<textarea
										id="cstudio-scene-notes"
										rows={3}
										value={notes}
										disabled={saving}
										onChange={(e) => setNotes(e.target.value)}
										placeholder="Credits, choreography notes, or version details…"
										className="enikk-input !min-h-[72px] !py-1.5 !text-[12.5px] resize-none"
									/>
								</div>
							</div>

							{/* Right Column: Manifest & Bundle Controls */}
							<div className="flex flex-col gap-2.5 min-w-0">
								<div className="flex items-center justify-between gap-2">
									<span className="diamond-heading">Included in Package</span>
									{inventoryLoading && (
										<span className="enikk-mono inline-flex items-center gap-1 text-[10.5px] text-[var(--cyan)]">
											<Loader2 className="w-3 h-3 animate-spin" />
											Scanning…
										</span>
									)}
								</div>

								{/* Always-included Core Scene Summary */}
								<div className="enikk-subcard p-2.5 flex items-center gap-2.5">
									<div className="w-8 h-8 rounded-[4px] border border-[var(--accent)]/45 bg-[var(--panel)] grid place-items-center text-[var(--accent)] shrink-0">
										<Clapperboard className="w-4 h-4" />
									</div>
									<div className="min-w-0 flex-1">
										<div className="text-[12.5px] font-bold text-[var(--text)]">
											Scene, Cast &amp; Timeline
										</div>
										<div className="text-[11px] text-[var(--muted)]">
											{inventory
												? `${inventory.castCount} character${inventory.castCount === 1 ? "" : "s"} · ${inventory.propCount} prop${inventory.propCount === 1 ? "" : "s"} · ${inventory.directorCueCount} clip${inventory.directorCueCount === 1 ? "" : "s"} · ${inventory.directorCameraCount} camera${inventory.directorCameraCount === 1 ? "" : "s"}`
												: "Reading studio state…"}
										</div>
									</div>
									<span className="enikk-mono text-[10px] font-bold px-1.5 py-0.5 rounded bg-[var(--ok-soft)] text-[var(--ok)] border border-[var(--ok)]/35 shrink-0">
										ALWAYS
									</span>
								</div>

								{/* Toggleable Asset Rows */}
								<div className="flex flex-col gap-1.5">
									<BundleToggleRow
										icon={Disc3}
										label="Jukebox Song & Audio Mix"
										detail={
											inventory?.jukeboxTrack
												? `${inventory.jukeboxTrack.name} — ${inventory.jukeboxTrack.artist}`
												: "No Jukebox track selected"
										}
										checked={includeJukebox}
										disabled={saving || !inventory?.jukeboxTrack}
										onChange={setIncludeJukebox}
									/>

									<BundleToggleRow
										icon={Music2}
										label="Imported Audio, Video & Images"
										detail={
											inventory && inventory.mediaItems.length > 0
												? inventory.mediaItems.some((m) => m.missing)
													? `${inventory.mediaItems.length} referenced (${inventory.mediaItems.filter((m) => m.missing).length} missing from browser)`
													: `${inventory.mediaItems.length} file${inventory.mediaItems.length === 1 ? "" : "s"}: ${inventory.mediaItems
															.slice(0, 2)
															.map((m) => m.name)
															.join(", ")}${inventory.mediaItems.length > 2 ? "…" : ""}`
												: "No imported Director media in scene"
										}
										bytes={mediaBytes}
										checked={includeMedia}
										disabled={saving || !inventory || inventory.mediaItems.length === 0}
										warning={Boolean(inventory?.mediaItems.some((m) => m.missing))}
										onChange={setIncludeMedia}
									/>

									<BundleToggleRow
										icon={Layers}
										label="Custom 3D Stage"
										detail={
											inventory?.customStage
												? inventory.customStage.missing
													? `${inventory.customStage.name} (file missing from browser)`
													: inventory.customStage.name
												: "Using built-in or studio backdrop"
										}
										bytes={inventory?.customStage?.bytes}
										checked={includeCustomStages}
										disabled={saving || !inventory?.customStage}
										warning={Boolean(inventory?.customStage?.missing)}
										onChange={setIncludeCustomStages}
									/>

									<BundleToggleRow
										icon={Sparkles}
										label="Custom Imported Dances"
										detail={
											inventory && inventory.customDances.length > 0
												? `${inventory.customDances.length} dance${inventory.customDances.length === 1 ? "" : "s"}: ${inventory.customDances
														.slice(0, 2)
														.map((d) => d.name)
														.join(", ")}${inventory.customDances.length > 2 ? "…" : ""}`
												: "No custom VMD / FBX / BVH dances referenced"
										}
										bytes={danceBytes}
										checked={includeCustomDances}
										disabled={saving || !inventory || inventory.customDances.length === 0}
										warning={Boolean(inventory?.customDances.some((d) => d.missing))}
										onChange={setIncludeCustomDances}
									/>

									<BundleToggleRow
										icon={Box}
										label="Local 3D Models & Props"
										detail={
											inventory && inventory.localModels.length > 0
												? `${inventory.localModels.length} model${inventory.localModels.length === 1 ? "" : "s"}: ${inventory.localModels
														.slice(0, 2)
														.map((m) => m.name)
														.join(", ")}${inventory.localModels.length > 2 ? "…" : ""}`
												: "No local GLB / GLTF models in scene"
										}
										bytes={modelBytes}
										checked={includeLocalModels}
										disabled={saving || !inventory || inventory.localModels.length === 0}
										warning={Boolean(inventory?.localModels.some((m) => m.missing))}
										onChange={setIncludeLocalModels}
									/>

									<BundleToggleRow
										icon={SlidersHorizontal}
										label="Export Framing & Resolution"
										detail="Aspect ratio, resolution, FPS, and format presets"
										checked={includeExportSettings}
										disabled={saving}
										onChange={setIncludeExportSettings}
									/>
								</div>

								{/* Missing Asset Notice */}
								{missingCount > 0 && (
									<div className="rounded-[5px] border border-[var(--danger)]/45 bg-[var(--danger-soft)] px-3 py-2 flex items-start gap-2 text-[11.5px] text-[var(--danger)]">
										<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
										<span>
											{missingCount} referenced file{missingCount === 1 ? " is" : "s are"} no
											longer stored in this browser and will be skipped.
										</span>
									</div>
								)}

								{/* Save Error */}
								{saveError && (
									<div className="rounded-[5px] border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
										{saveError}
									</div>
								)}

								{/* Success Feedback */}
								{lastExport && !saving && (
									<div className="rounded-[5px] border border-[var(--ok)]/50 bg-[var(--ok-soft)] px-3 py-2.5 flex items-start gap-2.5">
										<CheckCircle2 className="w-4 h-4 text-[var(--ok)] shrink-0 mt-0.5" />
										<div className="min-w-0 flex-1 text-[12px]">
											<div className="font-bold text-[var(--ok)]">
												Saved {lastExport.fileName} ({formatBytes(lastExport.totalBytes)})
											</div>
											{lastExport.warnings.length > 0 && (
												<ul className="m-0 mt-1 pl-4 text-[11px] text-[var(--muted)]">
													{lastExport.warnings.map((w) => (
														<li key={w}>{w}</li>
													))}
												</ul>
											)}
										</div>
									</div>
								)}
							</div>
						</div>

						{/* Save Footer */}
						<div className="px-4 py-3 bg-[var(--surface)] border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-3 shrink-0">
							<div className="flex flex-col gap-1 min-w-[180px] flex-1">
								{saving ? (
									<>
										<div className="flex items-center justify-between text-[11px]">
											<span className="font-semibold text-[var(--cyan)] truncate">
												{saveStage || "Encoding .cstudio…"}
											</span>
											<span className="enikk-mono text-[var(--muted)]">
												{Math.round(saveProgress * 100)}%
											</span>
										</div>
										<div className="h-1.5 w-full rounded-full bg-[var(--panel-subtle)] overflow-hidden">
											<div
												className="h-full bg-[var(--accent)] transition-all duration-150"
												style={{ width: `${Math.max(5, Math.round(saveProgress * 100))}%` }}
											/>
										</div>
									</>
								) : (
									<div className="flex items-center gap-2 text-[11.5px] text-[var(--muted)]">
										<FileArchive className="w-3.5 h-3.5 text-[var(--cyan)] shrink-0" />
										<span>
											Estimated archive:{" "}
											<strong className="enikk-mono text-[var(--text)]">
												~{formatBytes(estimatedBytes)}
											</strong>
										</span>
									</div>
								)}
							</div>

							<div className="flex items-center gap-2 shrink-0 max-sm:flex-wrap max-sm:max-w-full">
								<button
									type="button"
									disabled={saving}
									onClick={handleClose}
									className="enikk-btn enikk-btn-sm"
								>
									Close
								</button>
								<button
									type="button"
									disabled={saving || inventoryLoading}
									onClick={() => void handleExport()}
									className="enikk-btn enikk-btn-accent !min-h-[36px] !px-4"
								>
									{saving ? (
										<Loader2 className="w-4 h-4 animate-spin" />
									) : (
										<Download className="w-4 h-4" />
									)}
									<span>{saving ? "Encoding…" : "Save .cstudio"}</span>
								</button>
							</div>
						</div>
					</>
				)}

				{/* ─── OPEN TAB ─────────────────────────────────────────── */}
				{tab === "open" && (
					<>
						<div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3">
							<input
								ref={fileInputRef}
								type="file"
								accept=".cstudio,.json,application/json,application/octet-stream"
								className="hidden"
								onChange={(e) => {
									const f = e.target.files?.[0];
									if (f) void inspectChosenFile(f);
									e.target.value = "";
								}}
							/>

							{/* Drop Zone (when no file inspected yet) */}
							{!inspection && !inspecting && (
								<div
									onDragOver={(e) => {
										e.preventDefault();
										setDragOver(true);
									}}
									onDragLeave={() => setDragOver(false)}
									onDrop={(e) => {
										e.preventDefault();
										setDragOver(false);
										const f = e.dataTransfer.files?.[0];
										if (f) void inspectChosenFile(f);
									}}
									className={`rounded-[7px] border-2 border-dashed p-8 flex flex-col items-center justify-center gap-3 text-center transition-colors ${
										dragOver
											? "border-[var(--accent)] bg-[var(--cyan-soft)]/50"
											: "border-[var(--card-border)] bg-[var(--panel-subtle)]/40 hover:border-[var(--cyan)]/60"
									}`}
								>
									<div className="w-12 h-12 rounded-lg border border-[var(--line)] bg-[var(--panel)] grid place-items-center text-[var(--accent)]">
										<Upload className="w-6 h-6" />
									</div>
									<div className="flex flex-col gap-1 max-w-[380px]">
										<div className="text-[14px] font-bold text-[var(--text)]">
											Drop a .cstudio scene file here
										</div>
										<p className="m-0 text-[12px] text-[var(--muted)]">
											Restores characters, animations, Director timeline, songs, custom 3D
											stages, dances, and local models in one step. Legacy{" "}
											<span className="enikk-mono">.json</span> scenes also work.
										</p>
									</div>
									<button
										type="button"
										onClick={() => fileInputRef.current?.click()}
										className="enikk-btn enikk-btn-accent mt-1"
									>
										<FolderOpen className="w-4 h-4" />
										Choose file
									</button>
								</div>
							)}

							{/* Inspecting Spinner */}
							{inspecting && (
								<div className="py-12 flex flex-col items-center justify-center gap-2.5 text-[var(--muted)]">
									<Loader2 className="w-6 h-6 animate-spin text-[var(--cyan)]" />
									<span className="text-[12.5px] font-semibold">
										Verifying and reading {selectedFile?.name ?? ".cstudio"}…
									</span>
								</div>
							)}

							{/* Open / Inspect Error */}
							{openError && (
								<div className="rounded-[5px] border border-[var(--danger)] bg-[var(--danger-soft)] px-3.5 py-2.5 flex items-start gap-2.5 text-[12px] text-[var(--danger)]">
									<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
									<div className="flex-1 min-w-0">
										<div className="font-bold">Could not open file</div>
										<div className="mt-0.5">{openError}</div>
									</div>
									{selectedFile && !isCstudioFileName(selectedFile.name) && (
										<button
											type="button"
											onClick={() => fileInputRef.current?.click()}
											className="enikk-btn enikk-btn-sm shrink-0"
										>
											Try another
										</button>
									)}
								</div>
							)}

							{/* Inspected Scene Preview */}
							{inspection && !inspecting && (
								<div className="grid max-sm:grid-cols-1 md:grid-cols-[290px_1fr] gap-4">
									{/* Left: Preview Card */}
									<div className="flex flex-col gap-3">
										<div className="enikk-subcard overflow-hidden flex flex-col">
											<div className="aspect-video bg-[var(--panel-subtle)] grid place-items-center overflow-hidden">
												{inspectThumbUrl ? (
													<img
														src={inspectThumbUrl}
														alt={inspection.manifest.name}
														className="w-full h-full object-cover"
													/>
												) : (
													<div className="flex flex-col items-center gap-1.5 text-[var(--muted)]">
														<ImageIcon className="w-6 h-6 opacity-50" />
														<span className="text-[11px]">No preview image</span>
													</div>
												)}
											</div>
											<div className="p-3 flex flex-col gap-1.5 border-t border-[var(--line)]">
												<div className="text-[14px] font-bold text-[var(--text)] leading-snug break-words">
													{inspection.manifest.name}
												</div>
												{inspection.manifest.notes && (
													<p className="m-0 text-[12px] text-[var(--muted)] whitespace-pre-wrap break-words">
														{inspection.manifest.notes}
													</p>
												)}
												<div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[10.5px] enikk-mono text-[var(--muted)]">
													<span>{formatBytes(inspection.totalBytes)}</span>
													<span>v{inspection.version}</span>
													<span>{formatDate(inspection.manifest.exportedAt)}</span>
												</div>
											</div>
										</div>

										<button
											type="button"
											disabled={importing}
											onClick={() => fileInputRef.current?.click()}
											className="enikk-btn enikk-btn-sm w-full"
										>
											<FolderOpen className="w-3.5 h-3.5" />
											Choose a different file
										</button>
									</div>

									{/* Right: Contents + Import Options */}
									<div className="flex flex-col gap-2.5 min-w-0">
										<span className="diamond-heading">Scene Contents</span>

										{/* Quick Stat Strip */}
										<div className="grid grid-cols-3 max-sm:grid-cols-1 gap-2">
											<div className="enikk-subcard px-2.5 py-2 flex items-center gap-2">
												<Users className="w-3.5 h-3.5 text-[var(--cyan)] shrink-0" />
												<div className="min-w-0">
													<div className="enikk-mono text-[13px] font-bold leading-none">
														{inspection.manifest.inventory.castCount}
													</div>
													<div className="text-[10.5px] text-[var(--muted)] mt-0.5">
														Cast
													</div>
												</div>
											</div>
											<div className="enikk-subcard px-2.5 py-2 flex items-center gap-2">
												<Film className="w-3.5 h-3.5 text-[var(--accent)] shrink-0" />
												<div className="min-w-0">
													<div className="enikk-mono text-[13px] font-bold leading-none">
														{inspection.manifest.inventory.directorCueCount +
															inspection.manifest.inventory.directorItemCount}
													</div>
													<div className="text-[10.5px] text-[var(--muted)] mt-0.5">
														Timeline
													</div>
												</div>
											</div>
											<div className="enikk-subcard px-2.5 py-2 flex items-center gap-2">
												<Package className="w-3.5 h-3.5 text-[var(--ok)] shrink-0" />
												<div className="min-w-0">
													<div className="enikk-mono text-[13px] font-bold leading-none">
														{inspection.assetCount}
													</div>
													<div className="text-[10.5px] text-[var(--muted)] mt-0.5">
														Bundled
													</div>
												</div>
											</div>
										</div>

										{/* Import Toggles */}
										<div className="flex flex-col gap-1.5">
											<BundleToggleRow
												icon={Disc3}
												label="Restore Jukebox Song & Audio Mix"
												detail={
													inspection.manifest.audio?.activeTrack
														? `${inspection.manifest.audio.activeTrack.name} — ${inspection.manifest.audio.activeTrack.artist}`
														: inspection.manifest.audio
															? "Saved without a Jukebox track (will stop current BGM)"
															: "Not included in this file"
												}
												checked={restoreJukebox}
												disabled={importing || !inspection.manifest.audio}
												onChange={setRestoreJukebox}
											/>

											{inspection.manifest.audio?.activeTrack && restoreJukebox && (
												<label className="ml-6 flex items-center gap-2 text-[11.5px] text-[var(--muted)] cursor-pointer select-none py-0.5">
													<input
														type="checkbox"
														checked={autoPlayAudio}
														disabled={importing}
														onChange={(e) => setAutoPlayAudio(e.target.checked)}
														className="h-3.5 w-3.5 accent-[var(--accent)]"
													/>
													<span>Start playing song right after loading</span>
												</label>
											)}

											<BundleToggleRow
												icon={Music2}
												label="Import Bundled Audio, Video & Images"
												detail={
													inspection.manifest.assets.media.length > 0
														? `${inspection.manifest.assets.media.length} file${inspection.manifest.assets.media.length === 1 ? "" : "s"}: ${inspection.manifest.assets.media
																.slice(0, 2)
																.map((m) => m.name)
																.join(", ")}${inspection.manifest.assets.media.length > 2 ? "…" : ""}`
														: "No embedded Director media"
												}
												bytes={inspectedMediaBytes}
												checked={restoreMedia}
												disabled={importing || inspection.manifest.assets.media.length === 0}
												onChange={setRestoreMedia}
											/>

											<BundleToggleRow
												icon={Layers}
												label="Import Custom Stages, Dances & Models"
												detail={
													inspectedCustomCount > 0
														? [
																inspection.manifest.assets.stages.length > 0
																	? `${inspection.manifest.assets.stages.length} stage`
																	: null,
																inspection.manifest.assets.dances.length > 0
																	? `${inspection.manifest.assets.dances.length} dance${inspection.manifest.assets.dances.length === 1 ? "" : "s"}`
																	: null,
																inspection.manifest.assets.localModels.length > 0
																	? `${inspection.manifest.assets.localModels.length} model${inspection.manifest.assets.localModels.length === 1 ? "" : "s"}`
																	: null,
															]
																.filter(Boolean)
																.join(" · ")
														: "Uses built-in NKAS assets only"
												}
												checked={restoreCustomAssets}
												disabled={importing || inspectedCustomCount === 0}
												onChange={setRestoreCustomAssets}
											/>

											<BundleToggleRow
												icon={SlidersHorizontal}
												label="Restore Export Framing & Resolution"
												detail={
													inspection.manifest.scene.exportSettings
														? "Apply saved aspect ratio, resolution, and format"
														: "Not included in this file"
												}
												checked={restoreExportSettings}
												disabled={importing || !inspection.manifest.scene.exportSettings}
												onChange={setRestoreExportSettings}
											/>
										</div>

										{/* Warnings from Archive */}
										{inspection.warnings.length > 0 && (
											<div className="rounded-[5px] border border-[var(--accent)]/45 bg-[var(--panel-subtle)] px-3 py-2 flex items-start gap-2 text-[11.5px] text-[var(--muted)]">
												<AlertTriangle className="w-4 h-4 text-[var(--accent)] shrink-0 mt-0.5" />
												<div className="min-w-0 flex-1">
													<div className="font-bold text-[var(--text)]">
														Notes from this archive
													</div>
													<ul className="m-0 mt-1 pl-4">
														{inspection.warnings.map((w) => (
															<li key={w}>{w}</li>
														))}
													</ul>
												</div>
											</div>
										)}
									</div>
								</div>
							)}
						</div>

						{/* Open Footer */}
						<div className="px-4 py-3 bg-[var(--surface)] border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-3 shrink-0">
							<div className="flex flex-col gap-1 min-w-[180px] flex-1">
								{importing ? (
									<>
										<div className="flex items-center justify-between text-[11px]">
											<span className="font-semibold text-[var(--cyan)] truncate">
												{importStage || "Restoring scene…"}
											</span>
											<span className="enikk-mono text-[var(--muted)]">
												{Math.round(importProgress * 100)}%
											</span>
										</div>
										<div className="h-1.5 w-full rounded-full bg-[var(--panel-subtle)] overflow-hidden">
											<div
												className="h-full bg-[var(--cyan)] transition-all duration-150"
												style={{
													width: `${Math.max(5, Math.round(importProgress * 100))}%`,
												}}
											/>
										</div>
									</>
								) : (
									<span className="text-[11.5px] text-[var(--muted)]">
										{inspection
											? "Loading replaces the current stage with this scene."
											: "Tip: You can also drop a .cstudio file directly onto the 3D stage."}
									</span>
								)}
							</div>

							<div className="flex items-center gap-2 shrink-0 max-sm:flex-wrap max-sm:max-w-full">
								<button
									type="button"
									disabled={importing}
									onClick={handleClose}
									className="enikk-btn enikk-btn-sm"
								>
									Cancel
								</button>
								<button
									type="button"
									disabled={!inspection || inspecting || importing}
									onClick={() => void handleImport()}
									className="enikk-btn enikk-btn-accent !min-h-[36px] !px-4"
								>
									{importing ? (
										<Loader2 className="w-4 h-4 animate-spin" />
									) : (
										<FolderOpen className="w-4 h-4" />
									)}
									<span>{importing ? "Loading…" : "Load Scene"}</span>
								</button>
							</div>
						</div>
					</>
				)}
			</div>
		</dialog>
	);
}
