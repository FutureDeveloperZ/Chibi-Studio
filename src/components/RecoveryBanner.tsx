import { Disc3, History, Loader2, RotateCcw, Users, X } from "lucide-react";
import { useEffect, useState } from "react";
import { autosaveStorage } from "../services/autosaveStorage";
import { useAutosaveStore } from "../store/useAutosaveStore";
import { useStudioStore } from "../store/useStudioStore";
import { formatRelativeTime } from "./AutosaveModal";

interface RecoveryBannerProps {
	onOpenHistory: () => void;
	placement?: "bottom" | "top";
}

export function RecoveryBanner({ onOpenHistory, placement = "bottom" }: RecoveryBannerProps) {
	const candidate = useAutosaveStore((s) => s.recoveryCandidate);
	const openedWithShareUrl = useAutosaveStore((s) => s.openedWithShareUrl);
	const restoring = useAutosaveStore((s) => s.restoring);
	const restoreSnapshot = useAutosaveStore((s) => s.restoreSnapshot);
	const dismissRecovery = useAutosaveStore((s) => s.dismissRecovery);

	const [thumbUrl, setThumbUrl] = useState<string | null>(null);

	useEffect(() => {
		if (!candidate?.hasThumbnail) {
			setThumbUrl(null);
			return;
		}
		let cancelled = false;
		let url: string | null = null;
		void autosaveStorage.getSnapshot(candidate.id).then((rec) => {
			if (cancelled || !rec?.thumbnailBlob) return;
			url = URL.createObjectURL(rec.thumbnailBlob);
			setThumbUrl(url);
		});
		return () => {
			cancelled = true;
			if (url) URL.revokeObjectURL(url);
		};
	}, [candidate]);

	if (!candidate) return null;

	const handleRestore = async () => {
		try {
			const res = await restoreSnapshot(candidate.id);
			useStudioStore.getState().notify("ok", `Restored "${res.meta.label}"`);
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Could not restore previous session");
		}
	};

	return (
		<div
			role="status"
			aria-live="polite"
			style={{ animation: "notice-arrive 200ms ease-out" }}
			className={`fixed left-1/2 -translate-x-1/2 z-40 w-[min(560px,calc(100%-24px))] rounded-[7px] border border-[var(--cyan)]/60 bg-[var(--panel-glass)] backdrop-blur-md shadow-[var(--shadow-panel)] p-3 flex items-center gap-3 ${
				placement === "top"
					? "top-[calc(62px+env(safe-area-inset-top,0px))]"
					: "bottom-11"
			}`}
		>
			{thumbUrl ? (
				<img
					src={thumbUrl}
					alt={candidate.label}
					className="w-[72px] h-[44px] rounded-[4px] border border-[var(--line)] object-cover shrink-0 hidden sm:block"
				/>
			) : (
				<div className="w-9 h-9 rounded-[5px] border border-[var(--cyan)]/40 bg-[var(--cyan-soft)] text-[var(--cyan)] grid place-items-center shrink-0">
					<History className="w-4 h-4" />
				</div>
			)}

			<div className="min-w-0 flex-1">
				<div className="text-[12.5px] font-bold text-[var(--text)] leading-tight truncate">
					{openedWithShareUrl ? "Previous local session available" : "Resume your last session?"}
				</div>
				<div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--muted)] mt-0.5">
					<span className="font-semibold text-[var(--text)] truncate max-w-[180px]">
						{candidate.label}
					</span>
					<span className="enikk-mono">{formatRelativeTime(candidate.savedAt)}</span>
					<span className="inline-flex items-center gap-0.5">
						<Users className="w-3 h-3" />
						{candidate.castCount}
					</span>
					{candidate.jukeboxTrackName && (
						<span className="hidden sm:inline-flex items-center gap-0.5 truncate max-w-[130px]">
							<Disc3 className="w-3 h-3 text-[var(--cyan)] shrink-0" />
							<span className="truncate">{candidate.jukeboxTrackName}</span>
						</span>
					)}
				</div>
			</div>

			<div className="flex items-center gap-1.5 shrink-0">
				<button
					type="button"
					disabled={restoring}
					onClick={() => void handleRestore()}
					className="enikk-btn enikk-btn-sm enikk-btn-accent"
				>
					{restoring ? (
						<Loader2 className="w-3.5 h-3.5 animate-spin" />
					) : (
						<RotateCcw className="w-3.5 h-3.5" />
					)}
					<span>Restore</span>
				</button>
				<button
					type="button"
					disabled={restoring}
					onClick={onOpenHistory}
					className="enikk-btn enikk-btn-sm hidden sm:inline-flex"
					title="Browse saved checkpoints"
				>
					History
				</button>
				<button
					type="button"
					disabled={restoring}
					onClick={dismissRecovery}
					aria-label="Dismiss recovery prompt"
					title="Start fresh"
					className="w-7 h-7 grid place-items-center rounded-[4px] text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)] transition-colors"
				>
					<X className="w-4 h-4" />
				</button>
			</div>
		</div>
	);
}
