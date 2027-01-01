import {
	ChevronFirst,
	ChevronLast,
	Copy,
	KeyRound,
	Magnet,
	Music2,
	Pause,
	Play,
	Repeat,
	SkipBack,
	SkipForward,
	Trash2,
} from "lucide-react";
import { type PointerEvent, useMemo, useRef, useState } from "react";
import { useMotionStudioStore } from "../../store/useMotionStudioStore";
import {
	MOTION_BONE_GROUPS,
	type MotionBoneGroupId,
	type MotionEasing,
	type MotionKeyframe,
} from "../../types/motionStudio";

const SPEED_OPTIONS = [0.25, 0.5, 0.75, 1, 1.5, 2] as const;

const EASING_OPTIONS: { id: MotionEasing; label: string; path: string }[] = [
	{ id: "linear", label: "Linear", path: "M2 14 L18 2" },
	{ id: "easeInOut", label: "Smooth", path: "M2 14 C8 14, 12 2, 18 2" },
	{ id: "easeOut", label: "Ease Out", path: "M2 14 C5 4, 11 2, 18 2" },
	{ id: "easeIn", label: "Ease In", path: "M2 14 C9 14, 15 10, 18 2" },
	{ id: "snappy", label: "Snappy", path: "M2 14 C10 14, 8 1, 18 2" },
	{ id: "step", label: "Hold", path: "M2 14 L10 14 L10 2 L18 2" },
];

function groupHasPoseData(kf: MotionKeyframe, groupId: MotionBoneGroupId): boolean {
	const group = MOTION_BONE_GROUPS.find((g) => g.id === groupId);
	if (!group) return false;
	if (
		groupId === "core" &&
		(Math.abs(kf.pose.hipsOffset[0]) > 0.001 ||
			Math.abs(kf.pose.hipsOffset[1]) > 0.001 ||
			Math.abs(kf.pose.hipsOffset[2]) > 0.001)
	) {
		return true;
	}
	for (const role of group.roles) {
		const v = kf.pose.rotations[role];
		if (v && (Math.abs(v[0]) > 0.05 || Math.abs(v[1]) > 0.05 || Math.abs(v[2]) > 0.05)) {
			return true;
		}
	}
	return false;
}

export function MotionDopeSheet() {
	const project = useMotionStudioStore((s) => s.project);
	const currentTime = useMotionStudioStore((s) => s.currentTime);
	const playing = useMotionStudioStore((s) => s.playing);
	const loop = useMotionStudioStore((s) => s.loop);
	const playbackSpeed = useMotionStudioStore((s) => s.playbackSpeed);
	const snapToFrame = useMotionStudioStore((s) => s.snapToFrame);
	const snapToBeat = useMotionStudioStore((s) => s.snapToBeat);
	const selectedKeyframeIds = useMotionStudioStore((s) => s.selectedKeyframeIds);
	const isPoseDirty = useMotionStudioStore((s) => s.isPoseDirty);

	const setCurrentTime = useMotionStudioStore((s) => s.setCurrentTime);
	const stepFrame = useMotionStudioStore((s) => s.stepFrame);
	const jumpToKeyframe = useMotionStudioStore((s) => s.jumpToKeyframe);
	const togglePlaying = useMotionStudioStore((s) => s.togglePlaying);
	const setPlaying = useMotionStudioStore((s) => s.setPlaying);
	const setLoop = useMotionStudioStore((s) => s.setLoop);
	const setPlaybackSpeed = useMotionStudioStore((s) => s.setPlaybackSpeed);
	const setSnapToFrame = useMotionStudioStore((s) => s.setSnapToFrame);
	const setSnapToBeat = useMotionStudioStore((s) => s.setSnapToBeat);
	const keyCurrentPose = useMotionStudioStore((s) => s.keyCurrentPose);
	const toggleKeyframeSelection = useMotionStudioStore((s) => s.toggleKeyframeSelection);
	const setSelectedKeyframes = useMotionStudioStore((s) => s.setSelectedKeyframes);
	const moveKeyframe = useMotionStudioStore((s) => s.moveKeyframe);
	const duplicateKeyframe = useMotionStudioStore((s) => s.duplicateKeyframe);
	const deleteKeyframes = useMotionStudioStore((s) => s.deleteKeyframes);
	const setKeyframeEasing = useMotionStudioStore((s) => s.setKeyframeEasing);
	const selectBoneRole = useMotionStudioStore((s) => s.selectBoneRole);

	const trackAreaRef = useRef<HTMLDivElement | null>(null);
	const scrubRef = useRef<{ pointerId: number; wasPlaying: boolean } | null>(null);
	const kfDragRef = useRef<{ pointerId: number; keyframeId: string } | null>(null);
	const [draggingKfId, setDraggingKfId] = useState<string | null>(null);

	const duration = Math.max(project.duration, 0.25);
	const fps = project.fps;
	const totalFrames = Math.max(1, Math.round(duration * fps));
	const currentFrame = Math.min(totalFrames, Math.max(0, Math.round(currentTime * fps)));
	const headPct = Math.max(0, Math.min(100, (currentTime / duration) * 100));

	const selectedSet = useMemo(() => new Set(selectedKeyframeIds), [selectedKeyframeIds]);
	const primarySelectedKf = useMemo(
		() => project.keyframes.find((k) => selectedSet.has(k.id)) ?? null,
		[project.keyframes, selectedSet],
	);

	// Ruler second ticks & beat ticks
	const rulerTicks = useMemo(() => {
		const step = duration <= 4 ? 0.5 : duration <= 12 ? 1 : 2;
		const ticks: number[] = [];
		for (let t = 0; t <= duration + 1e-4; t += step) {
			ticks.push(Math.min(duration, Number(t.toFixed(2))));
		}
		return ticks;
	}, [duration]);

	const beatTicks = useMemo(() => {
		if (!snapToBeat || project.bpm < 40) return [];
		const interval = 60 / project.bpm;
		const ticks: number[] = [];
		for (let t = 0; t <= duration + 1e-4; t += interval) {
			ticks.push(t);
		}
		return ticks;
	}, [duration, project.bpm, snapToBeat]);

	const clientXToTime = (clientX: number): number => {
		const el = trackAreaRef.current;
		if (!el) return currentTime;
		const rect = el.getBoundingClientRect();
		if (rect.width <= 0) return currentTime;
		const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
		return ratio * duration;
	};

	const handleRulerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.preventDefault();
		const wasPlaying = playing;
		if (wasPlaying) setPlaying(false);
		scrubRef.current = { pointerId: e.pointerId, wasPlaying };
		e.currentTarget.setPointerCapture(e.pointerId);
		setCurrentTime(clientXToTime(e.clientX));
	};

	const handleRulerMove = (e: PointerEvent<HTMLDivElement>) => {
		if (!scrubRef.current || scrubRef.current.pointerId !== e.pointerId) return;
		setCurrentTime(clientXToTime(e.clientX));
	};

	const handleRulerUp = (e: PointerEvent<HTMLDivElement>) => {
		const active = scrubRef.current;
		if (!active || active.pointerId !== e.pointerId) return;
		scrubRef.current = null;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
		if (active.wasPlaying) setPlaying(true);
	};

	const handleDiamondDown = (e: PointerEvent<HTMLButtonElement>, kf: MotionKeyframe) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		toggleKeyframeSelection(kf.id, e.shiftKey);
		setCurrentTime(kf.time);
		kfDragRef.current = { pointerId: e.pointerId, keyframeId: kf.id };
		setDraggingKfId(kf.id);
		e.currentTarget.setPointerCapture(e.pointerId);
	};

	const handleDiamondMove = (e: PointerEvent<HTMLButtonElement>) => {
		const drag = kfDragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		e.stopPropagation();
		const nextT = clientXToTime(e.clientX);
		moveKeyframe(drag.keyframeId, nextT);
		setCurrentTime(nextT);
	};

	const handleDiamondUp = (e: PointerEvent<HTMLButtonElement>) => {
		const drag = kfDragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		e.stopPropagation();
		kfDragRef.current = null;
		setDraggingKfId(null);
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
	};

	return (
		<section className="motion-dopesheet" aria-label="Motion Studio keyframe timeline">
			{/* Top Transport & Keyframe Bar */}
			<div className="motion-dopesheet-header">
				{/* Left: Playback Transport */}
				<div className="flex items-center gap-1">
					<button
						type="button"
						onClick={() => setCurrentTime(0)}
						title="Jump to start"
						className="motion-icon-btn"
					>
						<ChevronFirst size={14} />
					</button>
					<button
						type="button"
						onClick={() => jumpToKeyframe("prev")}
						title="Previous keyframe"
						className="motion-icon-btn"
					>
						<SkipBack size={13} />
					</button>
					<button
						type="button"
						onClick={() => stepFrame(-1)}
						title="Previous frame (Left arrow)"
						className="motion-icon-btn enikk-mono !w-auto px-1.5 text-[10px]"
					>
						-1f
					</button>

					<button
						type="button"
						onClick={togglePlaying}
						title={playing ? "Pause (Space)" : "Play (Space)"}
						className="inline-flex h-7 w-8 items-center justify-center rounded-[4px] border border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)] transition hover:bg-[var(--accent-hover)]"
					>
						{playing ? <Pause size={14} /> : <Play size={14} />}
					</button>

					<button
						type="button"
						onClick={() => stepFrame(1)}
						title="Next frame (Right arrow)"
						className="motion-icon-btn enikk-mono !w-auto px-1.5 text-[10px]"
					>
						+1f
					</button>
					<button
						type="button"
						onClick={() => jumpToKeyframe("next")}
						title="Next keyframe"
						className="motion-icon-btn"
					>
						<SkipForward size={13} />
					</button>
					<button
						type="button"
						onClick={() => setCurrentTime(duration)}
						title="Jump to end"
						className="motion-icon-btn"
					>
						<ChevronLast size={14} />
					</button>

					<button
						type="button"
						onClick={() => setLoop(!loop)}
						aria-pressed={loop}
						title="Loop playback"
						className={`motion-icon-btn ${loop ? "!border-[var(--cyan)] !bg-[var(--cyan-soft)] !text-[var(--cyan)]" : ""}`}
					>
						<Repeat size={13} />
					</button>

					<select
						value={playbackSpeed}
						onChange={(e) => setPlaybackSpeed(Number.parseFloat(e.target.value))}
						aria-label="Playback speed"
						className="enikk-select enikk-mono !w-auto !min-h-[26px] !py-0 !px-1.5 !text-[11px]"
					>
						{SPEED_OPTIONS.map((sp) => (
							<option key={sp} value={sp}>
								{sp}x
							</option>
						))}
					</select>

					<span className="enikk-mono ml-1.5 text-[11px] font-bold text-[var(--text)]">
						{currentTime.toFixed(2)}s
						<span className="text-[var(--muted)] font-normal">
							{" "}· F{currentFrame}/{totalFrames}
						</span>
					</span>
				</div>

				{/* Center: Selected Keyframe Easing & Edit */}
				<div className="flex items-center gap-1.5 flex-wrap">
					{primarySelectedKf ? (
						<>
							<span className="enikk-mono text-[10px] font-bold uppercase text-[var(--accent)]">
								{selectedKeyframeIds.length > 1
									? `${selectedKeyframeIds.length} Keys`
									: `Key @ ${primarySelectedKf.time.toFixed(2)}s`}
							</span>
							<div className="inline-flex items-center gap-0.5 rounded-[4px] border border-[var(--line)] bg-[var(--panel-subtle)] p-0.5">
								{EASING_OPTIONS.map((opt) => {
									const active = primarySelectedKf.easing === opt.id;
									return (
										<button
											key={opt.id}
											type="button"
											onClick={() => setKeyframeEasing(selectedKeyframeIds, opt.id)}
											title={`Easing: ${opt.label}`}
											className={`inline-flex h-6 items-center gap-1 rounded-[3px] px-1.5 text-[10px] font-bold transition ${
												active
													? "bg-[var(--accent)] text-[var(--accent-ink)]"
													: "text-[var(--muted)] hover:text-[var(--text)]"
											}`}
										>
											<svg viewBox="0 0 20 16" className="w-3.5 h-3" fill="none">
												<path
													d={opt.path}
													stroke="currentColor"
													strokeWidth="2"
													strokeLinecap="round"
													strokeLinejoin="round"
												/>
											</svg>
											<span className="hidden xl:inline">{opt.label}</span>
										</button>
									);
								})}
							</div>
							<button
								type="button"
								onClick={() => duplicateKeyframe(primarySelectedKf.id)}
								title="Duplicate selected keyframe"
								className="motion-icon-btn"
							>
								<Copy size={12} />
							</button>
							<button
								type="button"
								onClick={() => deleteKeyframes(selectedKeyframeIds)}
								title="Delete selected keyframe(s) (Del)"
								className="motion-icon-btn hover:!border-[var(--danger)] hover:!text-[var(--danger)]"
							>
								<Trash2 size={12} />
							</button>
						</>
					) : (
						<span className="text-[11px] text-[var(--muted)]">
							Click a diamond to edit easing or drag to retime · {project.keyframes.length} keyframes
						</span>
					)}
				</div>

				{/* Right: Snap & Add Key */}
				<div className="flex items-center gap-1.5">
					<button
						type="button"
						onClick={() => setSnapToFrame(!snapToFrame)}
						aria-pressed={snapToFrame}
						title="Snap to frame grid"
						className={`motion-pill-btn ${snapToFrame ? "is-cyan" : ""}`}
					>
						<Magnet size={11} />
						<span>Frame</span>
					</button>
					<button
						type="button"
						onClick={() => setSnapToBeat(!snapToBeat)}
						aria-pressed={snapToBeat}
						title={`Snap to ${project.bpm} BPM beat grid`}
						className={`motion-pill-btn ${snapToBeat ? "is-accent" : ""}`}
					>
						<Music2 size={11} />
						<span>Beat</span>
					</button>
					<button
						type="button"
						onClick={() => keyCurrentPose()}
						title="Insert or update keyframe at playhead (K)"
						className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-bold transition ${
							isPoseDirty
								? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
								: "border-[var(--cyan)]/50 bg-[var(--cyan-soft)] text-[var(--cyan)] hover:border-[var(--cyan)]"
						}`}
					>
						<KeyRound size={12} />
						<span>Key (K)</span>
					</button>
				</div>
			</div>

			{/* Dope Sheet Rows */}
			<div className="motion-dopesheet-body">
				{/* Left Labels Column */}
				<div className="motion-dopesheet-labels">
					<div className="motion-dopesheet-ruler-label">TIME / TRACKS</div>
					<div
						className="motion-dopesheet-row-label is-summary"
						onClick={() => setSelectedKeyframes([])}
					>
						<span>All Bones</span>
						<span className="enikk-mono text-[9.5px] text-[var(--accent)]">
							{project.keyframes.length}
						</span>
					</div>
					{MOTION_BONE_GROUPS.map((group) => (
						<button
							key={group.id}
							type="button"
							onClick={() => selectBoneRole(group.roles[0])}
							className="motion-dopesheet-row-label hover:text-[var(--accent)] text-left"
						>
							<span>{group.label}</span>
						</button>
					))}
				</div>

				{/* Right Keyframe Grid */}
				<div
					ref={trackAreaRef}
					className="motion-dopesheet-grid"
					onPointerDown={handleRulerDown}
					onPointerMove={handleRulerMove}
					onPointerUp={handleRulerUp}
					onPointerCancel={handleRulerUp}
				>
					{/* Beat Grid Background Lines */}
					{beatTicks.map((bt, idx) => (
						<div
							key={`beat-${idx}`}
							className="pointer-events-none absolute top-0 bottom-0 w-px bg-[var(--accent)]/20"
							style={{ left: `${(bt / duration) * 100}%` }}
						/>
					))}

					{/* Time Ruler */}
					<div className="motion-dopesheet-ruler">
						{rulerTicks.map((t) => (
							<div
								key={`tick-${t}`}
								className="pointer-events-none absolute top-0 bottom-0 border-l border-[var(--line)] pl-1 enikk-mono text-[9.5px] text-[var(--muted)] flex items-center"
								style={{ left: `${(t / duration) * 100}%` }}
							>
								{t.toFixed(duration <= 4 ? 1 : 0)}s
							</div>
						))}
					</div>

					{/* Master Summary Keyframe Row */}
					<div className="motion-dopesheet-row is-summary">
						{project.keyframes.map((kf) => {
							const leftPct = Math.max(0, Math.min(100, (kf.time / duration) * 100));
							const selected = selectedSet.has(kf.id);
							const dragging = draggingKfId === kf.id;
							return (
								<button
									key={kf.id}
									type="button"
									onPointerDown={(e) => handleDiamondDown(e, kf)}
									onPointerMove={handleDiamondMove}
									onPointerUp={handleDiamondUp}
									onPointerCancel={handleDiamondUp}
									title={`Keyframe @ ${kf.time.toFixed(2)}s (${kf.easing}) — drag to retime`}
									className={`motion-kf-diamond ${selected ? "is-selected" : ""} ${
										dragging ? "is-dragging" : ""
									}`}
									style={{ left: `${leftPct}%` }}
								/>
							);
						})}
					</div>

					{/* Per-Bone-Group Rows */}
					{MOTION_BONE_GROUPS.map((group) => (
						<div key={group.id} className="motion-dopesheet-row">
							{project.keyframes.map((kf) => {
								if (!groupHasPoseData(kf, group.id)) return null;
								const leftPct = Math.max(0, Math.min(100, (kf.time / duration) * 100));
								const selected = selectedSet.has(kf.id);
								return (
									<button
										key={`${group.id}-${kf.id}`}
										type="button"
										onPointerDown={(e) => {
											e.stopPropagation();
											selectBoneRole(group.roles[0]);
											handleDiamondDown(e, kf);
										}}
										onPointerMove={handleDiamondMove}
										onPointerUp={handleDiamondUp}
										onPointerCancel={handleDiamondUp}
										title={`${group.label} @ ${kf.time.toFixed(2)}s`}
										className={`motion-kf-diamond is-sub ${selected ? "is-selected" : ""}`}
										style={{ left: `${leftPct}%` }}
									/>
								);
							})}
						</div>
					))}

					{/* Playhead Needle */}
					<div
						className="motion-playhead"
						style={{ left: `${headPct}%` }}
						aria-hidden="true"
					>
						<div className="motion-playhead-cap" />
					</div>
				</div>
			</div>
		</section>
	);
}
