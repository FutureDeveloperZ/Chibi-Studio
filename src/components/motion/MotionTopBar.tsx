import {
	Bone,
	Check,
	CircleDot,
	Download,
	FilePlus2,
	FolderOpen,
	Ghost,
	Hand,
	Layers,
	Loader2,
	Redo2,
	Save,
	Sparkles,
	Undo2,
	X,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import {
	downloadMotionProjectBvh,
	saveMotionProjectToDanceLibrary,
} from "../../engine/motionStudio/BvhExporter";
import {
	downloadMotionProjectJson,
	readMotionProjectJsonFile,
} from "../../services/motionProjectStorage";
import { useMotionStudioStore } from "../../store/useMotionStudioStore";
import { useStudioStore } from "../../store/useStudioStore";

export function MotionTopBar() {
	const project = useMotionStudioStore((s) => s.project);
	const autoKey = useMotionStudioStore((s) => s.autoKey);
	const onionSkin = useMotionStudioStore((s) => s.onionSkin);
	const ikEnabled = useMotionStudioStore((s) => s.ikEnabled);
	const canUndo = useMotionStudioStore((s) => s.past.length > 0);
	const canRedo = useMotionStudioStore((s) => s.future.length > 0);
	const statusMessage = useMotionStudioStore((s) => s.statusMessage);

	const updateProjectMeta = useMotionStudioStore((s) => s.updateProjectMeta);
	const setAutoKey = useMotionStudioStore((s) => s.setAutoKey);
	const setOnionSkin = useMotionStudioStore((s) => s.setOnionSkin);
	const setIkEnabled = useMotionStudioStore((s) => s.setIkEnabled);
	const undo = useMotionStudioStore((s) => s.undo);
	const redo = useMotionStudioStore((s) => s.redo);
	const newProject = useMotionStudioStore((s) => s.newProject);
	const loadProject = useMotionStudioStore((s) => s.loadProject);
	const closeStudio = useMotionStudioStore((s) => s.closeStudio);
	const setStatusMessage = useMotionStudioStore((s) => s.setStatusMessage);
	const setLastSavedDanceId = useMotionStudioStore((s) => s.setLastSavedDanceId);
	const skeleton = useStudioStore((s) => s.ui.skeleton);
	const setSkeleton = useStudioStore((s) => s.setSkeleton);

	const fileInputRef = useRef<HTMLInputElement | null>(null);
	const [savingDance, setSavingDance] = useState(false);
	const [savedFlash, setSavedFlash] = useState(false);

	const showToast = (msg: string) => {
		setStatusMessage(msg);
		window.setTimeout(() => {
			if (useMotionStudioStore.getState().statusMessage === msg) {
				setStatusMessage(null);
			}
		}, 3200);
	};

	const handleSaveToDanceLibrary = async () => {
		if (savingDance) return;
		setSavingDance(true);
		try {
			const entry = await saveMotionProjectToDanceLibrary(project);
			setLastSavedDanceId(entry.id);
			// Also apply it to the active slot so exiting Motion Studio previews it immediately
			const studio = useStudioStore.getState();
			if (studio.slots.length > 0) {
				studio.setSlotMotion(studio.activeId, entry.id, entry.name);
			}
			setSavedFlash(true);
			showToast(`Saved "${entry.name}" to Dance Library`);
			window.setTimeout(() => setSavedFlash(false), 1800);
		} catch (err) {
			showToast(err instanceof Error ? err.message : "Failed to save dance");
		} finally {
			setSavingDance(false);
		}
	};

	const handleExportBvh = () => {
		try {
			downloadMotionProjectBvh(project);
			showToast(`Exported ${project.name || "animation"}.bvh`);
		} catch (err) {
			showToast(err instanceof Error ? err.message : "BVH export failed");
		}
	};

	const handleExportJson = () => {
		downloadMotionProjectJson(project);
		showToast("Saved .chibimotion.json project");
	};

	const handleImportJson = async (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;
		try {
			const loaded = await readMotionProjectJsonFile(file);
			loadProject(loaded);
			showToast(`Loaded "${loaded.name}" (${loaded.keyframes.length} keys)`);
		} catch (err) {
			showToast(err instanceof Error ? err.message : "Invalid motion project file");
		}
	};

	return (
		<div className="motion-topbar" role="toolbar" aria-label="Motion Studio controls">
			{/* Left: Mode Pill + Editable Title + Timing Controls */}
			<div className="flex items-center gap-2 min-w-0">
				<span className="inline-flex items-center gap-1.5 rounded-[4px] bg-[var(--accent)] px-2 py-1 text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--accent-ink)] shrink-0">
					<Sparkles size={12} />
					Motion Studio
				</span>

				<input
					type="text"
					value={project.name}
					onChange={(e) => updateProjectMeta({ name: e.target.value })}
					placeholder="Untitled Animation"
					aria-label="Animation name"
					className="enikk-input !w-[168px] !min-h-[28px] !py-0.5 !px-2 !text-[12px] font-bold"
				/>

				<span className="hidden lg:inline-block h-4 w-px bg-[var(--line)]" aria-hidden="true" />

				{/* Duration / FPS / BPM */}
				<div className="hidden lg:flex items-center gap-1.5">
					<label className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
						<span>Dur</span>
						<input
							type="number"
							min={0.5}
							max={60}
							step={0.5}
							value={project.duration}
							onChange={(e) => {
								const v = Number.parseFloat(e.target.value);
								if (Number.isFinite(v) && v >= 0.25) {
									updateProjectMeta({ duration: Math.min(120, v) });
								}
							}}
							className="enikk-input enikk-mono !w-[54px] !min-h-[26px] !py-0 !px-1.5 text-right !text-[11px]"
						/>
						<span>s</span>
					</label>

					<select
						value={project.fps}
						onChange={(e) =>
							updateProjectMeta({ fps: Number(e.target.value) === 60 ? 60 : 30 })
						}
						aria-label="Frames per second"
						className="enikk-select enikk-mono !w-auto !min-h-[26px] !py-0 !px-1.5 !text-[11px]"
					>
						<option value={30}>30 FPS</option>
						<option value={60}>60 FPS</option>
					</select>

					<label className="inline-flex items-center gap-1 text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
						<span>BPM</span>
						<input
							type="number"
							min={40}
							max={240}
							step={1}
							value={project.bpm}
							onChange={(e) => {
								const v = Number.parseInt(e.target.value, 10);
								if (Number.isFinite(v) && v >= 40 && v <= 240) {
									updateProjectMeta({ bpm: v });
								}
							}}
							className="enikk-input enikk-mono !w-[52px] !min-h-[26px] !py-0 !px-1.5 text-right !text-[11px]"
						/>
					</label>
				</div>
			</div>

			{/* Center: Authoring Toggles */}
			<div className="flex items-center gap-1 flex-wrap">
				<button
					type="button"
					onClick={() => setAutoKey(!autoKey)}
					aria-pressed={autoKey}
					title="Auto-Key: automatically record bone edits as keyframes at the playhead"
					className={`motion-pill-btn ${autoKey ? "is-danger" : ""}`}
				>
					<CircleDot size={12} />
					<span>Auto-Key</span>
				</button>

				<button
					type="button"
					onClick={() => setSkeleton(!skeleton)}
					aria-pressed={skeleton}
					title="Skeleton X-Ray: show bones and enable clicking joints directly in 3D"
					className={`motion-pill-btn ${skeleton ? "is-cyan" : ""}`}
				>
					<Bone size={12} />
					<span className="hidden sm:inline">Rig</span>
				</button>

				<button
					type="button"
					onClick={() => setOnionSkin(!onionSkin)}
					aria-pressed={onionSkin}
					title="Onion Skin: show cyan (previous) and gold (next) ghost skeletons"
					className={`motion-pill-btn ${onionSkin ? "is-cyan" : ""}`}
				>
					<Ghost size={12} />
					<span className="hidden sm:inline">Onion</span>
				</button>

				<button
					type="button"
					onClick={() => setIkEnabled(!ikEnabled)}
					aria-pressed={ikEnabled}
					title="Limb IK Handles: drag hands and feet in 3D space"
					className={`motion-pill-btn ${ikEnabled ? "is-purple" : ""}`}
				>
					<Hand size={12} />
					<span className="hidden sm:inline">IK</span>
				</button>

				<button
					type="button"
					onClick={() =>
						updateProjectMeta({
							baseMode: project.baseMode === "rest" ? "additive" : "rest",
						})
					}
					title={
						project.baseMode === "rest"
							? "Base: Rest Pose (click to switch to Additive layer over current clip)"
							: "Base: Additive Layer over current clip (click to switch to Rest Pose)"
					}
					className={`motion-pill-btn ${project.baseMode === "additive" ? "is-accent" : ""}`}
				>
					<Layers size={12} />
					<span className="hidden xl:inline">
						{project.baseMode === "rest" ? "Rest Base" : "Layer Clip"}
					</span>
				</button>

				<span className="mx-0.5 h-4 w-px bg-[var(--line)]" aria-hidden="true" />

				<button
					type="button"
					onClick={undo}
					disabled={!canUndo}
					title="Undo (Ctrl+Z)"
					className="motion-icon-btn"
				>
					<Undo2 size={13} />
				</button>
				<button
					type="button"
					onClick={redo}
					disabled={!canRedo}
					title="Redo (Ctrl+Y)"
					className="motion-icon-btn"
				>
					<Redo2 size={13} />
				</button>
			</div>

			{/* Right: File, Export BVH, Save to Dance Library, Exit */}
			<div className="flex items-center gap-1.5 shrink-0">
				{statusMessage && (
					<span className="hidden 2xl:inline-flex items-center rounded-[4px] border border-[var(--ok)]/40 bg-[var(--ok-soft)] px-2 py-0.5 text-[10.5px] font-bold text-[var(--ok)]">
						{statusMessage}
					</span>
				)}

				<input
					ref={fileInputRef}
					type="file"
					accept=".json,.chibimotion.json"
					onChange={(e) => void handleImportJson(e)}
					className="hidden"
				/>

				<button
					type="button"
					onClick={() => newProject()}
					title="New blank animation"
					className="motion-icon-btn"
				>
					<FilePlus2 size={13} />
				</button>
				<button
					type="button"
					onClick={() => fileInputRef.current?.click()}
					title="Open .chibimotion.json project"
					className="motion-icon-btn"
				>
					<FolderOpen size={13} />
				</button>
				<button
					type="button"
					onClick={handleExportJson}
					title="Save editable .chibimotion.json draft"
					className="motion-pill-btn hidden xl:inline-flex"
				>
					<Save size={12} />
					<span>Draft</span>
				</button>
				<button
					type="button"
					onClick={handleExportBvh}
					title="Export standard 21-bone .BVH motion file"
					className="motion-pill-btn"
				>
					<Download size={12} />
					<span>.BVH</span>
				</button>

				<button
					type="button"
					onClick={() => void handleSaveToDanceLibrary()}
					disabled={savingDance}
					title="Bake animation and add directly to Chibi Studio's Dance Library"
					className="inline-flex h-7 items-center gap-1.5 rounded-[4px] border border-[var(--accent)] bg-[var(--accent)] px-2.5 text-[11px] font-bold tracking-[0.03em] text-[var(--accent-ink)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
				>
					{savingDance ? (
						<Loader2 size={12} className="animate-spin" />
					) : savedFlash ? (
						<Check size={12} />
					) : (
						<Sparkles size={12} />
					)}
					<span>{savedFlash ? "Saved!" : "Save Dance"}</span>
				</button>

				<button
					type="button"
					onClick={closeStudio}
					title="Exit Motion Studio"
					className="inline-flex h-7 items-center gap-1 rounded-[4px] border border-[var(--card-border)] bg-[var(--panel-subtle)] px-2 text-[11px] font-bold text-[var(--text)] transition hover:border-[var(--danger)] hover:text-[var(--danger)]"
				>
					<X size={13} />
					<span className="hidden sm:inline">Exit</span>
				</button>
			</div>
		</div>
	);
}
