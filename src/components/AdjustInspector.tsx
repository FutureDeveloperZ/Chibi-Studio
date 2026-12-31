import {
	Bone,
	Box,
	Check,
	ChevronDown,
	ChevronRight,
	Download,
	Eye,
	EyeOff,
	FlipHorizontal2,
	Hand,
	Layers,
	Link2,
	Move,
	Package,
	Rotate3d,
	RotateCcw,
	Maximize2,
	Search,
	Sliders,
	Trash2,
	Upload,
	Wind,
	X,
} from "lucide-react";
import { useMemo, useRef, useState } from "react";
import {
	buildShareUrl,
	downloadJsonFile,
	readJsonFile,
} from "../services/urlState";
import {
	BODY_REGIONS,
	createDefaultRig,
	createDefaultRuntime,
	useStudioStore,
} from "../store/useStudioStore";
import { useScenePackageStore } from "../store/useScenePackageStore";
import type {
	BodyRegion,
	GizmoMode,
	PoseExportJson,
	RegionSource,
	SceneExportJson,
} from "../types/studio";
import { AxisSliders } from "./AxisSliders";
import { CastPanel } from "./CastPanel";
import { ModelParts } from "./ModelParts";

const REGION_LABELS: Record<BodyRegion, string> = {
	head: "Head",
	face: "Face",
	leftArm: "Left Arm",
	rightArm: "Right Arm",
	torso: "Torso",
	legs: "Legs",
	weapon: "Weapon",
};

const NEXT_REGION_SOURCE: Record<RegionSource, RegionSource> = {
	motionB: "actorA",
	actorA: "rest",
	rest: "motionB",
};

const REGION_BADGE: Record<RegionSource, { label: string; className: string }> = {
	motionB: {
		label: "Motion B",
		className: "text-[var(--cyan)] bg-[var(--cyan-soft)] border-[var(--cyan)]/45",
	},
	actorA: {
		label: "Actor A",
		className: "text-amber-400 bg-amber-500/15 border-amber-500/45",
	},
	rest: {
		label: "Rest Lock",
		className: "text-[var(--danger)] bg-[var(--danger-soft)] border-[var(--danger)]/45",
	},
};

const GIZMO_BUTTONS: { mode: GizmoMode; label: string; shortcut?: string; icon: typeof Move }[] = [
	{ mode: "off", label: "Off", icon: X },
	{ mode: "move", label: "Move", shortcut: "W", icon: Move },
	{ mode: "rotate", label: "Rotate", shortcut: "E", icon: Rotate3d },
	{ mode: "scale", label: "Scale", shortcut: "R", icon: Maximize2 },
];

function shortBoneName(path: string): string {
	const parts = path.split(/[/.]/);
	return parts[parts.length - 1] || path;
}

export function AdjustInspector() {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const runtime = useStudioStore((s) => s.runtime);
	const propsList = useStudioStore((s) => s.props);
	const selectedProp = useStudioStore((s) => s.selectedProp);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const skeleton = useStudioStore((s) => s.ui.skeleton);
	const gizmo = useStudioStore((s) => s.ui.gizmo);
	const pickupMode = useStudioStore((s) => s.ui.pickupMode);

	const setActiveId = useStudioStore((s) => s.setActiveId);
	const setSkeleton = useStudioStore((s) => s.setSkeleton);
	const setGizmo = useStudioStore((s) => s.setGizmo);
	const setPickupMode = useStudioStore((s) => s.setPickupMode);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);
	const updateSlotRig = useStudioStore((s) => s.updateSlotRig);
	const setRegionSource = useStudioStore((s) => s.setRegionSource);
	const setBoneOverride = useStudioStore((s) => s.setBoneOverride);
	const resetBoneOverrides = useStudioStore((s) => s.resetBoneOverrides);
	const updateSlotRuntime = useStudioStore((s) => s.updateSlotRuntime);
	const setSlotTransform = useStudioStore((s) => s.setSlotTransform);
	const removeSlot = useStudioStore((s) => s.removeSlot);
	const updateProp = useStudioStore((s) => s.updateProp);
	const updatePropTransform = useStudioStore((s) => s.updatePropTransform);
	const removeProp = useStudioStore((s) => s.removeProp);
	const setSelectedProp = useStudioStore((s) => s.setSelectedProp);
	const exportActivePoseJson = useStudioStore((s) => s.exportActivePoseJson);
	const importActivePoseJson = useStudioStore((s) => s.importActivePoseJson);
	const exportSceneJson = useStudioStore((s) => s.exportSceneJson);
	const importSceneJson = useStudioStore((s) => s.importSceneJson);

	const [boneQuery, setBoneQuery] = useState("");
	const [expandedSlotId, setExpandedSlotId] = useState<number | null>(activeId);
	const [expandedPropId, setExpandedPropId] = useState<string | null>(null);
	const [poseStatus, setPoseStatus] = useState<string | null>(null);
	const [sceneStatus, setSceneStatus] = useState<string | null>(null);
	const [shareCopied, setShareCopied] = useState(false);

	const poseFileRef = useRef<HTMLInputElement>(null);
	const sceneFileRef = useRef<HTMLInputElement>(null);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const rt = (activeSlot ? runtime[activeSlot.id] : undefined) ?? createDefaultRuntime();

	const filteredBones = useMemo(() => {
		const q = boneQuery.trim().toLowerCase();
		if (!q) return rt.bones;
		return rt.bones.filter((b) => b.toLowerCase().includes(q));
	}, [rt.bones, boneQuery]);

	if (!activeSlot) return null;

	const { rig } = activeSlot;
	const overrideCount = Object.keys(rig.overrides).length;
	const selectedBone = rig.selectedBone;
	const selectedOverride = selectedBone ? rig.overrides[selectedBone] : undefined;

	const secondaryClipOptions = Array.from(
		new Set([rig.secondaryClip, ...rt.actorClips].filter(Boolean)),
	);

	const resolveActorName = (id: string) => {
		if (id.startsWith("local:")) return localModels[id]?.name ?? "Local GLB";
		return variantMap[id]?.name ?? id;
	};

	const flashMessage = (setter: (msg: string | null) => void, msg: string) => {
		setter(msg);
		window.setTimeout(() => setter(null), 2800);
	};

	const handleSavePose = () => {
		const pose = exportActivePoseJson();
		if (!pose) return;
		const safeClip = activeSlot.clip.replace(/[^a-zA-Z0-9_-]+/g, "_");
		downloadJsonFile(`enikk-pose-${activeSlot.actor}-${safeClip}.json`, pose);
		flashMessage(setPoseStatus, "Pose JSON downloaded.");
	};

	const handleLoadPoseFile = async (file: File | undefined) => {
		if (!file) return;
		try {
			const data = await readJsonFile<PoseExportJson>(file);
			if (data?.schema !== "enikk-chibi-pose/v1") {
				flashMessage(setPoseStatus, "Invalid pose file schema.");
				return;
			}
			importActivePoseJson(data);
			flashMessage(setPoseStatus, `Loaded pose from ${file.name}.`);
		} catch (err) {
			flashMessage(setPoseStatus, err instanceof Error ? err.message : "Failed to read pose JSON.");
		} finally {
			if (poseFileRef.current) poseFileRef.current.value = "";
		}
	};

	const handleSaveScene = () => {
		const scene = exportSceneJson();
		downloadJsonFile("enikk-scene.json", scene);
		flashMessage(setSceneStatus, "Scene JSON downloaded.");
	};

	const handleLoadSceneFile = async (file: File | undefined) => {
		if (!file) return;
		try {
			const data = await readJsonFile<SceneExportJson>(file);
			if (data?.schema !== "enikk-chibi-scene/v1" || !Array.isArray(data.slots) || data.slots.length === 0) {
				flashMessage(setSceneStatus, "Invalid scene file schema.");
				return;
			}
			importSceneJson(data);
			flashMessage(setSceneStatus, `Loaded scene (${data.slots.length} slot${data.slots.length > 1 ? "s" : ""}).`);
		} catch (err) {
			flashMessage(setSceneStatus, err instanceof Error ? err.message : "Failed to read scene JSON.");
		} finally {
			if (sceneFileRef.current) sceneFileRef.current.value = "";
		}
	};

	const handleCopyShareUrl = async () => {
		const url = buildShareUrl();
		try {
			await navigator.clipboard.writeText(url);
		} catch {
			const ta = document.createElement("textarea");
			ta.value = url;
			ta.style.position = "fixed";
			ta.style.opacity = "0";
			document.body.appendChild(ta);
			ta.select();
			document.execCommand("copy");
			document.body.removeChild(ta);
		}
		setShareCopied(true);
		window.setTimeout(() => setShareCopied(false), 2000);
	};

	return (
		<div className="flex flex-col gap-3">
			{/* Stage Cast Strip & Active Slot Summary */}
			<CastPanel />

			{/* Model Extras & Companion Dance Rig */}
			<ModelParts key={activeSlot.actor} slot={activeSlot} defaultOpen />

			{/* Core Rig Toggles */}
			<section className="enikk-card p-2.5 flex flex-col gap-2.5">
				<span className="diamond-heading">Core Rig Controls</span>

				{/* Root Mode */}
				<div className="flex flex-col gap-1">
					<span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
						Root Mode
					</span>
					<div className="grid grid-cols-2 gap-1">
						<button
							type="button"
							onClick={() => updateSlotRig(activeSlot.id, { rootMode: "ground-scaled" })}
							className={`enikk-btn enikk-btn-sm ${
								rig.rootMode === "ground-scaled" ? "enikk-btn-cyan" : ""
							}`}
						>
							Ground-Scaled
						</button>
						<button
							type="button"
							onClick={() => updateSlotRig(activeSlot.id, { rootMode: "prop-locked" })}
							className={`enikk-btn enikk-btn-sm ${
								rig.rootMode === "prop-locked" ? "enikk-btn-cyan" : ""
							}`}
						>
							Prop-Locked
						</button>
					</div>
				</div>

				{/* Facing Alignment */}
				<div className="flex flex-col gap-1">
					<span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
						Facing Alignment
					</span>
					<div className="grid grid-cols-2 gap-1">
						<button
							type="button"
							onClick={() => updateSlotRig(activeSlot.id, { alignFront: "clip" })}
							className={`enikk-btn enikk-btn-sm ${
								rig.alignFront === "clip" ? "enikk-btn-cyan" : ""
							}`}
						>
							Clip Front
						</button>
						<button
							type="button"
							onClick={() => updateSlotRig(activeSlot.id, { alignFront: "character" })}
							className={`enikk-btn enikk-btn-sm ${
								rig.alignFront === "character" ? "enikk-btn-cyan" : ""
							}`}
						>
							Character Idle
						</button>
					</div>
				</div>

				{/* Head Look-At Tracking */}
				<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
					<div className="flex items-center justify-between">
						<span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
							Head Look-At
						</span>
						{rig.lookAt !== "off" && (
							<span className="enikk-mono text-[10px] text-[var(--cyan)]">
								{rig.lookAtStrength}%
							</span>
						)}
					</div>
					<div className="flex flex-wrap gap-1">
						<button
							type="button"
							onClick={() => updateSlotRig(activeSlot.id, { lookAt: "off" })}
							className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px] ${
								rig.lookAt === "off" ? "enikk-btn-cyan" : ""
							}`}
						>
							Off
						</button>
						<button
							type="button"
							onClick={() => updateSlotRig(activeSlot.id, { lookAt: "camera" })}
							className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px] ${
								rig.lookAt === "camera" ? "enikk-btn-accent" : ""
							}`}
						>
							Camera
						</button>
						{slots
							.filter((s) => s.id !== activeSlot.id)
							.map((other) => (
								<button
									key={other.id}
									type="button"
									onClick={() => updateSlotRig(activeSlot.id, { lookAt: other.id })}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px] ${
										rig.lookAt === other.id ? "enikk-btn-accent" : ""
									}`}
								>
									Slot #{other.id}
								</button>
							))}
					</div>
					{rig.lookAt !== "off" && (
						<input
							type="range"
							className="enikk-range"
							min={10}
							max={100}
							step={1}
							value={rig.lookAtStrength}
							onChange={(e) =>
								updateSlotRig(activeSlot.id, {
									lookAtStrength: Number.parseInt(e.target.value, 10),
								})
							}
						/>
					)}
				</div>

				{/* Quick Rig Switches */}
				<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
					<button
						type="button"
						aria-pressed={rig.spring.enabled}
						onClick={() =>
							updateSlotRig(activeSlot.id, {
								spring: { ...rig.spring, enabled: !rig.spring.enabled },
							})
						}
						className={`enikk-btn enikk-btn-sm justify-between w-full ${
							rig.spring.enabled ? "enikk-btn-cyan" : ""
						}`}
					>
						<span className="inline-flex items-center gap-1.5">
							<Wind className="w-3.5 h-3.5" />
							Hair &amp; Cloth Physics
						</span>
						<span className="enikk-mono text-[10px] px-1.5 py-0.5 rounded bg-black/20">
							{rt.springBoneCount} bones · {rig.spring.enabled ? "ON" : "OFF"}
						</span>
					</button>

					<button
						type="button"
						aria-pressed={rig.mirror}
						onClick={() => updateSlotRig(activeSlot.id, { mirror: !rig.mirror })}
						className={`enikk-btn enikk-btn-sm justify-between w-full ${
							rig.mirror ? "enikk-btn-accent" : ""
						}`}
					>
						<span className="inline-flex items-center gap-1.5">
							<FlipHorizontal2 className="w-3.5 h-3.5" />
							Sagittal Mirror (L↔R)
						</span>
						<span className="enikk-mono text-[10px]">{rig.mirror ? "MIRRORED" : "OFF"}</span>
					</button>

					<button
						type="button"
						aria-pressed={pickupMode}
						onClick={() => setPickupMode(!pickupMode)}
						className={`enikk-btn enikk-btn-sm justify-between w-full ${
							pickupMode ? "enikk-btn-accent" : ""
						}`}
					>
						<span className="inline-flex items-center gap-1.5">
							<Hand className="w-3.5 h-3.5" />
							Pick-Up Drag Mode
						</span>
						<span className="enikk-mono text-[10px]">{pickupMode ? "ACTIVE" : "OFF"}</span>
					</button>

					{pickupMode && (
						<div className="enikk-subcard p-2 flex flex-col gap-2">
							<div className="flex items-center justify-between">
								<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent)]">
									Pick-Up Offset
								</span>
								<button
									type="button"
									onClick={() => updateSlotRuntime(activeSlot.id, { pickupOffset: [0, 0] })}
									className="text-[10.5px] text-[var(--muted)] hover:text-[var(--accent)] inline-flex items-center gap-1"
								>
									<RotateCcw className="w-3 h-3" />
									Reset
								</button>
							</div>
							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[11px]">
									<span className="text-[var(--muted)]">Across</span>
									<span className="enikk-mono">{rt.pickupOffset[0].toFixed(2)} m</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={-1.5}
									max={1.5}
									step={0.01}
									value={rt.pickupOffset[0]}
									onChange={(e) =>
										updateSlotRuntime(activeSlot.id, {
											pickupOffset: [Number.parseFloat(e.target.value), rt.pickupOffset[1]],
										})
									}
								/>
							</div>
							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[11px]">
									<span className="text-[var(--muted)]">Height</span>
									<span className="enikk-mono">{rt.pickupOffset[1].toFixed(2)} m</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={-0.5}
									max={1.5}
									step={0.01}
									value={rt.pickupOffset[1]}
									onChange={(e) =>
										updateSlotRuntime(activeSlot.id, {
											pickupOffset: [rt.pickupOffset[0], Number.parseFloat(e.target.value)],
										})
									}
								/>
							</div>
						</div>
					)}
				</div>
			</section>

			{/* Disclosure 1: Body Mixer (7 Regions) */}
			<details className="enikk-details" open>
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Layers className="w-3.5 h-3.5 text-[var(--cyan)]" />
						Body Mixer (7 Regions)
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">
					<div className="grid grid-cols-2 gap-1.5">
						{BODY_REGIONS.map((region) => {
							const src = rig.regions[region];
							const badge = REGION_BADGE[src];
							return (
								<button
									key={region}
									type="button"
									onClick={() =>
										setRegionSource(activeSlot.id, region, NEXT_REGION_SOURCE[src])
									}
									title={`Cycle ${REGION_LABELS[region]} source (Motion B → Actor A → Rest Lock)`}
									className="cmd-item px-2 py-1.5 flex items-center justify-between gap-1 text-left"
								>
									<span className="text-[11.5px] font-bold truncate">
										{REGION_LABELS[region]}
									</span>
									<span
										className={`enikk-mono text-[9.5px] font-bold uppercase px-1.5 py-0.5 rounded border shrink-0 ${badge.className}`}
									>
										{badge.label}
									</span>
								</button>
							);
						})}
					</div>

					<div className="flex flex-col gap-1">
						<label className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
							Secondary Clip (Actor A Regions)
						</label>
						<select
							className="enikk-select !min-h-[30px] !py-1 !text-[12px]"
							value={rig.secondaryClip}
							onChange={(e) =>
								updateSlotRig(activeSlot.id, { secondaryClip: e.target.value })
							}
						>
							{secondaryClipOptions.length > 0 ? (
								secondaryClipOptions.map((clipName) => (
									<option key={clipName} value={clipName}>
										{clipName}
									</option>
								))
							) : (
								<option value="idle">idle</option>
							)}
						</select>
					</div>

					<button
						type="button"
						className="enikk-btn enikk-btn-sm w-full"
						onClick={() => {
							const def = createDefaultRig();
							updateSlotRig(activeSlot.id, {
								regions: { ...def.regions },
								secondaryClip: def.secondaryClip,
							});
						}}
					>
						<RotateCcw className="w-3 h-3" />
						Reset Mixer
					</button>
				</div>
			</details>

			{/* Disclosure 2: Root & Physics Tuning */}
			<details className="enikk-details">
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Sliders className="w-3.5 h-3.5 text-[var(--accent)]" />
						Root &amp; Physics Tuning
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">
					<AxisSliders
						label="Root Offset"
						value={rig.offset}
						min={-0.5}
						max={0.5}
						step={0.005}
						unit="m"
						onChange={(offset) => updateSlotRig(activeSlot.id, { offset })}
						onReset={() => updateSlotRig(activeSlot.id, { offset: [0, 0, 0] })}
					/>

					<div className="flex flex-col gap-1 pt-2 border-t border-[var(--line)]">
						<div className="flex items-center justify-between text-[11px]">
							<span className="font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
								Arm Spread
							</span>
							<span className="enikk-mono">{rig.armSpread.toFixed(1)}°</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={0}
							max={30}
							step={0.5}
							value={rig.armSpread}
							onChange={(e) =>
								updateSlotRig(activeSlot.id, {
									armSpread: Number.parseFloat(e.target.value),
								})
							}
						/>
					</div>

					<div className="flex flex-col gap-2 pt-2 border-t border-[var(--line)]">
						<div className="flex flex-col gap-1">
							<div className="flex items-center justify-between text-[11px]">
								<span className="font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
									Spring Stiffness
								</span>
								<span className="enikk-mono">{rig.spring.stiffness}%</span>
							</div>
							<input
								type="range"
								className="enikk-range"
								min={0}
								max={100}
								step={1}
								disabled={!rig.spring.enabled}
								value={rig.spring.stiffness}
								onChange={(e) =>
									updateSlotRig(activeSlot.id, {
										spring: { ...rig.spring, stiffness: Number.parseInt(e.target.value, 10) },
									})
								}
							/>
						</div>

						<div className="flex flex-col gap-1">
							<div className="flex items-center justify-between text-[11px]">
								<span className="font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
									Damping
								</span>
								<span className="enikk-mono">{rig.spring.damping}%</span>
							</div>
							<input
								type="range"
								className="enikk-range"
								min={0}
								max={100}
								step={1}
								disabled={!rig.spring.enabled}
								value={rig.spring.damping}
								onChange={(e) =>
									updateSlotRig(activeSlot.id, {
										spring: { ...rig.spring, damping: Number.parseInt(e.target.value, 10) },
									})
								}
							/>
						</div>

						<div className="flex flex-col gap-1">
							<div className="flex items-center justify-between text-[11px]">
								<span className="font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
									Wind
								</span>
								<span className="enikk-mono">{rig.spring.wind}%</span>
							</div>
							<input
								type="range"
								className="enikk-range"
								min={0}
								max={100}
								step={1}
								disabled={!rig.spring.enabled}
								value={rig.spring.wind}
								onChange={(e) =>
									updateSlotRig(activeSlot.id, {
										spring: { ...rig.spring, wind: Number.parseInt(e.target.value, 10) },
									})
								}
							/>
						</div>

						<button
							type="button"
							className="enikk-btn enikk-btn-sm w-full"
							onClick={() => {
								const def = createDefaultRig();
								updateSlotRig(activeSlot.id, { spring: { ...def.spring } });
							}}
						>
							<RotateCcw className="w-3 h-3" />
							Reset Physics
						</button>
					</div>
				</div>
			</details>

			{/* Disclosure 3: Mapping & Skeleton (FK Posing) */}
			<details className="enikk-details">
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Bone className="w-3.5 h-3.5 text-[var(--cyan)]" />
						Mapping &amp; Skeleton (FK)
					</span>
					<span className="inline-flex items-center gap-1.5">
						{overrideCount > 0 && (
							<span className="enikk-mono text-[10px] px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-ink)]">
								{overrideCount}
							</span>
						)}
						<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
					</span>
				</summary>
				<div className="enikk-details-body">
					<div className="flex items-center gap-1.5">
						<button
							type="button"
							aria-pressed={skeleton}
							onClick={() => setSkeleton(!skeleton)}
							className={`enikk-btn enikk-btn-sm flex-1 ${skeleton ? "enikk-btn-cyan" : ""}`}
						>
							<Bone className="w-3.5 h-3.5" />
							X-Ray Skeleton: {skeleton ? "ON" : "OFF"}
						</button>
						<span className="enikk-mono text-[10.5px] px-2 py-1 rounded border border-[var(--line)] bg-[var(--panel)] text-[var(--muted)] shrink-0">
							{rt.bones.length} bones
						</span>
					</div>

					<div className="relative">
						<Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
						<input
							type="search"
							className="enikk-input !min-h-[30px] !pl-8 !py-1 !text-[12px]"
							placeholder="Search skeleton bones..."
							value={boneQuery}
							onChange={(e) => setBoneQuery(e.target.value)}
						/>
					</div>

					{/* Scrollable Bone List */}
					<div className="max-h-44 overflow-y-auto flex flex-col gap-1 pr-0.5">
						{filteredBones.length === 0 ? (
							<div className="text-[11.5px] text-[var(--muted)] text-center py-4">
								{rt.bones.length === 0 ? "Waiting for skeleton..." : "No matching bones."}
							</div>
						) : (
							filteredBones.map((bone) => {
								const ov = rig.overrides[bone];
								const isSel = selectedBone === bone;
								const hasRot =
									ov?.rotation !== undefined &&
									(ov.rotation[0] !== 0 || ov.rotation[1] !== 0 || ov.rotation[2] !== 0);
								return (
									<button
										key={bone}
										type="button"
										title={bone}
										onClick={() => {
											updateSlotRig(activeSlot.id, { selectedBone: bone });
											if (!skeleton) setSkeleton(true);
										}}
										className={`cmd-item px-2 py-1 flex items-center justify-between gap-1.5 text-left !text-[11.5px] ${
											isSel ? "is-selected" : ""
										}`}
									>
										<span className="enikk-mono truncate">{shortBoneName(bone)}</span>
										<span className="inline-flex items-center gap-1 shrink-0">
											{ov?.source && (
												<span className="px-1 py-0.2 rounded text-[9px] font-bold uppercase bg-[var(--cyan-soft)] text-[var(--cyan)]">
													Remap
												</span>
											)}
											{hasRot && (
												<span className="px-1 py-0.2 rounded text-[9px] font-bold uppercase bg-amber-500/20 text-amber-400">
													FK
												</span>
											)}
											{ov?.muted && (
												<span className="px-1 py-0.2 rounded text-[9px] font-bold uppercase bg-[var(--danger-soft)] text-[var(--danger)]">
													Lock
												</span>
											)}
										</span>
									</button>
								);
							})
						)}
					</div>

					{/* Selected Bone Editor */}
					{selectedBone && (
						<div className="enikk-card p-2.5 flex flex-col gap-2.5">
							<div className="flex items-center justify-between gap-2 pb-1.5 border-b border-[var(--line)]">
								<div className="min-w-0">
									<div className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
										Selected Bone
									</div>
									<div className="enikk-mono text-[12px] font-bold truncate" title={selectedBone}>
										{shortBoneName(selectedBone)}
									</div>
								</div>
								<button
									type="button"
									onClick={() => updateSlotRig(activeSlot.id, { selectedBone: null })}
									className="p-1 rounded hover:bg-[var(--panel-subtle)] text-[var(--muted)]"
									title="Deselect bone"
								>
									<X className="w-3.5 h-3.5" />
								</button>
							</div>

							<div className="flex flex-col gap-1">
								<label className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
									Source Bone Remap
								</label>
								<select
									className="enikk-select !min-h-[30px] !py-1 !text-[11.5px] enikk-mono"
									value={selectedOverride?.source ?? ""}
									onChange={(e) => {
										const val = e.target.value;
										setBoneOverride(activeSlot.id, selectedBone, {
											source: val || undefined,
										});
									}}
								>
									<option value="">Auto (Default Mapping)</option>
									{rt.sourceBones.map((sb) => (
										<option key={sb} value={sb}>
											{shortBoneName(sb)}
										</option>
									))}
								</select>
							</div>

							<label className="flex items-center justify-between gap-2 text-[12px] cursor-pointer select-none">
								<span className="font-bold text-[var(--text)]">Rest Lock (Freeze)</span>
								<input
									type="checkbox"
									className="accent-[var(--accent)] w-4 h-4"
									checked={Boolean(selectedOverride?.muted)}
									onChange={(e) =>
										setBoneOverride(activeSlot.id, selectedBone, {
											muted: e.target.checked,
										})
									}
								/>
							</label>

							<AxisSliders
								label="FK Rotation Offset"
								value={selectedOverride?.rotation ?? [0, 0, 0]}
								min={-180}
								max={180}
								step={1}
								unit="°"
								onChange={(rotation) =>
									setBoneOverride(activeSlot.id, selectedBone, { rotation })
								}
								onReset={() =>
									setBoneOverride(activeSlot.id, selectedBone, { rotation: [0, 0, 0] })
								}
							/>

							<button
								type="button"
								className="enikk-btn enikk-btn-sm w-full"
								onClick={() => setBoneOverride(activeSlot.id, selectedBone, null)}
							>
								<RotateCcw className="w-3 h-3" />
								Reset Bone
							</button>
						</div>
					)}

					{/* Pose Footer Actions */}
					<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
						<button
							type="button"
							disabled={overrideCount === 0}
							onClick={() => resetBoneOverrides(activeSlot.id)}
							className="enikk-btn enikk-btn-sm w-full"
						>
							<RotateCcw className="w-3 h-3" />
							Reset All Bones ({overrideCount})
						</button>
						<div className="grid grid-cols-2 gap-1.5">
							<button
								type="button"
								onClick={handleSavePose}
								className="enikk-btn enikk-btn-sm"
							>
								<Download className="w-3.5 h-3.5" />
								Save Pose JSON
							</button>
							<button
								type="button"
								onClick={() => poseFileRef.current?.click()}
								className="enikk-btn enikk-btn-sm"
							>
								<Upload className="w-3.5 h-3.5" />
								Load Pose JSON
							</button>
							<input
								ref={poseFileRef}
								type="file"
								accept=".json,application/json"
								className="hidden"
								onChange={(e) => void handleLoadPoseFile(e.target.files?.[0])}
							/>
						</div>
						{poseStatus && (
							<p className="m-0 text-[11px] text-[var(--cyan)] enikk-mono">{poseStatus}</p>
						)}
					</div>
				</div>
			</details>

			{/* Disclosure 4: Scene & Slots (Outliner + Gizmo) */}
			<details className="enikk-details">
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Box className="w-3.5 h-3.5 text-[var(--accent)]" />
						Scene &amp; Slots ({slots.length} + {propsList.length})
					</span>
					<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
				</summary>
				<div className="enikk-details-body">
					{/* Gizmo Mode Bar */}
					<div className="flex flex-col gap-1">
						<span className="text-[10.5px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
							3D Transform Gizmo
						</span>
						<div className="grid grid-cols-4 gap-1">
							{GIZMO_BUTTONS.map((btn) => {
								const Icon = btn.icon;
								const active = gizmo === btn.mode;
								return (
									<button
										key={btn.mode}
										type="button"
										onClick={() => setGizmo(btn.mode)}
										className={`enikk-btn enikk-btn-sm !px-1 !text-[10.5px] ${
											active ? "enikk-btn-accent" : ""
										}`}
									>
										<Icon className="w-3 h-3" />
										<span>
											{btn.label}
											{btn.shortcut ? ` ${btn.shortcut}` : ""}
										</span>
									</button>
								);
							})}
						</div>
					</div>

					{/* Slots Outliner */}
					<div className="flex flex-col gap-1.5">
						<span className="diamond-heading">Stage Slots ({slots.length})</span>
						{slots.map((slot) => {
							const isExpanded = expandedSlotId === slot.id;
							const isCurrent = slot.id === activeId && selectedProp === null;
							return (
								<div
									key={slot.id}
									className={`cmd-item overflow-hidden ${isCurrent ? "is-selected" : ""}`}
								>
									<div className="flex items-center justify-between gap-1 px-2 py-1.5">
										<button
											type="button"
											onClick={() => {
												setActiveId(slot.id);
												setExpandedSlotId(isExpanded ? null : slot.id);
											}}
											className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
										>
											{isExpanded ? (
												<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
											) : (
												<ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
											)}
											<span className="enikk-mono text-[10.5px] font-bold text-[var(--accent)]">
												#{slot.id}
											</span>
											<span className="text-[12px] font-bold truncate">
												{resolveActorName(slot.actor)}
											</span>
										</button>
										<button
											type="button"
											disabled={slots.length <= 1}
											onClick={() => removeSlot(slot.id)}
											title="Remove slot"
											className="p-1 rounded text-[var(--muted)] hover:text-[var(--danger)] disabled:opacity-30"
										>
											<Trash2 className="w-3.5 h-3.5" />
										</button>
									</div>

									{isExpanded && (
										<div className="px-2.5 pb-2.5 pt-2 border-t border-[var(--line)] bg-[var(--panel)] flex flex-col gap-2.5">
											<AxisSliders
												label="Position"
												value={slot.position}
												min={-4}
												max={4}
												step={0.05}
												unit="m"
												onChange={(position) => setSlotTransform(slot.id, { position })}
												onReset={() => setSlotTransform(slot.id, { position: [0, 0, 0] })}
											/>
											<AxisSliders
												label="Rotation"
												value={slot.rotation}
												min={-180}
												max={180}
												step={1}
												unit="°"
												onChange={(rotation) => setSlotTransform(slot.id, { rotation })}
												onReset={() => setSlotTransform(slot.id, { rotation: [0, 0, 0] })}
											/>
											<AxisSliders
												label="Scale"
												value={slot.scale}
												min={0.2}
												max={3.0}
												step={0.02}
												unit="×"
												onChange={(scale) => setSlotTransform(slot.id, { scale })}
												onReset={() => setSlotTransform(slot.id, { scale: [1, 1, 1] })}
											/>
											<div className="grid grid-cols-2 gap-1.5">
												<button
													type="button"
													className="enikk-btn enikk-btn-sm"
													onClick={() =>
														setSlotTransform(slot.id, {
															position: [0, 0, 0],
															rotation: [0, 0, 0],
															scale: [1, 1, 1],
														})
													}
												>
													<RotateCcw className="w-3 h-3" />
													Reset Xform
												</button>
												<button
													type="button"
													disabled={slots.length <= 1}
													className="enikk-btn enikk-btn-sm enikk-btn-danger"
													onClick={() => removeSlot(slot.id)}
												>
													<Trash2 className="w-3 h-3" />
													Remove Slot
												</button>
											</div>
										</div>
									)}
								</div>
							);
						})}
					</div>

					{/* Mounted Props Outliner */}
					<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
						<div className="flex items-center justify-between gap-2">
							<span className="diamond-heading">Mounted Props ({propsList.length})</span>
							<button
								type="button"
								onClick={() => setLeftMode("props")}
								className="text-[11px] font-bold text-[var(--cyan)] hover:underline"
							>
								+ Mount Prop
							</button>
						</div>

						{propsList.length === 0 ? (
							<p className="m-0 text-[11.5px] text-[var(--muted)]">
								No props mounted. Open the Props drawer to attach weapons or custom GLBs.
							</p>
						) : (
							propsList.map((prop) => {
								const isExpanded = expandedPropId === prop.id;
								const isSel = selectedProp === prop.id;
								const attachTarget =
									prop.slotId !== null
										? `Slot #${prop.slotId}${prop.bone ? ` · ${shortBoneName(prop.bone)}` : " · Root"}`
										: "World Origin";
								return (
									<div
										key={prop.id}
										className={`cmd-item overflow-hidden ${isSel ? "is-selected" : ""}`}
									>
										<div className="flex items-center justify-between gap-1 px-2 py-1.5">
											<button
												type="button"
												onClick={() => setExpandedPropId(isExpanded ? null : prop.id)}
												className="flex items-center gap-1.5 min-w-0 flex-1 text-left"
											>
												{isExpanded ? (
													<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
												) : (
													<ChevronRight className="w-3.5 h-3.5 text-[var(--muted)] shrink-0" />
												)}
												<div className="min-w-0">
													<div className="text-[12px] font-bold truncate">{prop.label}</div>
													<div className="enikk-mono text-[10px] text-[var(--muted)] truncate">
														{attachTarget}
													</div>
												</div>
											</button>

											<div className="flex items-center gap-0.5 shrink-0">
												<button
													type="button"
													onClick={() =>
														updateProp(prop.id, { visible: !prop.visible })
													}
													title={prop.visible ? "Hide prop" : "Show prop"}
													className={`p-1 rounded ${
														prop.visible
															? "text-[var(--text)] hover:text-[var(--accent)]"
															: "text-[var(--muted)] opacity-50"
													}`}
												>
													{prop.visible ? (
														<Eye className="w-3.5 h-3.5" />
													) : (
														<EyeOff className="w-3.5 h-3.5" />
													)}
												</button>
												<button
													type="button"
													onClick={() => {
														setSelectedProp(prop.id);
														if (gizmo === "off") setGizmo("move");
													}}
													title="Select prop for 3D Gizmo"
													className={`p-1 rounded ${
														isSel
															? "text-[var(--accent)]"
															: "text-[var(--muted)] hover:text-[var(--cyan)]"
													}`}
												>
													<Move className="w-3.5 h-3.5" />
												</button>
												<button
													type="button"
													onClick={() => removeProp(prop.id)}
													title="Delete prop"
													className="p-1 rounded text-[var(--muted)] hover:text-[var(--danger)]"
												>
													<Trash2 className="w-3.5 h-3.5" />
												</button>
											</div>
										</div>

										{isExpanded && (
											<div className="px-2.5 pb-2.5 pt-2 border-t border-[var(--line)] bg-[var(--panel)] flex flex-col gap-2.5">
												<AxisSliders
													label="Position"
													value={prop.transform.position}
													min={-4}
													max={4}
													step={0.02}
													unit="m"
													onChange={(position) =>
														updatePropTransform(prop.id, { position })
													}
													onReset={() =>
														updatePropTransform(prop.id, { position: [0, 0, 0] })
													}
												/>
												<AxisSliders
													label="Rotation"
													value={prop.transform.rotation}
													min={-180}
													max={180}
													step={1}
													unit="°"
													onChange={(rotation) =>
														updatePropTransform(prop.id, { rotation })
													}
													onReset={() =>
														updatePropTransform(prop.id, { rotation: [0, 0, 0] })
													}
												/>
												<AxisSliders
													label="Scale"
													value={prop.transform.scale}
													min={0.05}
													max={5.0}
													step={0.05}
													unit="×"
													onChange={(scale) => updatePropTransform(prop.id, { scale })}
													onReset={() =>
														updatePropTransform(prop.id, { scale: [1, 1, 1] })
													}
												/>
												<div className="grid grid-cols-2 gap-1.5">
													<button
														type="button"
														className={`enikk-btn enikk-btn-sm ${
															isSel ? "enikk-btn-accent" : ""
														}`}
														onClick={() => {
															setSelectedProp(prop.id);
															if (gizmo === "off") setGizmo("move");
														}}
													>
														<Move className="w-3 h-3" />
														Select Gizmo
													</button>
													<button
														type="button"
														className="enikk-btn enikk-btn-sm enikk-btn-danger"
														onClick={() => removeProp(prop.id)}
													>
														<Trash2 className="w-3 h-3" />
														Delete
													</button>
												</div>
											</div>
										)}
									</div>
								);
							})
						)}
					</div>

					{/* Scene Footer Actions */}
					<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
						<div className="grid grid-cols-2 gap-1.5">
							<button
								type="button"
								onClick={() => useScenePackageStore.getState().openModal("save")}
								className="enikk-btn enikk-btn-sm enikk-btn-cyan"
							>
								<Package className="w-3.5 h-3.5" />
								Save .cstudio
							</button>
							<button
								type="button"
								onClick={() => useScenePackageStore.getState().openModal("open")}
								className="enikk-btn enikk-btn-sm"
							>
								<Upload className="w-3.5 h-3.5" />
								Open .cstudio
							</button>
						</div>

						<div className="grid grid-cols-2 gap-1.5">
							<button
								type="button"
								onClick={handleSaveScene}
								className="enikk-btn enikk-btn-sm !text-[11px] opacity-80 hover:opacity-100"
								title="Export lightweight JSON state only (no embedded assets)"
							>
								<Download className="w-3 h-3" />
								Scene JSON
							</button>
							<button
								type="button"
								onClick={() => sceneFileRef.current?.click()}
								className="enikk-btn enikk-btn-sm !text-[11px] opacity-80 hover:opacity-100"
								title="Load a legacy .json scene file"
							>
								<Upload className="w-3 h-3" />
								Load JSON
							</button>
							<input
								ref={sceneFileRef}
								type="file"
								accept=".json,application/json"
								className="hidden"
								onChange={(e) => void handleLoadSceneFile(e.target.files?.[0])}
							/>
						</div>

						<button
							type="button"
							onClick={() => void handleCopyShareUrl()}
							className={`enikk-btn enikk-btn-sm w-full ${
								shareCopied ? "enikk-btn-cyan" : "enikk-btn-accent"
							}`}
						>
							{shareCopied ? (
								<>
									<Check className="w-3.5 h-3.5" />
									Share URL Copied!
								</>
							) : (
								<>
									<Link2 className="w-3.5 h-3.5" />
									Copy Share URL
								</>
							)}
						</button>

						{sceneStatus && (
							<p className="m-0 text-[11px] text-[var(--cyan)] enikk-mono">
								{sceneStatus}
							</p>
						)}
					</div>
				</div>
			</details>
		</div>
	);
}
