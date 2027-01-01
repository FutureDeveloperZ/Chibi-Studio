import {
	AlertTriangle,
	Box,
	CheckCircle2,
	Download,
	Image as ImageIcon,
	Layers,
	Loader2,
	Package,
	Sparkles,
	X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { BUILT_IN_STAGES_3D, isBuiltInStage3DId } from "../engine/StageManager";
import {
	downloadActiveGalleryImage,
	downloadActiveStage3D,
	downloadFullSceneGlb,
	downloadNikkeModelGlb,
} from "../services/assetDownload";
import { isLibraryStageId } from "../services/chibiLibrary";
import { useScenePackageStore } from "../store/useScenePackageStore";
import { useStudioStore } from "../store/useStudioStore";
import { CompactVariantSelect, formatPackBytes, VariantAvatar } from "./ActorPicker";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "./dialogBackdrop";

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface AssetDownloadModalProps {
	open: boolean;
	onClose: () => void;
}

export function AssetDownloadModal({ open, onClose }: AssetDownloadModalProps) {
	const slots = useStudioStore((s) => s.slots);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const stage = useStudioStore((s) => s.stage);
	const propsList = useStudioStore((s) => s.props);
	const userStages = useStudioStore((s) => s.userStages);
	const notify = useStudioStore((s) => s.notify);
	const openScenePackage = useScenePackageStore((s) => s.openModal);

	const dialogRef = useRef<HTMLDialogElement>(null);

	const [busyKey, setBusyKey] = useState<string | null>(null);
	const [statusMsg, setStatusMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const [catalogPick, setCatalogPick] = useState<string | null>(null);
	const [includeStage, setIncludeStage] = useState(true);
	const [includeProps, setIncludeProps] = useState(true);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			setStatusMsg(null);
			setErrorMsg(null);
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open]);

	// Deduplicate staged actors while keeping track of which slots use each model
	const stagedModels = useMemo(() => {
		const map = new Map<string, { actorId: string; slotIds: number[] }>();
		for (const slot of slots) {
			const existing = map.get(slot.actor);
			if (existing) {
				existing.slotIds.push(slot.id);
			} else {
				map.set(slot.actor, { actorId: slot.actor, slotIds: [slot.id] });
			}
		}
		return Array.from(map.values());
	}, [slots]);

	const has3DStage = stage.background === "stage3d" && Boolean(stage.stage3d.activeId);
	const hasGalleryScene = stage.background === "gallery" && Boolean(stage.galleryUrl);

	const activeStage3DLabel = useMemo(() => {
		const id = stage.stage3d.activeId;
		if (!id) return null;
		if (stage.stage3d.activeName) return stage.stage3d.activeName;
		if (isBuiltInStage3DId(id)) {
			return BUILT_IN_STAGES_3D.find((s) => s.id === id)?.name ?? id;
		}
		const user = userStages.find((u) => u.id === id);
		if (user) return user.name;
		return id;
	}, [stage.stage3d.activeId, stage.stage3d.activeName, userStages]);

	const activeStage3DKind = useMemo(() => {
		const id = stage.stage3d.activeId;
		if (!id) return "";
		if (isLibraryStageId(id)) return "Community .glb";
		if (isBuiltInStage3DId(id)) return "Built-in 3D Stage (.glb)";
		return "Imported 3D Stage";
	}, [stage.stage3d.activeId]);

	const runDownload = async (key: string, fn: () => Promise<{ fileName: string; bytes: number }>) => {
		if (busyKey) return;
		setBusyKey(key);
		setErrorMsg(null);
		setStatusMsg(null);
		try {
			const res = await fn();
			const msg = `Downloaded ${res.fileName} (${formatBytes(res.bytes)})`;
			setStatusMsg(msg);
			notify("ok", msg);
		} catch (err) {
			setErrorMsg(err instanceof Error ? err.message : "Download failed.");
		} finally {
			setBusyKey(null);
		}
	};

	const handleClose = () => {
		if (busyKey) return;
		void closeDialogWithMotion(dialogRef.current);
	};

	const handleOpenCstudio = () => {
		void closeDialogWithMotion(dialogRef.current);
		openScenePackage("save");
	};

	const isBusy = busyKey !== null;

	return (
		<dialog
			ref={dialogRef}
			className="!w-[min(680px,calc(100%-24px))] !max-h-[min(88vh,740px)] max-sm:!max-h-[calc(100dvh-24px)]"
			onClick={(e) => {
				if (!isBusy) dismissDialogOnBackdrop(e);
			}}
			onCancel={(e) => {
				if (isBusy) {
					e.preventDefault();
					return;
				}
				cancelDialogWithMotion(e);
			}}
			onClose={() => {
				if (open) onClose();
			}}
		>
			<div className="flex flex-col max-h-[min(88vh,740px)] max-sm:max-h-[calc(100dvh-26px)]">
				{/* Enikk Masthead */}
				<div className="enikk-masthead shrink-0">
					<div className="flex items-center gap-2.5 min-w-0">
						<Box className="w-4 h-4 text-white/90 shrink-0" />
						<h2 className="truncate">DOWNLOAD 3D MODELS &amp; SCENES</h2>
					</div>
					<button
						type="button"
						disabled={isBusy}
						onClick={handleClose}
						aria-label="Close Download 3D Models & Scenes dialog"
						className="w-8 h-8 max-sm:!size-11 max-sm:shrink-0 grid place-items-center rounded bg-black/25 hover:bg-black/45 text-white border border-white/25 transition-colors disabled:opacity-40"
					>
						<X className="w-4 h-4" />
					</button>
				</div>

				{/* Scrollable Body */}
				<div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
					{statusMsg && (
						<div className="flex items-center gap-2 rounded-[5px] border border-[var(--ok)]/45 bg-[var(--ok-soft)] px-3 py-2 text-[12px] font-bold text-[var(--ok)]">
							<CheckCircle2 className="w-4 h-4 shrink-0" />
							<span className="truncate">{statusMsg}</span>
						</div>
					)}

					{errorMsg && (
						<div className="flex items-start gap-2 rounded-[5px] border border-[var(--danger)]/55 bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--danger)]">
							<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
							<span className="break-words">{errorMsg}</span>
						</div>
					)}

					{/* ─── SECTION 1: NIKKE 3D MODELS (.GLB) ─── */}
					<section className="flex flex-col gap-2">
						<div className="flex items-center justify-between gap-2">
							<span className="diamond-heading">NIKKE 3D Models (.glb)</span>
							<span className="enikk-mono text-[10.5px] text-[var(--muted)]">
								Rigged glTF binary for Blender / Unity
							</span>
						</div>

						{/* Staged Characters */}
						<div className="flex flex-col gap-1.5">
							{stagedModels.map(({ actorId, slotIds }) => {
								const variant = variantMap[actorId];
								const local = actorId.startsWith("local:") ? localModels[actorId] : undefined;
								const name = variant?.name ?? local?.name ?? actorId;
								const sizeLabel = variant
									? formatPackBytes(variant.packBytes)
									: local
										? formatBytes(local.size)
										: "";
								const key = `model:${actorId}`;
								const downloading = busyKey === key;

								return (
									<div
										key={actorId}
										className="enikk-subcard p-2.5 flex items-center justify-between gap-2.5"
									>
										<div className="flex items-center gap-2.5 min-w-0">
											<VariantAvatar
												variant={variant}
												localName={local?.name}
												size={36}
											/>
											<div className="min-w-0">
												<div className="flex items-center gap-1.5">
													<span className="text-[13px] font-bold text-[var(--text)] truncate">
														{name}
													</span>
													<span className="enikk-mono shrink-0 rounded bg-[var(--cyan-soft)] px-1.5 py-[1px] text-[9.5px] font-bold text-[var(--cyan)]">
														{slotIds.map((id) => `#${id}`).join(", ")}
													</span>
												</div>
												<div className="enikk-mono text-[10.5px] text-[var(--muted)] truncate">
													{variant ? variant.id : "Local GLB"}
													{sizeLabel ? ` · ~${sizeLabel}` : ""}
												</div>
											</div>
										</div>

										<button
											type="button"
											disabled={isBusy}
											onClick={() =>
												void runDownload(key, () => downloadNikkeModelGlb(actorId))
											}
											className="enikk-btn enikk-btn-sm enikk-btn-accent shrink-0"
										>
											{downloading ? (
												<Loader2 className="w-3.5 h-3.5 animate-spin" />
											) : (
												<Download className="w-3.5 h-3.5" />
											)}
											<span>{downloading ? "Saving…" : ".glb"}</span>
										</button>
									</div>
								);
							})}
						</div>

						{/* Any NIKKE from Catalog */}
						<div className="enikk-subcard p-2.5 flex flex-col gap-2">
							<span className="text-[11px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Or pick any NIKKE from the catalog
							</span>
							<div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2">
								<div className="flex-1 min-w-0">
									<CompactVariantSelect
										value={catalogPick}
										onChange={setCatalogPick}
										placeholder="Search any NIKKE to download .glb..."
										disabled={isBusy}
									/>
								</div>
								<button
									type="button"
									disabled={isBusy || !catalogPick}
									onClick={() => {
										if (!catalogPick) return;
										void runDownload(`catalog:${catalogPick}`, () =>
											downloadNikkeModelGlb(catalogPick),
										);
									}}
									className="enikk-btn enikk-btn-sm enikk-btn-cyan shrink-0 !min-h-[36px]"
								>
									{busyKey === `catalog:${catalogPick}` ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : (
										<Download className="w-3.5 h-3.5" />
									)}
									<span>Download .glb</span>
								</button>
							</div>
						</div>
					</section>

					{/* ─── SECTION 2: SCENES & STAGES ─── */}
					<section className="flex flex-col gap-2">
						<span className="diamond-heading">Scenes &amp; Stages</span>

						{/* Full Staged 3D Scene (.glb) */}
						<div className="enikk-subcard p-3 flex flex-col gap-2.5">
							<div className="flex items-start justify-between gap-3">
								<div className="flex items-start gap-2.5 min-w-0">
									<div className="w-8 h-8 rounded-[4px] border border-[var(--accent)]/45 bg-[var(--panel)] grid place-items-center text-[var(--accent)] shrink-0 mt-0.5">
										<Sparkles className="w-4 h-4" />
									</div>
									<div className="min-w-0">
										<div className="text-[13px] font-bold text-[var(--text)]">
											Export Full 3D Scene (.glb)
										</div>
										<div className="text-[11.5px] text-[var(--muted)]">
											Exports {slots.length} staged character{slots.length === 1 ? "" : "s"} in
											their current pose
											{propsList.length > 0 ? `, ${propsList.length} prop${propsList.length === 1 ? "" : "s"}` : ""}
											{has3DStage ? ", and the active 3D stage" : ""} as one `.glb` file.
										</div>
									</div>
								</div>

								<button
									type="button"
									disabled={isBusy}
									onClick={() =>
										void runDownload("scene-glb", () =>
											downloadFullSceneGlb({
												includeStage: has3DStage && includeStage,
												includeProps: propsList.length > 0 && includeProps,
											}),
										)
									}
									className="enikk-btn enikk-btn-sm enikk-btn-accent shrink-0"
								>
									{busyKey === "scene-glb" ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : (
										<Download className="w-3.5 h-3.5" />
									)}
									<span>{busyKey === "scene-glb" ? "Exporting…" : "Scene .glb"}</span>
								</button>
							</div>

							{(has3DStage || propsList.length > 0) && (
								<div className="flex flex-wrap items-center gap-3 pt-2 border-t border-[var(--line)] text-[11.5px]">
									{has3DStage && (
										<label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--text)]">
											<input
												type="checkbox"
												checked={includeStage}
												disabled={isBusy}
												onChange={(e) => setIncludeStage(e.target.checked)}
												className="h-3.5 w-3.5 accent-[var(--accent)]"
											/>
											<span>Include 3D stage</span>
										</label>
									)}
									{propsList.length > 0 && (
										<label className="inline-flex items-center gap-1.5 cursor-pointer text-[var(--text)]">
											<input
												type="checkbox"
												checked={includeProps}
												disabled={isBusy}
												onChange={(e) => setIncludeProps(e.target.checked)}
												className="h-3.5 w-3.5 accent-[var(--accent)]"
											/>
											<span>Include props ({propsList.length})</span>
										</label>
									)}
								</div>
							)}
						</div>

						{/* Active 3D Stage Standalone Download */}
						{has3DStage && (
							<div className="enikk-subcard p-2.5 flex items-center justify-between gap-2.5">
								<div className="flex items-center gap-2.5 min-w-0">
									<div className="w-8 h-8 rounded-[4px] border border-[var(--cyan)]/45 bg-[var(--panel)] grid place-items-center text-[var(--cyan)] shrink-0">
										<Layers className="w-4 h-4" />
									</div>
									<div className="min-w-0">
										<div className="text-[12.5px] font-bold text-[var(--text)] truncate">
											{activeStage3DLabel}
										</div>
										<div className="enikk-mono text-[10.5px] text-[var(--muted)]">
											Active Stage · {activeStage3DKind}
										</div>
									</div>
								</div>

								<button
									type="button"
									disabled={isBusy}
									onClick={() =>
										void runDownload("stage-3d", () => downloadActiveStage3D())
									}
									className="enikk-btn enikk-btn-sm enikk-btn-cyan shrink-0"
								>
									{busyKey === "stage-3d" ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : (
										<Download className="w-3.5 h-3.5" />
									)}
									<span>{busyKey === "stage-3d" ? "Saving…" : "Stage .glb"}</span>
								</button>
							</div>
						)}

						{/* Active 2D Gallery Scene Download */}
						{hasGalleryScene && (
							<div className="enikk-subcard p-2.5 flex items-center justify-between gap-2.5">
								<div className="flex items-center gap-2.5 min-w-0">
									<div className="w-8 h-8 rounded-[4px] border border-[var(--cyan)]/45 bg-[var(--panel)] grid place-items-center text-[var(--cyan)] shrink-0">
										<ImageIcon className="w-4 h-4" />
									</div>
									<div className="min-w-0">
										<div className="text-[12.5px] font-bold text-[var(--text)] truncate">
											{stage.galleryLabel || "NIKKE Gallery Scene"}
										</div>
										<div className="enikk-mono text-[10.5px] text-[var(--muted)]">
											Active 2D Stage Backdrop Image
										</div>
									</div>
								</div>

								<button
									type="button"
									disabled={isBusy}
									onClick={() =>
										void runDownload("gallery-2d", () => downloadActiveGalleryImage())
									}
									className="enikk-btn enikk-btn-sm enikk-btn-cyan shrink-0"
								>
									{busyKey === "gallery-2d" ? (
										<Loader2 className="w-3.5 h-3.5 animate-spin" />
									) : (
										<Download className="w-3.5 h-3.5" />
									)}
									<span>{busyKey === "gallery-2d" ? "Saving…" : "Image"}</span>
								</button>
							</div>
						)}

						{/* Editable Studio Scene Package (.cstudio) shortcut */}
						<div className="enikk-subcard p-2.5 flex items-center justify-between gap-2.5">
							<div className="flex items-center gap-2.5 min-w-0">
								<div className="w-8 h-8 rounded-[4px] border border-[var(--line)] bg-[var(--panel)] grid place-items-center text-[var(--muted)] shrink-0">
									<Package className="w-4 h-4" />
								</div>
								<div className="min-w-0">
									<div className="text-[12.5px] font-bold text-[var(--text)]">
										Chibi Studio Project (.cstudio)
									</div>
									<div className="text-[11px] text-[var(--muted)]">
										Save editable cast, timeline, cameras, audio &amp; custom assets to reopen later.
									</div>
								</div>
							</div>

							<button
								type="button"
								disabled={isBusy}
								onClick={handleOpenCstudio}
								className="enikk-btn enikk-btn-sm shrink-0"
							>
								<Package className="w-3.5 h-3.5 text-[var(--cyan)]" />
								<span>Save .cstudio</span>
							</button>
						</div>
					</section>
				</div>

				{/* Footer */}
				<div className="shrink-0 flex items-center justify-end gap-2 px-4 py-2.5 bg-[var(--surface)] border-t border-[var(--line)]">
					<button
						type="button"
						disabled={isBusy}
						onClick={handleClose}
						className="enikk-btn enikk-btn-sm"
					>
						Close
					</button>
				</div>
			</div>
		</dialog>
	);
}
