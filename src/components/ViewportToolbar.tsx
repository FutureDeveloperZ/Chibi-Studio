import {
	Bone,
	Crosshair,
	Eye,
	EyeOff,
	Hand,
	Layers,
	Maximize,
	MousePointer2,
	Move,
	Navigation,
	PanelLeftClose,
	PanelLeftOpen,
	PanelRightClose,
	PanelRightOpen,
	RotateCcw,
	RotateCw,
	Route,
	User,
	X,
} from "lucide-react";
import { CameraBar } from "./director/CameraBar";
import { useStudioStore } from "../store/useStudioStore";
import type { CameraPreset, GizmoMode } from "../types/studio";

const GIZMO_ITEMS: {
	mode: GizmoMode;
	label: string;
	shortcut: string;
	Icon: typeof Move;
}[] = [
	{ mode: "move", label: "Move", shortcut: "W", Icon: Move },
	{ mode: "rotate", label: "Rotate", shortcut: "E", Icon: RotateCw },
	{ mode: "scale", label: "Scale", shortcut: "R", Icon: Maximize },
	{ mode: "off", label: "Off", shortcut: "Esc", Icon: MousePointer2 },
];

const CAMERA_ITEMS: { preset: CameraPreset; label: string; title: string }[] = [
	{ preset: "front", label: "Front", title: "Front camera view" },
	{ preset: "threeQuarter", label: "3/4", title: "Three-quarter hero view" },
	{ preset: "face", label: "Face", title: "Close-up face view" },
	{ preset: "reset", label: "Reset", title: "Reset camera view" },
];

export function ViewportToolbar() {
	const leftOpen = useStudioStore((s) => s.ui.leftOpen);
	const rightOpen = useStudioStore((s) => s.ui.rightOpen);
	const widen = useStudioStore((s) => s.ui.widen);
	const gizmo = useStudioStore((s) => s.ui.gizmo);
	const skeleton = useStudioStore((s) => s.ui.skeleton);
	const pickupMode = useStudioStore((s) => s.ui.pickupMode);
	const walkDrawMode = useStudioStore((s) => s.ui.walkDrawMode);
	const flyMode = useStudioStore((s) => s.ui.flyMode);
	const stageBackground = useStudioStore((s) => s.stage.background);
	const stage3d = useStudioStore((s) => s.stage.stage3d);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);

	const setLeftOpen = useStudioStore((s) => s.setLeftOpen);
	const setRightOpen = useStudioStore((s) => s.setRightOpen);
	const setWiden = useStudioStore((s) => s.setWiden);
	const setGizmo = useStudioStore((s) => s.setGizmo);
	const setSkeleton = useStudioStore((s) => s.setSkeleton);
	const setPickupMode = useStudioStore((s) => s.setPickupMode);
	const setWalkDrawMode = useStudioStore((s) => s.setWalkDrawMode);
	const setFlyMode = useStudioStore((s) => s.setFlyMode);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);
	const selectStageElement = useStudioStore((s) => s.selectStageElement);
	const updateStageElement = useStudioStore((s) => s.updateStageElement);
	const resetStageElement = useStudioStore((s) => s.resetStageElement);

	const selectedStageElement =
		stageBackground === "stage3d" && stage3d.selectedElementId
			? (stage3d.discoveredElements ?? []).find(
					(e) => e.id === stage3d.selectedElementId,
				) ?? null
			: null;
	const selectedStageElementVisible = selectedStageElement
		? (stage3d.elements?.[selectedStageElement.id]?.visible ?? true)
		: true;

	const isLeftVisible = !widen && leftOpen;
	const isRightVisible = !widen && rightOpen;

	const handleToggleLeft = () => {
		if (widen) {
			setWiden(false);
			setLeftOpen(true);
		} else {
			setLeftOpen(!leftOpen);
		}
	};

	const handleToggleRight = () => {
		if (widen) {
			setWiden(false);
			setRightOpen(true);
		} else {
			setRightOpen(!rightOpen);
		}
	};

	return (
		<div
			className="pointer-events-none absolute inset-x-3 top-3 z-10 flex flex-wrap items-center justify-between gap-2"
			role="toolbar"
			aria-label="Viewport tools"
		>
			{/* Left Cluster: Drawer toggle + Transform Gizmos + Rig Helpers */}
			<div className="pointer-events-auto flex flex-wrap items-center gap-1 rounded-[6px] border border-[var(--card-border)] bg-[var(--panel-glass)] p-1 shadow-[0_8px_24px_rgb(0_0_0/28%)] backdrop-blur-md">
				<button
					type="button"
					onClick={handleToggleLeft}
					aria-pressed={isLeftVisible}
					title={isLeftVisible ? "Collapse left drawer" : "Expand left drawer"}
					className={`inline-flex h-7 w-7 items-center justify-center rounded-[4px] border text-[11px] transition ${
						isLeftVisible
							? "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)]"
							: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					}`}
				>
					{isLeftVisible ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
				</button>

				<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

				{/* Transform Gizmos */}
				<div className="flex items-center gap-0.5" role="group" aria-label="Transform gizmo">
					{GIZMO_ITEMS.map(({ mode, label, shortcut, Icon }) => {
						const active = gizmo === mode;
						return (
							<button
								key={mode}
								type="button"
								onClick={() => setGizmo(mode)}
								aria-pressed={active}
								title={`${label} (${shortcut})`}
								className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-1.5 text-[11px] font-bold tracking-[0.02em] transition ${
									active
										? mode === "off"
											? "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)]"
											: "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
										: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
								}`}
							>
								<Icon size={13} />
								<span className="hidden sm:inline">{label}</span>
								<kbd className="hidden rounded bg-black/15 px-1 text-[9.5px] opacity-75 2xl:inline">
									{shortcut}
								</kbd>
							</button>
						);
					})}
				</div>

				{selectedStageElement && (
					<>
						<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />
						<div className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-[var(--accent)]/60 bg-[var(--accent)]/12 px-1.5 text-[11px] font-bold text-[var(--text)]">
							<Layers size={12} className="shrink-0 text-[var(--accent)]" />
							<span className="max-w-[120px] truncate">{selectedStageElement.name}</span>
							<button
								type="button"
								title="Focus camera on stage element"
								onClick={() =>
									sceneBridge?.focusStageElement?.(selectedStageElement.id)
								}
								className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--cyan)] hover:bg-black/20"
							>
								<Crosshair size={11} />
							</button>
							<button
								type="button"
								title={selectedStageElementVisible ? "Hide element" : "Show element"}
								onClick={() =>
									updateStageElement(selectedStageElement.id, {
										visible: !selectedStageElementVisible,
									})
								}
								className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:bg-black/20 hover:text-[var(--text)]"
							>
								{selectedStageElementVisible ? (
									<Eye size={11} />
								) : (
									<EyeOff size={11} className="text-[var(--danger)]" />
								)}
							</button>
							<button
								type="button"
								title="Reset element transform & playback"
								onClick={() => resetStageElement(selectedStageElement.id)}
								className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:bg-black/20 hover:text-[var(--accent)]"
							>
								<RotateCcw size={11} />
							</button>
							<button
								type="button"
								title="Deselect stage element"
								onClick={() => selectStageElement(null)}
								className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:bg-black/20 hover:text-[var(--text)]"
							>
								<X size={11} />
							</button>
						</div>
					</>
				)}

				<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

				{/* Skeleton X-Ray & 3D Pick-Up */}
				<button
					type="button"
					onClick={() => setSkeleton(!skeleton)}
					aria-pressed={skeleton}
					title="Toggle skeleton X-ray overlay"
					className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-1.5 text-[11px] font-bold tracking-[0.02em] transition ${
						skeleton
							? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
							: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					}`}
				>
					<Bone size={13} />
					<span className="hidden xl:inline">Skeleton</span>
				</button>

				<button
					type="button"
					onClick={() => setPickupMode(!pickupMode)}
					aria-pressed={pickupMode}
					title="Toggle 3D Pick-Up drag lift mode (Esc to exit)"
					className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-1.5 text-[11px] font-bold tracking-[0.02em] transition ${
						pickupMode
							? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
							: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					}`}
				>
					<Hand size={13} />
					<span className="hidden xl:inline">Pick-Up</span>
				</button>

				<button
					type="button"
					onClick={() => setWalkDrawMode(!walkDrawMode)}
					aria-pressed={walkDrawMode}
					title="Draw interactive 3D walk path on floor/stage (Esc to exit)"
					className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-1.5 text-[11px] font-bold tracking-[0.02em] transition ${
						walkDrawMode
							? "border-[var(--cyan)] bg-[var(--cyan)] text-black"
							: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					}`}
				>
					<Route size={13} />
					<span className="hidden md:inline">Walk Path</span>
				</button>
			</div>

			{/* Right Cluster: Fly Cam + Quick Camera Presets + Right Inspector toggle */}
			<div className="pointer-events-auto flex items-center gap-1 rounded-[6px] border border-[var(--card-border)] bg-[var(--panel-glass)] p-1 shadow-[0_8px_24px_rgb(0_0_0/28%)] backdrop-blur-md">
				<button
					type="button"
					onClick={() => setFlyMode(!flyMode)}
					aria-pressed={flyMode}
					title="Toggle Free-Fly camera (V: WASD/Arrows move, E/Space up, Q/C down, Shift fast — or hold Right-Click + WASD anytime)"
					className={`inline-flex h-7 items-center gap-1 rounded-[4px] border px-2 text-[11px] font-bold tracking-[0.02em] transition ${
						flyMode
							? "border-[var(--cyan)] bg-[var(--cyan)] text-black"
							: "border-transparent text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					}`}
				>
					<Navigation size={12} />
					<span>Fly</span>
					<kbd className="hidden rounded bg-black/15 px-1 text-[9.5px] opacity-75 2xl:inline">
						V
					</kbd>
				</button>

				<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

				<div className="flex items-center gap-0.5" role="group" aria-label="Camera presets">
					{CAMERA_ITEMS.map(({ preset, label, title }) => (
						<button
							key={preset}
							type="button"
							onClick={() => triggerCameraPreset(preset)}
							title={title}
							className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-transparent px-2 text-[11.5px] font-bold tracking-[0.02em] text-[var(--muted)] transition hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
						>
							{preset === "face" && <User size={12} />}
							{preset === "reset" && <RotateCcw size={12} />}
							<span>{label}</span>
						</button>
					))}
				</div>

				<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

				<button
					type="button"
					onClick={handleToggleRight}
					aria-pressed={isRightVisible}
					title={isRightVisible ? "Collapse right inspector" : "Expand right inspector"}
					className={`inline-flex h-7 w-7 items-center justify-center rounded-[4px] border text-[11px] transition ${
						isRightVisible
							? "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)]"
							: "border-transparent text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
					}`}
				>
					{isRightVisible ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
				</button>
			</div>

			<CameraBar />
		</div>
	);
}
