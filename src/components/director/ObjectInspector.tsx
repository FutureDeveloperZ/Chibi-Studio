import { ArrowLeft } from "lucide-react";
import { editableCues, type StudioStore, useStudioStore } from "../../store/useStudioStore";
import type {
	DirectorCamera,
	DirectorCameraCut,
	DirectorDanceCue,
	DirectorItem,
	DirectorSelection,
} from "../../types/studio";
import { CameraInspector } from "./CameraInspector";
import { ClipInspector } from "./ClipInspector";
import { CutInspector, ItemInspector } from "./ItemInspector";

export type ObjectTarget =
	| { kind: "camera"; camera: DirectorCamera; keyId: string | null }
	| { kind: "cut"; cut: DirectorCameraCut }
	| { kind: "item"; item: DirectorItem; keyId: string | null }
	| { kind: "cue"; cue: DirectorDanceCue; resting: boolean };

type ObjectTargetState = Pick<
	StudioStore,
	"director" | "slots" | "timeline" | "variantMap" | "runtime"
>;

export function resolveObjectTarget(
	state: ObjectTargetState,
	sel: DirectorSelection | null,
): ObjectTarget | null {
	const { director } = state;
	switch (sel?.kind) {
		case "camera":
		case "camKf": {
			const id = sel.kind === "camera" ? sel.id : sel.cameraId;
			const camera = director.cameras.find((c) => c.id === id);
			return camera ? { kind: "camera", camera, keyId: sel.kind === "camKf" ? sel.id : null } : null;
		}
		case "cut": {
			const cut = director.cameraCuts.find((c) => c.id === sel.id);
			return cut ? { kind: "cut", cut } : null;
		}
		case "item":
		case "itemKf": {
			const id = sel.kind === "item" ? sel.id : sel.itemId;
			const item = director.items.find((i) => i.id === id);
			return item ? { kind: "item", item, keyId: sel.kind === "itemKf" ? sel.id : null } : null;
		}
		case "cue": {
			const cue = editableCues(state).find((c) => c.id === sel.id);
			if (!cue) return null;
			const resting = !director.danceCues.some((c) => c.id === cue.id);
			return { kind: "cue", cue, resting };
		}
		default:
			return null;
	}
}

export function useDirectorObjectTarget(): ObjectTarget | null {
	const director = useStudioStore((s) => s.director);
	const slots = useStudioStore((s) => s.slots);
	const timeline = useStudioStore((s) => s.timeline);
	const variantMap = useStudioStore((s) => s.variantMap);
	const runtime = useStudioStore((s) => s.runtime);
	const sel = useStudioStore((s) => s.directorSelection);
	return resolveObjectTarget({ director, slots, timeline, variantMap, runtime }, sel);
}

export function ObjectInspector() {
	const director = useStudioStore((s) => s.director);
	// Read timeline.time so keyframed fields and clip split availability follow the playhead.
	const time = useStudioStore((s) => s.timeline.time);
	const setDirectorSelection = useStudioStore((s) => s.setDirectorSelection);
	const target = useDirectorObjectTarget();
	if (!target) return null;

	return (
		<div className="flex flex-col gap-3">
			<div className="flex items-center">
				<button
					type="button"
					onClick={() => setDirectorSelection(null)}
					className="inline-flex h-7 items-center gap-1.5 rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] px-2 text-[11.5px] font-bold text-[var(--muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--text)]"
				>
					<ArrowLeft size={13} />
					<span>Back to character</span>
				</button>
			</div>

			{target.kind === "camera" && (
				<CameraInspector key={target.camera.id} camera={target.camera} keyId={target.keyId} />
			)}
			{target.kind === "cut" && <CutInspector key={target.cut.id} cut={target.cut} cameras={director.cameras} />}
			{target.kind === "item" && (
				<ItemInspector key={target.item.id} item={target.item} keyId={target.keyId} time={time} />
			)}
			{target.kind === "cue" && (
				<ClipInspector key={target.cue.id} cue={target.cue} resting={target.resting} time={time} />
			)}
		</div>
	);
}
