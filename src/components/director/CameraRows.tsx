import { Camera, Diamond, Eye, EyeOff, Radio, ScanEye } from "lucide-react";
import { isCameraPlaced, liveSegments } from "../../engine/DirectorEngine";
import { vmdCameraDuration } from "../../engine/VmdCamera";
import { cutToCamera, keyCamera, lookThrough } from "../../services/directorActions";
import { useStudioStore } from "../../store/useStudioStore";
import type { DirectorCamera, VmdCameraTrack } from "../../types/studio";
import { KeyDiamonds, type Lane, LaneHint, TrackButton, TrackRow } from "./lane";

/** Which camera the finished video shows, and when it cuts. */
export function LiveRow({ lane }: { lane: Lane }) {
	const director = useStudioStore((s) => s.director);
	const isLive = useStudioStore((s) => s.cameraView.kind === "live");
	const { updateDirector, setCameraView, updateCameraCut } = useStudioStore.getState();
	const on = director.cameraTrackEnabled;

	return (
		<TrackRow
			lane={lane}
			focused={isLive}
			color="#ff5f6d"
			icon={<Radio size={11} />}
			name="Live"
			title="The finished video: which camera is on, and when it cuts. Click to watch it."
			onHeadClick={() => setCameraView({ kind: "live" })}
			actions={
				<TrackButton
					label={on ? "Turn cameras off and use the free view" : "Turn cameras on"}
					on={on}
					onClick={() => updateDirector({ cameraTrackEnabled: !on })}
				>
					{on ? <Eye size={12} /> : <EyeOff size={12} />}
				</TrackButton>
			}
		>
			{liveSegments(director, lane.duration).map((seg) => {
				const cam = director.cameras.find((c) => c.id === seg.cameraId);
				if (!cam) return null;
				const x = lane.secToPx(seg.startSec);
				const w = (seg.endSec - seg.startSec) * lane.pps;
				const { cutId } = seg;
				const selected = lane.selection?.kind === "cut" && lane.selection.id === cutId;
				const blend = director.cameraCuts.find((c) => c.id === cutId)?.blendSec ?? 0;
				return (
					<div
						key={cutId ?? "opening"}
						onPointerDown={(e) => {
							if (cutId) {
								lane.startDragKey(e, cutId, seg.startSec, { kind: "cut", id: cutId }, (t) =>
									updateCameraCut(cutId, { t }),
								);
							} else {
								lane.startDrag(
									e,
									() => {},
									() => lane.select({ kind: "camera", id: cam.id }),
								);
							}
						}}
						title={
							cutId
								? `${cam.name} from ${seg.startSec.toFixed(2)}s. Drag to move the cut.`
								: `${cam.name} opens the video`
						}
						className={`absolute top-[5px] flex h-[21px] items-center overflow-hidden rounded-[4px] border-l-2 px-2 text-[11px] font-bold text-white ${
							cutId ? "cursor-ew-resize" : "cursor-pointer"
						} ${selected ? "z-10 ring-2 ring-[#ff5fae]" : ""} ${on ? "" : "opacity-35"}`}
						style={{
							left: `${x}px`,
							width: `${Math.max(4, w - 1)}px`,
							borderColor: cam.color,
							backgroundColor: `color-mix(in srgb, ${cam.color} 34%, transparent)`,
						}}
					>
						{blend > 0 && (
							<span
								className="pointer-events-none absolute inset-y-0 left-0 bg-gradient-to-r from-black/60 to-transparent"
								style={{ width: `${blend * lane.pps}px` }}
							/>
						)}
						<span className="relative truncate">{cam.name}</span>
					</div>
				);
			})}
		</TrackRow>
	);
}

export function CameraRow({ camera, lane, focused, onFocus }: {
	camera: DirectorCamera;
	lane: Lane;
	focused: boolean;
	onFocus: () => void;
}) {
	const viewed = useStudioStore((s) => s.cameraView.kind === "camera" && s.cameraView.id === camera.id);
	const { updateDirectorCameraKeyframe, setCameraView } = useStudioStore.getState();
	const placed = isCameraPlaced(camera);

	return (
		<TrackRow
			lane={lane}
			focused={focused}
			color={camera.color}
			icon={<Camera size={11} />}
			name={camera.name}
			onHeadClick={() => {
				onFocus();
				lane.select({ kind: "camera", id: camera.id });
			}}
			onLaneClick={onFocus}
			onLaneDoubleClick={(t) => {
				onFocus();
				keyCamera(camera.id, t);
			}}
			actions={
				<>
					<TrackButton
						label={viewed ? "Stop looking through this camera" : `Look through ${camera.name}`}
						on={viewed}
						color={camera.color}
						onClick={() => (viewed ? setCameraView({ kind: "live" }) : lookThrough(camera.id))}
					>
						<ScanEye size={13} />
					</TrackButton>
					<TrackButton
						label={`Cut to ${camera.name} at the playhead`}
						onClick={() => cutToCamera(camera.id)}
					>
						<Radio size={12} />
					</TrackButton>
					{!camera.vmd && (
						<TrackButton
							label="Keyframe the current view at the playhead"
							onClick={() => {
								onFocus();
								keyCamera(camera.id);
							}}
						>
							<Diamond size={11} />
						</TrackButton>
					)}
				</>
			}
		>
			{!placed && <LaneHint>Double-click to keyframe the current view</LaneHint>}
			{placed && !camera.vmd && camera.keyframes.length === 0 && (
				<LaneHint>Fixed shot. Double-click to keyframe a move</LaneHint>
			)}
			{camera.vmd && <VmdBar camera={camera} vmd={camera.vmd} lane={lane} />}
			<KeyDiamonds
				keys={camera.vmd ? [] : camera.keyframes}
				color={camera.color}
				lane={lane}
				selectionFor={(id) => ({ kind: "camKf", cameraId: camera.id, id })}
				labelFor={(i) => {
					const k = camera.keyframes[i];
					return `${k.label}, ${Math.round(k.fov)}° lens, ${k.t.toFixed(2)}s`;
				}}
				onMove={(id, t) => updateDirectorCameraKeyframe(camera.id, id, { t })}
			/>
		</TrackRow>
	);
}

function VmdBar({ camera, vmd, lane }: { camera: DirectorCamera; vmd: VmdCameraTrack; lane: Lane }) {
	const selected = lane.selection?.kind === "camera" && lane.selection.id === camera.id;
	return (
		<div
			onPointerDown={(e) => {
				lane.select({ kind: "camera", id: camera.id });
				const from = vmd.startSec;
				lane.startDrag(e, (dt, bypass) => {
					const startSec = lane.snap(from + dt, bypass, new Set([camera.id]));
					useStudioStore.getState().updateDirectorCamera(camera.id, { vmd: { ...vmd, startSec } });
				});
			}}
			title={`${vmd.fileName}. Drag to change when it starts.`}
			className={`absolute top-[5px] flex h-[21px] cursor-grab items-center overflow-hidden rounded-[4px] px-2 text-[11px] font-bold text-white active:cursor-grabbing ${
				selected ? "z-10 ring-2 ring-[#ff5fae]" : ""
			}`}
			style={{
				left: `${lane.secToPx(vmd.startSec)}px`,
				width: `${Math.max(18, vmdCameraDuration(vmd) * lane.pps)}px`,
				backgroundColor: `color-mix(in srgb, ${camera.color} 34%, transparent)`,
			}}
		>
			<span className="truncate">{vmd.fileName}</span>
		</div>
	);
}
