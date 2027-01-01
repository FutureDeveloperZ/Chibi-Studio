import { useEffect, useRef, useState } from "react";
import { AssetDownloadModal } from "./components/AssetDownloadModal";
import { AutosaveModal } from "./components/AutosaveModal";
import { DirectorTimeline } from "./components/DirectorTimeline";
import { ExportModal } from "./components/ExportModal";
import { FooterBar } from "./components/FooterBar";
import { GuideModal } from "./components/GuideModal";
import { LeftDrawer } from "./components/LeftDrawer";
import { MobileSimpleShell } from "./components/mobile/MobileSimpleShell";
import { MotionDopeSheet } from "./components/motion/MotionDopeSheet";
import { MotionTopBar } from "./components/motion/MotionTopBar";
import { PoseInspector } from "./components/motion/PoseInspector";
import { ReferenceVideoOverlay } from "./components/motion/ReferenceVideoOverlay";
import { MusicPanel } from "./components/MusicPanel";
import { RecoveryBanner } from "./components/RecoveryBanner";
import { RightInspector } from "./components/RightInspector";
import { ScenePackageModal } from "./components/ScenePackageModal";
import { TimelineDock } from "./components/TimelineDock";
import { TopBar } from "./components/TopBar";
import { Viewport3D } from "./components/Viewport3D";
import { useIsMobileViewport } from "./hooks/useIsMobileViewport";
import {
	addCameraFromView,
	addCharacter,
	addText,
	cutToViewedCamera,
	openLibrary,
} from "./services/directorActions";
import { detectTrackBpm } from "./services/beatSync";
import { fetchNkasCatalog } from "./services/nkasCatalog";
import { applyUrlStateToStore } from "./services/urlState";
import { useAudioStore, jukeboxStreamUrl } from "./store/useAudioStore";
import { initAutosave } from "./store/useAutosaveStore";
import { useExportStore } from "./store/useExportStore";
import { useMotionStudioStore } from "./store/useMotionStudioStore";
import { useScenePackageStore } from "./store/useScenePackageStore";
import { useStudioStore } from "./store/useStudioStore";

function isEditableElement(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return (
		tag === "INPUT" ||
		tag === "TEXTAREA" ||
		tag === "SELECT" ||
		target.isContentEditable
	);
}

/** Shift+1..6 and friends, the same as the keys shown in the Director's Add menu. */
const ADD_SHORTCUTS: Record<string, () => void> = {
	Digit1: addCharacter,
	Digit2: () => openLibrary("dances"),
	Digit3: () => openLibrary("motions"),
	Digit4: () => openLibrary("props"),
	Digit5: () => openLibrary("gallery"),
	Digit6: () => useStudioStore.getState().setMusicOpen(true),
	KeyC: addCameraFromView,
	KeyT: addText,
};

export function App() {
	const theme = useStudioStore((s) => s.theme);
	const ui = useStudioStore((s) => s.ui);
	const isMobile = useIsMobileViewport();
	const showMobileSimple = isMobile && ui.mobileMode === "simple";
	const directorOpen = useStudioStore((s) => s.director.drawerOpen);
	const motionOpen = useMotionStudioStore((s) => s.open);
	const stageBackground = useStudioStore((s) => s.stage.background);
	const beatSyncEnabled = useStudioStore((s) => s.beatSync.enabled);
	const beatSyncTrackKey = useStudioStore((s) => s.beatSync.activeTrackKey);
	const fxBeatReactive = useStudioStore((s) => s.stage.fx.beatReactive);
	const hasAnyFx = useStudioStore(
		(s) =>
			s.stage.fx.spotlights ||
			s.stage.fx.lasers ||
			s.stage.fx.equalizer ||
			s.stage.fx.beatRings ||
			s.stage.fx.ledFloor ||
			s.stage.fx.discoBall ||
			s.stage.fx.particles !== "off",
	);

	const activeTrack = useAudioStore((s) => s.activeTrack);
	const bgmPlaying = useAudioStore((s) => s.playing);
	const bgmLoop = useAudioStore((s) => s.loop);
	const bgmMuted = useAudioStore((s) => s.muted);
	const bgmMaster = useAudioStore((s) => s.master);
	const bgmLevel = useAudioStore((s) => s.bgm);
	const effectiveBgmGain = useAudioStore((s) => s.effectiveBgmGain);
	const setPlaybackTimes = useAudioStore((s) => s.setPlaybackTimes);
	const setAudioPlaying = useAudioStore((s) => s.setPlaying);

	const audioRef = useRef<HTMLAudioElement | null>(null);
	const loadedBgmRef = useRef<string | null>(null);
	const [autosaveOpen, setAutosaveOpen] = useState(false);
	const assetDownloadOpen = useExportStore((s) => s.assetDownloadOpen);
	const setAssetDownloadOpen = useExportStore((s) => s.setAssetDownloadOpen);

	// Sync Enikk theme attribute on documentElement
	useEffect(() => {
		document.documentElement.dataset.theme = theme;
	}, [theme]);

	// Mount bootstrap: URL state restoration + browser autosave + NKAS catalog fetch
	useEffect(() => {
		applyUrlStateToStore();
		const stopAutosave = initAutosave();

		let cancelled = false;
		const store = useStudioStore.getState();
		store.setCatalogLoading();

		fetchNkasCatalog()
			.then((catalog) => {
				if (cancelled) return;
				useStudioStore
					.getState()
					.setCatalogReady(catalog.version, catalog.variants, catalog.squads);
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				useStudioStore
					.getState()
					.setCatalogError(
						err instanceof Error ? err.message : "Failed to load NKAS catalog",
					);
			});

		return () => {
			cancelled = true;
			stopAutosave();
		};
	}, []);

	// Global studio keyboard shortcuts
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			const state = useStudioStore.getState();

			if (e.key === "Escape") {
				if (state.tetherCameraId) {
					state.setTetherCamera(null);
					return;
				}
				state.setGizmo("off");
				state.setPickupMode(false);
				state.setWalkDrawMode(false);
				state.setFlyMode(false);
				return;
			}

			if (isEditableElement(e.target)) return;

			if (e.key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				state.setGuideOpen(!state.ui.guideOpen);
				return;
			}

			// Ignore stage shortcuts when focus is inside an open modal dialog
			if (e.target instanceof HTMLElement && e.target.closest("dialog")) {
				return;
			}

			if ((e.ctrlKey || e.metaKey) && !e.altKey) {
				const k = e.key.toLowerCase();
				const motion = useMotionStudioStore.getState();
				if (motion.open) {
					if (k === "z" && !e.shiftKey) {
						e.preventDefault();
						motion.undo();
						return;
					}
					if (k === "y" || (k === "z" && e.shiftKey)) {
						e.preventDefault();
						motion.redo();
						return;
					}
				}
				if (k === "s") {
					e.preventDefault();
					useScenePackageStore.getState().openModal("save");
					return;
				}
				if (k === "o") {
					e.preventDefault();
					useScenePackageStore.getState().openModal("open");
					return;
				}
			}

			if (e.ctrlKey || e.metaKey || e.altKey) return;

			// Yield keys consumed by Free-Fly Camera (either Fly Cam mode or RMB+WASD)
			if (e.defaultPrevented) return;

			const motion = useMotionStudioStore.getState();
			if (motion.open) {
				const mk = e.key.toLowerCase();
				if (e.code === "Space") {
					e.preventDefault();
					motion.togglePlaying();
					return;
				}
				if (mk === "k") {
					e.preventDefault();
					motion.keyCurrentPose();
					return;
				}
				if (mk === "m") {
					e.preventDefault();
					motion.mirrorCurrentPose();
					return;
				}
				if (e.key === "ArrowLeft") {
					e.preventDefault();
					motion.stepFrame(-1);
					return;
				}
				if (e.key === "ArrowRight") {
					e.preventDefault();
					motion.stepFrame(1);
					return;
				}
				if ((e.key === "Delete" || e.key === "Backspace") && motion.selectedKeyframeIds.length > 0) {
					e.preventDefault();
					motion.deleteKeyframes(motion.selectedKeyframeIds);
					return;
				}
			}

			const lower = e.key.toLowerCase();
			if (lower === "v") {
				e.preventDefault();
				state.setFlyMode(!state.ui.flyMode);
				return;
			}

			if (lower === "f" && e.shiftKey) {
				e.preventDefault();
				state.triggerCameraPreset("reset");
				return;
			}

			// While Fly Cam is active, let WASD/Q/E/C/Space/Arrows drive smooth camera movement
			if (
				state.ui.flyMode &&
				["w", "a", "s", "d", "q", "e", "c", " ", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(
					lower,
				)
			) {
				return;
			}

			// By physical key: Shift+1 types "!" or something else again, depending on the layout
			const add = e.shiftKey ? ADD_SHORTCUTS[e.code] : undefined;
			if (add) {
				e.preventDefault();
				add();
				return;
			}

			if (lower === "c") {
				e.preventDefault();
				cutToViewedCamera();
				return;
			}

			if (e.code === "Space" || e.key === " ") {
				e.preventDefault();
				const tl = state.timeline;
				if (!tl.playing && tl.time >= tl.trimEnd - 0.005) {
					state.seekTimeline(tl.trimStart);
				}
				state.updateTimeline({ playing: !tl.playing });
				return;
			}

			if (e.key === "ArrowLeft") {
				e.preventDefault();
				state.stepTimelineFrame(-1);
				return;
			}

			if (e.key === "ArrowRight") {
				e.preventDefault();
				state.stepTimelineFrame(1);
				return;
			}

			if (e.key === "/") {
				e.preventDefault();
				if (state.ui.widen) state.setWiden(false);
				state.setLeftOpen(true);
				state.triggerSearchFocus();
				return;
			}

			if (e.key === "[") {
				e.preventDefault();
				const tl = state.timeline;
				const minGap = Math.min(tl.duration, 1 / 30);
				const nextStart = Math.max(0, Math.min(tl.time, Math.max(0, tl.trimEnd - minGap)));
				state.updateTimeline({ trimStart: nextStart });
				return;
			}

			if (e.key === "]") {
				e.preventDefault();
				const tl = state.timeline;
				const minGap = Math.min(tl.duration, 1 / 30);
				const nextEnd = Math.min(
					tl.duration,
					Math.max(tl.time, Math.min(tl.duration, tl.trimStart + minGap)),
				);
				state.updateTimeline({ trimEnd: nextEnd });
				return;
			}

			if (e.key >= "1" && e.key <= "5") {
				const idx = Number.parseInt(e.key, 10) - 1;
				const targetSlot = state.slots[idx];
				if (targetSlot) {
					e.preventDefault();
					state.setActiveId(targetSlot.id);
				}
				return;
			}

			if (lower === "w") {
				e.preventDefault();
				state.setGizmo("move");
			} else if (lower === "e") {
				e.preventDefault();
				state.setGizmo("rotate");
			} else if (lower === "r") {
				e.preventDefault();
				state.setGizmo("scale");
			} else if (lower === "x") {
				e.preventDefault();
				state.setSkeleton(!state.ui.skeleton);
			} else if (lower === "p") {
				e.preventDefault();
				state.setPickupMode(!state.ui.pickupMode);
			} else if (lower === "f") {
				e.preventDefault();
				const showCrop =
					(state.ui.right === "export" && state.ui.rightOpen) ||
					state.exportSettings.showViewfinder;
				state.triggerCameraPreset(showCrop ? "fitCrop" : "frame");
			}
		};

		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, []);

	// Persistent NKAS Jukebox BGM audio gain & loop sync
	useEffect(() => {
		const el = audioRef.current;
		if (!el) return;
		el.loop = bgmLoop;
		el.volume = Math.max(0, Math.min(1, effectiveBgmGain()));
	}, [bgmMuted, bgmMaster, bgmLevel, bgmLoop, effectiveBgmGain]);

	// Persistent NKAS Jukebox BGM track source & play/pause sync
	useEffect(() => {
		const el = audioRef.current;
		if (!el) return;

		if (!activeTrack) {
			el.pause();
			if (loadedBgmRef.current !== null) {
				loadedBgmRef.current = null;
				el.removeAttribute("src");
				el.load();
			}
			return;
		}

		if (loadedBgmRef.current !== activeTrack.bgm) {
			loadedBgmRef.current = activeTrack.bgm;
			el.src = jukeboxStreamUrl(activeTrack.bgm);
			el.currentTime = 0;
			el.load();
		}

		if (bgmPlaying) {
			void el.play().catch(() => {
				if (useAudioStore.getState().activeTrack?.bgm === activeTrack.bgm) {
					setAudioPlaying(false);
				}
			});
		} else {
			el.pause();
		}
	}, [activeTrack, bgmPlaying, setAudioPlaying]);

	// Auto-detect BPM for active NKAS Jukebox track when Beat Sync or Beat-Reactive FX is on
	useEffect(() => {
		if (!activeTrack) return;
		if (!beatSyncEnabled && !(fxBeatReactive && hasAnyFx)) return;
		if (beatSyncTrackKey === activeTrack.bgm) return;

		let cancelled = false;
		const trackKey = activeTrack.bgm;
		useStudioStore.getState().updateBeatSync({
			detecting: true,
			activeTrackKey: trackKey,
		});

		void detectTrackBpm(trackKey, jukeboxStreamUrl(trackKey)).then((res) => {
			if (cancelled) return;
			const st = useStudioStore.getState();
			if (res) {
				st.updateBeatSync({
					detecting: false,
					sourceBpm: res.bpm,
					offsetSec: res.offsetSec,
					confidence: res.confidence,
					activeTrackKey: trackKey,
				});
			} else {
				st.updateBeatSync({ detecting: false });
			}
		});

		return () => {
			cancelled = true;
		};
	}, [activeTrack, beatSyncEnabled, beatSyncTrackKey, fxBeatReactive, hasAnyFx]);

	return (
		<div className="redesign" data-theme={theme}>
			{/* Persistent NKAS Jukebox audio player */}
			<audio
				ref={audioRef}
				id="enikk-bgm-audio"
				data-enikk-bgm="true"
				crossOrigin="anonymous"
				preload="auto"
				className="hidden"
				onTimeUpdate={(e) => {
					const a = e.currentTarget;
					const dur =
						Number.isFinite(a.duration) && a.duration > 0
							? a.duration
							: (activeTrack?.playTime ?? 0);
					setPlaybackTimes(a.currentTime, dur);
				}}
				onLoadedMetadata={(e) => {
					const a = e.currentTarget;
					const dur =
						Number.isFinite(a.duration) && a.duration > 0
							? a.duration
							: (activeTrack?.playTime ?? 0);
					setPlaybackTimes(a.currentTime, dur);
				}}
				onEnded={() => {
					if (!useAudioStore.getState().loop) {
						setAudioPlaying(false);
					}
				}}
			/>

			<div className="studio-shell">
				{!showMobileSimple && <TopBar />}
				{!showMobileSimple && motionOpen && <MotionTopBar />}

				<main className={showMobileSimple ? "mobile-simple-shell" : "studio-workspace"}>
					{!showMobileSimple && !ui.widen && !motionOpen && <LeftDrawer />}

					<div
						className={`${showMobileSimple ? "mobile-simple-stage" : "studio-stage-col"} ${
							stageBackground === "transparent" ? "is-transparent-bg" : ""
						}`}
					>
						<Viewport3D hideToolbar={showMobileSimple} />
						{!showMobileSimple && motionOpen && <ReferenceVideoOverlay />}
						{!showMobileSimple &&
							(motionOpen ? <MotionDopeSheet /> : !directorOpen && <TimelineDock />)}
					</div>

					{showMobileSimple && (
						<MobileSimpleShell onOpenAutosave={() => setAutosaveOpen(true)} />
					)}

					{!showMobileSimple &&
						(motionOpen ? <PoseInspector /> : !ui.widen && ui.rightOpen && <RightInspector />)}
				</main>

				{!showMobileSimple && !motionOpen && directorOpen && <DirectorTimeline />}

				{!showMobileSimple && <FooterBar onOpenAutosave={() => setAutosaveOpen(true)} />}

				<RecoveryBanner
					placement={showMobileSimple ? "top" : "bottom"}
					onOpenHistory={() => setAutosaveOpen(true)}
				/>
				<AutosaveModal open={autosaveOpen} onClose={() => setAutosaveOpen(false)} />
				<AssetDownloadModal
					open={assetDownloadOpen}
					onClose={() => setAssetDownloadOpen(false)}
				/>
				<ExportModal />
				<ScenePackageModal />
				<MusicPanel />
				<GuideModal />
			</div>
		</div>
	);
}

export default App;
