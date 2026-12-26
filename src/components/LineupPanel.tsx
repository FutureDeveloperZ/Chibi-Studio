import {
	useMemo,
	useRef,
	useState,
	type ChangeEvent,
	type DragEvent,
} from "react";
import {
	Box,
	Camera,
	Dices,
	Lock,
	Plus,
	Search,
	Trash2,
	Unlock,
	Upload,
	Users,
	X,
} from "lucide-react";
import { pickDefaultIdleClip } from "../services/nkasCatalog";
import { useStudioStore } from "../store/useStudioStore";
import type { FormationPresetId, SquadGroup } from "../types/studio";
import { formatPackBytes, VariantAvatar } from "./ActorPicker";

interface FormationDef {
	id: FormationPresetId;
	label: string;
	count: number;
	dots: Array<[number, number]>; // SVG coordinates in 40x24 viewBox
}

const FORMATIONS: FormationDef[] = [
	{ id: "solo", label: "Solo", count: 1, dots: [[20, 12]] },
	{ id: "duo", label: "Duo", count: 2, dots: [[12, 12], [28, 12]] },
	{ id: "trio", label: "Trio", count: 3, dots: [[20, 8], [10, 17], [30, 17]] },
	{
		id: "vSquad",
		label: "5-Squad V",
		count: 5,
		dots: [[20, 6], [13, 12], [27, 12], [6, 18], [34, 18]],
	},
	{
		id: "coverLine",
		label: "Cover Line",
		count: 5,
		dots: [[5, 12], [12.5, 12], [20, 12], [27.5, 12], [35, 12]],
	},
	{
		id: "circle",
		label: "Circle",
		count: 5,
		dots: [[20, 5], [30, 10], [26, 19], [14, 19], [10, 10]],
	},
];

const FEATURED_SQUADS = [
	"Counters",
	"Matis",
	"Pioneer",
	"Goddess",
	"Inherit",
	"Maid For You",
	"777",
	"Absolute",
	"Cafe Sweety",
	"Extrinsic",
	"Wardress",
];

const SYNC_CLIP_ACTIONS = [
	{ label: "All Idle", patterns: ["idle", "idlespecial"] },
	{ label: "All Cover", patterns: ["cover_idle", "cover_shot", "cover"] },
	{ label: "All Fire", patterns: ["cover_shot", "shot", "aim_idle"] },
	{ label: "All Run", patterns: ["run", "walk"] },
] as const;

export function LineupPanel() {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const runtime = useStudioStore((s) => s.runtime);
	const variantMap = useStudioStore((s) => s.variantMap);
	const squads = useStudioStore((s) => s.squads);
	const localModels = useStudioStore((s) => s.localModels);

	const setActiveId = useStudioStore((s) => s.setActiveId);
	const addSlot = useStudioStore((s) => s.addSlot);
	const removeSlot = useStudioStore((s) => s.removeSlot);
	const setSlotActor = useStudioStore((s) => s.setSlotActor);
	const setSlotClip = useStudioStore((s) => s.setSlotClip);
	const setSlotLocked = useStudioStore((s) => s.setSlotLocked);
	const applyFormation = useStudioStore((s) => s.applyFormation);
	const loadCanonicalSquad = useStudioStore((s) => s.loadCanonicalSquad);
	const randomizeCast = useStudioStore((s) => s.randomizeCast);
	const registerLocalModel = useStudioStore((s) => s.registerLocalModel);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);

	const [squadQuery, setSquadQuery] = useState("");
	const [squadLimit, setSquadLimit] = useState(20);
	const [isDragOver, setIsDragOver] = useState(false);
	const [importAsNewSlot, setImportAsNewSlot] = useState(false);

	const fileInputRef = useRef<HTMLInputElement>(null);

	const orderedSquads = useMemo(() => {
		const featIndex = new Map<string, number>();
		FEATURED_SQUADS.forEach((name, idx) => featIndex.set(name.toLowerCase(), idx));
		return [...squads].sort((a, b) => {
			const ia = featIndex.get(a.name.toLowerCase());
			const ib = featIndex.get(b.name.toLowerCase());
			if (ia !== undefined && ib !== undefined) return ia - ib;
			if (ia !== undefined) return -1;
			if (ib !== undefined) return 1;
			return a.name.localeCompare(b.name);
		});
	}, [squads]);

	const filteredSquads = useMemo(() => {
		const q = squadQuery.trim().toLowerCase();
		if (!q) return orderedSquads;
		return orderedSquads.filter((sq) => {
			if (sq.name.toLowerCase().includes(q)) return true;
			if (sq.manufacturer.toLowerCase().includes(q)) return true;
			return sq.memberIds.some((id) => {
				const v = variantMap[id];
				return v ? v.name.toLowerCase().includes(q) : id.toLowerCase().includes(q);
			});
		});
	}, [orderedSquads, squadQuery, variantMap]);

	const handleSyncAllClip = (patterns: readonly string[]) => {
		for (const slot of slots) {
			if (slot.locked) continue;
			const clips =
				runtime[slot.id]?.motionClips.length
					? runtime[slot.id].motionClips
					: Object.keys(variantMap[slot.motion]?.clips ?? {});
			if (clips.length === 0) continue;

			let match: string | undefined;
			for (const p of patterns) {
				match = clips.find((c) => c.toLowerCase() === p);
				if (match) break;
			}
			if (!match) {
				for (const p of patterns) {
					match = clips.find((c) => c.toLowerCase().includes(p));
					if (match) break;
				}
			}
			if (!match) {
				match = pickDefaultIdleClip(slot.motion, clips) || clips[0];
			}
			setSlotClip(slot.id, match, []);
		}
	};

	const importGlbFile = (file: File) => {
		if (!/\.(glb|gltf)$/i.test(file.name)) return;
		const entry = registerLocalModel(file);
		if (importAsNewSlot && slots.length < 5) {
			addSlot(entry.id);
		} else {
			setSlotActor(activeId, entry.id, true);
		}
	};

	const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (file) importGlbFile(file);
	};

	const handleDrop = (e: DragEvent<HTMLDivElement>) => {
		e.preventDefault();
		setIsDragOver(false);
		const file = e.dataTransfer.files?.[0];
		if (file) importGlbFile(file);
	};

	const localModelList = Object.values(localModels);

	return (
		<div className="min-h-0 flex-1 overflow-y-auto p-2.5 flex flex-col gap-3">
			{/* Section 1: Formation Presets */}
			<section className="flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">Formations</span>
					<button
						type="button"
						onClick={() => randomizeCast()}
						className="enikk-btn enikk-btn-sm enikk-btn-accent !min-h-[26px]"
					>
						<Dices size={12} />
						<span>Randomize Squad</span>
					</button>
				</div>

				<div className="grid grid-cols-3 gap-1.5">
					{FORMATIONS.map((f) => {
						const activeCount = slots.length === f.count;
						return (
							<button
								key={f.id}
								type="button"
								onClick={() => applyFormation(f.id)}
								className={`cmd-item flex flex-col items-center gap-1 p-2 text-center ${
									activeCount ? "border-[var(--accent)]/60" : ""
								}`}
							>
								<svg
									viewBox="0 0 40 24"
									className="h-5 w-9 text-[var(--accent)]"
									aria-hidden="true"
								>
									{f.dots.map(([cx, cy], idx) => (
										<circle
											key={idx}
											cx={cx}
											cy={cy}
											r={idx === 0 ? 3 : 2.3}
											fill={idx === 0 ? "currentColor" : "var(--cyan)"}
										/>
									))}
								</svg>
								<span className="text-[10.5px] font-bold leading-none">
									{f.label}
								</span>
							</button>
						);
					})}
				</div>
			</section>

			{/* Section 2: Active Stage Slots (1-5) */}
			<section className="flex flex-col gap-2">
				<div className="flex items-center justify-between gap-1.5">
					<span className="diamond-heading">Stage Slots ({slots.length}/5)</span>
					<div className="flex items-center gap-1">
						{slots.length > 1 && (
							<button
								type="button"
								onClick={() => triggerCameraPreset("squad")}
								title="Frame Full Squad"
								className="enikk-btn enikk-btn-sm !min-h-[26px] !px-2"
							>
								<Camera size={12} />
							</button>
						)}
						<button
							type="button"
							disabled={slots.length >= 5}
							onClick={() => addSlot()}
							className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[26px]"
						>
							<Plus size={12} />
							<span>Add Slot</span>
						</button>
					</div>
				</div>

				{/* Quick Sync Clips Bar when multiple slots exist */}
				{slots.length > 1 && (
					<div className="grid grid-cols-4 gap-1">
						{SYNC_CLIP_ACTIONS.map((action) => (
							<button
								key={action.label}
								type="button"
								onClick={() => handleSyncAllClip(action.patterns)}
								className="enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px]"
							>
								{action.label}
							</button>
						))}
					</div>
				)}

				<div className="flex flex-col gap-1.5">
					{slots.map((slot) => {
						const isSelected = slot.id === activeId;
						const actorVariant = variantMap[slot.actor];
						const localActor = slot.actor.startsWith("local:")
							? localModels[slot.actor]
							: undefined;
						const actorName = actorVariant?.name ?? localActor?.name ?? slot.actor;
						const isRetargeted = slot.actor !== slot.motion;

						const runtimeClips = runtime[slot.id]?.motionClips ?? [];
						const manifestClips = Object.keys(variantMap[slot.motion]?.clips ?? {});
						const clipChoices = Array.from(
							new Set([
								slot.clip,
								...(runtimeClips.length > 0 ? runtimeClips : manifestClips),
							]),
						).filter(Boolean);

						return (
							<div
								key={slot.id}
								className={`cmd-item flex flex-col gap-1.5 p-2 ${
									isSelected ? "is-selected" : ""
								}`}
							>
								<div className="flex items-center gap-2">
									<button
										type="button"
										onClick={() => setActiveId(slot.id)}
										className="flex min-w-0 flex-1 items-center gap-2 text-left"
									>
										<span
											className={`enikk-mono grid h-5 w-5 shrink-0 place-items-center rounded text-[10px] font-bold ${
												isSelected
													? "bg-[var(--accent)] text-[var(--accent-ink)]"
													: "bg-[var(--panel)] text-[var(--muted)] border border-[var(--line)]"
											}`}
										>
											#{slot.id}
										</span>
										<VariantAvatar
											variant={actorVariant}
											localName={localActor?.name}
											size={28}
										/>
										<div className="min-w-0 flex-1">
											<div className="flex items-center gap-1">
												<span className="truncate text-[12px] font-bold leading-tight">
													{actorName}
												</span>
												{isRetargeted && (
													<span className="shrink-0 rounded bg-[var(--cyan-soft)] px-1 text-[9px] font-bold text-[var(--cyan)]">
														B
													</span>
												)}
											</div>
											<div className="enikk-mono truncate text-[9.5px] text-[var(--muted)]">
												{actorVariant ? actorVariant.id : "LOCAL GLB"}
											</div>
										</div>
									</button>

									<div className="flex shrink-0 items-center gap-1">
										<button
											type="button"
											disabled={slot.locked}
											onClick={() => randomizeCast(slot.id)}
											title="Randomize this slot"
											className="enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5"
										>
											<Dices size={11} />
										</button>
										<button
											type="button"
											onClick={() => setSlotLocked(slot.id, !slot.locked)}
											title={slot.locked ? "Unlock slot" : "Lock slot"}
											className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5 ${
												slot.locked ? "enikk-btn-accent" : ""
											}`}
										>
											{slot.locked ? <Lock size={11} /> : <Unlock size={11} />}
										</button>
										<button
											type="button"
											disabled={slots.length <= 1}
											onClick={() => removeSlot(slot.id)}
											title="Remove slot"
											className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[24px] !px-1.5"
										>
											<Trash2 size={11} />
										</button>
									</div>
								</div>

								{/* Independent per-slot clip selector */}
								<div className="flex items-center gap-1.5">
									<span className="shrink-0 text-[9.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
										Clip
									</span>
									<select
										value={slot.clip}
										onChange={(e) => setSlotClip(slot.id, e.target.value, [])}
										className="enikk-select enikk-mono !min-h-[26px] !py-0.5 text-[11px]"
									>
										{clipChoices.map((c) => (
											<option key={c} value={c}>
												{c}
											</option>
										))}
									</select>
								</div>
							</div>
						);
					})}
				</div>
			</section>

			{/* Section 3: Quick-Load Canonical NIKKE Squads */}
			<details className="enikk-details" open>
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Users size={13} className="text-[var(--accent)]" />
						<span>Canonical Squads ({squads.length})</span>
					</span>
					<span className="enikk-mono text-[10px] text-[var(--muted)]">
						{filteredSquads.length}
					</span>
				</summary>
				<div className="enikk-details-body">
					<div className="relative">
						<Search
							size={12}
							className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--muted)]"
						/>
						<input
							type="text"
							value={squadQuery}
							onChange={(e) => {
								setSquadQuery(e.target.value);
								setSquadLimit(20);
							}}
							placeholder="Search Counters, Matis, Pioneer..."
							className="enikk-input !min-h-[28px] !py-1 !pl-7 !pr-6 text-[12px]"
						/>
						{squadQuery && (
							<button
								type="button"
								onClick={() => setSquadQuery("")}
								aria-label="Clear squad search"
								className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
							>
								<X size={12} />
							</button>
						)}
					</div>

					{filteredSquads.length === 0 ? (
						<div className="py-3 text-center text-[11px] text-[var(--muted)]">
							No matching squads found.
						</div>
					) : (
						<div className="flex flex-col gap-1.5">
							{filteredSquads.slice(0, squadLimit).map((squad: SquadGroup) => (
								<div
									key={squad.name}
									className="cmd-item flex flex-col gap-1.5 p-2"
								>
									<div className="flex items-center justify-between gap-2">
										<div className="min-w-0">
											<div className="truncate text-[12px] font-bold leading-tight">
												{squad.name}
											</div>
											<div className="text-[10px] text-[var(--muted)]">
												{squad.manufacturer || "Ark"} ·{" "}
												{squad.memberIds.length}{" "}
												{squad.memberIds.length === 1
													? "member"
													: "members"}
											</div>
										</div>
										<button
											type="button"
											onClick={() => loadCanonicalSquad(squad)}
											className="enikk-btn enikk-btn-sm enikk-btn-accent shrink-0 !min-h-[25px] !px-2 !text-[10.5px]"
										>
											Load Squad
										</button>
									</div>

									<div className="flex items-center gap-1 overflow-x-auto">
										{squad.memberIds.slice(0, 5).map((memberId) => {
											const v = variantMap[memberId];
											return (
												<div
													key={memberId}
													title={v?.name ?? memberId}
													className="shrink-0"
												>
													<VariantAvatar variant={v} size={26} />
												</div>
											);
										})}
										{squad.memberIds.length > 5 && (
											<span className="enikk-mono text-[10px] text-[var(--muted)] pl-1">
												+{squad.memberIds.length - 5}
											</span>
										)}
									</div>
								</div>
							))}

							{filteredSquads.length > squadLimit && (
								<button
									type="button"
									onClick={() => setSquadLimit((n) => n + 25)}
									className="enikk-btn enikk-btn-sm w-full"
								>
									Show More Squads ({filteredSquads.length - squadLimit} left)
								</button>
							)}
						</div>
					)}
				</div>
			</details>

			{/* Section 4: Local .glb Model Dropzone */}
			<section className="flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">Custom .GLB Import</span>
					{slots.length < 5 && (
						<label className="inline-flex cursor-pointer items-center gap-1 text-[10.5px] text-[var(--muted)]">
							<input
								type="checkbox"
								checked={importAsNewSlot}
								onChange={(e) => setImportAsNewSlot(e.target.checked)}
								className="accent-[var(--accent)]"
							/>
							<span>New slot</span>
						</label>
					)}
				</div>

				<div
					onDragOver={(e) => {
						e.preventDefault();
						setIsDragOver(true);
					}}
					onDragLeave={() => setIsDragOver(false)}
					onDrop={handleDrop}
					onClick={() => fileInputRef.current?.click()}
					role="button"
					tabIndex={0}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							fileInputRef.current?.click();
						}
					}}
					className={`flex cursor-pointer flex-col items-center gap-1.5 rounded border-2 border-dashed p-3.5 text-center transition ${
						isDragOver
							? "border-[var(--accent)] bg-[var(--cyan-soft)]"
							: "border-[var(--card-border)] bg-[var(--panel-subtle)] hover:border-[var(--accent)]"
					}`}
				>
					<Upload size={18} className="text-[var(--accent)]" />
					<div className="text-[11.5px] font-bold">
						Drop .GLB / .GLTF or click to import
					</div>
					<div className="text-[10px] text-[var(--muted)]">
						Loads into{" "}
						{importAsNewSlot && slots.length < 5
							? "a new stage slot"
							: `active Slot #${activeId}`}
					</div>
					<input
						ref={fileInputRef}
						type="file"
						accept=".glb,.gltf"
						onChange={handleFileChange}
						className="hidden"
					/>
				</div>

				{localModelList.length > 0 && (
					<div className="flex flex-col gap-1">
						<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Imported Local Models
						</span>
						{localModelList.map((m) => (
							<button
								key={m.id}
								type="button"
								onClick={() => setSlotActor(activeId, m.id, true)}
								className="cmd-item flex items-center justify-between gap-2 px-2 py-1.5 text-left"
							>
								<span className="flex min-w-0 items-center gap-1.5">
									<Box size={13} className="shrink-0 text-[var(--cyan)]" />
									<span className="truncate text-[11.5px] font-bold">
										{m.name}
									</span>
								</span>
								<span className="enikk-mono shrink-0 text-[10px] text-[var(--muted)]">
									{formatPackBytes(m.size)}
								</span>
							</button>
						))}
					</div>
				)}
			</section>
		</div>
	);
}
