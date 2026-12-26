import { computeCropRect, computeOutputSize } from "../export/exportSpec";
import { useStudioStore } from "../store/useStudioStore";

export function CropOverlay() {
	const viewport = useStudioStore((s) => s.viewport);
	const exportSettings = useStudioStore((s) => s.exportSettings);

	if (viewport.width <= 0 || viewport.height <= 0) {
		return null;
	}

	const rect = computeCropRect(viewport.width, viewport.height, exportSettings);
	const output = computeOutputSize(viewport, exportSettings, "still");

	const bgLabel =
		exportSettings.background === "transparent"
			? "ALPHA"
			: exportSettings.background === "solid"
				? exportSettings.solidColor.toUpperCase()
				: "STAGE";

	const badgeTopOffset = rect.y < 52 ? Math.max(8, 56 - rect.y) : 10;

	return (
		<div
			className="pointer-events-none absolute inset-0 z-[8] overflow-hidden select-none"
			aria-hidden="true"
		>
			{/* Darkened Letterbox Masks */}
			<div
				className="absolute inset-x-0 top-0 bg-black/55 transition-[height] duration-150"
				style={{ height: `${Math.max(0, rect.y)}px` }}
			/>
			<div
				className="absolute inset-x-0 bottom-0 bg-black/55 transition-[top] duration-150"
				style={{ top: `${Math.max(0, rect.y + rect.height)}px` }}
			/>
			<div
				className="absolute left-0 bg-black/55 transition-[width] duration-150"
				style={{
					top: `${Math.max(0, rect.y)}px`,
					width: `${Math.max(0, rect.x)}px`,
					height: `${Math.max(0, rect.height)}px`,
				}}
			/>
			<div
				className="absolute right-0 bg-black/55 transition-[left] duration-150"
				style={{
					top: `${Math.max(0, rect.y)}px`,
					left: `${Math.max(0, rect.x + rect.width)}px`,
					height: `${Math.max(0, rect.height)}px`,
				}}
			/>

			{/* Active Crop Frame */}
			<div
				className="absolute border border-[var(--cyan)]/70 shadow-[0_0_0_1px_rgb(0_0_0/45%)] transition-all duration-150"
				style={{
					left: `${rect.x}px`,
					top: `${rect.y}px`,
					width: `${rect.width}px`,
					height: `${rect.height}px`,
				}}
			>
				{/* Rule-of-Thirds Dashed Grid Lines */}
				<div
					className="absolute inset-y-0 border-l border-dashed border-white/25"
					style={{ left: "33.3333%" }}
				/>
				<div
					className="absolute inset-y-0 border-l border-dashed border-white/25"
					style={{ left: "66.6667%" }}
				/>
				<div
					className="absolute inset-x-0 border-t border-dashed border-white/25"
					style={{ top: "33.3333%" }}
				/>
				<div
					className="absolute inset-x-0 border-t border-dashed border-white/25"
					style={{ top: "66.6667%" }}
				/>

				{/* Center Crosshair */}
				<div className="absolute top-1/2 left-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-[var(--cyan)]/45" />
				<div className="absolute top-1/2 left-1/2 h-px w-3 -translate-x-1/2 -translate-y-1/2 bg-[var(--cyan)]/45" />

				{/* NIKKE Cyan / Gold Tactical Corner Brackets */}
				<span className="absolute -top-[2px] -left-[2px] h-4 w-4 border-t-[3px] border-l-[3px] border-[var(--accent)]" />
				<span className="absolute -top-[2px] -right-[2px] h-4 w-4 border-t-[3px] border-r-[3px] border-[var(--accent)]" />
				<span className="absolute -bottom-[2px] -left-[2px] h-4 w-4 border-b-[3px] border-l-[3px] border-[var(--cyan)]" />
				<span className="absolute -bottom-[2px] -right-[2px] h-4 w-4 border-r-[3px] border-b-[3px] border-[var(--cyan)]" />

				{/* Compact Output Spec Badge */}
				<div
					className="enikk-mono absolute left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-[4px] border border-[var(--cyan)]/75 bg-[#0a0c0f]/85 px-2.5 py-1 text-[11px] font-bold whitespace-nowrap text-[#f3f4f2] shadow-[0_6px_18px_rgb(0_0_0/50%)] backdrop-blur-sm"
					style={{ top: `${badgeTopOffset}px` }}
				>
					<span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
					<span>
						{output.width}×{output.height} px
					</span>
					<span className="text-white/40">·</span>
					<span className="text-[var(--cyan)]">{exportSettings.fps} FPS</span>
					<span className="text-white/40">·</span>
					<span>{bgLabel}</span>
				</div>
			</div>
		</div>
	);
}
