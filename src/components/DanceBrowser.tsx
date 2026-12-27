import {
	Activity,
	AlertTriangle,
	Check,
	Footprints,
	Loader2,
	Music,
	Play,
	Route,
	Search,
	Sparkles,
	Trash2,
	Upload,
	Users,
	X,
} from "lucide-react";
import { type ChangeEvent, type DragEvent, useMemo, useRef, useState } from "react";
import { BUILT_IN_DANCES, isCustomDanceId } from "../engine/BuiltInDances";
import { importDanceFile } from "../engine/DanceRetargeter";
import { detectTrackBpm } from "../services/beatSync";
import { deleteUserDanceRecord } from "../services/customAssetStore";
import { CommunityDanceLibrary } from "./CommunityDanceLibrary";
import { DanceRigTargetBar } from "./ModelParts";
import { jukeboxStreamUrl, useAudioStore } from "../store/useAudioStore";
import { useStudioStore } from "../store/useStudioStore";
import type { CustomDanceEntry, WalkPathLoopMode } from "../types/studio";

const WALK_LOOP_MODES: { id: WalkPathLoopMode; label: string }[] = [
	{ id: "loop", label: "Loop" },
	{ id: "pingpong", label: "Ping-Pong" },
	{ id: "once", label: "Once" },
];

function formatDuration(sec: number): string {
	return `${Math.max(0.1, sec).toFixed(1)}s`;
}

function formatSize(bytes?: number): string {
	if (!bytes) return "";
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function DanceBrowser() {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const userDances = useStudioStore((s) => s.userDances);
	const beatSync = useStudioStore((s) => s.beatSync);
	const walkDrawMode = useStudioStore((s) => s.ui.walkDrawMode);

	const setSlotMotion = useStudioStore((s) => s.setSlotMotion);
	const addUserDance = useStudioStore((s) => s.addUserDance);
	const removeUserDance = useStudioStore((s) => s.removeUserDance);
	const updateBeatSync = useStudioStore((s) => s.updateBeatSync);
	const setWalkDrawMode = useStudioStore((s) => s.setWalkDrawMode);
	const updateSlotWalkPath = useStudioStore((s) => s.updateSlotWalkPath);
	const clearSlotWalkPath = useStudioStore((s) => s.clearSlotWalkPath);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);
	const updateTimeline = useStudioStore((s) => s.updateTimeline);

	const activeTrack = useAudioStore((s) => s.activeTrack);

	const [query, setQuery] = useState("");
	const [importing, setImporting] = useState(false);
	const [importError, setImportError] = useState<string | null>(null);
	const [dragOver, setDragOver] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const activeMotionId = activeSlot?.motion ?? "";
	const walkPath = activeSlot?.walkPath;
	const waypointCount = walkPath?.waypoints.length ?? 0;

	const filteredBuiltIn = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return BUILT_IN_DANCES;
		return BUILT_IN_DANCES.filter(
			(d) =>
				d.name.toLowerCase().includes(q) ||
				d.tags.some((t) => t.toLowerCase().includes(q)) ||
				String(d.bpm).includes(q),
		);
	}, [query]);

	const filteredUser = useMemo(() => {
		const q = query.trim().toLowerCase();
		if (!q) return userDances;
		return userDances.filter(
			(d) =>
				d.name.toLowerCase().includes(q) ||
				d.format.toLowerCase().includes(q) ||
				String(d.bpm).includes(q),
		);
	}, [userDances, query]);

	const applyDanceToActive = (dance: CustomDanceEntry) => {
		if (!activeSlot) return;
		const st = useStudioStore.getState();
		if (st.director.drawerOpen) {
			const slotCues = st.director.danceCues.filter((c) => c.slotId === activeSlot.id);
			const endOfLast = slotCues.reduce(
				(max, c) => Math.max(max, c.startSec + c.durationSec),
				0,
			);
			const startSec =
				slotCues.length > 0
					? Number(endOfLast.toFixed(2))
					: st.timeline.playing
						? 0
						: Number(Math.max(0, st.timeline.time).toFixed(2));
			st.addDirectorDanceCue({
				slotId: activeSlot.id,
				startSec,
				durationSec: Number(Math.max(1.2, Math.min(dance.duration || 4, 15)).toFixed(2)),
				motionId: dance.id,
				clip: dance.name,
				label: dance.name,
				speed: 1,
				offsetSec: 0,
				loop: true,
				blendSec: 0.2,
			});
			st.seekTimeline(startSec);
			updateTimeline({ playing: true });
			return;
		}
		setSlotMotion(activeSlot.id, dance.id, dance.name);
		updateTimeline({ playing: true, time: 0 });
	};

	const applyDanceToSquad = (dance: CustomDanceEntry) => {
		for (const slot of slots) {
			setSlotMotion(slot.id, dance.id, dance.name);
		}
		updateTimeline({ playing: true, time: 0 });
	};

	const handleImportFiles = async (files: FileList | File[] | null) => {
		if (!files || files.length === 0) return;
		setImportError(null);
		setImporting(true);
		try {
			const file = files[0];
			const { meta } = await importDanceFile(file);
			addUserDance(meta);
			applyDanceToActive(meta);
		} catch (err) {
			setImportError(err instanceof Error ? err.message : "Failed to import dance file");
		} finally {
			setImporting(false);
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	};

	const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
		void handleImportFiles(e.target.files);
	};

	const handleDrop = (e: DragEvent<HTMLDivElement>) => {
		e.preventDefault();
		e.stopPropagation();
		setDragOver(false);
		void handleImportFiles(e.dataTransfer.files);
	};

	const handleDeleteUserDance = async (id: string) => {
		await deleteUserDanceRecord(id);
		removeUserDance(id);
	};

	const handleDetectActiveTrackBpm = async () => {
		if (!activeTrack) {
			setMusicOpen(true);
			return;
		}
		updateBeatSync({ detecting: true, activeTrackKey: activeTrack.bgm });
		const res = await detectTrackBpm(activeTrack.bgm, jukeboxStreamUrl(activeTrack.bgm));
		if (res) {
			updateBeatSync({
				detecting: false,
				sourceBpm: res.bpm,
				offsetSec: res.offsetSec,
				confidence: res.confidence,
				activeTrackKey: activeTrack.bgm,
			});
		} else {
			updateBeatSync({ detecting: false });
		}
	};

	const effectiveBpm = beatSync.sourceBpm ?? beatSync.manualBpm;
	const activeDanceEntry =
		BUILT_IN_DANCES.find((d) => d.id === activeMotionId) ??
		userDances.find((d) => d.id === activeMotionId) ??
		null;

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
			{/* Top Header + Search */}
			<div className="flex flex-none flex-col gap-2 border-b border-[var(--line)] bg-[var(--panel)] p-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
						Dances &amp; Motion
					</span>
					{activeDanceEntry && slots.length > 1 && (
						<button
							type="button"
							onClick={() => applyDanceToSquad(activeDanceEntry)}
							title="Apply current dance to all squad slots"
							className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[24px] !px-2 !text-[10px]"
						>
							<Users size={11} />
							<span>Sync Squad</span>
						</button>
					)}
				</div>

				{/* Search Filter */}
				<div className="relative">
					<Search
						size={13}
						className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
					/>
					<input
						type="text"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Search dances, BPM, or tags..."
						className="enikk-input !min-h-[30px] !py-1 !pl-8 !pr-7 text-[12px]"
					/>
					{query && (
						<button
							type="button"
							onClick={() => setQuery("")}
							aria-label="Clear dance search"
							className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
						>
							<X size={13} />
						</button>
					)}
				</div>
			</div>

			{/* Scrollable Body */}
			<div className="min-h-0 flex-1 overflow-y-auto p-2.5 flex flex-col gap-3">
				{/* Companion Dance Rig Target (Marciana Penguin, Leona Lion, etc.) */}
				{activeSlot && <DanceRigTargetBar slot={activeSlot} />}

				{/* Interactive Walk Path Card */}
				{activeSlot && walkPath && (
					<section className="enikk-subcard p-2.5 flex flex-col gap-2">
						<div className="flex items-center justify-between gap-2">
							<span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text)]">
								<Route size={13} className="text-[var(--accent)]" />
								Walk Path
								{waypointCount >= 2 && (
									<span className="enikk-mono rounded bg-[var(--cyan-soft)] px-1.5 py-[1px] text-[9.5px] text-[var(--cyan)]">
										{waypointCount} pts
									</span>
								)}
							</span>
							<div className="flex items-center gap-1">
								{waypointCount > 0 && (
									<button
										type="button"
										onClick={() => clearSlotWalkPath(activeSlot.id)}
										title="Clear walk path"
										className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[24px] !px-1.5 !text-[10px]"
									>
										<Trash2 size={11} />
									</button>
								)}
								<button
									type="button"
									aria-pressed={walkDrawMode}
									onClick={() => setWalkDrawMode(!walkDrawMode)}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px] ${
										walkDrawMode ? "enikk-btn-accent" : "enikk-btn-cyan"
									}`}
								>
									<Footprints size={11} />
									<span>{walkDrawMode ? "Drawing..." : "Draw Path"}</span>
								</button>
							</div>
						</div>

						{walkDrawMode && (
							<div className="rounded border border-[var(--accent)]/60 bg-[var(--panel)] px-2 py-1.5 text-[10.5px] leading-snug text-[var(--text)]">
								Click &amp; drag on the 3D floor to sketch a path. Drag waypoints to refine or right-click to delete.
							</div>
						)}

						{waypointCount >= 2 && (
							<div className="flex flex-col gap-2 pt-1 border-t border-[var(--line)]">
								<div className="flex flex-col gap-1">
									<div className="flex justify-between text-[10.5px]">
										<span className="text-[var(--muted)]">Walk Speed</span>
										<span className="enikk-mono text-[var(--text)]">
											{walkPath.speed.toFixed(2)} m/s
										</span>
									</div>
									<input
										type="range"
										className="enikk-range"
										min={0.3}
										max={3.5}
										step={0.05}
										value={walkPath.speed}
										onChange={(e) =>
											updateSlotWalkPath(activeSlot.id, {
												speed: Number.parseFloat(e.target.value),
											})
										}
									/>
								</div>

								<div className="grid grid-cols-3 gap-1">
									{WALK_LOOP_MODES.map((m) => (
										<button
											key={m.id}
											type="button"
											onClick={() =>
												updateSlotWalkPath(activeSlot.id, { loopMode: m.id })
											}
											className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
												walkPath.loopMode === m.id ? "enikk-btn-cyan" : ""
											}`}
										>
											{m.label}
										</button>
									))}
								</div>

								<div className="grid grid-cols-3 gap-1">
									<button
										type="button"
										aria-pressed={walkPath.autoGait}
										onClick={() =>
											updateSlotWalkPath(activeSlot.id, {
												autoGait: !walkPath.autoGait,
											})
										}
										className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
											walkPath.autoGait ? "enikk-btn-cyan" : ""
										}`}
									>
										Auto Gait
									</button>
									<button
										type="button"
										aria-pressed={walkPath.facePath}
										onClick={() =>
											updateSlotWalkPath(activeSlot.id, {
												facePath: !walkPath.facePath,
											})
										}
										className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
											walkPath.facePath ? "enikk-btn-cyan" : ""
										}`}
									>
										Face Path
									</button>
									<button
										type="button"
										aria-pressed={walkPath.footIk}
										onClick={() =>
											updateSlotWalkPath(activeSlot.id, {
												footIk: !walkPath.footIk,
											})
										}
										className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
											walkPath.footIk ? "enikk-btn-cyan" : ""
										}`}
									>
										Foot IK
									</button>
								</div>
							</div>
						)}
					</section>
				)}

				{/* Beat Sync Card */}
				<section className="enikk-subcard p-2.5 flex flex-col gap-2">
					<div className="flex items-center justify-between gap-2">
						<span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[var(--text)]">
							<Activity size={13} className="text-[var(--cyan)]" />
							Beat Sync
						</span>
						<button
							type="button"
							aria-pressed={beatSync.enabled}
							onClick={() => updateBeatSync({ enabled: !beatSync.enabled })}
							className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2.5 !text-[10px] ${
								beatSync.enabled ? "enikk-btn-accent" : ""
							}`}
						>
							{beatSync.enabled ? "SYNCED" : "OFF"}
						</button>
					</div>

					<div className="flex items-center justify-between gap-1.5 text-[10.5px]">
						<span className="truncate text-[var(--muted)]">
							{activeTrack ? activeTrack.name : "No Jukebox track active"}
						</span>
						<button
							type="button"
							disabled={beatSync.detecting}
							onClick={() => void handleDetectActiveTrackBpm()}
							className="enikk-btn enikk-btn-sm shrink-0 !min-h-[23px] !px-2 !text-[10px]"
						>
							{beatSync.detecting ? (
								<Loader2 size={11} className="animate-spin" />
							) : (
								<Music size={11} />
							)}
							<span>{activeTrack ? "Detect BPM" : "Jukebox"}</span>
						</button>
					</div>

					<div className="flex flex-col gap-1">
						<div className="flex items-center justify-between text-[10.5px]">
							<span className="text-[var(--muted)]">
								Target BPM {beatSync.sourceBpm ? "(Detected)" : "(Manual)"}
							</span>
							<span className="enikk-mono font-bold text-[var(--accent)]">
								{Math.round(effectiveBpm)} BPM
							</span>
						</div>
						<input
							type="range"
							className="enikk-range"
							min={64}
							max={196}
							step={1}
							value={Math.round(effectiveBpm)}
							onChange={(e) =>
								updateBeatSync({
									sourceBpm: null,
									manualBpm: Number.parseInt(e.target.value, 10),
								})
							}
						/>
					</div>
				</section>

				{/* Universal Dance File Importer */}
				<div
					onDragOver={(e) => {
						e.preventDefault();
						setDragOver(true);
					}}
					onDragLeave={() => setDragOver(false)}
					onDrop={handleDrop}
					className={`rounded border border-dashed p-2.5 text-center transition ${
						dragOver
							? "border-[var(--accent)] bg-[var(--accent)]/10"
							: "border-[var(--card-border)] bg-[var(--panel-subtle)]"
					}`}
				>
					<input
						ref={fileInputRef}
						type="file"
						accept=".vmd,.fbx,.bvh,.glb,.gltf"
						onChange={handleFileChange}
						className="hidden"
					/>
					<button
						type="button"
						disabled={importing}
						onClick={() => fileInputRef.current?.click()}
						className="enikk-btn enikk-btn-sm enikk-btn-cyan w-full"
					>
						{importing ? (
							<Loader2 size={13} className="animate-spin" />
						) : (
							<Upload size={13} />
						)}
						<span>{importing ? "Retargeting Motion..." : "Import Custom Dance"}</span>
					</button>
					<div className="mt-1.5 text-[10px] text-[var(--muted)]">
						Supports MMD <span className="enikk-mono">.vmd</span>, Mixamo{" "}
						<span className="enikk-mono">.fbx</span>, <span className="enikk-mono">.bvh</span>,{" "}
						<span className="enikk-mono">.glb</span> — stored locally in browser
					</div>
					{importError && (
						<div className="mt-1.5 flex items-start gap-1.5 rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] p-1.5 text-left text-[10.5px] text-[var(--danger)]">
							<AlertTriangle size={12} className="mt-0.5 shrink-0" />
							<span>{importError}</span>
						</div>
					)}
				</div>

				{/* Community Library (Fortnite / PUBG / FFXIV / Mixamo / Uma Musume) */}
				<CommunityDanceLibrary
					query={query}
					activeMotionId={activeMotionId}
					onActivate={applyDanceToActive}
				/>

				{/* User Imported Dances */}
				{filteredUser.length > 0 && (
					<div className="flex flex-col gap-1.5">
						<div className="flex items-center justify-between">
							<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
								Imported Dances ({filteredUser.length})
							</span>
						</div>
						<div className="flex flex-col gap-1.5">
							{filteredUser.map((dance) => {
								const active = activeMotionId === dance.id;
								return (
									<div
										key={dance.id}
										className={`cmd-item flex items-center justify-between gap-2 p-2 ${
											active ? "is-selected" : ""
										}`}
									>
										<button
											type="button"
											onClick={() => applyDanceToActive(dance)}
											className="flex min-w-0 flex-1 items-center gap-2 text-left"
										>
											<span className="grid h-7 w-7 shrink-0 place-items-center rounded border border-[var(--cyan)]/40 bg-[var(--cyan-soft)] text-[var(--cyan)]">
												<Play size={12} />
											</span>
											<div className="min-w-0 flex-1">
												<div className="truncate text-[11.5px] font-bold text-[var(--text)]">
													{dance.name}
												</div>
												<div className="enikk-mono flex items-center gap-1.5 text-[9.5px] text-[var(--muted)]">
													<span className="uppercase text-[var(--cyan)]">
														{dance.format}
													</span>
													<span>· {dance.bpm} BPM</span>
													<span>· {formatDuration(dance.duration)}</span>
													{dance.bytes ? <span>· {formatSize(dance.bytes)}</span> : null}
												</div>
											</div>
										</button>
										<button
											type="button"
											title="Remove imported dance"
											onClick={() => void handleDeleteUserDance(dance.id)}
											className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[24px] !px-1.5"
										>
											<Trash2 size={11} />
										</button>
									</div>
								);
							})}
						</div>
					</div>
				)}

				{/* Built-in Procedural Dance Library */}
				<div className="flex flex-col gap-1.5">
					<div className="flex items-center justify-between">
						<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Built-In Choreography ({filteredBuiltIn.length})
						</span>
						{isCustomDanceId(activeMotionId) && (
							<span className="enikk-mono text-[9.5px] font-bold uppercase text-[var(--accent)]">
								Dancing
							</span>
						)}
					</div>

					<div className="grid grid-cols-2 gap-1.5">
						{filteredBuiltIn.map((dance) => {
							const active = activeMotionId === dance.id;
							return (
								<button
									key={dance.id}
									type="button"
									onClick={() => applyDanceToActive(dance)}
									className={`cmd-item group relative flex flex-col gap-1.5 p-2 text-left ${
										active ? "is-selected" : ""
									}`}
								>
									<div className="flex items-start justify-between gap-1">
										<span className="line-clamp-2 text-[11.5px] font-bold leading-tight text-[var(--text)]">
											{dance.name}
										</span>
										{active && (
											<span className="grid h-4 w-4 shrink-0 place-items-center rounded bg-[var(--accent)] text-[var(--accent-ink)]">
												<Check size={10} />
											</span>
										)}
									</div>

									<div className="enikk-mono flex items-center justify-between text-[9.5px] text-[var(--muted)]">
										<span className="font-bold text-[var(--cyan)]">
											{dance.bpm} BPM
										</span>
										<span>{formatDuration(dance.duration)}</span>
									</div>

									{/* Energy bar */}
									<div className="h-1 w-full overflow-hidden rounded-full bg-[var(--panel-subtle)]">
										<div
											className="h-full rounded-full bg-gradient-to-r from-[var(--cyan)] to-[var(--accent)]"
											style={{ width: `${Math.round(dance.energy * 100)}%` }}
										/>
									</div>

									<div className="flex flex-wrap gap-1">
										{dance.tags.slice(0, 2).map((tag) => (
											<span
												key={tag}
												className="rounded border border-[var(--line)] bg-[var(--panel-subtle)] px-1 py-[1px] text-[9px] uppercase text-[var(--muted)]"
											>
												{tag}
											</span>
										))}
									</div>
								</button>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
}
