import {
	AlertTriangle,
	DownloadCloud,
	FileCode2,
	Hand,
	Link2,
	Loader2,
	Route,
	Upload,
} from "lucide-react";
import { type CSSProperties, type DragEvent, useEffect, useRef, useState } from "react";
import { getBuiltInDanceMeta, isCustomDanceId } from "../engine/BuiltInDances";
import { importDanceFile } from "../engine/DanceRetargeter";
import { SceneManager } from "../engine/SceneManager";
import { importStage3DFile } from "../engine/StageManager";
import { isCstudioFileName } from "../services/cstudioArchive";
import { addClips } from "../services/directorActions";
import { useScenePackageStore } from "../store/useScenePackageStore";
import { useStudioStore } from "../store/useStudioStore";
import type { PoseExportJson, SceneExportJson } from "../types/studio";
import { CropOverlay } from "./CropOverlay";
import { OverlayLayer } from "./director/OverlayLayer";
import { ViewportToolbar } from "./ViewportToolbar";

interface DropNotice {
	kind: "ok" | "error";
	message: string;
}

function formatMB(bytes: number): string {
	return (Math.max(0, bytes) / (1024 * 1024)).toFixed(1);
}

export function Viewport3D({ hideToolbar = false }: { hideToolbar?: boolean } = {}) {
	const canvasHostRef = useRef<HTMLDivElement | null>(null);
	const rootRef = useRef<HTMLDivElement | null>(null);
	const dragDepthRef = useRef(0);
	const noticeTimerRef = useRef<number | null>(null);

	const [isDragOver, setIsDragOver] = useState(false);
	const [dropNotice, setDropNotice] = useState<DropNotice | null>(null);
	const [bannerTop, setBannerTop] = useState(84);

	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const runtime = useStudioStore((s) => s.runtime);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const userDances = useStudioStore((s) => s.userDances);
	const uiRight = useStudioStore((s) => s.ui.right);
	const uiRightOpen = useStudioStore((s) => s.ui.rightOpen);
	const pickupMode = useStudioStore((s) => s.ui.pickupMode);
	const walkDrawMode = useStudioStore((s) => s.ui.walkDrawMode);
	const flyMode = useStudioStore((s) => s.ui.flyMode);
	const setWalkDrawMode = useStudioStore((s) => s.setWalkDrawMode);
	const tetherCameraId = useStudioStore((s) => s.tetherCameraId);
	const tetherCamera = useStudioStore((s) =>
		s.tetherCameraId ? s.director.cameras.find((c) => c.id === s.tetherCameraId) : undefined,
	);
	const setTetherCamera = useStudioStore((s) => s.setTetherCamera);
	const showViewfinder = useStudioStore((s) => s.exportSettings.showViewfinder);
	const stageBackground = useStudioStore((s) => s.stage.background);
	const stage3d = useStudioStore((s) => s.stage.stage3d);
	const storeNotice = useStudioStore((s) => s.notice);

	const pushNotice = (kind: "ok" | "error", message: string) => {
		setDropNotice({ kind, message });
		if (noticeTimerRef.current !== null) {
			window.clearTimeout(noticeTimerRef.current);
		}
		noticeTimerRef.current = window.setTimeout(() => {
			setDropNotice(null);
			noticeTimerRef.current = null;
		}, 3800);
	};

	useEffect(() => {
		if (storeNotice) pushNotice(storeNotice.kind, storeNotice.message);
	}, [storeNotice]);

	useEffect(() => {
		if (hideToolbar || (!walkDrawMode && !tetherCameraId)) return;
		const root = rootRef.current;
		const toolbar = root?.querySelector<HTMLElement>('[role="toolbar"]');
		if (!root || !toolbar) return;
		const measure = () => {
			const rootRect = root.getBoundingClientRect();
			const barRect = toolbar.getBoundingClientRect();
			setBannerTop(Math.max(56, Math.round(barRect.bottom - rootRect.top + 8)));
		};
		measure();
		const ro = new ResizeObserver(measure);
		ro.observe(toolbar);
		ro.observe(root);
		return () => ro.disconnect();
	}, [hideToolbar, walkDrawMode, tetherCameraId]);

	useEffect(() => {
		return () => {
			if (noticeTimerRef.current !== null) {
				window.clearTimeout(noticeTimerRef.current);
			}
		};
	}, []);

	useEffect(() => {
		const el = canvasHostRef.current;
		if (!el) return;

		const manager = new SceneManager(el);

		const syncViewport = () => {
			// Match SceneManager.resize even during dynamic viewport changes.
			const width = Math.max(1, el.clientWidth);
			const height = Math.max(1, el.clientHeight);
			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			useStudioStore.getState().setViewport({ width, height, dpr });
		};

		syncViewport();
		const observer = new ResizeObserver(() => syncViewport());
		observer.observe(el);

		return () => {
			observer.disconnect();
			manager.dispose();
		};
	}, []);

	const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
		if (!e.dataTransfer.types.includes("Files")) return;
		e.preventDefault();
		dragDepthRef.current += 1;
		setIsDragOver(true);
	};

	const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
		if (!e.dataTransfer.types.includes("Files")) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = "copy";
	};

	const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
		if (!e.dataTransfer.types.includes("Files")) return;
		e.preventDefault();
		dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
		if (dragDepthRef.current === 0) {
			setIsDragOver(false);
		}
	};

	const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
		e.preventDefault();
		dragDepthRef.current = 0;
		setIsDragOver(false);

		const files = Array.from(e.dataTransfer.files);
		if (files.length === 0) return;

		const store = useStudioStore.getState();
		const targetFile = files[0];
		const lowerName = targetFile.name.toLowerCase();

		if (isCstudioFileName(lowerName)) {
			useScenePackageStore.getState().openWithFile(targetFile);
			return;
		}

		if (
			lowerName.endsWith(".vmd") ||
			lowerName.endsWith(".bvh") ||
			(lowerName.endsWith(".fbx") && store.ui.left !== "gallery")
		) {
			try {
				pushNotice("ok", `Importing custom dance "${targetFile.name}"…`);
				const { meta } = await importDanceFile(targetFile);
				store.addUserDance(meta);
				if (store.director.drawerOpen) {
					addClips(
						[store.activeId],
						[{ motionId: meta.id, clip: meta.name, label: meta.name, seconds: Math.max(1.2, meta.duration) }],
					);
				} else {
					store.setSlotMotion(store.activeId, meta.id, meta.name);
					store.updateTimeline({ playing: true, time: 0 });
				}
				pushNotice("ok", `Playing dance "${meta.name}" (${meta.bpm} BPM) on Slot #${store.activeId}`);
			} catch (err) {
				pushNotice("error", err instanceof Error ? err.message : `Failed to import "${targetFile.name}"`);
			}
			return;
		}

		if (
			lowerName.endsWith(".zip") ||
			lowerName.endsWith(".chibistage") ||
			lowerName.endsWith(".obj") ||
			(lowerName.endsWith(".fbx") && store.ui.left === "gallery") ||
			((lowerName.endsWith(".glb") || lowerName.endsWith(".gltf")) && store.ui.left === "gallery")
		) {
			try {
				pushNotice("ok", `Importing 3D stage "${targetFile.name}"…`);
				const { meta } = await importStage3DFile(targetFile);
				store.addUserStage(meta);
				store.selectStage3D(meta.id);
				pushNotice("ok", `Loaded 3D stage "${meta.name}" locally in browser`);
			} catch (err) {
				pushNotice("error", err instanceof Error ? err.message : `Failed to import "${targetFile.name}"`);
			}
			return;
		}

		if (lowerName.endsWith(".glb") || lowerName.endsWith(".gltf")) {
			const entry = store.registerLocalModel(targetFile);
			const mountAsProp = store.ui.left === "props" || e.shiftKey;
			if (mountAsProp) {
				store.addProp({
					label: entry.name,
					sourceType: "local",
					localFileId: entry.id,
					slotId: store.activeId,
					bone: "",
					visible: true,
					transform: {
						position: [0, 0, 0],
						rotation: [0, 0, 0],
						scale: [1, 1, 1],
					},
				});
				pushNotice("ok", `Mounted local prop "${entry.name}" on Slot #${store.activeId}`);
			} else {
				store.setSlotActor(store.activeId, entry.id, true);
				pushNotice("ok", `Loaded local model "${entry.name}" into Slot #${store.activeId}`);
			}
			return;
		}

		if (lowerName.endsWith(".json")) {
			try {
				const rawText = await targetFile.text();
				const parsed: unknown = JSON.parse(rawText);
				if (
					parsed &&
					typeof parsed === "object" &&
					"schema" in parsed &&
					(parsed as { schema: unknown }).schema === "enikk-chibi-pose/v1"
				) {
					store.importActivePoseJson(parsed as PoseExportJson);
					pushNotice("ok", `Imported pose JSON into Slot #${store.activeId}`);
					return;
				}
				if (
					parsed &&
					typeof parsed === "object" &&
					"schema" in parsed &&
					(parsed as { schema: unknown }).schema === "enikk-chibi-scene/v1"
				) {
					const scene = parsed as SceneExportJson;
					store.importSceneJson(scene);
					pushNotice(
						"ok",
						`Imported scene JSON (${scene.slots?.length ?? 0} slot${
							(scene.slots?.length ?? 0) === 1 ? "" : "s"
						})`,
					);
					return;
				}
				pushNotice("error", "Unsupported JSON file (expected Enikk Pose or Scene JSON)");
			} catch {
				pushNotice("error", `Failed to parse "${targetFile.name}"`);
			}
			return;
		}

		pushNotice(
			"error",
			"Drop a .cstudio scene, .vmd/.fbx/.bvh dance, .glb/.obj/.chibistage 3D stage, model, or .json",
		);
	};

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const activeRuntime = activeSlot ? runtime[activeSlot.id] : undefined;
	const activeVariant = activeSlot ? variantMap[activeSlot.actor] : undefined;
	const activeLocal = activeSlot ? localModels[activeSlot.actor] : undefined;
	const isDanceMotion = activeSlot ? isCustomDanceId(activeSlot.motion) : false;
	const activeDanceMeta =
		activeSlot && isDanceMotion
			? (getBuiltInDanceMeta(activeSlot.motion) ??
				userDances.find((d) => d.id === activeSlot.motion))
			: undefined;
	const motionVariant =
		activeSlot && !isDanceMotion && activeSlot.motion !== activeSlot.actor
			? variantMap[activeSlot.motion]
			: undefined;

	const actorDisplayName =
		activeVariant?.name ?? activeLocal?.name ?? activeSlot?.actor ?? "Unassigned";
	const variantBadge = activeVariant
		? activeVariant.id
		: activeLocal
			? "LOCAL GLB"
			: activeSlot?.actor ?? "";
	const squadCorpBadge = activeVariant
		? [activeVariant.manufacturer, activeVariant.squad].filter(Boolean).join(" · ")
		: activeLocal
			? `${formatMB(activeLocal.size)} MB`
			: "";

	const packFileName = activeVariant?.pack || `${activeSlot?.actor ?? "chibi"}.sdp`;
	const totalBytes = activeRuntime?.totalBytes || activeVariant?.packBytes || 0;
	const loadedBytes = activeRuntime?.loadedBytes ?? 0;
	const progressPct = Math.max(
		0,
		Math.min(
			100,
			Math.round(
				(activeRuntime?.progress ??
					(totalBytes > 0 ? loadedBytes / totalBytes : 0)) * 100,
			),
		),
	);

	const showCropOverlay = (uiRight === "export" && uiRightOpen) || showViewfinder;
	const infoAccentStyle = {
		"--info-accent": activeVariant?.colorPrimary || "var(--accent)",
	} as CSSProperties;

	return (
		<div
			ref={rootRef}
			className="relative flex-1 min-h-0 w-full overflow-hidden"
			onDragEnter={handleDragEnter}
			onDragOver={handleDragOver}
			onDragLeave={handleDragLeave}
			onDrop={handleDrop}
		>
			{/* WebGL Canvas Host */}
			<div ref={canvasHostRef} className="absolute inset-0 h-full w-full touch-none" />

			{/* Floating Top Viewport Toolbar */}
			{!hideToolbar && <ViewportToolbar />}

			<OverlayLayer />

			{/* Export Framing / Viewfinder Overlay */}
			{showCropOverlay && <CropOverlay />}

			{/* Drag-and-Drop Overlay */}
			{isDragOver && (
				<div className="pointer-events-none absolute inset-3 z-20 flex flex-col items-center justify-center gap-3 rounded-[8px] border-2 border-dashed border-[var(--accent)] bg-[#07090c]/82 p-6 text-center text-[#f4f6f8] backdrop-blur-sm">
					<div className="flex items-center gap-3 text-[var(--accent)]">
						<Upload size={28} />
						<FileCode2 size={26} className="text-[var(--cyan)]" />
					</div>
					<div className="text-[16px] font-bold tracking-[0.04em] uppercase">
						Drop Dance, 3D Stage, Model, or JSON
					</div>
					<p className="max-w-md text-[12px] text-white/75">
						Drop <kbd className="rounded bg-white/15 px-1">.vmd/.fbx/.bvh</kbd> dances,{" "}
						<kbd className="rounded bg-white/15 px-1">.chibistage/.zip/.obj</kbd> 3D stages,{" "}
						<kbd className="rounded bg-white/15 px-1">.glb/.gltf</kbd> models (or stages while in Stage tab), or Enikk JSON.
					</p>
				</div>
			)}

			{/* Mode Banners (Walk Path / Camera Tether) */}
			{(walkDrawMode || tetherCameraId) && (
				<div
					style={{ top: `${hideToolbar ? 8 : bannerTop}px` }}
					className="pointer-events-none absolute left-1/2 z-10 flex max-w-[92%] -translate-x-1/2 flex-col items-center gap-1.5"
				>
					{walkDrawMode && (
						<div className="pointer-events-auto flex max-w-full items-center gap-2 rounded-[6px] border border-[var(--cyan)] bg-[#07151f]/92 px-3 py-1 text-[11px] font-semibold text-[#e0f2fe] shadow-[0_8px_24px_rgb(0_0_0/45%)] backdrop-blur-md">
							<Route size={14} className="shrink-0 text-[var(--cyan)]" />
							<span className="truncate">
								Click &amp; drag floor to draw walk path · Drag nodes · Right-click remove
							</span>
							<button
								type="button"
								onClick={() => setWalkDrawMode(false)}
								className="enikk-btn enikk-btn-sm enikk-btn-accent shrink-0 !min-h-[22px] !px-2 !text-[10.5px]"
							>
								Done
							</button>
						</div>
					)}

					{tetherCameraId && (
						<div
							role="status"
							className="pointer-events-auto flex max-w-full items-center gap-2 rounded-[6px] border border-[var(--accent)] bg-[var(--panel-glass)] px-3 py-1 text-[11.5px] font-semibold text-[var(--text)] shadow-[var(--shadow-panel)] backdrop-blur-md"
						>
							<Link2 size={14} className="shrink-0 text-[var(--accent)]" />
							<span className="truncate">
								Click what {tetherCamera?.name ?? "this camera"} should track
							</span>
							<button
								type="button"
								onClick={() => setTetherCamera(null)}
								className="enikk-btn enikk-btn-sm shrink-0 !min-h-[22px] !px-2 !text-[10.5px]"
							>
								Cancel
							</button>
						</div>
					)}
				</div>
			)}

			{/* Drop Toast Notification */}
			{dropNotice && (
				<div
					role="status"
					className={`pointer-events-none absolute ${
						hideToolbar ? "top-16" : "bottom-14"
					} left-1/2 z-20 flex -translate-x-1/2 items-center gap-2 rounded-[5px] border px-3 py-1.5 text-[12px] font-bold shadow-[0_10px_28px_rgb(0_0_0/50%)] backdrop-blur-md ${
						dropNotice.kind === "error"
							? "border-[var(--danger)] bg-[#260c13]/92 text-[#fda4af]"
							: "border-[var(--cyan)] bg-[#0b1924]/92 text-[#bae6fd]"
					}`}
				>
					{dropNotice.kind === "error" && <AlertTriangle size={14} />}
					<span>{dropNotice.message}</span>
				</div>
			)}

			{/* Compact loading/error pill in Mobile Simple Mode */}
			{hideToolbar && activeSlot && (activeRuntime?.status === "loading" || activeRuntime?.status === "error") && (
				<div
					role="status"
					className={`pointer-events-none absolute top-[calc(62px+env(safe-area-inset-top,0px))] left-1/2 z-20 flex max-w-[calc(100%-24px)] -translate-x-1/2 items-center gap-2 rounded-[8px] border px-3 py-1.5 text-[11.5px] font-bold shadow-[0_8px_24px_rgb(0_0_0/45%)] backdrop-blur-md ${
						activeRuntime.status === "error"
							? "border-[var(--danger)] bg-[#260c13]/92 text-[#fda4af]"
							: "border-[var(--cyan)]/60 bg-[var(--panel-glass)] text-[var(--text)]"
					}`}
				>
					{activeRuntime.status === "loading" ? (
						<>
							<Loader2 size={13} className="shrink-0 animate-spin text-[var(--cyan)]" />
							<span className="truncate">Loading {actorDisplayName}… {progressPct}%</span>
						</>
					) : (
						<>
							<AlertTriangle size={13} className="shrink-0" />
							<span className="truncate">{activeRuntime.error || "Failed to load model"}</span>
						</>
					)}
				</div>
			)}

			{/* Bottom-Left Active Slot Tactical HUD + NKAS Download Progress */}
			{!hideToolbar && activeSlot && (
				<div
					className="nikke-info-box pointer-events-auto absolute bottom-3 left-3 z-10 w-[min(320px,calc(100%-24px))]"
					style={infoAccentStyle}
				>
					<div className="flex items-center justify-between gap-2">
						<div className="nikke-info-title min-w-0 truncate">
							<span className="truncate">{actorDisplayName}</span>
						</div>
						<span className="enikk-mono shrink-0 rounded-[3px] border border-white/20 bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-white/90">
							#{activeSlot.id} · {variantBadge}
						</span>
					</div>

					<div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-white/75">
						{squadCorpBadge && (
							<span className="font-semibold tracking-[0.04em] text-[var(--accent)] uppercase">
								{squadCorpBadge}
							</span>
						)}
						<span className="enikk-mono rounded bg-white/10 px-1.5 py-0.5 text-[10.5px] text-white">
							{activeDanceMeta ? activeDanceMeta.name : activeSlot.clip || "idle"}
						</span>
						{activeDanceMeta && (
							<span className="truncate text-[10.5px] text-[var(--cyan)]">
								Dance · {activeDanceMeta.bpm} BPM
							</span>
						)}
						{motionVariant && (
							<span className="truncate text-[10.5px] text-[var(--cyan)]">
								Motion: {motionVariant.name}
							</span>
						)}
					</div>

					{/* NKAS Direct Browser Streaming Progress */}
					{activeRuntime?.status === "loading" && (
						<div className="mt-1 flex flex-col gap-1.5 border-t border-white/15 pt-1.5">
							<div className="flex items-center justify-between gap-2 text-[11px]">
								<span className="flex min-w-0 items-center gap-1.5 truncate text-[#7dd3fc]">
									<Loader2 size={12} className="shrink-0 animate-spin" />
									<span className="truncate">
										Downloading {packFileName} from NKAS ({formatMB(loadedBytes)} /{" "}
										{totalBytes > 0 ? formatMB(totalBytes) : "…"} MB)
									</span>
								</span>
								<span className="enikk-mono shrink-0 text-[10.5px] font-bold text-[var(--accent)]">
									{progressPct}%
								</span>
							</div>
							<div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
								<div
									className="h-full rounded-full bg-gradient-to-r from-[var(--cyan)] to-[var(--accent)] transition-[width] duration-150"
									style={{ width: `${Math.max(4, progressPct)}%` }}
								/>
							</div>
						</div>
					)}

					{/* Error Banner */}
					{activeRuntime?.status === "error" && (
						<div className="mt-1 flex items-start gap-1.5 rounded-[4px] border border-[var(--danger)]/70 bg-[var(--danger-soft)] px-2 py-1.5 text-[11px] text-[#fda4af]">
							<AlertTriangle size={13} className="mt-0.5 shrink-0" />
							<span className="break-words">
								{activeRuntime.error || `Failed to load ${packFileName} from NKAS`}
							</span>
						</div>
					)}

					{/* 3D Stage Streaming Progress / Error */}
					{stageBackground === "stage3d" && stage3d.status === "loading" && (
						<div className="mt-1 flex flex-col gap-1 border-t border-white/15 pt-1.5">
							<div className="flex items-center justify-between gap-2 text-[10.5px]">
								<span className="flex min-w-0 items-center gap-1.5 truncate text-[var(--accent)]">
									<Loader2 size={11} className="shrink-0 animate-spin" />
									<span className="truncate">
										Streaming {stage3d.activeName || "3D stage"}
										{stage3d.totalBytes && stage3d.totalBytes > 0
											? ` (${formatMB(stage3d.loadedBytes ?? 0)} / ${formatMB(stage3d.totalBytes)} MB)`
											: "…"}
									</span>
								</span>
								{stage3d.totalBytes && stage3d.totalBytes > 0 ? (
									<span className="enikk-mono shrink-0 text-[10px] font-bold text-[var(--cyan)]">
										{Math.min(
											100,
											Math.round(((stage3d.loadedBytes ?? 0) / stage3d.totalBytes) * 100),
										)}
										%
									</span>
								) : null}
							</div>
							{stage3d.totalBytes && stage3d.totalBytes > 0 ? (
								<div className="h-1 w-full overflow-hidden rounded-full bg-white/15">
									<div
										className="h-full rounded-full bg-gradient-to-r from-[var(--accent)] to-[var(--cyan)] transition-[width] duration-150"
										style={{
											width: `${Math.max(
												4,
												Math.min(
													100,
													Math.round(((stage3d.loadedBytes ?? 0) / stage3d.totalBytes) * 100),
												),
											)}%`,
										}}
									/>
								</div>
							) : null}
						</div>
					)}

					{stageBackground === "stage3d" && stage3d.status === "error" && stage3d.error && (
						<div className="mt-1 flex items-start gap-1.5 rounded-[4px] border border-[var(--danger)]/70 bg-[var(--danger-soft)] px-2 py-1 text-[10.5px] text-[#fda4af]">
							<AlertTriangle size={12} className="mt-0.5 shrink-0" />
							<span className="break-words">{stage3d.error}</span>
						</div>
					)}

					{/* Pick-Up Active Hint */}
					{pickupMode && activeRuntime?.status === "ready" && (
						<div className="mt-0.5 flex items-center gap-1.5 text-[10.5px] font-semibold text-[var(--accent)]">
							<Hand size={11} />
							<span>Pick-Up active — drag character in viewport</span>
						</div>
					)}

					{activeRuntime?.status === "idle" && (
						<div className="flex items-center gap-1.5 text-[10.5px] text-white/60">
							<DownloadCloud size={11} />
							<span>Awaiting NKAS stream…</span>
						</div>
					)}
				</div>
			)}

			{/* Bottom-Right Pointer & Shortcut Hint Strip */}
			{!hideToolbar && (
				<div className="pointer-events-none absolute right-3 bottom-3 z-10 hidden items-center gap-2 rounded-[4px] border border-white/15 bg-[#0c0e12]/78 px-2.5 py-1 text-[10.5px] text-white/75 backdrop-blur-sm md:flex">
					{walkDrawMode ? (
						<span className="font-semibold text-[var(--cyan)]">
							Draw path on floor · Drag nodes · Right-click delete · Esc finish
						</span>
					) : pickupMode ? (
						<span className="font-semibold text-[var(--accent)]">
							Drag character to lift · Scroll zoom · Esc exit Pick-Up
						</span>
					) : flyMode ? (
						<span className="font-semibold text-[var(--cyan)]">
							Fly Cam: WASD/Arrows move · E/Space up · Q/C down · Shift fast · Esc exit
						</span>
					) : (
						<span>
							Left orbit · Right/Middle pan · Scroll zoom · RMB+WASD / V fly · Dbl-click frame
						</span>
					)}
				</div>
			)}
		</div>
	);
}
