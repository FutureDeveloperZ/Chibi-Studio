import {
	Box,
	Download,
	HelpCircle,
	Image,
	Loader2,
	Moon,
	Music,
	Music2,
	Package,
	PanelLeft,
	PanelRight,
	Play,
	Plus,
	RefreshCw,
	Sparkles,
	Sun,
	Users,
	UserSquare2,
	X,
} from "lucide-react";
import { fetchNkasCatalog } from "../services/nkasCatalog";
import { useAudioStore } from "../store/useAudioStore";
import { useExportStore } from "../store/useExportStore";
import { useMotionStudioStore } from "../store/useMotionStudioStore";
import { useScenePackageStore } from "../store/useScenePackageStore";
import { useStudioStore } from "../store/useStudioStore";
import type { LeftMode } from "../types/studio";

const MODE_ITEMS: { mode: LeftMode; label: string; Icon: typeof Users }[] = [
	{ mode: "characters", label: "Characters", Icon: UserSquare2 },
	{ mode: "motions", label: "Motions", Icon: Play },
	{ mode: "dances", label: "Dances", Icon: Music2 },
	{ mode: "lineup", label: "Squad", Icon: Users },
	{ mode: "props", label: "Props", Icon: Box },
	{ mode: "gallery", label: "Stages", Icon: Image },
];

export function TopBar() {
	const theme = useStudioStore((s) => s.theme);
	const catalogStatus = useStudioStore((s) => s.catalogStatus);
	const catalogError = useStudioStore((s) => s.catalogError);
	const variantsCount = useStudioStore((s) => s.variants.length);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);

	const ui = useStudioStore((s) => s.ui);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);

	const toggleTheme = useStudioStore((s) => s.toggleTheme);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);
	const setLeftOpen = useStudioStore((s) => s.setLeftOpen);
	const setRightOpen = useStudioStore((s) => s.setRightOpen);
	const setWiden = useStudioStore((s) => s.setWiden);
	const setGuideOpen = useStudioStore((s) => s.setGuideOpen);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);
	const setActiveId = useStudioStore((s) => s.setActiveId);
	const addSlot = useStudioStore((s) => s.addSlot);
	const removeSlot = useStudioStore((s) => s.removeSlot);
	const setExportSetupOpen = useExportStore((s) => s.setSetupOpen);
	const openScenePackage = useScenePackageStore((s) => s.openModal);
	const motionOpen = useMotionStudioStore((s) => s.open);
	const openMotionStudio = useMotionStudioStore((s) => s.openStudio);
	const closeMotionStudio = useMotionStudioStore((s) => s.closeStudio);

	const bgmPlaying = useAudioStore((s) => s.playing);
	const activeTrack = useAudioStore((s) => s.activeTrack);

	const handleRetryCatalog = async () => {
		const store = useStudioStore.getState();
		store.setCatalogLoading();
		try {
			const catalog = await fetchNkasCatalog();
			useStudioStore
				.getState()
				.setCatalogReady(catalog.version, catalog.variants, catalog.squads);
		} catch (err) {
			useStudioStore
				.getState()
				.setCatalogError(err instanceof Error ? err.message : "Failed to load NKAS catalog");
		}
	};

	const handleModeSelect = (mode: LeftMode) => {
		if (ui.widen) setWiden(false);
		setLeftMode(mode);
	};

	const handleExportClick = () => {
		setExportSetupOpen(true);
	};

	const handleToggleLeftDrawer = () => {
		if (ui.widen) {
			setWiden(false);
			setLeftOpen(true);
		} else {
			setLeftOpen(!ui.leftOpen);
		}
	};

	const handleToggleRightDrawer = () => {
		if (ui.widen) {
			setWiden(false);
			setRightOpen(true);
		} else {
			setRightOpen(!ui.rightOpen);
		}
	};

	return (
		<header className="site-header">
			{/* Left: Enikk Brand + Live NKAS Catalog Pill */}
			<div className="flex min-w-0 shrink-0 items-center gap-2.5">
				<a
					href="https://enikk.wolfies.org"
					target="_blank"
					rel="noopener noreferrer"
					title="Visit Enikk Website (enikk.wolfies.org)"
					className="group inline-flex items-center gap-2.5 rounded-[5px] py-0.5 pr-1 no-underline transition hover:opacity-85"
				>
					<img
						src="/assets/avatar.png"
						alt="Enikk"
						width={26}
						height={26}
						className="h-[26px] w-[26px] shrink-0 rounded-[4px] border border-[var(--card-border)] object-cover transition group-hover:border-[var(--accent)]"
					/>
					<span className="brand">ENIKK</span>
				</a>
				<span className="brand-sub">CHIBI STUDIO</span>

				{/* NKAS Live Status Pill */}
				{catalogStatus === "ready" && (
					<span
						className="enikk-mono hidden items-center gap-1.5 rounded-[4px] border border-[var(--ok)]/45 bg-[var(--ok-soft)] px-2 py-1 text-[10.5px] font-bold tracking-[0.04em] text-[var(--ok)] sm:inline-flex"
						title="Connected directly to NKAS Chibi manifest"
					>
						<span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" />
						{variantsCount} NKAS
					</span>
				)}

				{(catalogStatus === "loading" || catalogStatus === "idle") && (
					<span className="enikk-mono hidden items-center gap-1.5 rounded-[4px] border border-[var(--cyan)]/45 bg-[var(--cyan-soft)] px-2 py-1 text-[10.5px] font-bold tracking-[0.04em] text-[var(--cyan)] sm:inline-flex">
						<Loader2 size={11} className="animate-spin" />
						LOADING NKAS…
					</span>
				)}

				{catalogStatus === "error" && (
					<button
						type="button"
						onClick={() => void handleRetryCatalog()}
						title={catalogError ?? "Failed to fetch NKAS catalog — click to retry"}
						className="enikk-mono inline-flex items-center gap-1 rounded-[4px] border border-[var(--danger)] bg-[var(--danger-soft)] px-2 py-1 text-[10.5px] font-bold tracking-[0.04em] text-[var(--danger)] transition hover:opacity-90"
					>
						<RefreshCw size={11} />
						RETRY
					</button>
				)}
			</div>

			{/* Center-Left: Mode Switcher Pills + Active Slot Strip */}
			<div className="flex min-w-0 flex-1 items-center gap-2 overflow-x-auto py-1">
				<nav
					aria-label="Studio modes"
					className="hidden items-center gap-1 rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] p-0.5 lg:flex"
				>
					{MODE_ITEMS.map(({ mode, label, Icon }) => {
						const active = ui.left === mode && ui.leftOpen && !ui.widen;
						return (
							<button
								key={mode}
								type="button"
								onClick={() => handleModeSelect(mode)}
								aria-pressed={active}
								className={`inline-flex h-7 items-center gap-1.5 rounded-[4px] px-2.5 text-[11.5px] font-bold tracking-[0.02em] transition ${
									active
										? "bg-[var(--accent)] text-[var(--accent-ink)]"
										: "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
								}`}
							>
								<Icon size={13} />
								<span>{label}</span>
							</button>
						);
					})}
				</nav>

				{/* Active Slot Strip (#1..#5, +, ×) */}
				<div
					className="flex shrink-0 items-center gap-1 rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] p-0.5"
					role="group"
					aria-label="Character slots"
				>
					{slots.map((slot) => {
						const isActive = slot.id === activeId;
						const labelName =
							variantMap[slot.actor]?.name ?? localModels[slot.actor]?.name ?? slot.actor;
						return (
							<button
								key={slot.id}
								type="button"
								onClick={() => setActiveId(slot.id)}
								aria-pressed={isActive}
								title={`Slot #${slot.id}: ${labelName}`}
								className={`enikk-mono inline-flex h-7 min-w-[30px] items-center justify-center rounded-[4px] px-1.5 text-[11.5px] font-bold transition ${
									isActive
										? "bg-[var(--cyan)] text-[#04111a]"
										: "text-[var(--muted)] hover:bg-[var(--panel)] hover:text-[var(--text)]"
								}`}
							>
								#{slot.id}
							</button>
						);
					})}

					{slots.length < 5 && (
						<button
							type="button"
							onClick={() => addSlot()}
							title="Add squad slot (up to 5)"
							aria-label="Add slot"
							className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--muted)] transition hover:bg-[var(--panel)] hover:text-[var(--accent)]"
						>
							<Plus size={14} />
						</button>
					)}

					{slots.length > 1 && (
						<button
							type="button"
							onClick={() => removeSlot(activeId)}
							title={`Remove active slot #${activeId}`}
							aria-label={`Remove slot #${activeId}`}
							className="inline-flex h-7 w-7 items-center justify-center rounded-[4px] text-[var(--muted)] transition hover:bg-[var(--danger-soft)] hover:text-[var(--danger)]"
						>
							<X size={13} />
						</button>
					)}
				</div>
			</div>

			{/* Right: Tactical Controls + Primary Export CTA */}
			<div className="home-controls shrink-0">
				<button
					type="button"
					onClick={() => setMusicOpen(!ui.musicOpen)}
					aria-pressed={ui.musicOpen}
					title={
						activeTrack
							? `NKAS Jukebox — ${activeTrack.name}${bgmPlaying ? " (Playing)" : ""}`
							: "Open NKAS Jukebox"
					}
					className="header-icon-btn relative"
				>
					<Music size={17} />
					{bgmPlaying && (
						<span className="absolute top-1.5 right-1.5 flex h-2 w-2">
							<span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-80" />
							<span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" />
						</span>
					)}
				</button>

				<button
					type="button"
					onClick={() => setGuideOpen(!ui.guideOpen)}
					aria-pressed={ui.guideOpen}
					title="Studio Guide & Shortcuts (?)"
					className="header-icon-btn"
				>
					<HelpCircle size={17} />
				</button>

				<a
					href="https://github.com/FutureDeveloperZ/Chibi-Studio"
					target="_blank"
					rel="noopener noreferrer"
					title="GitHub Repository (FutureDeveloperZ/Chibi-Studio)"
					aria-label="GitHub repository"
					className="header-icon-btn"
				>
					<svg
						width="17"
						height="17"
						viewBox="0 0 24 24"
						fill="currentColor"
						aria-hidden="true"
					>
						<path d="M12 .5C5.65.5.5 5.65.5 12c0 5.08 3.29 9.39 7.86 10.91.58.11.79-.25.79-.56 0-.28-.01-1.02-.02-2-3.2.7-3.88-1.54-3.88-1.54-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.76 2.7 1.25 3.36.96.1-.75.4-1.25.73-1.54-2.55-.29-5.24-1.28-5.24-5.69 0-1.26.45-2.29 1.19-3.09-.12-.29-.52-1.47.11-3.06 0 0 .97-.31 3.18 1.18a11.1 11.1 0 0 1 5.79 0c2.21-1.49 3.18-1.18 3.18-1.18.63 1.59.23 2.77.11 3.06.74.8 1.19 1.83 1.19 3.09 0 4.42-2.7 5.39-5.26 5.68.41.36.78 1.06.78 2.14 0 1.55-.01 2.79-.01 3.17 0 .31.21.68.8.56A11.51 11.51 0 0 0 23.5 12C23.5 5.65 18.35.5 12 .5Z" />
					</svg>
				</a>

				<button
					type="button"
					onClick={toggleTheme}
					title={`Switch to ${theme === "black" ? "Light" : "Black"} theme`}
					aria-label="Toggle color theme"
					className="header-icon-btn"
				>
					{theme === "black" ? <Sun size={17} /> : <Moon size={17} />}
				</button>

				<span className="hc-sep" aria-hidden="true" />

				<button
					type="button"
					onClick={handleToggleLeftDrawer}
					aria-pressed={!ui.widen && ui.leftOpen}
					title="Toggle left drawer"
					className="header-icon-btn"
				>
					<PanelLeft size={17} />
				</button>

				<button
					type="button"
					onClick={handleToggleRightDrawer}
					aria-pressed={!ui.widen && ui.rightOpen}
					title="Toggle right inspector"
					className="header-icon-btn"
				>
					<PanelRight size={17} />
				</button>

				<span className="hc-sep" aria-hidden="true" />

				<button
					type="button"
					onClick={() => (motionOpen ? closeMotionStudio() : openMotionStudio())}
					aria-pressed={motionOpen}
					className={`enikk-btn enikk-btn-sm ${
						motionOpen ? "!border-[var(--accent)] !bg-[var(--accent)] !text-[var(--accent-ink)]" : ""
					}`}
					title="Open built-in Motion Studio keyframe animation editor"
				>
					<Sparkles size={14} className={motionOpen ? "" : "text-[var(--accent)]"} />
					<span className="hidden sm:inline">Animate</span>
				</button>

				<button
					type="button"
					onClick={() => openScenePackage("save")}
					aria-haspopup="dialog"
					className="enikk-btn enikk-btn-sm"
					title="Save or open .cstudio scene package (Ctrl+S / Ctrl+O)"
				>
					<Package size={14} className="text-[var(--cyan)]" />
					<span className="hidden sm:inline">Scene</span>
				</button>

				<button
					type="button"
					onClick={handleExportClick}
					aria-haspopup="dialog"
					className="enikk-btn enikk-btn-accent"
					title="Open export window"
				>
					<Download size={14} />
					<span>Export</span>
				</button>
			</div>
		</header>
	);
}
