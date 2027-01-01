import {
	ClipboardCopy,
	ClipboardPaste,
	Eye,
	EyeOff,
	Film,
	FlipHorizontal2,
	Hand,
	KeyRound,
	Move,
	Rotate3d,
	RotateCcw,
	Sparkles,
	Trash2,
	Upload,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import { POSE_PRESETS } from "../../engine/motionStudio/PosePresets";
import { useMotionStudioStore } from "../../store/useMotionStudioStore";
import {
	MOTION_BONE_META,
	type MotionIkHandleId,
} from "../../types/motionStudio";
import type { Vec3 } from "../../types/studio";
import { AxisSliders } from "../AxisSliders";
import { ChibiBodyMap } from "./ChibiBodyMap";

type InspectorTab = "pose" | "presets" | "reference";

const IK_HANDLES: { id: MotionIkHandleId; label: string }[] = [
	{ id: "rHand", label: "R Hand" },
	{ id: "lHand", label: "L Hand" },
	{ id: "rFoot", label: "R Foot" },
	{ id: "lFoot", label: "L Foot" },
];

const ZERO_VEC3: Vec3 = [0, 0, 0];

export function PoseInspector() {
	const [tab, setTab] = useState<InspectorTab>("pose");
	const refInputRef = useRef<HTMLInputElement | null>(null);

	const selectedBoneRole = useMotionStudioStore((s) => s.selectedBoneRole);
	const workingPose = useMotionStudioStore((s) => s.workingPose);
	const isPoseDirty = useMotionStudioStore((s) => s.isPoseDirty);
	const clipboardPose = useMotionStudioStore((s) => s.clipboardPose);
	const ikEnabled = useMotionStudioStore((s) => s.ikEnabled);
	const activeIkHandle = useMotionStudioStore((s) => s.activeIkHandle);
	const gizmoTool = useMotionStudioStore((s) => s.gizmoTool);
	const referenceVideo = useMotionStudioStore((s) => s.referenceVideo);

	const selectBoneRole = useMotionStudioStore((s) => s.selectBoneRole);
	const setGizmoTool = useMotionStudioStore((s) => s.setGizmoTool);
	const setBoneRotation = useMotionStudioStore((s) => s.setBoneRotation);
	const setHipsOffset = useMotionStudioStore((s) => s.setHipsOffset);
	const resetBone = useMotionStudioStore((s) => s.resetBone);
	const resetCurrentPose = useMotionStudioStore((s) => s.resetCurrentPose);
	const keyCurrentPose = useMotionStudioStore((s) => s.keyCurrentPose);
	const mirrorCurrentPose = useMotionStudioStore((s) => s.mirrorCurrentPose);
	const copyPose = useMotionStudioStore((s) => s.copyPose);
	const pastePose = useMotionStudioStore((s) => s.pastePose);
	const applyPosePreset = useMotionStudioStore((s) => s.applyPosePreset);
	const setIkEnabled = useMotionStudioStore((s) => s.setIkEnabled);
	const setActiveIkHandle = useMotionStudioStore((s) => s.setActiveIkHandle);
	const clearIkTargets = useMotionStudioStore((s) => s.clearIkTargets);
	const setReferenceVideo = useMotionStudioStore((s) => s.setReferenceVideo);
	const clearReferenceVideo = useMotionStudioStore((s) => s.clearReferenceVideo);

	const activeRole = selectedBoneRole ?? "hips";
	const activeMeta = MOTION_BONE_META[activeRole];
	const activeRot: Vec3 = workingPose.rotations[activeRole] ?? ZERO_VEC3;

	const handleReferenceFile = (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;
		if (referenceVideo.url?.startsWith("blob:")) {
			URL.revokeObjectURL(referenceVideo.url);
		}
		const url = URL.createObjectURL(file);
		const isVideo = file.type.startsWith("video/");
		setReferenceVideo({
			url,
			name: file.name,
			kind: isVideo ? "video" : "image",
			visible: true,
		});
	};

	return (
		<aside className="studio-right-inspector" aria-label="Motion Studio pose inspector">
			{/* Inspector Tabs */}
			<div className="inspector-tabs" role="tablist" aria-label="Motion inspector sections">
				<button
					type="button"
					role="tab"
					aria-selected={tab === "pose"}
					onClick={() => setTab("pose")}
					className="inspector-tab inline-flex items-center justify-center gap-1.5"
				>
					<Rotate3d className="w-3.5 h-3.5" />
					<span>Pose</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "presets"}
					onClick={() => setTab("presets")}
					className="inspector-tab inline-flex items-center justify-center gap-1.5"
				>
					<Sparkles className="w-3.5 h-3.5" />
					<span>Presets</span>
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "reference"}
					onClick={() => setTab("reference")}
					className="inspector-tab inline-flex items-center justify-center gap-1.5"
				>
					<Film className="w-3.5 h-3.5" />
					<span>Ref</span>
				</button>
			</div>

			<div className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3">
				{tab === "pose" && (
					<>
						{/* Interactive 2D Body Map */}
						<ChibiBodyMap
							selectedRole={activeRole}
							pose={workingPose}
							ikEnabled={ikEnabled}
							activeIkHandle={activeIkHandle}
							onSelectRole={(role) => selectBoneRole(role)}
							onSelectIkHandle={(handle) => setActiveIkHandle(handle)}
						/>

						{/* Quick Pose Action Grid */}
						<div className="grid grid-cols-2 gap-1.5">
							<button
								type="button"
								onClick={() => keyCurrentPose()}
								title="Record current pose at playhead (K)"
								className={`inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border px-2 text-[11px] font-bold tracking-[0.03em] transition ${
									isPoseDirty
										? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
										: "border-[var(--cyan)]/50 bg-[var(--cyan-soft)] text-[var(--cyan)] hover:border-[var(--cyan)]"
								}`}
							>
								<KeyRound size={13} />
								<span>Key Pose</span>
								<kbd className="rounded bg-black/15 px-1 text-[9.5px] opacity-80">K</kbd>
							</button>

							<button
								type="button"
								onClick={mirrorCurrentPose}
								title="Mirror pose Left ↔ Right (M)"
								className="inline-flex h-8 items-center justify-center gap-1.5 rounded-[5px] border border-[var(--card-border)] bg-[var(--panel-subtle)] px-2 text-[11px] font-bold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
							>
								<FlipHorizontal2 size={13} />
								<span>Mirror L↔R</span>
							</button>
						</div>

						<div className="grid grid-cols-3 gap-1.5">
							<button
								type="button"
								onClick={copyPose}
								title="Copy current pose"
								className="motion-sub-btn"
							>
								<ClipboardCopy size={12} />
								<span>Copy</span>
							</button>
							<button
								type="button"
								onClick={pastePose}
								disabled={!clipboardPose}
								title="Paste copied pose at playhead"
								className="motion-sub-btn disabled:opacity-40"
							>
								<ClipboardPaste size={12} />
								<span>Paste</span>
							</button>
							<button
								type="button"
								onClick={resetCurrentPose}
								title="Reset all bones to neutral"
								className="motion-sub-btn hover:!border-[var(--danger)] hover:!text-[var(--danger)]"
							>
								<RotateCcw size={12} />
								<span>Reset</span>
							</button>
						</div>

						{/* Selected Bone Sliders */}
						<div className="rounded-[6px] border border-[var(--line)] bg-[var(--panel-subtle)] p-2.5 flex flex-col gap-2.5">
							<div className="flex items-center justify-between gap-2">
								<div className="min-w-0">
									<div className="text-[12px] font-bold text-[var(--text)] truncate">
										{activeMeta.label}
									</div>
									<div className="enikk-mono text-[10px] text-[var(--muted)]">
										{activeRole}
									</div>
								</div>

								{/* Rotate / Move Hips Gizmo Toggle */}
								<div className="inline-flex rounded-[4px] border border-[var(--line)] bg-[var(--panel)] p-0.5">
									<button
										type="button"
										onClick={() => setGizmoTool("rotate")}
										title="Rotate bone gizmo"
										className={`inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[10px] font-bold transition ${
											gizmoTool === "rotate"
												? "bg-[var(--accent)] text-[var(--accent-ink)]"
												: "text-[var(--muted)] hover:text-[var(--text)]"
										}`}
									>
										<Rotate3d size={11} />
										<span>Rot</span>
									</button>
									<button
										type="button"
										onClick={() => {
											selectBoneRole("hips");
											setGizmoTool("move");
										}}
										title="Move hips gizmo"
										className={`inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[10px] font-bold transition ${
											gizmoTool === "move" && activeRole === "hips"
												? "bg-[var(--accent)] text-[var(--accent-ink)]"
												: "text-[var(--muted)] hover:text-[var(--text)]"
										}`}
									>
										<Move size={11} />
										<span>Move</span>
									</button>
								</div>
							</div>

							<AxisSliders
								label="Rotation"
								value={activeRot}
								min={-180}
								max={180}
								step={1}
								unit="°"
								onChange={(next) => setBoneRotation(activeRole, next)}
								onReset={() => resetBone(activeRole)}
							/>

							{activeRole === "hips" && (
								<div className="pt-2 border-t border-[var(--line)]">
									<AxisSliders
										label="Hips Position Offset"
										value={workingPose.hipsOffset}
										min={-1.5}
										max={1.5}
										step={0.01}
										unit="m"
										onChange={(next) => setHipsOffset(next)}
										onReset={() => setHipsOffset([0, 0, 0])}
									/>
								</div>
							)}
						</div>

						{/* Limb IK Controls */}
						<div className="rounded-[6px] border border-[var(--line)] bg-[var(--panel-subtle)] p-2.5 flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
									<Hand size={12} className="text-purple-400" />
									2-Bone Limb IK
								</span>
								<button
									type="button"
									onClick={() => setIkEnabled(!ikEnabled)}
									aria-pressed={ikEnabled}
									className={`motion-pill-btn !h-6 ${ikEnabled ? "is-purple" : ""}`}
								>
									{ikEnabled ? "Active" : "Off"}
								</button>
							</div>

							{ikEnabled ? (
								<>
									<div className="grid grid-cols-2 gap-1.5">
										{IK_HANDLES.map((h) => {
											const selected = activeIkHandle === h.id;
											return (
												<button
													key={h.id}
													type="button"
													onClick={() => setActiveIkHandle(selected ? null : h.id)}
													className={`h-7 rounded-[4px] border text-[11px] font-bold transition ${
														selected
															? "border-purple-400 bg-purple-500/25 text-purple-200"
															: "border-[var(--card-border)] bg-[var(--panel)] text-[var(--text)] hover:border-purple-400/60"
													}`}
												>
													{h.label}
												</button>
											);
										})}
									</div>
									<button
										type="button"
										onClick={clearIkTargets}
										className="motion-sub-btn w-full"
									>
										<RotateCcw size={11} />
										<span>Clear IK Targets</span>
									</button>
								</>
							) : (
								<p className="text-[11px] text-[var(--muted)] m-0 leading-snug">
									Enable IK to drag hands &amp; feet directly in 3D space instead of rotating each limb joint.
								</p>
							)}
						</div>
					</>
				)}

				{tab === "presets" && (
					<div className="flex flex-col gap-2">
						<p className="text-[11.5px] text-[var(--muted)] m-0 leading-snug">
							Click a starter pose to apply it at the current playhead. Great for blocking out dances fast.
						</p>
						<div className="grid grid-cols-2 gap-2">
							{POSE_PRESETS.map((preset) => (
								<button
									key={preset.id}
									type="button"
									onClick={() => applyPosePreset(preset.id)}
									className="flex flex-col items-start gap-0.5 rounded-[6px] border border-[var(--card-border)] bg-[var(--panel-subtle)] p-2.5 text-left transition hover:border-[var(--accent)] hover:bg-[var(--panel)]"
								>
									<span className="text-[12px] font-bold text-[var(--text)]">
										{preset.label}
									</span>
									<span className="text-[10.5px] text-[var(--muted)] leading-tight">
										{preset.description}
									</span>
								</button>
							))}
						</div>
					</div>
				)}

				{tab === "reference" && (
					<div className="flex flex-col gap-3">
						<p className="text-[11.5px] text-[var(--muted)] m-0 leading-snug">
							Load a reference MP4, WebM, or GIF to overlay in the viewport and rotoscope poses frame by frame.
						</p>

						<input
							ref={refInputRef}
							type="file"
							accept="video/mp4,video/webm,image/gif,image/png,image/jpeg,image/webp"
							onChange={handleReferenceFile}
							className="hidden"
						/>

						<button
							type="button"
							onClick={() => refInputRef.current?.click()}
							className="flex items-center justify-center gap-2 rounded-[6px] border border-dashed border-[var(--card-border)] bg-[var(--panel-subtle)] py-4 px-3 text-[12px] font-bold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
						>
							<Upload size={15} />
							<span>{referenceVideo.url ? "Replace Reference Media" : "Load Reference Video / GIF"}</span>
						</button>

						{referenceVideo.url && (
							<div className="rounded-[6px] border border-[var(--line)] bg-[var(--panel-subtle)] p-2.5 flex flex-col gap-2.5">
								<div className="flex items-center justify-between gap-2">
									<span className="text-[11.5px] font-bold text-[var(--text)] truncate">
										{referenceVideo.name}
									</span>
									<div className="flex items-center gap-1 shrink-0">
										<button
											type="button"
											onClick={() =>
												setReferenceVideo({ visible: !referenceVideo.visible })
											}
											title={referenceVideo.visible ? "Hide overlay" : "Show overlay"}
											className="motion-icon-btn"
										>
											{referenceVideo.visible ? <Eye size={13} /> : <EyeOff size={13} />}
										</button>
										<button
											type="button"
											onClick={clearReferenceVideo}
											title="Remove reference"
											className="motion-icon-btn hover:!text-[var(--danger)]"
										>
											<Trash2 size={13} />
										</button>
									</div>
								</div>

								<label className="flex flex-col gap-1">
									<div className="flex justify-between text-[10.5px] font-bold uppercase text-[var(--muted)]">
										<span>Opacity</span>
										<span className="enikk-mono">{Math.round(referenceVideo.opacity * 100)}%</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={0.1}
										max={1}
										step={0.05}
										value={referenceVideo.opacity}
										onChange={(e) =>
											setReferenceVideo({ opacity: Number.parseFloat(e.target.value) })
										}
									/>
								</label>

								<label className="flex flex-col gap-1">
									<div className="flex justify-between text-[10.5px] font-bold uppercase text-[var(--muted)]">
										<span>Size</span>
										<span className="enikk-mono">{Math.round(referenceVideo.scale * 100)}%</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={0.2}
										max={1}
										step={0.05}
										value={referenceVideo.scale}
										onChange={(e) =>
											setReferenceVideo({ scale: Number.parseFloat(e.target.value) })
										}
									/>
								</label>

								{referenceVideo.kind === "video" && (
									<label className="flex flex-col gap-1">
										<div className="flex justify-between text-[10.5px] font-bold uppercase text-[var(--muted)]">
											<span>Start Offset (s)</span>
											<span className="enikk-mono">{referenceVideo.offsetSec.toFixed(2)}s</span>
										</div>
										<input
											type="number"
											className="enikk-input enikk-mono !min-h-[28px] !py-0.5 !px-2 !text-[12px]"
											min={0}
											max={600}
											step={0.1}
											value={referenceVideo.offsetSec}
											onChange={(e) => {
												const v = Number.parseFloat(e.target.value);
												if (Number.isFinite(v) && v >= 0) {
													setReferenceVideo({ offsetSec: v });
												}
											}}
										/>
									</label>
								)}
							</div>
						)}
					</div>
				)}
			</div>
		</aside>
	);
}
