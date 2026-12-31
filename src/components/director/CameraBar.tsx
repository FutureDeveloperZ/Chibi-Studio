import { Radio } from "lucide-react";
import type { ReactNode } from "react";
import { isCameraPlaced, liveCameraAt } from "../../engine/DirectorEngine";
import { cutToCamera, keyCamera, lookThrough } from "../../services/directorActions";
import { useStudioStore } from "../../store/useStudioStore";

/** Switches the viewport between the finished picture, each camera, and a free view. */
export function CameraBar() {
	const cameras = useStudioStore((s) => s.director.cameras);
	const view = useStudioStore((s) => s.cameraView);
	const liveId = useStudioStore((s) =>
		s.director.cameraTrackEnabled ? liveCameraAt(s.director, s.timeline.time)?.id : undefined,
	);
	const setCameraView = useStudioStore((s) => s.setCameraView);
	if (!cameras.some(isCameraPlaced)) return null;

	const viewed = view.kind === "camera" ? cameras.find((c) => c.id === view.id) : undefined;
	const tab = (key: string, on: boolean, title: string, onClick: () => void, label: ReactNode) => (
		<button
			key={key}
			type="button"
			aria-pressed={on}
			title={title}
			onClick={onClick}
			className={`inline-flex h-7 max-w-[130px] flex-none items-center gap-1.5 rounded-[4px] px-2 text-[11.5px] font-bold transition ${
				on
					? "bg-[var(--text)] text-[var(--panel)]"
					: "text-[var(--muted)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
			}`}
		>
			{label}
		</button>
	);

	return (
		<div className="flex w-full justify-center">
			<div
				role="group"
				aria-label="Camera view"
				className="pointer-events-auto flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[6px] border border-[var(--card-border)] bg-[var(--panel-glass)] p-1 shadow-[0_8px_24px_rgb(0_0_0/28%)] backdrop-blur-md"
			>
				{tab(
					"live",
					view.kind === "live",
					"The finished video, following your cuts",
					() => setCameraView({ kind: "live" }),
					<>
						<Radio size={12} />
						Live
					</>,
				)}
				{cameras.map((c) =>
					tab(
						c.id,
						view.kind === "camera" && view.id === c.id,
						c.id === liveId ? `${c.name}, live now` : `Look through ${c.name}`,
						() => lookThrough(c.id),
						<>
							<span
								className={`h-2 w-2 flex-none rounded-full ${c.id === liveId ? "ring-2 ring-[#ff5f6d]" : ""}`}
								style={{ backgroundColor: c.color }}
							/>
							<span className="truncate">{c.name}</span>
						</>,
					),
				)}
				{tab(
					"free",
					view.kind === "free",
					"Look around without moving any camera",
					() => setCameraView({ kind: "free" }),
					"Free",
				)}
				{viewed && (
					<>
						<span className="mx-1 h-4 w-px flex-none bg-[var(--line)]" aria-hidden="true" />
						<button
							type="button"
							onClick={() => cutToCamera(viewed.id)}
							title={`From the playhead on, the video shows ${viewed.name} (C)`}
							className="enikk-btn enikk-btn-sm flex-none"
						>
							Cut to it
						</button>
						{!viewed.vmd && (
							<button
								type="button"
								onClick={() => keyCamera(viewed.id)}
								title={`Keyframe ${viewed.name} at the playhead with this view`}
								className="enikk-btn enikk-btn-sm flex-none"
							>
								Keyframe view
							</button>
						)}
					</>
				)}
			</div>
		</div>
	);
}
