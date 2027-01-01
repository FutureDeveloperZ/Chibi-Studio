import {
	AlertTriangle,
	CheckCircle2,
	Download,
	FileArchive,
	Film,
	Loader2,
	SlidersHorizontal,
	Volume2,
	X,
	XCircle,
} from "lucide-react";
import { useEffect, useRef } from "react";
import { formatBytes } from "../export/exportSpec";
import { useExportStore } from "../store/useExportStore";
import type { ExportFormat } from "../types/studio";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "./dialogBackdrop";
import { CHECKERBOARD_STYLE, formatLength } from "./export/exportOptions";
import { ExportWindow } from "./export/ExportWindow";

const FORMAT_LABELS: Record<ExportFormat, string> = {
	still: "Picture export",
	gif: "GIF export",
	mp4: "MP4 video export",
	webm: "WebM video export",
	png: "Frames ZIP export",
	wav: "Sound export",
};

export function ExportModal() {
	const open = useExportStore((s) => s.open);
	const running = useExportStore((s) => s.running);
	const format = useExportStore((s) => s.format);
	const phase = useExportStore((s) => s.phase);
	const currentFrame = useExportStore((s) => s.currentFrame);
	const totalFrames = useExportStore((s) => s.totalFrames);
	const progress = useExportStore((s) => s.progress);
	const error = useExportStore((s) => s.error);
	const result = useExportStore((s) => s.result);
	const cancelJob = useExportStore((s) => s.cancelJob);
	const closeModal = useExportStore((s) => s.closeModal);
	const setSetupOpen = useExportStore((s) => s.setSetupOpen);

	const dialogRef = useRef<HTMLDialogElement>(null);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open]);

	const handleClose = () => {
		void closeDialogWithMotion(dialogRef.current);
	};

	const handleChangeOptions = () => {
		closeModal();
		setSetupOpen(true);
	};

	const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
	const title = format ? FORMAT_LABELS[format] : "Studio export";

	return (
		<>
			<ExportWindow />

			<dialog
				ref={dialogRef}
				className="!w-[min(640px,calc(100%-24px))] !max-h-[min(88vh,740px)] max-sm:!max-h-[calc(100dvh-24px)]"
				onClick={(e) => dismissDialogOnBackdrop(e)}
				onCancel={cancelDialogWithMotion}
				onClose={() => {
					if (useExportStore.getState().open) {
						closeModal();
					}
				}}
			>
				<div className="flex flex-col max-h-[min(88vh,740px)] max-sm:max-h-[calc(100dvh-26px)] max-sm:[overflow-wrap:anywhere]">
					{/* Enikk Blue Masthead */}
					<div className="enikk-masthead shrink-0">
						<div className="flex items-center gap-2.5">
							{format === "wav" ? (
								<Volume2 className="w-4 h-4 text-white/90" />
							) : (
								<Film className="w-4 h-4 text-white/90" />
							)}
							<h2 className="!normal-case">{title}</h2>
						</div>
						<button
							type="button"
							onClick={handleClose}
							aria-label="Close export modal"
							className="w-8 h-8 max-sm:!size-11 max-sm:shrink-0 grid place-items-center rounded bg-black/25 hover:bg-black/45 text-white border border-white/25 transition-colors"
						>
							<X className="w-4 h-4" />
						</button>
					</div>

					{/* Body */}
					<div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-4">
						{/* Running State */}
						{running && (
							<div className="flex flex-col gap-3 py-4">
								<div className="flex items-center justify-between gap-2">
									<span className="inline-flex items-center gap-2 text-[13px] font-bold">
										<Loader2 className="w-4 h-4 animate-spin text-[var(--cyan)]" />
										{phase || "Capturing frames..."}
									</span>
									<span className="enikk-mono text-[12px] font-bold text-[var(--accent)]">
										{pct}%
									</span>
								</div>

								{/* Progress Track */}
								<div className="h-3 rounded bg-[var(--panel-subtle)] border border-[var(--line)] overflow-hidden">
									<div
										className="h-full bg-gradient-to-r from-[var(--cyan)] to-[var(--accent)] transition-all duration-150"
										style={{ width: `${pct}%` }}
									/>
								</div>

								<div className="flex max-sm:flex-wrap items-center justify-between text-[12px] text-[var(--muted)] enikk-mono">
									<span>
										{format === "wav"
											? "Mixing audio"
											: totalFrames > 1
												? `Frame ${Math.min(currentFrame, totalFrames)} / ${totalFrames}`
												: "Rendering frame"}
									</span>
									<span>Deterministic capture</span>
								</div>

								<div className="pt-2 flex justify-end">
									<button
										type="button"
										onClick={cancelJob}
										className="enikk-btn enikk-btn-danger"
									>
										<XCircle className="w-4 h-4" />
										Cancel export
									</button>
								</div>
							</div>
						)}

						{/* Error State */}
						{!running && error && (
							<div className="enikk-subcard p-4 border-[var(--danger)] flex flex-col gap-3">
								<div className="flex items-start gap-2.5 text-[var(--danger)]">
									<AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
									<div className="flex flex-col gap-1">
										<span className="font-bold text-[13.5px]">Export failed</span>
										<p className="m-0 text-[12.5px] text-[var(--text)] break-words">
											{error}
										</p>
									</div>
								</div>
								<div className="flex max-sm:flex-wrap justify-end gap-2">
									<button type="button" onClick={handleChangeOptions} className="enikk-btn">
										<SlidersHorizontal className="w-3.5 h-3.5" />
										Change options
									</button>
									<button type="button" onClick={handleClose} className="enikk-btn">
										Close
									</button>
								</div>
							</div>
						)}

						{/* Cancelled State (no error, no result, not running) */}
						{!running && !error && !result && (
							<div className="enikk-subcard p-4 flex flex-col items-center gap-3 text-center">
								<span className="text-[13px] font-bold text-[var(--muted)]">
									{phase || "Export cancelled."}
								</span>
								<div className="flex max-sm:flex-wrap items-center gap-2">
									<button
										type="button"
										onClick={handleChangeOptions}
										className="enikk-btn enikk-btn-sm"
									>
										<SlidersHorizontal className="w-3.5 h-3.5" />
										Change options
									</button>
									<button type="button" onClick={handleClose} className="enikk-btn enikk-btn-sm">
										Close
									</button>
								</div>
							</div>
						)}

						{/* Complete State */}
						{!running && !error && result && (
							<div className="flex flex-col gap-3.5">
								<div className="flex items-center gap-2 text-[var(--ok)] text-[13px] font-bold">
									<CheckCircle2 className="w-4 h-4 shrink-0" />
									<span className="truncate">Export ready: {result.filename}</span>
								</div>

								{/* Preview Container */}
								{(result.format === "still" || result.format === "gif") && (
									<div
										style={CHECKERBOARD_STYLE}
										className="rounded-md border border-[var(--card-border)] p-3 flex items-center justify-center max-h-[360px] overflow-hidden"
									>
										<img
											src={result.url}
											alt={result.filename}
											className="max-w-full max-h-[330px] object-contain rounded"
										/>
									</div>
								)}

								{(result.format === "mp4" || result.format === "webm") && (
									<div
										style={result.format === "webm" ? CHECKERBOARD_STYLE : undefined}
										className={`rounded-md border border-[var(--card-border)] p-2 flex items-center justify-center max-h-[360px] overflow-hidden ${
											result.format === "mp4" ? "bg-[var(--ink)]/60" : ""
										}`}
									>
										<video
											src={result.url}
											controls
											loop
											autoPlay
											muted
											playsInline
											className="max-w-full max-h-[336px] object-contain rounded"
										/>
									</div>
								)}

								{result.format === "png" && (
									<div className="enikk-subcard p-5 flex flex-col items-center gap-2 text-center">
										<div className="w-12 h-12 rounded-lg bg-[var(--cyan-soft)] border border-[var(--cyan)]/40 text-[var(--cyan)] grid place-items-center">
											<FileArchive className="w-6 h-6" />
										</div>
										<div className="text-[14px] font-bold">{result.filename}</div>
										<p className="m-0 text-[12px] text-[var(--muted)]">
											{result.frames} lossless PNG frame{result.frames === 1 ? "" : "s"} bundled
											in a ZIP archive.
										</p>
									</div>
								)}

								{result.format === "wav" && (
									<div className="enikk-subcard p-4 flex flex-col gap-3">
										<div className="flex items-center gap-3">
											<div className="w-10 h-10 rounded-lg bg-[var(--cyan-soft)] border border-[var(--cyan)]/40 text-[var(--cyan)] grid place-items-center shrink-0">
												<Volume2 className="w-5 h-5" />
											</div>
											<div className="min-w-0">
												<div className="text-[13.5px] font-bold truncate">{result.filename}</div>
												<div className="text-[11.5px] text-[var(--muted)]">
													48 kHz stereo WAV
												</div>
											</div>
										</div>
										<audio controls src={result.url} className="w-full" />
									</div>
								)}

								{/* Metadata Chips */}
								<div className="flex flex-wrap items-center gap-1.5">
									{result.format !== "wav" && (
										<span className="enikk-mono text-[11px] px-2 py-1 rounded border border-[var(--line)] bg-[var(--panel-subtle)]">
											{result.width}×{result.height} px
										</span>
									)}
									<span className="enikk-mono text-[11px] px-2 py-1 rounded border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--accent)] font-bold">
										{formatBytes(result.bytes)}
									</span>
									{result.format !== "wav" && (
										<span className="enikk-mono text-[11px] px-2 py-1 rounded border border-[var(--line)] bg-[var(--panel-subtle)]">
											{result.frames} {result.frames === 1 ? "frame" : "frames"}
										</span>
									)}
									{result.durationSec > 0 && (
										<span className="enikk-mono text-[11px] px-2 py-1 rounded border border-[var(--line)] bg-[var(--panel-subtle)]">
											{formatLength(result.durationSec)}
										</span>
									)}
								</div>

								{/* Actions */}
								<div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[var(--line)]">
									<button
										type="button"
										onClick={handleChangeOptions}
										className="enikk-btn mr-auto"
									>
										<SlidersHorizontal className="w-3.5 h-3.5" />
										Change options
									</button>
									<button type="button" onClick={handleClose} className="enikk-btn">
										Close
									</button>
									<a
										href={result.url}
										download={result.filename}
										className="enikk-btn enikk-btn-accent no-underline"
									>
										<Download className="w-4 h-4" />
										Download {result.format.toUpperCase()}
									</a>
								</div>
							</div>
						)}
					</div>
				</div>
			</dialog>
		</>
	);
}
