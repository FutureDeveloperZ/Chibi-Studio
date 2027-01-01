import { GripHorizontal, X } from "lucide-react";
import { type PointerEvent, useEffect, useRef } from "react";
import { useMotionStudioStore } from "../../store/useMotionStudioStore";

export function ReferenceVideoOverlay() {
	const refVideo = useMotionStudioStore((s) => s.referenceVideo);
	const currentTime = useMotionStudioStore((s) => s.currentTime);
	const playing = useMotionStudioStore((s) => s.playing);
	const playbackSpeed = useMotionStudioStore((s) => s.playbackSpeed);
	const setReferenceVideo = useMotionStudioStore((s) => s.setReferenceVideo);

	const videoElRef = useRef<HTMLVideoElement | null>(null);
	const dragRef = useRef<{
		pointerId: number;
		startX: number;
		startY: number;
		origX: number;
		origY: number;
	} | null>(null);

	// Sync HTMLVideoElement playback & scrubbing to Motion Studio clock
	useEffect(() => {
		const el = videoElRef.current;
		if (!el || refVideo.kind !== "video" || !refVideo.url) return;

		const targetTime = Math.max(0, currentTime + refVideo.offsetSec);
		const duration = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : null;
		const clamped = duration !== null ? Math.min(duration - 0.001, targetTime) : targetTime;

		el.playbackRate = playbackSpeed;

		if (playing) {
			if (Math.abs(el.currentTime - clamped) > 0.18) {
				try {
					el.currentTime = clamped;
				} catch {
					// Ignore seek errors before metadata loads
				}
			}
			if (el.paused) {
				void el.play().catch(() => {});
			}
		} else {
			if (!el.paused) el.pause();
			if (Math.abs(el.currentTime - clamped) > 0.015) {
				try {
					el.currentTime = clamped;
				} catch {
					// Ignore seek errors before metadata loads
				}
			}
		}
	}, [currentTime, playing, playbackSpeed, refVideo.kind, refVideo.url, refVideo.offsetSec]);

	if (!refVideo.url || !refVideo.visible) return null;

	const onHandleDown = (e: PointerEvent<HTMLDivElement>) => {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.currentTarget.setPointerCapture(e.pointerId);
		dragRef.current = {
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			origX: refVideo.x,
			origY: refVideo.y,
		};
	};

	const onHandleMove = (e: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		setReferenceVideo({
			x: Math.max(8, drag.origX + (e.clientX - drag.startX)),
			y: Math.max(8, drag.origY + (e.clientY - drag.startY)),
		});
	};

	const onHandleUp = (e: PointerEvent<HTMLDivElement>) => {
		const drag = dragRef.current;
		if (!drag || drag.pointerId !== e.pointerId) return;
		dragRef.current = null;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
	};

	const widthPx = Math.round(520 * refVideo.scale);

	return (
		<div
			className="absolute z-20 rounded-[8px] border border-[var(--card-border)] bg-black/50 shadow-[0_14px_38px_rgb(0_0_0/55%)] overflow-hidden select-none backdrop-blur-sm"
			style={{
				left: `${refVideo.x}px`,
				top: `${refVideo.y}px`,
				width: `${widthPx}px`,
			}}
		>
			{/* Drag Header */}
			<div
				className="flex items-center justify-between gap-2 px-2 py-1 bg-[var(--panel-glass)] border-b border-[var(--line)] cursor-grab active:cursor-grabbing"
				onPointerDown={onHandleDown}
				onPointerMove={onHandleMove}
				onPointerUp={onHandleUp}
				onPointerCancel={onHandleUp}
			>
				<div className="flex items-center gap-1.5 min-w-0">
					<GripHorizontal size={13} className="text-[var(--muted)] shrink-0" />
					<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--text)] truncate">
						Ref: {refVideo.name || "Overlay"}
					</span>
				</div>
				<button
					type="button"
					onClick={(e) => {
						e.stopPropagation();
						setReferenceVideo({ visible: false });
					}}
					title="Hide reference overlay"
					className="inline-flex h-5 w-5 items-center justify-center rounded text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
				>
					<X size={12} />
				</button>
			</div>

			{/* Media Canvas */}
			<div className="pointer-events-none relative bg-black/20" style={{ opacity: refVideo.opacity }}>
				{refVideo.kind === "video" ? (
					<video
						ref={videoElRef}
						src={refVideo.url}
						muted
						playsInline
						loop
						className="w-full h-auto block max-h-[55vh] object-contain"
					/>
				) : (
					<img
						src={refVideo.url}
						alt="Reference pose overlay"
						className="w-full h-auto block max-h-[55vh] object-contain"
					/>
				)}
			</div>
		</div>
	);
}
