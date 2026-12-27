import {
	Activity,
	Image,
	Layers,
	Music2,
	PanelLeftClose,
	PanelLeftOpen,
	Swords,
	Users,
} from "lucide-react";
import { useStudioStore } from "../store/useStudioStore";
import type { LeftMode } from "../types/studio";
import { ActorPicker } from "./ActorPicker";
import { ClipPicker } from "./ClipPicker";
import { DanceBrowser } from "./DanceBrowser";
import { GalleryBrowser } from "./GalleryBrowser";
import { LineupPanel } from "./LineupPanel";
import { MotionBrowser } from "./MotionBrowser";
import { PairBar } from "./PairBar";
import { PropLibrary } from "./PropLibrary";

const RAIL_MODES: Array<{
	id: LeftMode;
	label: string;
	Icon: typeof Users;
}> = [
	{ id: "characters", label: "Chars", Icon: Users },
	{ id: "motions", label: "Motion", Icon: Activity },
	{ id: "dances", label: "Dance", Icon: Music2 },
	{ id: "lineup", label: "Squad", Icon: Layers },
	{ id: "props", label: "Props", Icon: Swords },
	{ id: "gallery", label: "Stage", Icon: Image },
];

export function LeftDrawer() {
	const left = useStudioStore((s) => s.ui.left);
	const leftOpen = useStudioStore((s) => s.ui.leftOpen);
	const actorKey = useStudioStore((s) => `${s.activeId}:${s.slots.find((slot) => slot.id === s.activeId)?.actor}`);
	const slotsCount = useStudioStore((s) => s.slots.length);
	const propsCount = useStudioStore((s) => s.props.length);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);
	const setLeftOpen = useStudioStore((s) => s.setLeftOpen);

	return (
		<aside
			className={`studio-left-drawer ${leftOpen ? "" : "is-collapsed"}`}
			aria-label="Studio Library Drawer"
		>
			{/* Enikk Vertical NIKKE Tool Rail (.cmd-rail) */}
			<nav className="cmd-rail" aria-label="Studio Tool Modes">
				{RAIL_MODES.map(({ id, label, Icon }) => {
					const active = leftOpen && left === id;
					const badge =
						id === "lineup" && slotsCount > 1
							? slotsCount
							: id === "props" && propsCount > 0
								? propsCount
								: null;

					return (
						<button
							key={id}
							type="button"
							aria-pressed={active}
							title={label}
							onClick={() => setLeftMode(id)}
							className="cmd-rail-btn"
						>
							<Icon size={18} strokeWidth={2} />
							<span>{label}</span>
							{badge !== null && (
								<span
									className={`enikk-mono absolute right-1 top-1 rounded-full px-1 text-[9px] font-bold leading-[14px] ${
										active
											? "bg-black/25 text-[var(--accent-ink)]"
											: "bg-[var(--cyan)] text-black"
									}`}
								>
									{badge}
								</span>
							)}
						</button>
					);
				})}

				{/* Bottom collapse / expand toggle */}
				<button
					type="button"
					onClick={() => setLeftOpen(!leftOpen)}
					title={leftOpen ? "Collapse Left Pane" : "Expand Left Pane"}
					aria-label={leftOpen ? "Collapse Left Pane" : "Expand Left Pane"}
					className="cmd-rail-btn mt-auto border-t border-white/10"
				>
					{leftOpen ? <PanelLeftClose size={18} /> : <PanelLeftOpen size={18} />}
					<span>{leftOpen ? "Hide" : "Open"}</span>
				</button>
			</nav>

			{/* Expandable Left Pane */}
			{leftOpen && (
				<div className="studio-left-pane">
					<PairBar />

					<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
						{left === "characters" && (
							<>
								<ActorPicker />
								<ClipPicker />
							</>
						)}
						{left === "motions" && <MotionBrowser key={actorKey} />}
						{left === "dances" && <DanceBrowser />}
						{left === "lineup" && <LineupPanel />}
						{left === "props" && <PropLibrary />}
						{left === "gallery" && <GalleryBrowser />}
					</div>
				</div>
			)}
		</aside>
	);
}
