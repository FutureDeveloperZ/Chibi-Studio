import {
	Disc3,
	Download,
	Moon,
	Music,
	Music2,
	Pause,
	Play,
	RotateCcw,
	SlidersHorizontal,
	Sun,
	UserSquare2,
	X,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { BUILT_IN_DANCES } from "../../engine/BuiltInDances";
import { useAudioStore } from "../../store/useAudioStore";
import { useStudioStore } from "../../store/useStudioStore";
import { MobileCharacterSheet } from "./MobileCharacterSheet";
import { MobileDanceSheet } from "./MobileDanceSheet";
import { MobileSaveSheet } from "./MobileSaveSheet";

type MobileSheetKind = "dances" | "chibi" | "save" | null;

const SHEET_TITLES: Record<Exclude<MobileSheetKind, null>, string> = {
	dances: "Dances",
	chibi: "Chibi & backdrop",
	save: "Save & export",
};

export function MobileSimpleShell({
	onOpenAutosave,
}: {
	onOpenAutosave: () => void;
}) {
	const theme = useStudioStore((s) => s.theme);
	const toggleTheme = useStudioStore((s) => s.toggleTheme);
	const setMobileMode = useStudioStore((s) => s.setMobileMode);
	const playing = useStudioStore((s) => s.timeline.playing);
	const updateTimeline = useStudioStore((s) => s.updateTimeline);
	const seekTimeline = useStudioStore((s) => s.seekTimeline);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);
	const musicOpen = useStudioStore((s) => s.ui.musicOpen);

	const activeActorName = useStudioStore((s) => {
		const slot = s.slots.find((sl) => sl.id === s.activeId) ?? s.slots[0];
		if (!slot) return "Chibi";
		return s.variantMap[slot.actor]?.baseName ?? s.localModels[slot.actor]?.name ?? slot.actor;
	});

	const activeDanceName = useStudioStore((s) => {
		const slot = s.slots.find((sl) => sl.id === s.activeId) ?? s.slots[0];
		if (!slot) return null;
		const dance =
			BUILT_IN_DANCES.find((d) => d.id === slot.motion) ??
			s.userDances.find((d) => d.id === slot.motion);
		return dance?.name ?? null;
	});

	const bgmPlaying = useAudioStore((s) => s.playing);

	const [sheet, setSheet] = useState<MobileSheetKind>(null);
	const [toast, setToast] = useState<{ message: string; tone: "ok" | "error" } | null>(null);
	const toastTimerRef = useRef<number | null>(null);

	const notify = useCallback((message: string, tone: "ok" | "error" = "ok") => {
		setToast({ message, tone });
		if (toastTimerRef.current !== null) {
			window.clearTimeout(toastTimerRef.current);
		}
		toastTimerRef.current = window.setTimeout(() => {
			setToast(null);
			toastTimerRef.current = null;
		}, 2400);
	}, []);

	useEffect(() => {
		return () => {
			if (toastTimerRef.current !== null) {
				window.clearTimeout(toastTimerRef.current);
			}
		};
	}, []);

	const togglePlay = () => {
		const tl = useStudioStore.getState().timeline;
		if (!tl.playing && tl.time >= tl.trimEnd - 0.005) {
			seekTimeline(tl.trimStart);
		}
		updateTimeline({ playing: !tl.playing });
	};

	const toggleSheet = (kind: Exclude<MobileSheetKind, null>) => {
		setSheet((prev) => (prev === kind ? null : kind));
	};

	return (
		<>
			{/* Floating Top Bar */}
			<header className="mobile-simple-topbar">
				<div className="mobile-brand-pill">
					<img
						src="/assets/avatar.png"
						alt="Enikk"
						width={26}
						height={26}
						className="h-[26px] w-[26px] shrink-0 rounded-[6px] border border-[var(--card-border)] object-cover"
					/>
					<div className="min-w-0 leading-tight">
						<div className="font-['NIKKE_Inter',sans-serif] text-[13px] font-bold tracking-[0.04em] text-[var(--text)]">
							ENIKK
						</div>
						<div className="truncate text-[11px] text-[var(--muted)]">
							{activeDanceName ? `${activeActorName} · ${activeDanceName}` : activeActorName}
						</div>
					</div>
				</div>

				<div className="mobile-top-actions">
					<button
						type="button"
						onClick={toggleTheme}
						aria-label={`Switch to ${theme === "black" ? "light" : "dark"} theme`}
						className="mobile-icon-pill"
					>
						{theme === "black" ? <Sun size={18} /> : <Moon size={18} />}
					</button>

					<button
						type="button"
						onClick={() => setMobileMode("advanced")}
						className="mobile-mode-switch"
						title="Switch to full Advanced Studio UI"
					>
						<SlidersHorizontal size={15} />
						<span>Advanced</span>
					</button>
				</div>
			</header>

			{/* Toast Feedback */}
			{toast && (
				<div
					role="status"
					aria-live="polite"
					className={`mobile-toast ${toast.tone === "error" ? "is-error" : "is-ok"}`}
				>
					{toast.message}
				</div>
			)}

			{/* Floating Stage Controls (hidden while a sheet is open) */}
			{sheet === null && (
				<div className="mobile-stage-controls" role="toolbar" aria-label="Stage controls">
					<button
						type="button"
						onClick={togglePlay}
						aria-label={playing ? "Pause animation" : "Play animation"}
						className="mobile-stage-btn is-primary"
					>
						{playing ? <Pause size={16} /> : <Play size={16} className="translate-x-[1px]" />}
						<span>{playing ? "Pause" : "Play"}</span>
					</button>

					<button
						type="button"
						onClick={() => triggerCameraPreset("reset")}
						aria-label="Reset camera"
						className="mobile-stage-btn"
					>
						<RotateCcw size={16} />
					</button>

					<button
						type="button"
						onClick={() => setMusicOpen(!musicOpen)}
						aria-pressed={musicOpen}
						aria-label="Open music jukebox"
						className={`mobile-stage-btn ${bgmPlaying || musicOpen ? "is-active" : ""}`}
					>
						{bgmPlaying ? (
							<Disc3 size={17} className="animate-spin" />
						) : (
							<Music size={16} />
						)}
					</button>
				</div>
			)}

			{/* Bottom Sheet */}
			{sheet !== null && (
				<>
					<div
						className="mobile-sheet-backdrop"
						onClick={() => setSheet(null)}
						aria-hidden="true"
					/>
					<section
						role="dialog"
						aria-label={SHEET_TITLES[sheet]}
						className="mobile-sheet"
					>
						<div className="mobile-sheet-handle-row" onClick={() => setSheet(null)}>
							<span className="mobile-sheet-handle" />
						</div>
						<div className="mobile-sheet-header">
							<h2 className="mobile-sheet-title">{SHEET_TITLES[sheet]}</h2>
							<button
								type="button"
								onClick={() => setSheet(null)}
								aria-label={`Close ${SHEET_TITLES[sheet]}`}
								className="inline-grid h-9 w-9 place-items-center rounded-[8px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)]"
							>
								<X size={17} />
							</button>
						</div>
						<div className="mobile-sheet-body">
							{sheet === "dances" && <MobileDanceSheet onNotify={notify} />}
							{sheet === "chibi" && <MobileCharacterSheet onNotify={notify} />}
							{sheet === "save" && (
								<MobileSaveSheet
									onCloseSheet={() => setSheet(null)}
									onOpenAutosave={onOpenAutosave}
									onNotify={notify}
								/>
							)}
						</div>
					</section>
				</>
			)}

			{/* Bottom Thumb-Zone Navigation Dock */}
			<nav className="mobile-bottom-dock" aria-label="Simple studio controls">
				<button
					type="button"
					onClick={() => toggleSheet("dances")}
					aria-pressed={sheet === "dances"}
					className="mobile-dock-btn"
				>
					<Music2 size={20} />
					<span>Dances</span>
				</button>

				<button
					type="button"
					onClick={() => toggleSheet("chibi")}
					aria-pressed={sheet === "chibi"}
					className="mobile-dock-btn"
				>
					<UserSquare2 size={20} />
					<span>Chibi</span>
				</button>

				<button
					type="button"
					onClick={() => toggleSheet("save")}
					aria-pressed={sheet === "save"}
					className="mobile-dock-btn"
				>
					<Download size={20} />
					<span>Save</span>
				</button>
			</nav>
		</>
	);
}
