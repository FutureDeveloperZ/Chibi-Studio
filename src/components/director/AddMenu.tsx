import {
	Box,
	Camera,
	Clapperboard,
	Diamond,
	Film,
	Flag,
	Frame,
	Image as ImageIcon,
	ImagePlay,
	Lightbulb,
	type LucideIcon,
	MonitorPlay,
	Mountain,
	Music2,
	PersonStanding,
	Sparkles,
	Sun,
	Theater,
	Type,
	UserPlus,
	Volume2,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { BUILT_IN_DANCES } from "../../engine/BuiltInDances";
import {
	addCameraFromView,
	addCharacter,
	addLight,
	addMediaOverlay,
	addScreen,
	addSound,
	addText,
	importMmdCamera,
	openLibrary,
} from "../../services/directorActions";
import { useStudioStore } from "../../store/useStudioStore";

interface Entry {
	label: string;
	Icon: LucideIcon;
	keys?: string;
	run: () => void;
}

const SCENE_GROUPS: Entry[][] = [
	[
		{ label: "NIKKE…", Icon: UserPlus, keys: "Shift 1", run: addCharacter },
		{ label: "Dance…", Icon: PersonStanding, keys: "Shift 2", run: () => openLibrary("dances") },
		{ label: "Motion clip…", Icon: Clapperboard, keys: "Shift 3", run: () => openLibrary("motions") },
		{ label: "Prop…", Icon: Box, keys: "Shift 4", run: () => openLibrary("props") },
		{ label: "Stage…", Icon: Mountain, keys: "Shift 5", run: () => openLibrary("gallery") },
		{
			label: "Music…",
			Icon: Music2,
			keys: "Shift 6",
			run: () => useStudioStore.getState().setMusicOpen(true),
		},
	],
	[
		{ label: "Video on the stage…", Icon: MonitorPlay, run: () => void addScreen("video") },
		{ label: "Picture on the stage…", Icon: Theater, run: () => void addScreen("image") },
	],
	[
		{ label: "Camera from this view", Icon: Camera, keys: "Shift C", run: addCameraFromView },
		{ label: "MMD camera…", Icon: Film, run: () => void importMmdCamera() },
		{ label: "Spotlight", Icon: Lightbulb, run: () => addLight("spot") },
		{ label: "Point light", Icon: Lightbulb, run: () => addLight("point") },
		{ label: "Sun", Icon: Sun, run: () => addLight("sun") },
	],
	[
		{ label: "Text", Icon: Type, keys: "Shift T", run: addText },
		{ label: "Video overlay…", Icon: ImagePlay, run: () => void addMediaOverlay("video") },
		{ label: "Picture overlay…", Icon: ImageIcon, run: () => void addMediaOverlay("image") },
		{ label: "Sound…", Icon: Volume2, run: () => void addSound() },
	],
];

export interface AddMenuProps {
	anchor: RefObject<HTMLElement | null>;
	timecode: ReactNode;
	onClose: () => void;
	onPinCue: () => void;
	onPinDance: (danceId: string) => void;
	onCameraKey: () => void;
	onTransformKey: () => void;
	onStageKey: () => void;
	onFxKey: () => void;
	onMarker: () => void;
}

const GAP = 6;
const EDGE = 8;

/**
 * The + Add menu. It's drawn over the whole page rather than inside the timeline, which clips
 * whatever sticks out of it, and opens towards whichever side has more room.
 */
export function AddMenu(props: AddMenuProps) {
	const { anchor, onClose } = props;
	const menuRef = useRef<HTMLDivElement | null>(null);
	const [box, setBox] = useState<{ left: number; top?: number; bottom?: number; maxHeight: number } | null>(
		null,
	);

	useLayoutEffect(() => {
		const place = () => {
			const a = anchor.current?.getBoundingClientRect();
			const menu = menuRef.current;
			if (!a || !menu) return;
			const above = a.top - GAP - EDGE;
			const below = window.innerHeight - a.bottom - GAP - EDGE;
			const left = Math.max(EDGE, Math.min(a.left, window.innerWidth - menu.offsetWidth - EDGE));
			if (menu.scrollHeight + 2 > Math.max(above, below)) {
				// Too short a window for either side: stand beside the button and use its full height.
				const beside = a.right + GAP + menu.offsetWidth + EDGE <= window.innerWidth;
				setBox({ left: beside ? a.right + GAP : left, top: EDGE, maxHeight: window.innerHeight - EDGE * 2 });
				return;
			}
			setBox(
				above > below
					? { left, bottom: window.innerHeight - a.top + GAP, maxHeight: above }
					: { left, top: a.bottom + GAP, maxHeight: below },
			);
		};
		place();
		window.addEventListener("resize", place);
		return () => window.removeEventListener("resize", place);
	}, [anchor]);

	useLayoutEffect(() => {
		const button = anchor.current;
		const onDown = (e: PointerEvent) => {
			const target = e.target as Node;
			if (!menuRef.current?.contains(target) && !button?.contains(target)) onClose();
		};
		window.addEventListener("pointerdown", onDown, true);
		return () => window.removeEventListener("pointerdown", onDown, true);
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// It can't take focus until it has been placed: before that it's hidden.
	const placed = box !== null;
	useLayoutEffect(() => {
		if (placed) menuRef.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
	}, [placed]);

	const onKeyDown = (e: KeyboardEvent) => {
		// Space presses the focused row here, and mustn't also reach the studio's play shortcut.
		e.stopPropagation();
		const items = [...(menuRef.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
		const at = items.indexOf(document.activeElement as HTMLElement);
		const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
		if (step) {
			items[(at + step + items.length) % items.length]?.focus();
		} else if (e.key === "Home") {
			items[0]?.focus();
		} else if (e.key === "End") {
			items.at(-1)?.focus();
		} else if (e.key === "Escape" || e.key === "Tab") {
			onClose();
			anchor.current?.querySelector("button")?.focus();
		} else {
			return;
		}
		e.preventDefault();
	};

	const atPlayhead: Entry[] = [
		{ label: "Current dance / clip", Icon: Clapperboard, run: props.onPinCue },
		{ label: "Camera keyframe", Icon: Camera, run: props.onCameraKey },
		{ label: "Character keyframe", Icon: Diamond, run: props.onTransformKey },
		{ label: "Stage light / fog keyframe", Icon: Frame, run: props.onStageKey },
		{ label: "Stage effects snapshot", Icon: Sparkles, run: props.onFxKey },
		{ label: "Marker", Icon: Flag, run: props.onMarker },
	];

	const row = ({ label, Icon, keys, run }: Entry) => (
		<button
			key={label}
			type="button"
			role="menuitem"
			tabIndex={-1}
			onClick={() => {
				onClose();
				run();
			}}
			className="flex h-[27px] w-full flex-none items-center gap-2.5 rounded-[5px] px-2 text-left font-semibold whitespace-nowrap outline-none hover:bg-[var(--panel-subtle)] focus-visible:bg-[var(--panel-subtle)] focus-visible:outline-1 focus-visible:-outline-offset-1"
		>
			<Icon size={14} className="flex-none text-[var(--accent)]" />
			<span className="flex-1">{label}</span>
			{keys && <kbd className="enikk-mono pl-3 text-[10px] font-normal text-[var(--muted)]">{keys}</kbd>}
		</button>
	);
	const heading = (text: ReactNode) => (
		<div className="px-2 pt-0.5 pb-1 text-[11px] font-bold text-[var(--muted)]">{text}</div>
	);

	return createPortal(
		<div
			ref={menuRef}
			role="menu"
			aria-label="Add to scene"
			onKeyDown={onKeyDown}
			style={{ ...box, visibility: box ? "visible" : "hidden" }}
			className="fixed z-50 flex max-w-[calc(100vw-16px)] flex-col overflow-y-auto rounded-[8px] border border-[var(--card-border)] bg-[var(--panel)] p-1.5 text-[12px] text-[var(--text)] shadow-[0_14px_34px_rgb(0_0_0/55%)] sm:flex-row"
		>
			<div className="flex w-full flex-col sm:w-[232px]">
				{heading("Add to scene")}
				{SCENE_GROUPS.map((group, i) => (
					<div
						key={group[0].label}
						role="group"
						className={i > 0 ? "mt-1 border-t border-[var(--line)] pt-1" : ""}
					>
						{group.map(row)}
					</div>
				))}
			</div>
			<div className="mt-1.5 flex w-full flex-col border-[var(--line)] pt-1.5 max-sm:border-t sm:mt-0 sm:ml-1.5 sm:w-[212px] sm:border-l sm:pt-0 sm:pl-1.5">
				{heading(<>At the playhead, {props.timecode}</>)}
				{atPlayhead.map(row)}
				<div className="mt-1 border-t border-[var(--line)] pt-1.5">
					{heading("Drop in a dance")}
					{BUILT_IN_DANCES.slice(0, 6).map((d) =>
						row({
							label: d.name,
							Icon: Music2,
							keys: `${d.duration.toFixed(1)}s`,
							run: () => props.onPinDance(d.id),
						}),
					)}
				</div>
			</div>
		</div>,
		document.querySelector(".redesign") ?? document.body,
	);
}
