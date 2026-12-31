import { Music2, Repeat } from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { DirectorDanceCue, NkasChibiVariant } from "../../types/studio";
import { VariantAvatar } from "../ActorPicker";

export interface IdleGap {
	startSec: number;
	endSec: number;
}

const EPS = 1e-3;
const MAX_LOOP_MARKS = 300;
const MIN_LOOP_MARK_GAP_PX = 10;

export function formatClipDuration(sec: number): string {
	const rounded = Number(Math.max(0, sec).toFixed(1));
	return `${Object.is(rounded, -0) ? 0 : rounded}s`;
}

export function formatRepeatCount(count: number): string {
	const rounded = Number(Math.max(0, count).toFixed(1));
	return String(Object.is(rounded, -0) ? 0 : rounded);
}

/** Empty stretches on a track that has real clips, up to the timeline end. */
export function computeIdleGaps(cues: readonly DirectorDanceCue[], timelineEndSec: number): IdleGap[] {
	if (cues.length === 0 || timelineEndSec <= EPS) return [];
	const sorted = [...cues].sort((a, b) => a.startSec - b.startSec);
	const gaps: IdleGap[] = [];
	let cursor = 0;

	for (const cue of sorted) {
		const start = Math.max(0, cue.startSec);
		const end = Math.max(start, cue.startSec + cue.durationSec);
		if (start > cursor + 0.01) {
			const gapEnd = Math.min(start, timelineEndSec);
			if (gapEnd > cursor + 0.01) {
				gaps.push({ startSec: cursor, endSec: gapEnd });
			}
		}
		cursor = Math.max(cursor, end);
		if (cursor >= timelineEndSec - 0.01) break;
	}

	if (cursor < timelineEndSec - 0.01) {
		gaps.push({ startSec: cursor, endSec: timelineEndSec });
	}
	return gaps;
}

/** Timeline-local offsets (from clip start) where each repeat begins. */
export function computeLoopMarks(
	durationSec: number,
	loopSec: number | null,
	offsetSec: number,
	speed: number,
	pps: number,
): number[] {
	if (loopSec === null || loopSec <= EPS || loopSec * pps < MIN_LOOP_MARK_GAP_PX) return [];
	const safeSpeed = Math.max(0.01, speed);
	const safeOffset = Math.max(0, offsetSec);
	const rem = (((safeOffset / safeSpeed) % loopSec) + loopSec) % loopSec;
	const first = rem < 1e-4 || Math.abs(rem - loopSec) < 1e-4 ? loopSec : loopSec - rem;

	const marks: number[] = [];
	for (let t = first; t < durationSec - EPS && marks.length < MAX_LOOP_MARKS; t += loopSec) {
		marks.push(t);
	}
	return marks;
}

/** Timeline-local offset (from clip start) where a non-looping clip stops advancing and holds its last pose. */
export function computeHoldStart(
	durationSec: number,
	loopSec: number | null,
	offsetSec: number,
	speed: number,
): number | null {
	if (loopSec === null || loopSec <= EPS) return null;
	const safeSpeed = Math.max(0.01, speed);
	const safeOffset = Math.max(0, offsetSec);
	const holdAt = Math.max(0, loopSec - safeOffset / safeSpeed);
	return durationSec > holdAt + EPS ? holdAt : null;
}

export interface ClipBlockProps {
	cue: DirectorDanceCue;
	resting: boolean;
	selected: boolean;
	draggingEdge: "left" | "right" | null;
	label: string;
	isDance: boolean;
	variant: NkasChibiVariant | undefined;
	loopSec: number | null;
	x: number;
	w: number;
	pps: number;
	laneWidth: number;
	onStartDrag: (e: ReactPointerEvent<HTMLElement>, mode: "move" | "left" | "right") => void;
}

export function ClipBlock({
	cue,
	resting,
	selected,
	draggingEdge,
	label,
	isDance,
	variant,
	loopSec,
	x,
	w,
	pps,
	laneWidth,
	onStartDrag,
}: ClipBlockProps) {
	const speed = cue.speed ?? 1;
	const offsetSec = cue.offsetSec ?? 0;
	const isLooping = cue.loop !== false;

	const handleW = Math.min(14, Math.max(6, Math.floor(w * 0.28)));
	const contentPad = w >= 48 ? handleW + 3 : handleW + 1;

	const loopMarks = isLooping
		? computeLoopMarks(cue.durationSec, loopSec, offsetSec, speed, pps)
		: [];
	const holdStart = !isLooping
		? computeHoldStart(cue.durationSec, loopSec, offsetSec, speed)
		: null;

	const repeats = isLooping && loopSec !== null && loopSec > EPS ? cue.durationSec / loopSec : null;
	const showRepeatCount = repeats !== null && Math.round(repeats * 10) > 10 && w >= 164;
	const showLength = w >= 108;
	const showSpeed = speed !== 1 && w >= 140;
	const showAvatar = w >= 66;
	const showRestingIcon = resting && w >= 42;
	const showDoubleGrip = handleW >= 10;

	const tooltip = resting
		? "Playing now. Drag an end to set how long it lasts."
		: `${label}, ${formatClipDuration(cue.startSec)} to ${formatClipDuration(cue.startSec + cue.durationSec)} (${formatClipDuration(cue.durationSec)})`;

	const surfaceClass = isDance
		? resting
			? "bg-[#8ab8fc]/72 border-[1.5px] border-dashed border-[#dbeafe]/85"
			: "bg-[#8ab8fc]"
		: resting
			? "bg-[#efcf62]/72 border-[1.5px] border-dashed border-[#fef3c7]/85"
			: "bg-[#efcf62]";

	const gripVisibility = (edge: "left" | "right") =>
		draggingEdge === edge
			? "opacity-100"
			: selected
				? "opacity-90 group-hover/handle:opacity-100"
				: "opacity-45 group-hover/clip:opacity-85 group-hover/handle:opacity-100";

	const handleTint = (edge: "left" | "right") =>
		draggingEdge === edge
			? "bg-black/30"
			: selected
				? "bg-black/[0.14] hover:bg-black/28"
				: "bg-black/[0.08] group-hover/clip:bg-black/[0.14] hover:!bg-black/28";

	return (
		<div
			data-clip-id={cue.id}
			data-resting={resting ? "true" : undefined}
			onPointerDown={(e) => onStartDrag(e, "move")}
			onDoubleClick={(e) => e.stopPropagation()}
			title={tooltip}
			className={`group/clip absolute top-[5px] flex h-[31px] cursor-grab items-center overflow-hidden rounded-[8px] text-[#111520] shadow-xs transition-shadow active:cursor-grabbing ${surfaceClass} ${
				selected
					? "z-10 ring-2 ring-[#ff5fae] shadow-[0_0_12px_rgba(255,95,174,0.45)]"
					: "opacity-95 hover:opacity-100"
			}`}
			style={{ left: `${x}px`, width: `${w}px` }}
		>
			{/* Held tail when repeat is turned off and clip runs past one play-through */}
			{holdStart !== null && (
				<div
					data-clip-held="true"
					aria-hidden="true"
					className="pointer-events-none absolute inset-y-0 right-0 z-[1]"
					style={{
						left: `${Math.max(0, holdStart * pps)}px`,
						borderLeft: holdStart * pps > 2 ? "1.5px solid rgba(17, 21, 32, 0.42)" : undefined,
						backgroundImage:
							"repeating-linear-gradient(-45deg, rgba(17, 21, 32, 0.24) 0px, rgba(17, 21, 32, 0.24) 4px, rgba(17, 21, 32, 0.05) 4px, rgba(17, 21, 32, 0.05) 9px)",
					}}
				/>
			)}

			{/* Loop seam dividers */}
			{loopMarks.map((t) => {
				const localX = t * pps;
				if (localX <= 4 || localX >= w - 4) return null;
				if (x + localX < -4 || x + localX > laneWidth + 4) return null;
				return (
					<div
						key={t}
						data-loop-mark="true"
						aria-hidden="true"
						className="pointer-events-none absolute inset-y-0 z-[2] w-px bg-black/24"
						style={{ left: `${localX}px` }}
					>
						<span className="absolute top-0 -left-px h-[4px] w-[3px] rounded-b-[1px] bg-black/40" />
						<span className="absolute bottom-0 -left-px h-[4px] w-[3px] rounded-t-[1px] bg-black/40" />
					</div>
				);
			})}

			{/* Main label + metadata */}
			<div
				className="pointer-events-none relative z-[5] flex min-w-0 flex-1 items-center gap-1.5"
				style={{ paddingInline: `${contentPad}px` }}
			>
				{showAvatar && (
					<div className="grid h-5 w-5 shrink-0 place-items-center overflow-hidden rounded-[5px] bg-white/55">
						{variant ? (
							<VariantAvatar variant={variant} size={20} className="!border-0" />
						) : (
							<Music2 size={12} className="text-[#1a2b4c]" />
						)}
					</div>
				)}

				{showRestingIcon && (
					<Repeat size={11} className="shrink-0 opacity-75" aria-hidden="true" />
				)}

				<span className="min-w-0 flex-1 truncate text-[11.5px] font-extrabold leading-none">
					{label}
				</span>

				{showSpeed && (
					<span className="enikk-mono shrink-0 rounded bg-black/15 px-1 py-0.5 text-[9px] font-bold leading-none">
						{Number(speed.toFixed(2))}×
					</span>
				)}

				{showRepeatCount && repeats !== null && (
					<span className="enikk-mono shrink-0 rounded bg-black/15 px-1 py-0.5 text-[9.5px] font-bold leading-none">
						×{formatRepeatCount(repeats)}
					</span>
				)}

				{showLength && (
					<span className="enikk-mono shrink-0 text-[10px] font-bold leading-none opacity-80">
						{formatClipDuration(cue.durationSec)}
					</span>
				)}
			</div>

			{/* Left trim handle */}
			<div
				data-clip-handle="left"
				onPointerDown={(e) => onStartDrag(e, "left")}
				onDoubleClick={(e) => e.stopPropagation()}
				className={`group/handle absolute inset-y-0 left-0 z-20 flex cursor-ew-resize items-center justify-center rounded-l-[7px] transition-colors ${handleTint("left")}`}
				style={{ width: `${handleW}px` }}
			>
				<span
					aria-hidden="true"
					className={`flex items-center gap-[2px] transition-opacity ${gripVisibility("left")}`}
				>
					<span className="h-3.5 w-[1.5px] rounded-full bg-black/75" />
					{showDoubleGrip && <span className="h-3.5 w-[1.5px] rounded-full bg-black/75" />}
				</span>
			</div>

			{/* Right trim handle */}
			<div
				data-clip-handle="right"
				onPointerDown={(e) => onStartDrag(e, "right")}
				onDoubleClick={(e) => e.stopPropagation()}
				className={`group/handle absolute inset-y-0 right-0 z-20 flex cursor-ew-resize items-center justify-center rounded-r-[7px] transition-colors ${handleTint("right")}`}
				style={{ width: `${handleW}px` }}
			>
				<span
					aria-hidden="true"
					className={`flex items-center gap-[2px] transition-opacity ${gripVisibility("right")}`}
				>
					<span className="h-3.5 w-[1.5px] rounded-full bg-black/75" />
					{showDoubleGrip && <span className="h-3.5 w-[1.5px] rounded-full bg-black/75" />}
				</span>
			</div>
		</div>
	);
}
