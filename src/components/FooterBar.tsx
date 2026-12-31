import {
	AlertTriangle,
	CheckCircle2,
	Database,
	Disc3,
	HardDrive,
	Loader2,
	Pause,
	PauseCircle,
	Play,
} from "lucide-react";
import { useEffect, useState } from "react";
import { type CacheStats, getCacheStats } from "../services/modelCache";
import { useAudioStore } from "../store/useAudioStore";
import { useAutosaveStore } from "../store/useAutosaveStore";
import { useStudioStore } from "../store/useStudioStore";
import { formatRelativeTime } from "./AutosaveModal";

function formatBytes(bytes: number): string {
	if (bytes <= 0) return "0 MB";
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function FooterBar({ onOpenAutosave }: { onOpenAutosave?: () => void }) {
	const theme = useStudioStore((s) => s.theme);
	const toggleTheme = useStudioStore((s) => s.toggleTheme);
	const catalogStatus = useStudioStore((s) => s.catalogStatus);
	const runtime = useStudioStore((s) => s.runtime);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);

	const activeTrack = useAudioStore((s) => s.activeTrack);
	const playing = useAudioStore((s) => s.playing);
	const setPlaying = useAudioStore((s) => s.setPlaying);

	const autosaveStatus = useAutosaveStore((s) => s.status);
	const autosaveLastSavedAt = useAutosaveStore((s) => s.lastSavedAt);
	const autosaveLastError = useAutosaveStore((s) => s.lastError);
	const autosaveEnabled = useAutosaveStore((s) => s.enabled);

	const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
	const [now, setNow] = useState(() => Date.now());

	const loadedSlotsCount = Object.values(runtime).filter((r) => r.status === "ready").length;

	useEffect(() => {
		const timer = window.setInterval(() => setNow(Date.now()), 30_000);
		return () => window.clearInterval(timer);
	}, []);

	useEffect(() => {
		let cancelled = false;
		void getCacheStats()
			.then((stats) => {
				if (!cancelled) setCacheStats(stats);
			})
			.catch(() => {});
		return () => {
			cancelled = true;
		};
	}, [loadedSlotsCount]);

	return (
		<footer className="site-footer">
			{/* Left Attribution */}
			<div className="flex min-w-0 items-center gap-2 truncate">
				<span className="truncate font-semibold tracking-[0.04em] text-[var(--text)]">
					ENIKK CHIBI RIG STUDIO
				</span>
				<span className="hidden text-[var(--line)] sm:inline" aria-hidden="true">
					·
				</span>
				<span className="hidden truncate sm:inline">
					Assets streamed directly to browser from NKAS
				</span>
				<span className="hidden text-[var(--line)] md:inline" aria-hidden="true">
					·
				</span>
				<span className="hidden shrink-0 md:inline">© SHIFT UP (Fan Tool)</span>
				<span className="hidden text-[var(--line)] md:inline" aria-hidden="true">
					·
				</span>
				<a
					href="https://github.com/FutureDeveloperZ/Chibi-Studio"
					target="_blank"
					rel="noopener noreferrer"
					className="hidden shrink-0 text-[var(--muted)] no-underline transition hover:text-[var(--accent)] md:inline"
				>
					GitHub
				</a>
			</div>

			{/* Right: Live BGM Mini-Pill + Cache Indicator + Enikk Theme Secret Toggle */}
			<div className="flex shrink-0 items-center gap-2.5">
				{activeTrack && (
					<div className="inline-flex max-w-[240px] items-center gap-1 rounded-[4px] border border-[var(--line)] bg-[var(--panel-subtle)] px-1.5 py-0.5 text-[10.5px]">
						<button
							type="button"
							onClick={() => setPlaying(!playing)}
							title={playing ? "Pause BGM" : "Play BGM"}
							aria-label={playing ? "Pause BGM" : "Play BGM"}
							className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-[var(--accent)] hover:bg-black/15"
						>
							{playing ? <Pause size={10} /> : <Play size={10} />}
						</button>
						<button
							type="button"
							onClick={() => setMusicOpen(true)}
							title={`Open Jukebox — ${activeTrack.name} (${activeTrack.albumName})`}
							className="inline-flex min-w-0 items-center gap-1 truncate text-left text-[var(--text)] hover:text-[var(--accent)]"
						>
							<Disc3
								size={11}
								className={`shrink-0 text-[var(--cyan)] ${playing ? "animate-spin" : ""}`}
							/>
							<span className="truncate font-semibold">{activeTrack.name}</span>
						</button>
					</div>
				)}

				<button
					type="button"
					onClick={onOpenAutosave}
					className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[10.5px] transition ${
						autosaveStatus === "error"
							? "border-[var(--danger)]/50 bg-[var(--danger-soft)] text-[var(--danger)]"
							: autosaveStatus === "dirty"
								? "border-[var(--accent)]/50 bg-[var(--panel-subtle)] text-[var(--accent)]"
								: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:border-[var(--cyan)]/60 hover:text-[var(--text)]"
					}`}
					title={
						autosaveLastError
							? `Browser Auto-Save error: ${autosaveLastError}`
							: autosaveLastSavedAt
								? `Browser Auto-Save · Last saved ${new Date(autosaveLastSavedAt).toLocaleString()} — click for history`
								: "Browser Auto-Save & Recovery History"
					}
				>
					{autosaveStatus === "saving" ? (
						<Loader2 size={11} className="animate-spin text-[var(--cyan)] shrink-0" />
					) : autosaveStatus === "error" ? (
						<AlertTriangle size={11} className="text-[var(--danger)] shrink-0" />
					) : !autosaveEnabled || autosaveStatus === "paused" ? (
						<PauseCircle size={11} className="text-[var(--muted)] shrink-0" />
					) : autosaveStatus === "dirty" ? (
						<span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)] shrink-0" />
					) : autosaveLastSavedAt ? (
						<CheckCircle2 size={11} className="text-[var(--ok)] shrink-0" />
					) : (
						<HardDrive size={11} className="text-[var(--cyan)] shrink-0" />
					)}
					<span className="enikk-mono font-semibold">
						{autosaveStatus === "saving"
							? "Saving…"
							: autosaveStatus === "error"
								? "Save error"
								: !autosaveEnabled || autosaveStatus === "paused"
									? "Auto-save off"
									: autosaveStatus === "dirty"
										? "Unsaved edits"
										: autosaveLastSavedAt
											? `Saved ${formatRelativeTime(autosaveLastSavedAt, now)}`
											: "Auto-save on"}
					</span>
				</button>

				<div
					className="hidden items-center gap-1 text-[10.5px] sm:inline-flex"
					title={
						cacheStats
							? `IndexedDB SDP cache: ${cacheStats.count} packs (${formatBytes(cacheStats.bytes)} / ${formatBytes(cacheStats.limitBytes)})`
							: "Browser IndexedDB cache for NKAS chibi packs"
					}
				>
					<Database
						size={11}
						className={
							catalogStatus === "ready"
								? "text-[var(--ok)]"
								: catalogStatus === "error"
									? "text-[var(--danger)]"
									: "text-[var(--muted)]"
						}
					/>
					<span className="enikk-mono">
						{cacheStats && cacheStats.count > 0
							? `Cache: ${cacheStats.count} · ${formatBytes(cacheStats.bytes)}`
							: catalogStatus === "ready"
								? "Cache Ready"
								: catalogStatus === "loading"
									? "Syncing NKAS…"
									: "Cache Idle"}
					</span>
				</div>

				<button
					type="button"
					onClick={toggleTheme}
					className="theme-secret-toggle"
					title={`Switch to ${theme === "black" ? "Light" : "Black"} Enikk theme`}
					aria-label={`Switch to ${theme === "black" ? "Light" : "Black"} theme`}
				>
					<span className="theme-secret-mark" aria-hidden="true" />
				</button>
			</div>
		</footer>
	);
}
