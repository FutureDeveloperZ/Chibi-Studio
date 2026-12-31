import { type PointerEvent, useEffect, useRef, useState } from "react";
import { evaluateItemPose, isItemOn } from "../../engine/DirectorEngine";
import { drawOverlays, isOverlayItem, loadOverlayFonts, overlaySize } from "../../engine/OverlayRenderer";
import { computeCropRect } from "../../export/exportSpec";
import { useStudioStore } from "../../store/useStudioStore";

interface Box {
	x: number;
	y: number;
	width: number;
	height: number;
	rotation: number;
}

/** Text, pictures and videos over the viewport, laid out on the export frame, with a box to drag the selected one. */
export function OverlayLayer() {
	const hasOverlays = useStudioStore((s) => s.director.items.some(isOverlayItem));
	return hasOverlays ? <Overlays /> : null;
}

function Overlays() {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const viewport = useStudioStore((s) => s.viewport);
	const exportSettings = useStudioStore((s) => s.exportSettings);
	const items = useStudioStore((s) => s.director.items);
	const time = useStudioStore((s) => s.timeline.time);
	const selection = useStudioStore((s) => s.directorSelection);
	const [box, setBox] = useState<Box | null>(null);

	const rect = computeCropRect(viewport.width, viewport.height, exportSettings);
	const selectedId =
		selection?.kind === "item" ? selection.id : selection?.kind === "itemKf" ? selection.itemId : null;
	const selected = items.find((i) => i.id === selectedId);

	// Drawn every frame, not on state changes: videos and web fonts turn up in their own time.
	useEffect(() => {
		void loadOverlayFonts(items);
		let frame = 0;
		const draw = () => {
			frame = requestAnimationFrame(draw);
			const canvas = canvasRef.current;
			const ctx = canvas?.getContext("2d");
			if (!canvas || !ctx) return;
			const state = useStudioStore.getState();
			const w = Math.max(1, Math.round(rect.width * viewport.dpr));
			const h = Math.max(1, Math.round(rect.height * viewport.dpr));
			if (canvas.width !== w || canvas.height !== h) {
				canvas.width = w;
				canvas.height = h;
			}
			ctx.clearRect(0, 0, w, h);
			drawOverlays(ctx, state.director.items, state.timeline.time, w, h);
		};
		draw();
		return () => cancelAnimationFrame(frame);
	}, [items, rect.width, rect.height, viewport.dpr]);

	useEffect(() => {
		const ctx = canvasRef.current?.getContext("2d");
		if (!ctx || !selected || !isOverlayItem(selected) || !isItemOn(selected, time)) {
			setBox(null);
			return;
		}
		const pose = evaluateItemPose(selected, time);
		const size = overlaySize(ctx, selected, pose, rect.width, rect.height);
		setBox(
			size && {
				...size,
				x: (pose.x / 100) * rect.width,
				y: (pose.y / 100) * rect.height,
				rotation: pose.rotation,
			},
		);
	}, [selected, time, rect.width, rect.height]);

	const drag = (e: PointerEvent<HTMLElement>, mode: "move" | "resize") => {
		if (e.button !== 0 || !selected || !isOverlayItem(selected)) return;
		e.preventDefault();
		e.stopPropagation();
		const { poseDirectorItem, timeline } = useStudioStore.getState();
		const from = evaluateItemPose(selected, timeline.time);
		const host = canvasRef.current?.getBoundingClientRect();
		if (!host) return;
		const cx = host.left + (from.x / 100) * host.width;
		const cy = host.top + (from.y / 100) * host.height;
		const reach = Math.max(4, Math.hypot(e.clientX - cx, e.clientY - cy));
		const x0 = e.clientX;
		const y0 = e.clientY;

		const move = (ev: globalThis.PointerEvent) => {
			if (mode === "resize") {
				const size = from.size * (Math.hypot(ev.clientX - cx, ev.clientY - cy) / reach);
				poseDirectorItem(selected.id, { size: Math.max(0.5, size) }, timeline.time);
				return;
			}
			let x = from.x + ((ev.clientX - x0) / host.width) * 100;
			let y = from.y + ((ev.clientY - y0) / host.height) * 100;
			// Settles on the middle of the frame when it's close. Alt turns that off.
			if (!ev.altKey && Math.abs(x - 50) < 1) x = 50;
			if (!ev.altKey && Math.abs(y - 50) < 1) y = 50;
			poseDirectorItem(selected.id, { x, y }, timeline.time);
		};
		const up = () => {
			window.removeEventListener("pointermove", move);
			window.removeEventListener("pointerup", up);
		};
		window.addEventListener("pointermove", move);
		window.addEventListener("pointerup", up);
	};

	return (
		<div
			className="pointer-events-none absolute z-[7]"
			style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
		>
			<canvas ref={canvasRef} className="absolute inset-0 h-full w-full" />
			{box && (
				<div
					onPointerDown={(e) => drag(e, "move")}
					title="Drag to move, drag a corner to resize"
					className="pointer-events-auto absolute cursor-move border-2 border-dashed border-[var(--accent)]"
					style={{
						left: box.x,
						top: box.y,
						width: box.width,
						height: box.height,
						transform: `translate(-50%, -50%) rotate(${box.rotation}deg)`,
					}}
				>
					{["-top-1.5 -left-1.5", "-top-1.5 -right-1.5", "-bottom-1.5 -left-1.5", "-right-1.5 -bottom-1.5"].map(
						(corner) => (
							<span
								key={corner}
								onPointerDown={(e) => drag(e, "resize")}
								className={`absolute h-3 w-3 cursor-nwse-resize rounded-full border border-black bg-[var(--accent)] ${corner}`}
							/>
						),
					)}
				</div>
			)}
		</div>
	);
}
