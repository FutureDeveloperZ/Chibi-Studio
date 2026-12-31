import {
	AlertTriangle,
	BookmarkPlus,
	CheckCircle2,
	Clock,
	Disc3,
	Film,
	HardDrive,
	History,
	Image as ImageIcon,
	Loader2,
	Package,
	PauseCircle,
	RotateCcw,
	Save,
	Trash2,
	Users,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { autosaveStorage } from "../services/autosaveStorage";
import { useAutosaveStore } from "../store/useAutosaveStore";
import { useScenePackageStore } from "../store/useScenePackageStore";
import { useStudioStore } from "../store/useStudioStore";
import type { AutosaveSnapshotMeta } from "../types/autosave";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "./dialogBackdrop";

export function formatRelativeTime(timestamp: number | null, now = Date.now()): string {
	if (!timestamp) return "Never";
	const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
	if (diffSec < 10) return "Just now";
	if (diffSec < 60) return `${diffSec}s ago`;
	const diffMin = Math.floor(diffSec / 60);
	if (diffMin < 60) return `${diffMin}m ago`;
	const diffHr = Math.floor(diffMin / 60);
	if (diffHr < 24) return `${diffHr}h ago`;
	const diffDay = Math.floor(diffHr / 24);
	return `${diffDay}d ago`;
}

function formatBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function SnapshotThumbnail({ meta }: { meta: AutosaveSnapshotMeta }) {
	const [url, setUrl] = useState<string | null>(null);

	useEffect(() => {
		if (!meta.hasThumbnail) {
			setUrl(null);
			return;
		}
		let cancelled = false;
		let objectUrl: string | null = null;
		void autosaveStorage.getSnapshot(meta.id).then((rec) => {
			if (cancelled || !rec?.thumbnailBlob) return;
			objectUrl = URL.createObjectURL(rec.thumbnailBlob);
			setUrl(objectUrl);
		});
		return () => {
			cancelled = true;
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	}, [meta.id, meta.hasThumbnail, meta.savedAt]);

	return (
		<div className="w-[88px] h-[52px] rounded-[4px] border border-[var(--line)] bg-[var(--panel-subtle)] overflow-hidden grid place-items-center shrink-0">
			{url ? (
				<img src={url} alt={meta.label} className="w-full h-full object-cover" />
			) : (
				<ImageIcon className="w-4 h-4 text-[var(--muted)] opacity-50" />
			)}
		</div>
	);
}

interface AutosaveModalProps {
	open: boolean;
	onClose: () => void;
}

export function AutosaveModal({ open, onClose }: AutosaveModalProps) {
	const enabled = useAutosaveStore((s) => s.enabled);
	const available = useAutosaveStore((s) => s.available);
	const status = useAutosaveStore((s) => s.status);
	const lastSavedAt = useAutosaveStore((s) => s.lastSavedAt);
	const lastError = useAutosaveStore((s) => s.lastError);
	const snapshots = useAutosaveStore((s) => s.snapshots);
	const stats = useAutosaveStore((s) => s.stats);
	const restoring = useAutosaveStore((s) => s.restoring);

	const setEnabled = useAutosaveStore((s) => s.setEnabled);
	const saveNow = useAutosaveStore((s) => s.saveNow);
	const createCheckpoint = useAutosaveStore((s) => s.createCheckpoint);
	const restoreSnapshot = useAutosaveStore((s) => s.restoreSnapshot);
	const deleteSnapshot = useAutosaveStore((s) => s.deleteSnapshot);
	const clearAll = useAutosaveStore((s) => s.clearAll);
	const refreshHistory = useAutosaveStore((s) => s.refreshHistory);

	const dialogRef = useRef<HTMLDialogElement>(null);
	const [checkpointLabel, setCheckpointLabel] = useState("");
	const [busyId, setBusyId] = useState<string | null>(null);
	const [confirmClear, setConfirmClear] = useState(false);
	const [now, setNow] = useState(() => Date.now());

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
			setConfirmClear(false);
			setNow(Date.now());
			void refreshHistory().catch(() => {});
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open, refreshHistory]);

	useEffect(() => {
		if (!open) return;
		const timer = window.setInterval(() => setNow(Date.now()), 15_000);
		return () => window.clearInterval(timer);
	}, [open]);

	const handleClose = () => {
		if (restoring) return;
		void closeDialogWithMotion(dialogRef.current);
	};

	const handleSaveNow = async () => {
		setBusyId("saveNow");
		try {
			await saveNow("manual");
			useStudioStore.getState().notify("ok", "Browser auto-save updated");
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Could not save in browser");
		} finally {
			setBusyId(null);
		}
	};

	const handleCreateCheckpoint = async () => {
		setBusyId("checkpoint");
		try {
			await createCheckpoint(checkpointLabel.trim() || undefined);
			setCheckpointLabel("");
			useStudioStore.getState().notify("ok", "Recovery checkpoint pinned");
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Could not create checkpoint");
		} finally {
			setBusyId(null);
		}
	};

	const handleRestore = async (meta: AutosaveSnapshotMeta) => {
		setBusyId(meta.id);
		try {
			const res = await restoreSnapshot(meta.id);
			const warnSuffix =
				res.warnings.length > 0 ? ` (${res.warnings.length} warning${res.warnings.length === 1 ? "" : "s"})` : "";
			useStudioStore.getState().notify("ok", `Restored "${res.meta.label}"${warnSuffix}`);
			void closeDialogWithMotion(dialogRef.current);
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Failed to restore snapshot");
		} finally {
			setBusyId(null);
		}
	};

	const handleDelete = async (id: string) => {
		setBusyId(id);
		try {
			await deleteSnapshot(id);
		} finally {
			setBusyId(null);
		}
	};

	const handleClearAll = async () => {
		if (!confirmClear) {
			setConfirmClear(true);
			return;
		}
		setBusyId("clearAll");
		try {
			await clearAll();
			setConfirmClear(false);
			useStudioStore.getState().notify("ok", "Cleared browser auto-save history");
		} finally {
			setBusyId(null);
		}
	};

	const handleOpenExportCstudio = () => {
		void closeDialogWithMotion(dialogRef.current).then(() => {
			useScenePackageStore.getState().openModal("save");
		});
	};

	return (
		<dialog
			ref={dialogRef}
			className="!w-[min(720px,calc(100%-24px))] !max-h-[min(88vh,740px)]"
			onClick={(e) => {
				if (!restoring) dismissDialogOnBackdrop(e);
			}}
			onCancel={(e) => {
				if (restoring) {
					e.preventDefault();
					return;
				}
				cancelDialogWithMotion(e);
			}}
			onClose={() => {
				if (open) onClose();
			}}
		>
			<div className="flex flex-col max-h-[min(88vh,740px)]">
				{/* Enikk Masthead */}
				<div className="enikk-masthead shrink-0">
					<div className="flex items-center gap-2.5 min-w-0">
						<History className="w-4 h-4 text-white/90 shrink-0" />
						<h2 className="truncate">BROWSER AUTO-SAVE // RECOVERY</h2>
					</div>
					<button
						type="button"
						disabled={restoring}
						onClick={handleClose}
						aria-label="Close Auto-Save dialog"
						className="w-8 h-8 grid place-items-center rounded bg-black/25 hover:bg-black/45 text-white border border-white/25 transition-colors disabled:opacity-40"
					>
						<X className="w-4 h-4" />
					</button>
				</div>

				{/* Top Settings & Quick Actions */}
				<div className="p-4 bg-[var(--surface)] border-b border-[var(--line)] flex flex-col gap-3 shrink-0">
					<div className="flex flex-wrap items-center justify-between gap-3">
						<label className="flex items-center gap-2.5 cursor-pointer select-none">
							<input
								type="checkbox"
								checked={enabled}
								disabled={!available}
								onChange={(e) => setEnabled(e.target.checked)}
								className="h-4 w-4 accent-[var(--accent)]"
							/>
							<div>
								<div className="text-[13px] font-bold text-[var(--text)] leading-tight">
									Automatic Browser Save
								</div>
								<div className="text-[11.5px] text-[var(--muted)]">
									{!available
										? "IndexedDB storage is unavailable in this browser window."
										: enabled
											? "Saves edits locally after a short pause and before closing the tab."
											: "Paused — edits won't be saved automatically until re-enabled."}
								</div>
							</div>
						</label>

						<div className="flex items-center gap-2 shrink-0">
							<span className="enikk-mono inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-1 text-[10.5px] text-[var(--muted)]">
								<HardDrive className="w-3 h-3 text-[var(--cyan)]" />
								{stats.snapshotCount} saved · {formatBytes(stats.totalBytes)}
							</span>
						</div>
					</div>

					{/* Pin Checkpoint + Save Now Bar */}
					<div className="flex flex-wrap items-center gap-2">
						<input
							type="text"
							value={checkpointLabel}
							disabled={!available || busyId !== null}
							onChange={(e) => setCheckpointLabel(e.target.value)}
							onKeyDown={(e) => {
								if (e.key === "Enter") void handleCreateCheckpoint();
							}}
							placeholder="Optional checkpoint label (e.g. Before camera edits)…"
							className="enikk-input flex-1 min-w-[200px] !min-h-[34px] !py-1 !text-[12.5px]"
						/>
						<button
							type="button"
							disabled={!available || busyId !== null}
							onClick={() => void handleCreateCheckpoint()}
							className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[34px]"
							title="Pin a named recovery checkpoint with a viewport thumbnail"
						>
							{busyId === "checkpoint" ? (
								<Loader2 className="w-3.5 h-3.5 animate-spin" />
							) : (
								<BookmarkPlus className="w-3.5 h-3.5" />
							)}
							Pin Checkpoint
						</button>
						<button
							type="button"
							disabled={!available || busyId !== null}
							onClick={() => void handleSaveNow()}
							className="enikk-btn enikk-btn-sm !min-h-[34px]"
							title="Update the live browser auto-save right now"
						>
							{busyId === "saveNow" || status === "saving" ? (
								<Loader2 className="w-3.5 h-3.5 animate-spin" />
							) : (
								<Save className="w-3.5 h-3.5" />
							)}
							Save Now
						</button>
					</div>

					{lastError && (
						<div className="rounded-[5px] border border-[var(--danger)] bg-[var(--danger-soft)] px-3 py-2 flex items-start gap-2 text-[12px] text-[var(--danger)]">
							<AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
							<span className="flex-1 min-w-0 break-words">{lastError}</span>
						</div>
					)}
				</div>

				{/* Snapshot History List */}
				<div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-2">
					<div className="flex items-center justify-between gap-2 mb-0.5">
						<span className="diamond-heading">Recovery Points</span>
						<span className="enikk-mono text-[10.5px] text-[var(--muted)]">
							{status === "paused" ? (
								<span className="inline-flex items-center gap-1">
									<PauseCircle className="w-3 h-3" /> Paused
								</span>
							) : lastSavedAt ? (
								<span className="inline-flex items-center gap-1 text-[var(--ok)]">
									<CheckCircle2 className="w-3 h-3" /> Last saved{" "}
									{formatRelativeTime(lastSavedAt, now)}
								</span>
							) : (
								"No browser saves yet"
							)}
						</span>
					</div>

					{snapshots.length === 0 ? (
						<div className="enikk-subcard p-6 text-center flex flex-col items-center gap-2 text-[var(--muted)]">
							<Clock className="w-6 h-6 opacity-50" />
							<div className="text-[13px] font-bold text-[var(--text)]">
								No browser recovery points yet
							</div>
							<p className="m-0 text-[12px] max-w-[380px]">
								Make an edit and it will save here automatically, or click{" "}
								<strong>Pin Checkpoint</strong> above to snapshot your current stage.
							</p>
						</div>
					) : (
						snapshots.map((meta) => {
							const isLatest = meta.kind === "latest";
							const isBusy = busyId === meta.id;
							return (
								<div
									key={meta.id}
									className={`enikk-subcard p-2.5 flex items-center gap-3 transition-colors ${
										isLatest ? "border-[var(--cyan)]/50" : ""
									}`}
								>
									<SnapshotThumbnail meta={meta} />

									<div className="min-w-0 flex-1 flex flex-col gap-1">
										<div className="flex items-center gap-2 min-w-0">
											<span className="text-[13px] font-bold text-[var(--text)] truncate">
												{meta.label}
											</span>
											{isLatest ? (
												<span className="enikk-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-[var(--cyan-soft)] text-[var(--cyan)] border border-[var(--cyan)]/35 shrink-0">
													LIVE AUTO-SAVE
												</span>
											) : (
												<span className="enikk-mono text-[9.5px] font-bold px-1.5 py-0.5 rounded bg-[var(--panel-subtle)] text-[var(--muted)] border border-[var(--line)] shrink-0">
													CHECKPOINT
												</span>
											)}
										</div>

										<div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--muted)]">
											<span
												className="enikk-mono text-[var(--text)]"
												title={new Date(meta.savedAt).toLocaleString()}
											>
												{formatRelativeTime(meta.savedAt, now)}
											</span>
											<span className="inline-flex items-center gap-1">
												<Users className="w-3 h-3" />
												{meta.castCount}
											</span>
											{meta.directorCueCount + meta.directorItemCount > 0 && (
												<span className="inline-flex items-center gap-1">
													<Film className="w-3 h-3" />
													{meta.directorCueCount + meta.directorItemCount} timeline
												</span>
											)}
											{meta.jukeboxTrackName && (
												<span className="inline-flex items-center gap-1 truncate max-w-[160px]">
													<Disc3 className="w-3 h-3 text-[var(--cyan)] shrink-0" />
													<span className="truncate">{meta.jukeboxTrackName}</span>
												</span>
											)}
											<span className="enikk-mono">{formatBytes(meta.bytes)}</span>
										</div>
									</div>

									<div className="flex items-center gap-1.5 shrink-0">
										<button
											type="button"
											disabled={busyId !== null || restoring}
											onClick={() => void handleRestore(meta)}
											className="enikk-btn enikk-btn-sm enikk-btn-accent"
											title="Restore this snapshot into the stage"
										>
											{isBusy ? (
												<Loader2 className="w-3.5 h-3.5 animate-spin" />
											) : (
												<RotateCcw className="w-3.5 h-3.5" />
											)}
											Restore
										</button>
										<button
											type="button"
											disabled={busyId !== null || restoring}
											onClick={() => void handleDelete(meta.id)}
											aria-label={`Delete ${meta.label}`}
											title="Delete this recovery point"
											className="enikk-btn enikk-btn-sm enikk-btn-danger !px-2"
										>
											<Trash2 className="w-3.5 h-3.5" />
										</button>
									</div>
								</div>
							);
						})
					)}
				</div>

				{/* Footer */}
				<div className="px-4 py-3 bg-[var(--surface)] border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-2 shrink-0">
					<button
						type="button"
						disabled={snapshots.length === 0 || busyId !== null}
						onClick={() => void handleClearAll()}
						className={`enikk-btn enikk-btn-sm ${
							confirmClear ? "enikk-btn-danger" : ""
						}`}
					>
						<Trash2 className="w-3.5 h-3.5" />
						{confirmClear ? "Click again to clear all" : "Clear Browser Saves"}
					</button>

					<div className="flex items-center gap-2">
						<button
							type="button"
							onClick={handleOpenExportCstudio}
							className="enikk-btn enikk-btn-sm"
							title="Export a portable .cstudio file to disk"
						>
							<Package className="w-3.5 h-3.5 text-[var(--cyan)]" />
							Export .cstudio
						</button>
						<button
							type="button"
							disabled={restoring}
							onClick={handleClose}
							className="enikk-btn enikk-btn-sm"
						>
							Done
						</button>
					</div>
				</div>
			</div>
		</dialog>
	);
}
