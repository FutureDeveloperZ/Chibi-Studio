import { useMemo, useState } from "react";
import {
	ChevronDown,
	ChevronUp,
	Clapperboard,
	Link2,
	Play,
	Repeat,
	Search,
	Sparkles,
	X,
} from "lucide-react";
import { getAutoChainForClip, getClipCategory } from "../services/nkasCatalog";
import { useStudioStore } from "../store/useStudioStore";
import type { ClipSummary } from "../types/studio";

const CLIP_CATEGORIES = [
	"All",
	"Idle",
	"Move",
	"Combat",
	"Cover",
	"Aim",
	"Talk",
	"Special",
] as const;

type ClipCategoryFilter = (typeof CLIP_CATEGORIES)[number];

interface SequencePresetDef {
	id: string;
	label: string;
	seeds: string[];
}

const SEQUENCE_PRESETS: SequencePresetDef[] = [
	{ id: "aim", label: "Aim Cycle", seeds: ["aim_start", "aim_idle", "shot", "aim_end"] },
	{ id: "cover", label: "Cover Fire", seeds: ["cover_start", "cover_idle", "cover_shot", "cover_reload"] },
	{ id: "talk", label: "Talk Combo", seeds: ["talk_1", "talk_2", "talk", "talk_start"] },
	{ id: "special", label: "Idle Flair", seeds: ["idlespecial", "idle_special", "idle"] },
];

export interface ClipPickerProps {
	defaultOpen?: boolean;
}

export function ClipPicker({ defaultOpen = false }: ClipPickerProps) {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const runtime = useStudioStore((s) => s.runtime);
	const variantMap = useStudioStore((s) => s.variantMap);

	const setSlotClip = useStudioStore((s) => s.setSlotClip);
	const updateTimeline = useStudioStore((s) => s.updateTimeline);

	const [open, setOpen] = useState(defaultOpen);
	const [category, setCategory] = useState<ClipCategoryFilter>("All");
	const [query, setQuery] = useState("");

	const slot = slots.find((s) => s.id === activeId) ?? slots[0];
	const slotRuntime = slot ? runtime[slot.id] : undefined;
	const motionVariant = slot ? variantMap[slot.motion] : undefined;

	const availableClips = useMemo(() => {
		const runtimeList = slotRuntime?.motionClips ?? [];
		const manifestList = motionVariant ? Object.keys(motionVariant.clips) : [];
		const raw = runtimeList.length > 0 ? runtimeList : manifestList;
		return Array.from(new Set(raw));
	}, [slotRuntime?.motionClips, motionVariant]);

	const clipEntries = useMemo(() => {
		return availableClips.map((name) => {
			const meta: ClipSummary | undefined =
				slotRuntime?.clipMeta[name] ?? motionVariant?.clips[name];
			const cat = String(getClipCategory(name) || "Special");
			const autoChain = getAutoChainForClip(name, availableClips);
			return {
				name,
				meta,
				category: cat,
				autoChain: Array.isArray(autoChain) && autoChain.length > 1 ? autoChain : [],
			};
		});
	}, [availableClips, slotRuntime?.clipMeta, motionVariant]);

	const categoryCounts = useMemo(() => {
		const counts: Record<string, number> = { all: clipEntries.length };
		for (const item of clipEntries) {
			const key = item.category.toLowerCase();
			counts[key] = (counts[key] ?? 0) + 1;
		}
		return counts;
	}, [clipEntries]);

	const filteredClips = useMemo(() => {
		const q = query.trim().toLowerCase();
		const targetCat = category.toLowerCase();
		return clipEntries.filter((item) => {
			if (category !== "All" && item.category.toLowerCase() !== targetCat) return false;
			if (q && !item.name.toLowerCase().includes(q)) return false;
			return true;
		});
	}, [clipEntries, category, query]);

	const sequencePresets = useMemo(() => {
		if (availableClips.length === 0) return [];
		const lowerMap = new Map<string, string>();
		for (const c of availableClips) lowerMap.set(c.toLowerCase(), c);

		const results: Array<{ id: string; label: string; chain: string[] }> = [];
		for (const def of SEQUENCE_PRESETS) {
			let seedClip: string | undefined;
			for (const seed of def.seeds) {
				const exact = lowerMap.get(seed.toLowerCase());
				if (exact) {
					seedClip = exact;
					break;
				}
			}
			if (!seedClip) {
				seedClip = availableClips.find((c) =>
					def.seeds.some((s) => c.toLowerCase().includes(s)),
				);
			}
			if (!seedClip) continue;

			const chain = getAutoChainForClip(seedClip, availableClips);
			const finalChain = Array.isArray(chain) && chain.length > 0 ? chain : [seedClip];
			results.push({ id: def.id, label: def.label, chain: finalChain });
		}
		return results;
	}, [availableClips]);

	if (!slot) return null;

	const isRetargeted = slot.actor !== slot.motion;

	const playSingleClip = (clipName: string) => {
		const st = useStudioStore.getState();
		if (st.director.drawerOpen) {
			const slotCues = st.director.danceCues.filter((c) => c.slotId === slot.id);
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
			const meta = slotRuntime?.clipMeta[clipName] ?? motionVariant?.clips[clipName];
			const dur = Number(Math.max(0.3, meta?.duration ?? 1.5).toFixed(2));
			st.addDirectorDanceCue({
				slotId: slot.id,
				startSec,
				durationSec: dur,
				motionId: slot.motion,
				clip: clipName,
				label: clipName,
				speed: 1,
				offsetSec: 0,
				loop: Boolean(meta?.loop),
				blendSec: 0.15,
			});
			st.seekTimeline(startSec);
			updateTimeline({ playing: true });
			return;
		}
		setSlotClip(slot.id, clipName, []);
		updateTimeline({ chainSequence: false, playing: true });
	};

	const playClipChain = (chain: string[]) => {
		if (chain.length === 0) return;
		setSlotClip(slot.id, chain[0], chain);
		updateTimeline({ chainSequence: chain.length > 1, playing: true });
	};

	return (
		<section className="flex flex-none flex-col border-t border-[var(--card-border)] bg-[var(--panel)]">
			{/* Sleek Collapsible Motion Clips Dock Bar */}
			<button
				type="button"
				onClick={() => setOpen((prev) => !prev)}
				aria-expanded={open}
				className="flex w-full items-center justify-between gap-2 bg-[var(--surface)] px-2.5 py-2 text-left transition hover:bg-[var(--panel-subtle)]"
			>
				<div className="flex min-w-0 items-center gap-2">
					<Clapperboard size={14} className="shrink-0 text-[var(--cyan)]" />
					<span className="shrink-0 text-[12px] font-bold text-[var(--text)]">
						Motion clips
					</span>
					<span className="enikk-mono shrink-0 rounded-full border border-[var(--line)] bg-[var(--panel-subtle)] px-1.5 py-[1px] text-[10px] font-bold text-[var(--muted)]">
						{availableClips.length}
					</span>
					<span className="enikk-mono truncate text-[10.5px] font-semibold text-[var(--accent)]">
						{slot.clip || "idle"}
					</span>
					{isRetargeted && motionVariant && (
						<span className="truncate text-[10px] font-bold text-[var(--cyan)]">
							({motionVariant.baseName || motionVariant.name})
						</span>
					)}
				</div>
				<div className="flex shrink-0 items-center gap-1">
					{open ? (
						<ChevronDown size={14} className="text-[var(--muted)]" />
					) : (
						<ChevronUp size={14} className="text-[var(--muted)]" />
					)}
				</div>
			</button>

			{open && (
				<div className="flex max-h-[268px] flex-col gap-2 border-t border-[var(--line)] p-2">
					{/* Combat Sequence Presets */}
					{sequencePresets.length > 0 && (
						<div className="flex flex-col gap-1">
							<div className="flex items-center justify-between text-[9.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
								<span className="inline-flex items-center gap-1">
									<Sparkles size={10} className="text-[var(--accent)]" />
									<span>Combat Sequences</span>
								</span>
								{slot.clipChain.length > 1 && (
									<button
										type="button"
										onClick={() => playSingleClip(slot.clip)}
										className="text-[9.5px] text-[var(--cyan)] hover:underline"
									>
										Exit Chain
									</button>
								)}
							</div>
							<div className="flex flex-wrap gap-1">
								{sequencePresets.map((preset) => {
									const isActiveChain =
										slot.clipChain.length > 0 &&
										slot.clipChain.join("|") === preset.chain.join("|");
									return (
										<button
											key={preset.id}
											type="button"
											onClick={() => playClipChain(preset.chain)}
											title={preset.chain.join(" → ")}
											className={`enikk-btn enikk-btn-sm !min-h-[22px] !px-2 !text-[10px] ${
												isActiveChain ? "enikk-btn-cyan" : ""
											}`}
										>
											<Link2 size={10} />
											<span>{preset.label}</span>
											{preset.chain.length > 1 && (
												<span className="enikk-mono opacity-75">
													×{preset.chain.length}
												</span>
											)}
										</button>
									);
								})}
							</div>
						</div>
					)}

					{/* Category Filter Chips */}
					<div className="flex flex-wrap items-center gap-1">
						{CLIP_CATEGORIES.map((cat) => {
							const count = categoryCounts[cat.toLowerCase()] ?? 0;
							const active = category === cat;
							return (
								<button
									key={cat}
									type="button"
									disabled={cat !== "All" && count === 0}
									onClick={() => setCategory(cat)}
									className={`shrink-0 rounded border px-1.5 py-[2px] text-[10px] font-bold uppercase tracking-wide transition disabled:opacity-35 ${
										active
											? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
											: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
									}`}
								>
									{cat}
								</button>
							);
						})}
					</div>

					{/* Clip Search */}
					<div className="relative">
						<Search
							size={12}
							className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--muted)]"
						/>
						<input
							type="text"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Filter clips..."
							className="enikk-input !min-h-[28px] !py-1 !pl-7 !pr-6 text-[12px]"
						/>
						{query && (
							<button
								type="button"
								onClick={() => setQuery("")}
								aria-label="Clear clip search"
								className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
							>
								<X size={12} />
							</button>
						)}
					</div>

					{/* Clip List Rows */}
					<div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
						{filteredClips.length === 0 ? (
							<div className="py-4 text-center text-[11px] text-[var(--muted)]">
								{availableClips.length === 0
									? "No clips loaded for this rig yet."
									: "No clips match this filter."}
							</div>
						) : (
							<div className="flex flex-col gap-1">
								{filteredClips.map((entry) => {
									const isSelected = slot.clip === entry.name;
									const durationStr = entry.meta
										? `${entry.meta.duration.toFixed(2)}s`
										: "—";
									const framesStr = entry.meta ? `${entry.meta.frames}f` : "";
									const isLoop = entry.meta?.loop ?? false;

									return (
										<div
											key={entry.name}
											className={`cmd-item flex items-center gap-1.5 px-2 py-1.5 ${
												isSelected ? "is-selected" : ""
											}`}
										>
											<button
												type="button"
												onClick={() => playSingleClip(entry.name)}
												className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
											>
												<span className="flex min-w-0 items-center gap-1.5">
													<Play
														size={10}
														className={`shrink-0 ${
															isSelected
																? "text-[var(--accent)]"
																: "text-[var(--muted)]"
														}`}
														fill={isSelected ? "currentColor" : "none"}
													/>
													<span className="enikk-mono truncate text-[11.5px] font-bold">
														{entry.name}
													</span>
												</span>

												<span className="flex shrink-0 items-center gap-1.5 text-[10px]">
													<span className="enikk-mono text-[var(--muted)]">
														{durationStr}
													</span>
													{framesStr && (
														<span className="enikk-mono text-[var(--muted)] opacity-80">
															{framesStr}
														</span>
													)}
													<span
														className={`inline-flex items-center gap-0.5 rounded px-1 py-[1px] text-[9px] font-bold uppercase ${
															isLoop
																? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
																: "bg-[var(--panel)] text-[var(--muted)] border border-[var(--line)]"
														}`}
													>
														{isLoop && <Repeat size={8} />}
														{isLoop ? "Loop" : "Once"}
													</span>
												</span>
											</button>

											{entry.autoChain.length > 1 && (
												<button
													type="button"
													onClick={() => playClipChain(entry.autoChain)}
													title={`Play auto-chain: ${entry.autoChain.join(" → ")}`}
													className="grid h-5 w-5 shrink-0 place-items-center rounded border border-[var(--line)] bg-[var(--panel)] text-[var(--cyan)] hover:border-[var(--cyan)]"
												>
													<Link2 size={10} />
												</button>
											)}
										</div>
									);
								})}
							</div>
						)}
					</div>
				</div>
			)}
		</section>
	);
}
