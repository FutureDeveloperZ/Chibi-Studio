import type { MouseEvent, PointerEvent, ReactNode } from "react";
import type { DirectorSelection, KeyframeEase } from "../../types/studio";

export const HEAD_WIDTH = 200;

/** What a timeline row needs to know about the visible stretch of time, and how to drag things on it. */
export interface Lane {
	pps: number;
	width: number;
	duration: number;
	currentTime: number;
	selection: DirectorSelection | null;
	secToPx: (t: number) => number;
	/** The moment under the pointer, for a handler on the lane itself. */
	secAt: (e: MouseEvent<HTMLElement>) => number;
	seek: (t: number) => void;
	select: (selection: DirectorSelection | null) => void;
	snap: (t: number, bypass: boolean, exclude: Set<string>) => number;
	startDrag: (
		e: PointerEvent<HTMLElement>,
		onMove: (deltaSec: number, bypassSnap: boolean) => void,
		onClick?: () => void,
	) => void;
	startDragKey: (
		e: PointerEvent<HTMLElement>,
		id: string,
		t: number,
		selection: DirectorSelection,
		onMove: (t: number) => void,
	) => void;
}

export function TrackRow({
	focused,
	color,
	icon,
	name,
	title,
	onHeadClick,
	actions,
	children,
	onLaneClick,
	onLaneDoubleClick,
	lane,
}: {
	focused: boolean;
	color: string;
	icon: ReactNode;
	name: string;
	title?: string;
	onHeadClick: () => void;
	actions?: ReactNode;
	children?: ReactNode;
	onLaneClick?: () => void;
	onLaneDoubleClick?: (t: number) => void;
	lane: Lane;
}) {
	return (
		<div
			className="flex h-[32px] flex-none border-b border-white/[0.07]"
			style={focused ? { backgroundColor: `color-mix(in srgb, ${color} 8%, transparent)` } : undefined}
		>
			<div
				className="flex flex-none items-center gap-1 border-r border-[var(--line)] bg-[var(--surface)]/80 pr-1.5 hover:bg-[var(--panel-subtle)]"
				style={{ width: `${HEAD_WIDTH}px` }}
			>
				<button
					type="button"
					onClick={onHeadClick}
					title={title ?? name}
					className="flex h-full min-w-0 flex-1 items-center gap-2 pl-2.5 text-left"
				>
					<span
						className="grid h-5 w-5 flex-none place-items-center rounded-full border"
						style={{
							color,
							borderColor: color,
							backgroundColor: `color-mix(in srgb, ${color} 20%, transparent)`,
						}}
					>
						{icon}
					</span>
					<span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-[var(--text)]">
						{name}
					</span>
				</button>
				{actions}
			</div>
			<div
				onClick={(e) => {
					if (e.target !== e.currentTarget) return;
					onLaneClick?.();
					lane.select(null);
					lane.seek(lane.secAt(e));
				}}
				onDoubleClick={(e) => {
					if (e.target === e.currentTarget) onLaneDoubleClick?.(lane.secAt(e));
				}}
				className="relative flex-1 overflow-clip"
			>
				{children}
			</div>
		</div>
	);
}

export function TrackButton({
	label,
	onClick,
	on = false,
	color = "var(--cyan)",
	children,
}: {
	label: string;
	onClick: () => void;
	on?: boolean;
	color?: string;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			title={label}
			aria-label={label}
			style={on ? { color } : undefined}
			className="grid h-5 w-5 flex-none place-items-center rounded text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
		>
			{children}
		</button>
	);
}

/** Keyframe diamonds, joined by lines. A dashed line means the value holds, then jumps. */
export function KeyDiamonds({
	keys,
	color,
	lane,
	selectionFor,
	labelFor,
	onMove,
}: {
	keys: Array<{ id: string; t: number; ease: KeyframeEase }>;
	color: string;
	lane: Lane;
	selectionFor: (id: string) => DirectorSelection;
	labelFor: (index: number) => string;
	onMove: (id: string, t: number) => void;
}) {
	const selectedId = lane.selection && "id" in lane.selection ? lane.selection.id : null;
	return keys.map((k, i) => {
		const x = lane.secToPx(k.t);
		const nextX = keys[i + 1] ? lane.secToPx(keys[i + 1].t) : null;
		const selected = selectedId === k.id;
		return (
			<div key={k.id}>
				{nextX !== null && (
					<div
						className="pointer-events-none absolute top-1/2 -translate-y-1/2 border-t-2 opacity-60"
						style={{
							left: `${x}px`,
							width: `${Math.max(0, nextX - x)}px`,
							borderColor: color,
							borderStyle: k.ease === "hold" ? "dashed" : "solid",
						}}
					/>
				)}
				{x >= -12 && x <= lane.width + 12 && (
					<button
						type="button"
						onPointerDown={(e) =>
							lane.startDragKey(e, k.id, k.t, selectionFor(k.id), (t) => onMove(k.id, t))
						}
						title={labelFor(i)}
						className={`absolute top-1/2 z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border ${
							selected ? "scale-125 border-white" : "border-black hover:scale-115"
						}`}
						style={{ left: `${x}px`, backgroundColor: selected ? "#ff5fae" : color }}
					/>
				)}
			</div>
		);
	});
}

export function LaneHint({ children }: { children: ReactNode }) {
	return (
		<span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-[11px] whitespace-nowrap text-white/40">
			{children}
		</span>
	);
}
