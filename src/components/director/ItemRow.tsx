import {
	Diamond,
	Eye,
	EyeOff,
	Image as ImageIcon,
	ImagePlay,
	Lightbulb,
	type LucideIcon,
	MonitorPlay,
	Sun,
	Type,
	Volume2,
} from "lucide-react";
import type { PointerEvent } from "react";
import { itemEnd } from "../../engine/DirectorEngine";
import { moveItem } from "../../engine/directorDefaults";
import { isMediaItem, mediaPlayback } from "../../engine/MediaPlayback";
import { useStudioStore } from "../../store/useStudioStore";
import type { DirectorItem } from "../../types/studio";
import { KeyDiamonds, type Lane, TrackButton, TrackRow } from "./lane";

const MIN_LENGTH = 0.1;

export function itemColor(item: DirectorItem): string {
	switch (item.kind) {
		case "light":
			return item.color;
		case "text":
			return "#e5e7eb";
		case "image":
		case "video":
			return "#a78bfa";
		case "screen":
			return "#fb923c";
		case "sound":
			return "#34d399";
	}
}

export function itemIcon(item: DirectorItem): LucideIcon {
	switch (item.kind) {
		case "light":
			return item.light === "sun" ? Sun : Lightbulb;
		case "text":
			return Type;
		case "image":
			return ImageIcon;
		case "video":
			return ImagePlay;
		case "screen":
			return MonitorPlay;
		case "sound":
			return Volume2;
	}
}

export function itemLabel(item: DirectorItem): string {
	return item.kind === "text" ? item.text.split("\n")[0] || "Empty text" : item.name;
}

/** The longest a clip can be before its file runs out. */
function longest(item: DirectorItem): number {
	if (item.kind !== "video" && item.kind !== "sound") return Infinity;
	const asset = mediaPlayback.asset(item.mediaId);
	return item.loop || !asset ? Infinity : Math.max(MIN_LENGTH, asset.durationSec - item.offsetSec);
}

export function ItemRow({ item, lane, focused, onFocus }: {
	item: DirectorItem;
	lane: Lane;
	focused: boolean;
	onFocus: () => void;
}) {
	const { updateDirectorItem, keyDirectorItem } = useStudioStore.getState();
	const color = itemColor(item);
	const Icon = itemIcon(item);
	const selected = lane.selection?.kind === "item" && lane.selection.id === item.id;
	const missing = isMediaItem(item) && mediaPlayback.isMissing(item.mediaId);
	const x = lane.secToPx(item.startSec);
	const end = itemEnd(item, lane.duration);
	const select = () => {
		onFocus();
		lane.select({ kind: "item", id: item.id });
	};

	const drag = (e: PointerEvent<HTMLElement>, mode: "move" | "start" | "end") => {
		select();
		const exclude = new Set([item.id, ...item.keyframes.map((k) => k.id)]);
		lane.startDrag(e, (dt, bypass) => {
			if (mode === "move") {
				const startSec = lane.snap(item.startSec + dt, bypass, exclude);
				updateDirectorItem(item.id, () => moveItem(item, startSec));
			} else if (mode === "end") {
				const at = lane.snap(end + dt, bypass, exclude);
				const durationSec = Math.min(longest(item), Math.max(MIN_LENGTH, at - item.startSec));
				updateDirectorItem(item.id, (i) => ({ ...i, durationSec }));
			} else {
				const at = lane.snap(item.startSec + dt, bypass, exclude);
				// A clip that plays a file can't start before the file does.
				const earliest = "offsetSec" in item && !item.loop ? item.startSec - item.offsetSec : 0;
				const startSec = Math.min(end - MIN_LENGTH, Math.max(0, earliest, at));
				const shift = startSec - item.startSec;
				const durationSec = item.durationSec === null ? null : item.durationSec - shift;
				updateDirectorItem(item.id, (i) =>
					"offsetSec" in i && "offsetSec" in item
						? { ...i, startSec, durationSec, offsetSec: Math.max(0, item.offsetSec + shift) }
						: { ...i, startSec, durationSec },
				);
			}
		});
	};

	return (
		<TrackRow
			lane={lane}
			focused={focused}
			color={color}
			icon={<Icon size={11} />}
			name={itemLabel(item)}
			onHeadClick={select}
			onLaneClick={onFocus}
			onLaneDoubleClick={(t) => {
				onFocus();
				keyDirectorItem(item.id, t);
			}}
			actions={
				<>
					<TrackButton
						label={item.visible ? "Turn off" : "Turn on"}
						on={item.visible}
						onClick={() => updateDirectorItem(item.id, (i) => ({ ...i, visible: !i.visible }))}
					>
						{item.visible ? <Eye size={12} /> : <EyeOff size={12} />}
					</TrackButton>
					<TrackButton
						label="Add a keyframe at the playhead"
						onClick={() => {
							onFocus();
							keyDirectorItem(item.id, lane.currentTime);
						}}
					>
						<Diamond size={11} />
					</TrackButton>
				</>
			}
		>
			<div
				onPointerDown={(e) => drag(e, "move")}
				onDoubleClick={(e) => {
					const rect = e.currentTarget.getBoundingClientRect();
					keyDirectorItem(item.id, item.startSec + (e.clientX - rect.left) / lane.pps);
				}}
				title={`${itemLabel(item)}, ${item.startSec.toFixed(2)}s to ${end.toFixed(2)}s`}
				className={`absolute top-[5px] flex h-[21px] cursor-grab items-center overflow-hidden rounded-[4px] px-2.5 text-[11px] font-bold text-white active:cursor-grabbing ${
					selected ? "z-10 ring-2 ring-[#ff5fae]" : ""
				} ${item.visible ? "" : "opacity-40"}`}
				style={{
					left: `${x}px`,
					width: `${Math.max(12, (end - item.startSec) * lane.pps)}px`,
					backgroundColor: `color-mix(in srgb, ${color} 30%, #14161c)`,
				}}
			>
				<span
					onPointerDown={(e) => drag(e, "start")}
					className="absolute inset-y-0 left-0 w-2 cursor-ew-resize hover:bg-white/30"
				/>
				<span className="truncate">{missing ? "File missing, select to replace" : itemLabel(item)}</span>
				<span
					onPointerDown={(e) => drag(e, "end")}
					className="absolute inset-y-0 right-0 w-2 cursor-ew-resize hover:bg-white/30"
				/>
			</div>
			<KeyDiamonds
				keys={item.keyframes}
				color={color}
				lane={lane}
				selectionFor={(id) => ({ kind: "itemKf", itemId: item.id, id })}
				labelFor={(i) => `Keyframe at ${item.keyframes[i].t.toFixed(2)}s`}
				onMove={(id, t) => updateDirectorItem(item.id, (i) => withKeyTime(i, id, t))}
			/>
		</TrackRow>
	);
}

function withKeyTime(item: DirectorItem, keyId: string, t: number): DirectorItem {
	const next = structuredClone(item);
	const key = next.keyframes.find((k) => k.id === keyId);
	if (key) key.t = t;
	next.keyframes.sort((a, b) => a.t - b.t);
	return next;
}
