import {
	Box,
	ChevronDown,
	ChevronLeft,
	ChevronRight,
	Clapperboard,
	Crosshair,
	Download,
	Eye,
	EyeOff,
	Film,
	Layers,
	Loader2,
	Maximize,
	MousePointer2,
	Move,
	Pause,
	Play,
	RotateCcw,
	RotateCw,
	Search,
	Sparkles,
	User,
	UserPlus,
	X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
	createDefaultStageElementOverride,
	useStudioStore,
} from "../store/useStudioStore";
import type {
	GizmoMode,
	StageElementInfo,
	StageElementOverride,
	StageSceneInfo,
	Vec3,
} from "../types/studio";
import { AxisSliders } from "./AxisSliders";

type FilterTab = "all" | "animated" | "static" | "hidden";

const EMPTY_ELEMENTS: StageElementInfo[] = [];
const EMPTY_SCENES: StageSceneInfo[] = [];
const EMPTY_OVERRIDES: Record<string, StageElementOverride> = {};

const KNOWN_STAGE_NPCS: Record<string, string> = {
	c900: "Ingrid",
	c901: "Syuen",
	c902: "Mustang",
	c903: "Andersen",
	c904: "Enikk",
	c907: "Shifty",
	c910: "Burningum",
};

function resolveFriendlyElementName(
	rawName: string,
	variantsByCode: Map<string, string>,
): string {
	const m = rawName.match(/\b(c\d{3})\b/i);
	if (!m) return rawName;
	const code = m[1].toLowerCase();
	const known = KNOWN_STAGE_NPCS[code] ?? variantsByCode.get(code);
	if (!known) return rawName;
	const suffix = rawName.match(/(#\d+)$/)?.[1];
	return suffix ? `${known} (${m[1].toUpperCase()}) ${suffix}` : `${known} (${m[1].toUpperCase()})`;
}

function slugFileName(name: string, fallback: string): string {
	const slug = name
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
	return slug ? `${slug}.glb` : fallback;
}

function isOverrideDirty(ov: StageElementOverride | undefined): boolean {
	if (!ov) return false;
	return (
		!ov.visible ||
		ov.paused ||
		Math.abs(ov.speed - 1) > 1e-3 ||
		Math.abs(ov.timeOffset) > 1e-3 ||
		ov.clipName !== null ||
		ov.position.some((v) => Math.abs(v) > 1e-3) ||
		ov.rotation.some((v) => Math.abs(v) > 1e-3) ||
		ov.scale.some((v) => Math.abs(v - 1) > 1e-3)
	);
}

function formatDuration(sec: number): string {
	if (!Number.isFinite(sec) || sec <= 0) return "";
	return sec < 10 ? `${sec.toFixed(1)}s` : `${Math.round(sec)}s`;
}

const GIZMO_MODES: { mode: GizmoMode; label: string; Icon: typeof Move }[] = [
	{ mode: "move", label: "Move", Icon: Move },
	{ mode: "rotate", label: "Rotate", Icon: RotateCw },
	{ mode: "scale", label: "Scale", Icon: Maximize },
	{ mode: "off", label: "Off", Icon: MousePointer2 },
];

export function StageElementsPanel() {
	const stageBackground = useStudioStore((s) => s.stage.background);
	const stage3d = useStudioStore((s) => s.stage.stage3d);
	const variants = useStudioStore((s) => s.variants);
	const gizmo = useStudioStore((s) => s.ui.gizmo);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);

	const variantsByCode = useMemo(() => {
		const map = new Map<string, string>();
		for (const v of variants) {
			const code = v.id.split("_")[0]?.toLowerCase();
			if (code && !map.has(code)) map.set(code, v.name);
		}
		return map;
	}, [variants]);

	const updateStage3D = useStudioStore((s) => s.updateStage3D);
	const selectStageElement = useStudioStore((s) => s.selectStageElement);
	const setActiveStageScene = useStudioStore((s) => s.setActiveStageScene);
	const updateStageElement = useStudioStore((s) => s.updateStageElement);
	const resetStageElement = useStudioStore((s) => s.resetStageElement);
	const resetAllStageElements = useStudioStore((s) => s.resetAllStageElements);
	const setAllStageElementsVisible = useStudioStore((s) => s.setAllStageElementsVisible);
	const setGizmo = useStudioStore((s) => s.setGizmo);
	const registerLocalModel = useStudioStore((s) => s.registerLocalModel);
	const addSlot = useStudioStore((s) => s.addSlot);
	const setSlotActor = useStudioStore((s) => s.setSlotActor);
	const setSlotMotion = useStudioStore((s) => s.setSlotMotion);
	const setSlotTransform = useStudioStore((s) => s.setSlotTransform);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);

	const elements = stage3d.discoveredElements ?? EMPTY_ELEMENTS;
	const scenes = stage3d.discoveredScenes ?? EMPTY_SCENES;
	const hasOverlappingScenes = useMemo(() => scenes.some((s) => s.hasOverlap), [scenes]);
	const activeSceneId =
		stage3d.activeSceneId ??
		(scenes.length >= 2 && hasOverlappingScenes ? "__dedup__" : "__all__");
	const activeSceneIndex = scenes.findIndex((s) => s.id === activeSceneId);
	const overrides = stage3d.elements ?? EMPTY_OVERRIDES;
	const selectedId = stage3d.selectedElementId ?? null;
	const animPlaying = stage3d.animPlaying ?? true;
	const animSpeed = stage3d.animSpeed ?? 1;

	const animatedCount = useMemo(
		() => elements.filter((e) => e.animated).length,
		[elements],
	);
	const staticCount = elements.length - animatedCount;
	const hiddenCount = useMemo(
		() => elements.filter((e) => overrides[e.id]?.visible === false).length,
		[elements, overrides],
	);

	const [filter, setFilter] = useState<FilterTab>("all");
	const [query, setQuery] = useState("");
	const [showPerAxisScale, setShowPerAxisScale] = useState(false);
	const [exportBusy, setExportBusy] = useState<"download" | "dancer" | null>(null);
	const [exportNotice, setExportNotice] = useState<string | null>(null);

	useEffect(() => {
		if (selectedId) setExportNotice(null);
	}, [selectedId]);

	useEffect(() => {
		setExportNotice(null);
	}, [stage3d.activeId]);

	const handleDownloadElementGlb = async (el: StageElementInfo) => {
		if (!sceneBridge?.exportStageElementGlb || exportBusy) return;
		setExportBusy("download");
		setExportNotice(null);
		try {
			const { blob, fileName } = await sceneBridge.exportStageElementGlb(el.id);
			const friendly = resolveFriendlyElementName(el.name, variantsByCode);
			const downloadName = slugFileName(friendly, fileName);
			const url = URL.createObjectURL(blob);
			const a = document.createElement("a");
			a.href = url;
			a.download = downloadName;
			document.body.appendChild(a);
			a.click();
			a.remove();
			window.setTimeout(() => URL.revokeObjectURL(url), 1000);
			setExportNotice(`Saved ${downloadName}`);
		} catch (err) {
			setExportNotice(err instanceof Error ? err.message : "Export failed");
		} finally {
			setExportBusy(null);
		}
	};

	const handlePromoteToDancer = async (el: StageElementInfo) => {
		if (!sceneBridge?.exportStageElementGlb || exportBusy) return;
		const sourceStageId = useStudioStore.getState().stage.stage3d.activeId;
		setExportBusy("dancer");
		setExportNotice(null);
		try {
			const { blob, fileName, worldPosition } =
				await sceneBridge.exportStageElementGlb(el.id);
			const friendly = resolveFriendlyElementName(el.name, variantsByCode);
			const modelFileName = slugFileName(friendly, fileName);
			const file = new File([blob], modelFileName, { type: "model/gltf-binary" });
			const stateBefore = useStudioStore.getState();
			const prevActive = stateBefore.slots.find((s) => s.id === stateBefore.activeId);
			const entry = registerLocalModel(file);

			let targetSlotId = addSlot(entry.id);
			if (targetSlotId === null) {
				targetSlotId = stateBefore.activeId;
				setSlotActor(targetSlotId, entry.id, true);
			}

			// Spawn near where the stage character stood if within a reasonable stage radius
			const dist = Math.hypot(worldPosition[0], worldPosition[2]);
			if (Number.isFinite(dist) && dist < 24) {
				setSlotTransform(targetSlotId, {
					position: [
						Number(worldPosition[0].toFixed(2)),
						0,
						Number(worldPosition[2].toFixed(2)),
					],
				});
			}

			// Inherit an active dance if one is playing, otherwise give a natural idle rig
			if (prevActive?.motion.startsWith("dance:")) {
				setSlotMotion(targetSlotId, prevActive.motion, prevActive.clip);
			} else if (prevActive?.motion && !prevActive.motion.startsWith("local:")) {
				setSlotMotion(targetSlotId, prevActive.motion, prevActive.clip);
			} else {
				setSlotMotion(targetSlotId, "c010_00", "idle");
			}

			// Only hide the original stage copy if the user is still on the same stage
			if (useStudioStore.getState().stage.stage3d.activeId === sourceStageId) {
				updateStageElement(el.id, { visible: false });
				selectStageElement(null);
			}
			setLeftMode("dances");
			setExportNotice(`${friendly} added to Cast — pick any dance!`);
		} catch (err) {
			setExportNotice(err instanceof Error ? err.message : "Failed to extract dancer");
		} finally {
			setExportBusy(null);
		}
	};

	// Default to Animated tab when switching to an animated stage, All when static
	useEffect(() => {
		setQuery("");
		setFilter(animatedCount > 0 ? "animated" : "all");
	}, [stage3d.activeId, animatedCount > 0]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		const activeSceneSet =
			scenes.length === 0 || activeSceneId === "__all__"
				? null
				: activeSceneId === "__none__"
					? new Set<string>()
					: activeSceneId === "__dedup__"
						? new Set(scenes.filter((s) => s.defaultInDedup).map((s) => s.id))
						: new Set([activeSceneId]);
		return elements.filter((el) => {
			if (activeSceneSet && el.sceneId && !activeSceneSet.has(el.sceneId)) {
				return false;
			}
			const hidden = overrides[el.id]?.visible === false;
			if (filter === "animated" && !el.animated) return false;
			if (filter === "static" && el.animated) return false;
			if (filter === "hidden" && !hidden) return false;
			if (!q) return true;
			const displayName = resolveFriendlyElementName(el.name, variantsByCode).toLowerCase();
			return (
				el.name.toLowerCase().includes(q) ||
				displayName.includes(q) ||
				el.id.toLowerCase().includes(q) ||
				el.clipNames.some((c) => c.toLowerCase().includes(q))
			);
		});
	}, [elements, scenes, activeSceneId, overrides, filter, query, variantsByCode]);

	if (stageBackground !== "stage3d" || !stage3d.activeId) {
		return null;
	}

	const selectedEl = selectedId
		? elements.find((e) => e.id === selectedId) ?? null
		: null;
	const selectedOv: StageElementOverride = selectedEl
		? { ...createDefaultStageElementOverride(), ...overrides[selectedEl.id] }
		: createDefaultStageElementOverride();

	const hasAnyChanges =
		!animPlaying ||
		Math.abs(animSpeed - 1) > 1e-3 ||
		Object.values(overrides).some(isOverrideDirty);

	const allAnimatedHidden =
		animatedCount > 0 &&
		elements.every((el) => !el.animated || overrides[el.id]?.visible === false);

	const handleSelectRow = (el: StageElementInfo) => {
		if (selectedId === el.id) {
			selectStageElement(null);
			return;
		}
		selectStageElement(el.id);
		if (gizmo === "off") {
			setGizmo("move");
		}
	};

	const uniformScale =
		(selectedOv.scale[0] + selectedOv.scale[1] + selectedOv.scale[2]) / 3;

	return (
		<section className="enikk-card p-2.5 flex flex-col gap-2.5">
			{/* Header */}
			<div className="flex items-center justify-between gap-2">
				<span className="diamond-heading">
					<Layers className="w-3.5 h-3.5 text-[var(--accent)]" />
					Stage Actors &amp; Props
					<span className="enikk-mono font-normal text-[var(--muted)]">
						({elements.length})
					</span>
				</span>
				{hasAnyChanges && (
					<button
						type="button"
						onClick={() => resetAllStageElements()}
						title="Reset all stage actor/prop edits and playback"
						className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
					>
						<RotateCcw className="w-3 h-3" />
						Reset All
					</button>
				)}
			</div>

			{elements.length === 0 ? (
				<div className="rounded border border-dashed border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-2 text-[10.5px] leading-snug text-[var(--muted)]">
					{stage3d.status === "loading"
						? "Scanning stage actors and props..."
						: "No editable props or animated actors found on this stage."}
				</div>
			) : (
				<>
					{/* Multi-Scene / Story Phase Switcher */}
					{scenes.length >= 2 && (
						<div className="enikk-subcard p-2 flex flex-col gap-2">
							<div className="flex items-center justify-between gap-1.5">
								<span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent)]">
									<Clapperboard className="w-3 h-3" />
									Stage Scenes ({scenes.length})
								</span>
								<div className="flex items-center gap-1">
									{hasOverlappingScenes && (
										<button
											type="button"
											title="Show one non-overlapping set of scenes with no duplicate characters"
											aria-pressed={activeSceneId === "__dedup__"}
											onClick={() => setActiveStageScene("__dedup__")}
											className={`enikk-btn enikk-btn-sm !min-h-[20px] !px-1.5 !text-[9.5px] ${
												activeSceneId === "__dedup__" ? "enikk-btn-cyan" : ""
											}`}
										>
											No Dupes
										</button>
									)}
									<button
										type="button"
										title="Show all stage scenes at once"
										aria-pressed={activeSceneId === "__all__"}
										onClick={() => setActiveStageScene("__all__")}
										className={`enikk-btn enikk-btn-sm !min-h-[20px] !px-1.5 !text-[9.5px] ${
											activeSceneId === "__all__" ? "enikk-btn-accent" : ""
										}`}
									>
										All
									</button>
									<button
										type="button"
										title="Hide all story scenes (empty stage)"
										aria-pressed={activeSceneId === "__none__"}
										onClick={() => setActiveStageScene("__none__")}
										className={`enikk-btn enikk-btn-sm !min-h-[20px] !px-1.5 !text-[9.5px] ${
											activeSceneId === "__none__" ? "enikk-btn-danger" : ""
										}`}
									>
										Empty
									</button>
								</div>
							</div>

							<div className="flex items-center gap-1">
								<button
									type="button"
									title="Previous stage scene"
									onClick={() => {
										const prevIdx =
											activeSceneIndex <= 0 ? scenes.length - 1 : activeSceneIndex - 1;
										const nextScene = scenes[prevIdx];
										if (nextScene) {
											setActiveStageScene(nextScene.id);
											sceneBridge?.focusStageScene?.(nextScene.id);
										}
									}}
									className="enikk-btn enikk-btn-sm !min-h-[26px] !px-1.5 shrink-0"
								>
									<ChevronLeft size={12} />
								</button>
								<select
									aria-label="Stage Scene"
									value={activeSceneId}
									onChange={(e) => {
										const nextId = e.target.value;
										setActiveStageScene(nextId);
										if (!nextId.startsWith("__")) {
											sceneBridge?.focusStageScene?.(nextId);
										}
									}}
									className="enikk-select flex-1 min-w-0 !min-h-[26px] !py-0.5 text-[11px]"
								>
									{hasOverlappingScenes && (
										<option value="__dedup__">No Duplicates (Auto)</option>
									)}
									<option value="__all__">All Scenes ({scenes.length})</option>
									<option value="__none__">Empty Stage (Hide All Scenes)</option>
									{scenes.map((sc, i) => (
										<option key={sc.id} value={sc.id}>
											Stage {i + 1}: {sc.name}
											{sc.actorCount > 0 ? ` (${sc.actorCount})` : ""}
										</option>
									))}
								</select>
								<button
									type="button"
									title="Next stage scene"
									onClick={() => {
										const nextIdx =
											activeSceneIndex < 0 || activeSceneIndex >= scenes.length - 1
												? 0
												: activeSceneIndex + 1;
										const nextScene = scenes[nextIdx];
										if (nextScene) {
											setActiveStageScene(nextScene.id);
											sceneBridge?.focusStageScene?.(nextScene.id);
										}
									}}
									className="enikk-btn enikk-btn-sm !min-h-[26px] !px-1.5 shrink-0"
								>
									<ChevronRight size={12} />
								</button>
								{activeSceneIndex >= 0 && (
									<button
										type="button"
										title="Focus camera on this stage scene"
										onClick={() => sceneBridge?.focusStageScene?.(activeSceneId)}
										className="enikk-btn enikk-btn-sm !min-h-[26px] !px-1.5 shrink-0"
									>
										<Crosshair size={12} className="text-[var(--cyan)]" />
									</button>
								)}
							</div>
						</div>
					)}

					{/* Global Stage Animation Controls */}
					{animatedCount > 0 && (
						<div className="enikk-subcard p-2 flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
									<Film className="w-3 h-3" />
									Stage Animation ({animatedCount})
								</span>
								<div className="flex items-center gap-1">
									<button
										type="button"
										aria-pressed={animPlaying}
										onClick={() => updateStage3D({ animPlaying: !animPlaying })}
										className={`enikk-btn enikk-btn-sm !min-h-[22px] !px-2 !text-[10px] ${
											animPlaying ? "enikk-btn-cyan" : "enikk-btn-accent"
										}`}
									>
										{animPlaying ? <Pause size={10} /> : <Play size={10} />}
										<span>{animPlaying ? "Playing" : "Paused"}</span>
									</button>
								</div>
							</div>

							<div className="flex items-center gap-2">
								<span className="text-[10.5px] text-[var(--muted)] shrink-0">
									Speed
								</span>
								<input
									type="range"
									className="enikk-range flex-1"
									min={0}
									max={3}
									step={0.05}
									value={animSpeed}
									onChange={(e) =>
										updateStage3D({ animSpeed: Number.parseFloat(e.target.value) })
									}
								/>
								<span className="enikk-mono text-[10.5px] w-9 text-right">
									{animSpeed.toFixed(2)}×
								</span>
							</div>

							<div className="flex items-center gap-1">
								{[0.5, 1, 1.5, 2].map((spd) => (
									<button
										key={spd}
										type="button"
										onClick={() => updateStage3D({ animSpeed: spd, animPlaying: true })}
										className={`enikk-btn enikk-btn-sm flex-1 !min-h-[20px] !px-1 !text-[9.5px] enikk-mono ${
											Math.abs(animSpeed - spd) < 0.01 ? "enikk-btn-cyan" : ""
										}`}
									>
										{spd}×
									</button>
								))}
							</div>
						</div>
					)}

					{/* Filter Tabs + Search + Bulk Hide/Show */}
					<div className="flex flex-col gap-1.5">
						<div className="grid grid-cols-4 gap-1">
							{(
								[
									["animated", `Anim (${animatedCount})`],
									["all", `All (${elements.length})`],
									["static", `Props (${staticCount})`],
									["hidden", `Hidden (${hiddenCount})`],
								] as [FilterTab, string][]
							).map(([tab, label]) => (
								<button
									key={tab}
									type="button"
									onClick={() => setFilter(tab)}
									className={`enikk-btn enikk-btn-sm !min-h-[22px] !px-1 !text-[9.5px] ${
										filter === tab ? "enikk-btn-accent" : ""
									}`}
								>
									{label}
								</button>
							))}
						</div>

						<div className="flex items-center gap-1.5">
							<div className="relative flex-1">
								<Search
									size={12}
									className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--muted)]"
								/>
								<input
									type="text"
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="Search actors, props, clips..."
									className="enikk-input !min-h-[26px] !py-0.5 !pl-7 !pr-6 text-[11px]"
								/>
								{query && (
									<button
										type="button"
										onClick={() => setQuery("")}
										aria-label="Clear search"
										className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
									>
										<X size={11} />
									</button>
								)}
							</div>

							{animatedCount > 0 && (
								<button
									type="button"
									onClick={() =>
										setAllStageElementsVisible(allAnimatedHidden, "animated")
									}
									title={
										allAnimatedHidden
											? "Show all animated actors and props"
											: "Hide all animated actors and props"
									}
									className={`enikk-btn enikk-btn-sm shrink-0 !min-h-[26px] !px-2 !text-[10px] ${
										allAnimatedHidden ? "enikk-btn-cyan" : ""
									}`}
								>
									{allAnimatedHidden ? <Eye size={11} /> : <EyeOff size={11} />}
									<span>{allAnimatedHidden ? "Show Anim" : "Hide Anim"}</span>
								</button>
							)}
						</div>

						{hiddenCount > 0 && (
							<div className="flex items-center justify-between gap-2 text-[10px] text-[var(--muted)]">
								<span>
									{hiddenCount} {hiddenCount === 1 ? "element" : "elements"} hidden
								</span>
								<button
									type="button"
									onClick={() => setAllStageElementsVisible(true, "all")}
									className="font-bold uppercase text-[var(--cyan)] hover:underline"
								>
									Show All
								</button>
							</div>
						)}
					</div>

					{/* Element Roster */}
					<div className="max-h-[210px] overflow-y-auto flex flex-col gap-1 pr-0.5">
						{filtered.length === 0 ? (
							<div className="rounded border border-dashed border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-2 text-center text-[10.5px] text-[var(--muted)]">
								No matching stage elements.
							</div>
						) : (
							filtered.map((el) => {
								const ov = overrides[el.id];
								const visible = ov?.visible ?? true;
								const paused = ov?.paused ?? false;
								const dirty = isOverrideDirty(ov);
								const selected = selectedId === el.id;

								return (
									<div
										key={el.id}
										className={`cmd-item flex items-center gap-1.5 px-2 py-1.5 transition ${
											selected ? "is-selected" : ""
										} ${!visible ? "opacity-55" : ""}`}
									>
										<button
											type="button"
											onClick={() => handleSelectRow(el)}
											className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
										>
											<span
												className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${
													el.animated
														? "border-[var(--cyan)]/40 bg-[var(--cyan-soft)] text-[var(--cyan)]"
														: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)]"
												}`}
											>
												{el.skinned ? (
													<User size={11} />
												) : el.animated ? (
													<Sparkles size={11} />
												) : (
													<Box size={11} />
												)}
											</span>
											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-1">
													<span className="truncate text-[11px] font-bold leading-tight text-[var(--text)]">
														{resolveFriendlyElementName(el.name, variantsByCode)}
													</span>
													{dirty && (
														<span
															title="Modified"
															className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--accent)]"
														/>
													)}
												</div>
												<div className="enikk-mono truncate text-[9.5px] leading-tight text-[var(--muted)]">
													{el.animated
														? `${el.clipNames.length} clip${el.clipNames.length === 1 ? "" : "s"}${el.duration > 0 ? ` · ${formatDuration(el.duration)}` : ""}${paused ? " · paused" : ""}`
														: `${el.meshCount} mesh${el.meshCount === 1 ? "" : "es"}`}
												</div>
											</div>
										</button>

										<div className="flex items-center gap-0.5 shrink-0">
											<button
												type="button"
												title="Focus camera on element"
												aria-label={`Focus ${el.name}`}
												onClick={() => {
													selectStageElement(el.id);
													sceneBridge?.focusStageElement?.(el.id);
												}}
												className="inline-flex h-6 w-6 items-center justify-center rounded border border-transparent text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] hover:text-[var(--cyan)]"
											>
												<Crosshair size={12} />
											</button>

											{el.animated && (
												<button
													type="button"
													title={paused ? "Resume animation" : "Pause animation"}
													aria-label={`${paused ? "Resume" : "Pause"} ${el.name}`}
													onClick={() =>
														updateStageElement(el.id, { paused: !paused })
													}
													className={`inline-flex h-6 w-6 items-center justify-center rounded border transition ${
														paused
															? "border-[var(--accent)]/60 bg-[var(--accent)]/15 text-[var(--accent)]"
															: "border-transparent text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
													}`}
												>
													{paused ? <Play size={11} /> : <Pause size={11} />}
												</button>
											)}

											<button
												type="button"
												title={visible ? "Hide element" : "Show element"}
												aria-label={`${visible ? "Hide" : "Show"} ${el.name}`}
												onClick={() =>
													updateStageElement(el.id, { visible: !visible })
												}
												className={`inline-flex h-6 w-6 items-center justify-center rounded border transition ${
													!visible
														? "border-[var(--danger)]/50 bg-[var(--danger-soft)] text-[var(--danger)]"
														: "border-transparent text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
												}`}
											>
												{visible ? <Eye size={12} /> : <EyeOff size={12} />}
											</button>
										</div>
									</div>
								);
							})
						)}
					</div>

					{exportNotice && (
						<div className="rounded border border-[var(--cyan)]/40 bg-[var(--cyan-soft)] px-2 py-1 text-[10.5px] text-[var(--cyan)]">
							{exportNotice}
						</div>
					)}

					{/* Selected Element Inspector */}
					{selectedEl && (
						<div className="enikk-subcard p-2.5 flex flex-col gap-2.5 border border-[var(--accent)]/50">
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--accent)]">
										Selected Stage {selectedEl.animated ? "Actor" : "Prop"}
									</div>
									<div className="truncate text-[12px] font-bold text-[var(--text)]">
										{resolveFriendlyElementName(selectedEl.name, variantsByCode)}
									</div>
								</div>
								<div className="flex items-center gap-1 shrink-0">
									<button
										type="button"
										title="Focus camera"
										onClick={() => sceneBridge?.focusStageElement?.(selectedEl.id)}
										className="enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5"
									>
										<Crosshair size={12} className="text-[var(--cyan)]" />
									</button>
									<button
										type="button"
										title={selectedOv.visible ? "Hide" : "Show"}
										onClick={() =>
											updateStageElement(selectedEl.id, {
												visible: !selectedOv.visible,
											})
										}
										className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5 ${
											!selectedOv.visible ? "enikk-btn-danger" : ""
										}`}
									>
										{selectedOv.visible ? <Eye size={12} /> : <EyeOff size={12} />}
									</button>
									{isOverrideDirty(overrides[selectedEl.id]) && (
										<button
											type="button"
											title="Reset this element"
											onClick={() => resetStageElement(selectedEl.id)}
											className="enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5"
										>
											<RotateCcw size={11} />
										</button>
									)}
									<button
										type="button"
										title="Deselect element"
										onClick={() => selectStageElement(null)}
										className="enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5"
									>
										<X size={12} />
									</button>
								</div>
							</div>

							{/* Inline 3D Gizmo Switch */}
							<div className="grid grid-cols-4 gap-1">
								{GIZMO_MODES.map(({ mode, label, Icon }) => (
									<button
										key={mode}
										type="button"
										aria-pressed={gizmo === mode}
										onClick={() => setGizmo(mode)}
										className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
											gizmo === mode
												? mode === "off"
													? "enikk-btn-cyan"
													: "enikk-btn-accent"
												: ""
										}`}
									>
										<Icon size={11} />
										<span>{label}</span>
									</button>
								))}
							</div>

							{/* Extract / Download Actions */}
							{(() => {
								const canDance = selectedEl.humanoid ?? selectedEl.skinned;
								return (
									<div className={`grid gap-1.5 ${canDance ? "grid-cols-2" : "grid-cols-1"}`}>
										{canDance && (
											<button
												type="button"
												disabled={exportBusy !== null}
												title="Extract this rigged character into a playable Cast slot so you can put any dance or pose on them"
												onClick={() => void handlePromoteToDancer(selectedEl)}
												className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[26px] !text-[10.5px]"
											>
												{exportBusy === "dancer" ? (
													<Loader2 size={11} className="animate-spin" />
												) : (
													<UserPlus size={11} />
												)}
												<span>Make Dancer</span>
											</button>
										)}
										<button
											type="button"
											disabled={exportBusy !== null}
											title="Download this stage character or prop as a standalone .glb model"
											onClick={() => void handleDownloadElementGlb(selectedEl)}
											className="enikk-btn enikk-btn-sm !min-h-[26px] !text-[10.5px]"
										>
											{exportBusy === "download" ? (
												<Loader2 size={11} className="animate-spin" />
											) : (
												<Download size={11} />
											)}
											<span>Download GLB</span>
										</button>
									</div>
								);
							})()}

							{/* Per-Element Animation Controls */}
							{selectedEl.animated && (
								<div className="flex flex-col gap-2 pt-1.5 border-t border-[var(--line)]">
									<div className="flex items-center justify-between gap-2">
										<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
											Animation
										</span>
										<button
											type="button"
											onClick={() =>
												updateStageElement(selectedEl.id, {
													paused: !selectedOv.paused,
												})
											}
											className={`enikk-btn enikk-btn-sm !min-h-[22px] !px-2 !text-[10px] ${
												selectedOv.paused ? "enikk-btn-accent" : "enikk-btn-cyan"
											}`}
										>
											{selectedOv.paused ? <Play size={10} /> : <Pause size={10} />}
											<span>{selectedOv.paused ? "Paused" : "Playing"}</span>
										</button>
									</div>

									<div className="flex flex-col gap-1">
										<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
											Clip
										</span>
										<select
											value={selectedOv.clipName ?? "__all__"}
											onChange={(e) => {
												const val = e.target.value;
												updateStageElement(selectedEl.id, {
													clipName: val === "__all__" ? null : val,
												});
											}}
											className="enikk-select !min-h-[26px] !py-0.5 text-[11px]"
										>
											<option value="__all__">
												All Clips ({selectedEl.clipNames.length})
											</option>
											<option value="__rest__">Freeze Rest Pose</option>
											{selectedEl.clipNames.map((clip) => (
												<option key={clip} value={clip}>
													{clip}
												</option>
											))}
										</select>
									</div>

									<div className="flex flex-col gap-1">
										<div className="flex justify-between text-[10.5px]">
											<span className="text-[var(--muted)]">Speed</span>
											<span className="enikk-mono">
												{selectedOv.speed.toFixed(2)}×
											</span>
										</div>
										<input
											type="range"
											className="enikk-range"
											min={0}
											max={3}
											step={0.05}
											value={selectedOv.speed}
											onDoubleClick={() =>
												updateStageElement(selectedEl.id, { speed: 1 })
											}
											onChange={(e) =>
												updateStageElement(selectedEl.id, {
													speed: Number.parseFloat(e.target.value),
												})
											}
										/>
									</div>

									<div className="flex flex-col gap-1">
										<div className="flex justify-between text-[10.5px]">
											<span className="text-[var(--muted)]">
												{selectedOv.paused ? "Scrub Time" : "Time Offset"}
											</span>
											<span className="enikk-mono">
												{selectedOv.timeOffset.toFixed(2)}s
											</span>
										</div>
										<input
											type="range"
											className="enikk-range"
											min={0}
											max={Math.max(selectedEl.duration || 5, 1)}
											step={0.02}
											value={Math.max(
												0,
												Math.min(
													Math.max(selectedEl.duration || 5, 1),
													selectedOv.timeOffset,
												),
											)}
											onDoubleClick={() =>
												updateStageElement(selectedEl.id, { timeOffset: 0 })
											}
											onChange={(e) =>
												updateStageElement(selectedEl.id, {
													timeOffset: Number.parseFloat(e.target.value),
												})
											}
										/>
									</div>
								</div>
							)}

							{/* Transform Controls */}
							<div className="flex flex-col gap-2.5 pt-1.5 border-t border-[var(--line)]">
								<AxisSliders
									label="Position Offset"
									value={selectedOv.position}
									min={-25}
									max={25}
									step={0.05}
									unit="m"
									onChange={(position) =>
										updateStageElement(selectedEl.id, { position })
									}
									onReset={() =>
										updateStageElement(selectedEl.id, { position: [0, 0, 0] })
									}
								/>

								<AxisSliders
									label="Rotation Offset"
									value={selectedOv.rotation}
									min={-180}
									max={180}
									step={1}
									unit="°"
									onChange={(rotation) =>
										updateStageElement(selectedEl.id, { rotation })
									}
									onReset={() =>
										updateStageElement(selectedEl.id, { rotation: [0, 0, 0] })
									}
								/>

								<div className="flex flex-col gap-1.5">
									<div className="flex items-center justify-between gap-2">
										<span className="text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
											Scale
										</span>
										<div className="flex items-center gap-2">
											<button
												type="button"
												onClick={() => setShowPerAxisScale((v) => !v)}
												className="inline-flex items-center gap-0.5 text-[10px] font-bold uppercase text-[var(--cyan)] hover:underline"
											>
												<span>{showPerAxisScale ? "Uniform" : "XYZ"}</span>
												<ChevronDown
													size={10}
													className={`transition-transform ${showPerAxisScale ? "rotate-180" : ""}`}
												/>
											</button>
											<button
												type="button"
												onClick={() =>
													updateStageElement(selectedEl.id, {
														scale: [1, 1, 1],
													})
												}
												className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
											>
												<RotateCcw className="w-3 h-3" />
												Reset
											</button>
										</div>
									</div>

									{!showPerAxisScale ? (
										<div className="flex items-center gap-2">
											<input
												type="range"
												className="enikk-range flex-1"
												min={0.05}
												max={4}
												step={0.05}
												value={Math.max(0.05, Math.min(4, uniformScale))}
												onDoubleClick={() =>
													updateStageElement(selectedEl.id, {
														scale: [1, 1, 1],
													})
												}
												onChange={(e) => {
													const s = Number.parseFloat(e.target.value);
													const next: Vec3 = [s, s, s];
													updateStageElement(selectedEl.id, { scale: next });
												}}
											/>
											<span className="enikk-mono text-[11px] w-10 text-right">
												{uniformScale.toFixed(2)}×
											</span>
										</div>
									) : (
										<AxisSliders
											label="Scale XYZ"
											value={selectedOv.scale}
											min={0.05}
											max={4}
											step={0.05}
											unit="×"
											onChange={(scale) =>
												updateStageElement(selectedEl.id, { scale })
											}
										/>
									)}
								</div>
							</div>
						</div>
					)}
				</>
			)}
		</section>
	);
}
