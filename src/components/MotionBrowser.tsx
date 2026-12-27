import { useEffect, useMemo, useRef, useState } from "react";
import {
	Dices,
	Filter,
	Link2,
	Play,
	Repeat,
	RotateCcw,
	Search,
	X,
} from "lucide-react";
import { getAutoChainForClip, getClipCategory } from "../services/nkasCatalog";
import { useStudioStore } from "../store/useStudioStore";
import type { ClipSummary, NkasChibiVariant } from "../types/studio";
import { CompactVariantSelect, VariantAvatar } from "./ActorPicker";

type MotionTab = "own" | "moves" | "unique" | "donor";

const CATEGORIES = [
	"All",
	"Idle",
	"Move",
	"Combat",
	"Cover",
	"Aim",
	"Talk",
	"Special",
] as const;

type CategoryFilter = (typeof CATEGORIES)[number];

const FEATURED_CLIPS = [
	"idle",
	"idlespecial",
	"walk",
	"run",
	"cover_idle",
	"cover_shot",
	"cover_reload",
	"aim_start",
	"aim_idle",
	"shot",
	"talk_1",
	"talk_2",
	"stun",
	"death",
	"get_collection_item",
	"tumble_left",
] as const;

const PAGE_SIZE = 40;

interface DonorClipEntry {
	key: string;
	donor: NkasChibiVariant;
	clipName: string;
	category: string;
	meta: ClipSummary;
}

interface UniqueClipGroup {
	clipName: string;
	category: string;
	donorCount: number;
	sampleDonor: NkasChibiVariant;
	sampleMeta: ClipSummary;
}

export function MotionBrowser() {
	const variants = useStudioStore((s) => s.variants);
	const variantMap = useStudioStore((s) => s.variantMap);
	const recents = useStudioStore((s) => s.recents);
	const favorites = useStudioStore((s) => s.favorites);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);

	const setSlotMotion = useStudioStore((s) => s.setSlotMotion);
	const setSlotClip = useStudioStore((s) => s.setSlotClip);
	const restoreSlotMotionToActor = useStudioStore((s) => s.restoreSlotMotionToActor);
	const directorOpen = useStudioStore((s) => s.director.drawerOpen);
	const updateTimeline = useStudioStore((s) => s.updateTimeline);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const actorVariant = activeSlot ? variantMap[activeSlot.actor] : undefined;
	const localActor = useStudioStore((s) => s.localModels[activeSlot?.actor]);
	const runtime = useStudioStore((s) => s.runtime[activeSlot?.id]);

	const [tab, setTab] = useState<MotionTab>("own");
	const [category, setCategory] = useState<CategoryFilter>("All");
	const [query, setQuery] = useState("");
	const [selectedClipType, setSelectedClipType] = useState<string>("");
	const [selectedDonorId, setSelectedDonorId] = useState<string>(
		activeSlot?.motion || activeSlot?.actor || "c010_00",
	);
	const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

	const scrollRef = useRef<HTMLDivElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);

	// Keep selected donor synced if active slot motion changes to a valid NKAS variant
	useEffect(() => {
		if (activeSlot?.motion && variantMap[activeSlot.motion]) {
			setSelectedDonorId(activeSlot.motion);
		}
	}, [activeSlot?.motion, variantMap]);

	// Build catalog-wide motion index once per catalog load
	const { allEntries, uniqueGroups, quickClipTypes } = useMemo(() => {
		const entries: DonorClipEntry[] = [];
		const groupMap = new Map<string, UniqueClipGroup>();

		for (const v of variants) {
			for (const [clipName, meta] of Object.entries(v.clips)) {
				const cat = String(getClipCategory(clipName) || "Special");
				entries.push({
					key: `${v.id}::${clipName}`,
					donor: v,
					clipName,
					category: cat,
					meta,
				});
				const existing = groupMap.get(clipName);
				if (!existing) {
					groupMap.set(clipName, {
						clipName,
						category: cat,
						donorCount: 1,
						sampleDonor: v,
						sampleMeta: meta,
					});
				} else {
					existing.donorCount += 1;
				}
			}
		}

		const groups = Array.from(groupMap.values()).sort((a, b) => {
			if (b.donorCount !== a.donorCount) return b.donorCount - a.donorCount;
			return a.clipName.localeCompare(b.clipName);
		});

		const quick: string[] = [];
		for (const feat of FEATURED_CLIPS) {
			if (groupMap.has(feat)) quick.push(feat);
		}
		for (const g of groups) {
			if (quick.length >= 22) break;
			if (!quick.includes(g.clipName)) quick.push(g.clipName);
		}

		return { allEntries: entries, uniqueGroups: groups, quickClipTypes: quick };
	}, [variants]);

	const filteredMoves = useMemo(() => {
		const q = query.trim().toLowerCase();
		const targetCat = category.toLowerCase();
		return allEntries.filter((e) => {
			if (category !== "All" && e.category.toLowerCase() !== targetCat) return false;
			if (selectedClipType && e.clipName !== selectedClipType) return false;
			if (q) {
				const matches =
					e.clipName.toLowerCase().includes(q) ||
					e.donor.name.toLowerCase().includes(q) ||
					e.donor.id.toLowerCase().includes(q) ||
					e.donor.searchText.includes(q);
				if (!matches) return false;
			}
			return true;
		});
	}, [allEntries, category, selectedClipType, query]);

	const filteredUnique = useMemo(() => {
		const q = query.trim().toLowerCase();
		const targetCat = category.toLowerCase();
		return uniqueGroups.filter((g) => {
			if (category !== "All" && g.category.toLowerCase() !== targetCat) return false;
			if (q) {
				const matches =
					g.clipName.toLowerCase().includes(q) ||
					g.sampleDonor.name.toLowerCase().includes(q) ||
					g.category.toLowerCase().includes(q);
				if (!matches) return false;
			}
			return true;
		});
	}, [uniqueGroups, category, query]);

	const selectedDonor = tab === "own"
		? actorVariant ?? (localActor && { id: activeSlot.actor, name: localActor.name, clips: runtime?.localActorClips ?? {} })
		: variantMap[selectedDonorId] ?? actorVariant ?? variants[0];

	const donorClips = useMemo(() => {
		if (!selectedDonor) return [];
		const q = query.trim().toLowerCase();
		const targetCat = category.toLowerCase();
		const allClipNames = Object.keys(selectedDonor.clips);
		const priority = (name: string) => {
			const index = FEATURED_CLIPS.findIndex((clip) => clip === name);
			return index === -1 ? FEATURED_CLIPS.length : index;
		};
		return allClipNames
			.sort((a, b) => priority(a) - priority(b))
			.map((clipName) => {
				const meta = selectedDonor.clips[clipName];
				const cat = String(getClipCategory(clipName) || "Special");
				const autoChain = getAutoChainForClip(clipName, allClipNames);
				return {
					clipName,
					meta,
					category: cat,
					autoChain: Array.isArray(autoChain) && autoChain.length > 1 ? autoChain : [],
				};
			})
			.filter((item) => {
				if (category !== "All" && item.category.toLowerCase() !== targetCat) return false;
				if (q && !item.clipName.toLowerCase().includes(q)) return false;
				return true;
			});
	}, [selectedDonor, category, query]);

	useEffect(() => {
		setVisibleCount(PAGE_SIZE);
		if (scrollRef.current) scrollRef.current.scrollTop = 0;
	}, [tab, category, query, selectedClipType, selectedDonorId]);

	const activeListLength =
		tab === "moves"
			? filteredMoves.length
			: tab === "unique"
				? filteredUnique.length
				: donorClips.length;

	useEffect(() => {
		const sentinel = sentinelRef.current;
		const root = scrollRef.current;
		if (!sentinel || !root || visibleCount >= activeListLength) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					setVisibleCount((prev) => Math.min(activeListLength, prev + PAGE_SIZE));
				}
			},
			{ root, rootMargin: "220px" },
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, [visibleCount, activeListLength]);



	const applyMotion = (donorId: string, clipName: string, chain?: string[]) => {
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
			const donor = st.variantMap[donorId];
			const clipsToAdd = chain && chain.length > 1 ? chain : [clipName];
			let cursor = startSec;
			for (const cName of clipsToAdd) {
				const meta = donor?.clips[cName] ?? runtime?.localActorClips?.[cName];
				const dur = Number(Math.max(0.3, meta?.duration ?? 1.5).toFixed(2));
				st.addDirectorDanceCue({
					slotId: activeSlot.id,
					startSec: Number(cursor.toFixed(2)),
					durationSec: dur,
					motionId: donorId,
					clip: cName,
					label: donor ? `${donor.baseName || donor.name}: ${cName}` : cName,
					speed: 1,
					offsetSec: 0,
					loop: Boolean(meta?.loop),
					blendSec: 0.15,
				});
				cursor += dur;
			}
			st.seekTimeline(startSec);
			updateTimeline({ playing: true });
			return;
		}
		setSlotMotion(activeSlot.id, donorId, clipName);
		setSlotClip(activeSlot.id, chain?.[0] ?? clipName, chain ?? []);
		if (chain && chain.length > 1) {
			updateTimeline({ chainSequence: true, playing: true });
		} else {
			updateTimeline({ chainSequence: false, playing: true });
		}
	};

	const handleRandomMotion = () => {
		if (tab === "donor" || tab === "own") {
			if (!selectedDonor || !donorClips.length) return;
			const pick = donorClips[Math.floor(Math.random() * donorClips.length)];
			applyMotion(selectedDonor.id, pick.clipName);
			return;
		}
		if (tab === "unique") {
			const group = filteredUnique[Math.floor(Math.random() * filteredUnique.length)];
			if (group) applyMotion(group.sampleDonor.id, group.clipName);
			return;
		}
		const pool = filteredMoves;
		if (pool.length === 0) return;
		const pick = pool[Math.floor(Math.random() * pool.length)];
		applyMotion(pick.donor.id, pick.clipName);
	};

	const quickDonors = useMemo(() => {
		const ids = Array.from(new Set([...recents.slice(0, 4), ...favorites.slice(0, 4)]));
		return ids
			.map((id) => variantMap[id])
			.filter((v): v is NkasChibiVariant => Boolean(v))
			.slice(0, 6);
	}, [recents, favorites, variantMap]);

	if (!activeSlot) return null;

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
			{/* Top Header Controls */}
			<div className="flex flex-none flex-col gap-2 border-b border-[var(--line)] bg-[var(--panel)] p-2.5">
				{/* Mode Tabs */}
				<div className="grid grid-cols-4 gap-1 rounded-[7px] border border-[var(--line)] bg-[var(--panel-subtle)] p-[3px]">
					{(
						[
							{ id: "own", label: "Own" },
							{ id: "donor", label: "Borrow" },
							{ id: "moves", label: "All" },
							{ id: "unique", label: "Types" },
						] as const
					).map(({ id, label }) => {
						const active = tab === id;
						return (
							<button
								key={id}
								type="button"
								aria-pressed={active}
								onClick={() => {
									setTab(id);
									setQuery("");
									setCategory("All");
									setSelectedClipType("");
								}}
								className={`inline-flex items-center justify-center gap-1 rounded-[5px] px-1.5 py-1 text-[10.5px] font-bold uppercase tracking-wide transition ${
									active
										? id === "own"
											? "bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs"
											: "bg-[var(--cyan)] text-black shadow-xs"
										: "text-[var(--muted)] hover:bg-[var(--panel)]/60 hover:text-[var(--text)]"
								}`}
							>
								<span className="truncate">{label}</span>
							</button>
						);
					})}
				</div>

				{/* Search + Random Motion */}
				<div className="flex items-center gap-1.5">
					<div className="relative flex-1 min-w-0">
						<Search
							size={13}
							className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
						/>
						<input
							type="text"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder={
								tab === "own" || tab === "donor"
									? "Search motions..."
									: "Search clip or donor NIKKE..."
							}
							className="enikk-input !min-h-[32px] !py-1 !pl-8 !pr-7 text-[12px]"
						/>
						{query && (
							<button
								type="button"
								onClick={() => setQuery("")}
								aria-label="Clear search"
								className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
							>
								<X size={13} />
							</button>
						)}
					</div>
					<button
						type="button"
						onClick={handleRandomMotion}
						disabled={activeListLength === 0}
						title="Pick a random matching motion"
						className="enikk-btn enikk-btn-cyan !min-h-[32px] !px-2.5 text-[11px]"
					>
						<Dices size={14} />
						<span>Random</span>
					</button>
				</div>

				{/* Category Chips */}
				<div className="flex flex-wrap items-center gap-1 pb-0.5">
					{CATEGORIES.map((cat) => {
						const active = category === cat;
						return (
							<button
								key={cat}
								type="button"
								onClick={() => setCategory(cat)}
								className={`shrink-0 rounded border px-1.5 py-[2px] text-[10px] font-bold uppercase tracking-wide transition ${
									active
										? "border-[var(--cyan)] bg-[var(--cyan)] text-black"
										: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
								}`}
							>
								{cat}
							</button>
						);
					})}
				</div>

				{/* Quick Clip Type Pills in Moves mode */}
				{tab === "moves" && quickClipTypes.length > 0 && (
					<div className="flex items-center gap-1 overflow-x-auto pb-0.5">
						<button
							type="button"
							onClick={() => setSelectedClipType("")}
							className={`enikk-mono shrink-0 rounded border px-1.5 py-[2px] text-[10px] transition ${
								selectedClipType === ""
									? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--accent-ink)]"
									: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
							}`}
						>
							All Clips
						</button>
						{selectedClipType && !quickClipTypes.includes(selectedClipType) && (
							<button
								type="button"
								onClick={() => setSelectedClipType("")}
								className="enikk-mono inline-flex shrink-0 items-center gap-1 rounded border border-[var(--accent)] bg-[var(--accent)] px-1.5 py-[2px] text-[10px] font-bold text-[var(--accent-ink)]"
							>
								<span>{selectedClipType}</span>
								<X size={10} />
							</button>
						)}
						{quickClipTypes.map((clipName) => {
							const active = selectedClipType === clipName;
							return (
								<button
									key={clipName}
									type="button"
									onClick={() =>
										setSelectedClipType(active ? "" : clipName)
									}
									className={`enikk-mono shrink-0 rounded border px-1.5 py-[2px] text-[10px] transition ${
										active
											? "border-[var(--accent)] bg-[var(--accent)] font-bold text-[var(--accent-ink)]"
											: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
									}`}
								>
									{clipName}
								</button>
							);
						})}
					</div>
				)}

				{/* Donor Selector in By Donor mode */}
				{tab === "donor" && (
					<div className="flex flex-col gap-1.5">
						<CompactVariantSelect
							value={selectedDonor?.id ?? null}
							onChange={(id) => { setSelectedDonorId(id); setQuery(""); setCategory("All"); }}
							label="Motion Donor Character"
							placeholder="Choose a character..."
						/>
						{quickDonors.length > 0 && (
							<div className="flex items-center gap-1 overflow-x-auto">
								<span className="shrink-0 text-[9.5px] font-bold uppercase text-[var(--muted)]">
									Quick:
								</span>
								{quickDonors.map((v) => (
									<button
										key={v.id}
										type="button"
										onClick={() => { setSelectedDonorId(v.id); setQuery(""); setCategory("All"); }}
										className={`inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition ${
											selectedDonor?.id === v.id
												? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)] font-bold"
												: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
										}`}
									>
										<span className="truncate max-w-[78px]">
											{v.baseName || v.name}
										</span>
									</button>
								))}
							</div>
						)}
					</div>
				)}
			</div>

			{/* Scrollable Results List */}
			<div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-2.5">
				{tab === "moves" && (
					<>
						<div className="mb-2 flex items-center justify-between text-[10.5px] text-[var(--muted)]">
							<span>
								Borrow onto{" "}
								<strong className="text-[var(--accent)]">
									{actorVariant?.baseName || activeSlot.actor}
								</strong>
							</span>
							<span className="enikk-mono">
								{filteredMoves.length.toLocaleString()} clips
							</span>
						</div>

						{filteredMoves.length === 0 ? (
							<div className="enikk-subcard p-5 text-center text-[11.5px] text-[var(--muted)]">
								No motions match the current search and filters.
							</div>
						) : (
							<div className="flex flex-col gap-1.5">
								{filteredMoves.slice(0, visibleCount).map((entry) => {
									const isCurrent =
										activeSlot.motion === entry.donor.id &&
										activeSlot.clip === entry.clipName;
									return (
										<div
											key={entry.key}
											className={`cmd-item flex items-center gap-2 p-1.5 ${
												isCurrent ? "is-selected" : ""
											}`}
										>
											<VariantAvatar variant={entry.donor} size={36} />

											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-1.5">
													<span className="enikk-mono truncate text-[12px] font-bold text-[var(--text)]">
														{entry.clipName}
													</span>
													<span className="shrink-0 rounded bg-[var(--panel)] px-1 py-[1px] text-[9px] font-bold uppercase text-[var(--muted)] border border-[var(--line)]">
														{entry.category}
													</span>
												</div>
												<div className="flex items-center gap-1.5 truncate text-[10.5px] text-[var(--muted)]">
													<span className="truncate font-semibold text-[var(--text)]/85">
														{entry.donor.name}
													</span>
													<span className="enikk-mono text-[9.5px]">
														{entry.donor.id}
													</span>
												</div>
												<div className="enikk-mono flex items-center gap-2 text-[9.5px] text-[var(--muted)]">
													<span>{entry.meta.duration.toFixed(2)}s</span>
													<span>{entry.meta.frames}f</span>
													{entry.meta.loop && (
														<span className="inline-flex items-center gap-0.5 text-[var(--cyan)]">
															<Repeat size={8} />
															Loop
														</span>
													)}
												</div>
											</div>

											<button
												type="button"
												onClick={() =>
													applyMotion(entry.donor.id, entry.clipName)
												}
												className={`enikk-btn enikk-btn-sm shrink-0 !min-h-[28px] !px-2 !text-[10.5px] ${
													isCurrent ? "enikk-btn-accent" : "enikk-btn-cyan"
												}`}
											>
												<Play size={11} />
												<span>{directorOpen ? "+ Queue" : isCurrent ? "Active" : "Apply"}</span>
											</button>
										</div>
									);
								})}

								{filteredMoves.length > visibleCount && (
									<div ref={sentinelRef} className="mt-2">
										<button
											type="button"
											onClick={() =>
												setVisibleCount((c) =>
													Math.min(filteredMoves.length, c + PAGE_SIZE),
												)
											}
											className="enikk-btn enikk-btn-sm w-full"
										>
											Load More ({filteredMoves.length - visibleCount} left)
										</button>
									</div>
								)}
							</div>
						)}
					</>
				)}

				{tab === "unique" && (
					<>
						<div className="mb-2 flex items-center justify-between text-[10.5px] text-[var(--muted)]">
							<span>Unique Animation Signatures</span>
							<span className="enikk-mono">{filteredUnique.length} types</span>
						</div>

						{filteredUnique.length === 0 ? (
							<div className="enikk-subcard p-5 text-center text-[11.5px] text-[var(--muted)]">
								No unique animation types match this filter.
							</div>
						) : (
							<div className="flex flex-col gap-1.5">
								{filteredUnique.slice(0, visibleCount).map((group) => {
									const isCurrentClip = activeSlot.clip === group.clipName;
									return (
										<div
											key={group.clipName}
											className={`cmd-item flex items-center gap-2 p-2 ${
												isCurrentClip ? "is-selected" : ""
											}`}
										>
											<VariantAvatar variant={group.sampleDonor} size={34} />

											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-1.5">
													<span className="enikk-mono truncate text-[12px] font-bold">
														{group.clipName}
													</span>
													<span className="shrink-0 rounded bg-[var(--panel)] px-1 py-[1px] text-[9px] font-bold uppercase text-[var(--muted)] border border-[var(--line)]">
														{group.category}
													</span>
												</div>
												<div className="enikk-mono flex items-center gap-2 text-[10px] text-[var(--muted)]">
													<span>
														{group.donorCount}{" "}
														{group.donorCount === 1 ? "donor" : "donors"}
													</span>
													<span>· {group.sampleMeta.duration.toFixed(2)}s</span>
													<span className="truncate">
														· e.g. {group.sampleDonor.baseName}
													</span>
												</div>
											</div>

											<div className="flex shrink-0 items-center gap-1">
												<button
													type="button"
													onClick={() => {
														setSelectedClipType(group.clipName);
														setTab("moves");
													}}
													title={`Browse all ${group.donorCount} donors with "${group.clipName}"`}
													className="enikk-btn enikk-btn-sm !min-h-[26px] !px-1.5"
												>
													<Filter size={11} />
												</button>
												<button
													type="button"
													onClick={() =>
														applyMotion(
															group.sampleDonor.id,
															group.clipName,
														)
													}
													className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[26px] !px-2 !text-[10px]"
												>
													<Play size={10} />
													<span>{directorOpen ? "+ Queue" : "Apply"}</span>
												</button>
											</div>
										</div>
									);
								})}

								{filteredUnique.length > visibleCount && (
									<div ref={sentinelRef} className="mt-2">
										<button
											type="button"
											onClick={() =>
												setVisibleCount((c) =>
													Math.min(filteredUnique.length, c + PAGE_SIZE),
												)
											}
											className="enikk-btn enikk-btn-sm w-full"
										>
											Load More ({filteredUnique.length - visibleCount} left)
										</button>
									</div>
								)}
							</div>
						)}
					</>
				)}

				{(tab === "own" || tab === "donor") && (
					<>
						{!selectedDonor ? (
							<div className="enikk-subcard p-5 text-center text-[11.5px] text-[var(--muted)]">
								Waiting for NKAS catalog...
							</div>
						) : donorClips.length === 0 ? (
							<div className="enikk-subcard p-5 text-center text-[11.5px] text-[var(--muted)]">
								No clips on {selectedDonor.name} match this filter.
							</div>
						) : (
							<div className="flex flex-col gap-1.5">
								{tab === "own" && activeSlot.motion !== activeSlot.actor && (
									<div className="flex items-center justify-between gap-2 rounded-[7px] border border-[var(--cyan)]/40 bg-[var(--cyan-soft)]/50 px-2 py-1.5 text-[10.5px]">
										<span className="truncate text-[var(--text)]">
											Using external motion
										</span>
										<button
											type="button"
											onClick={() => restoreSlotMotionToActor(activeSlot.id)}
											className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--cyan)]/50 bg-[var(--panel)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--cyan)] transition hover:bg-[var(--cyan)] hover:text-black"
										>
											<RotateCcw size={10} />
											<span>Use Own</span>
										</button>
									</div>
								)}

								<div className="mb-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--muted)]">
									<span className="truncate">
										{tab === "own" ? "Motions for " : "Borrow from "}
										<strong className={tab === "own" ? "text-[var(--accent)]" : "text-[var(--cyan)]"}>
											{selectedDonor.name}
										</strong>
									</span>
									<div className="flex shrink-0 items-center gap-1.5">
										<span className="enikk-mono">{donorClips.length}</span>
										{tab === "own" && (
											<button
												type="button"
												onClick={() => setTab("donor")}
												className="rounded border border-[var(--line)] bg-[var(--panel-subtle)] px-1.5 py-[1px] text-[9.5px] font-bold uppercase tracking-wide text-[var(--cyan)] transition hover:border-[var(--cyan)]"
											>
												Borrow →
											</button>
										)}
									</div>
								</div>

								{donorClips.map((entry) => {
									const isCurrent =
										activeSlot.motion === selectedDonor.id &&
										activeSlot.clip === entry.clipName;
									return (
										<div
											key={entry.clipName}
											className={`cmd-item flex items-center gap-1.5 px-2 py-1.5 ${
												isCurrent ? "is-selected" : ""
											}`}
										>
											<button
												type="button"
												onClick={() =>
													applyMotion(selectedDonor.id, entry.clipName)
												}
												className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
											>
												<div className="min-w-0">
													<div className="enikk-mono truncate text-[12px] font-bold">
														{entry.clipName}
													</div>
													<div className="enikk-mono flex items-center gap-1.5 text-[10px] text-[var(--muted)]">
														<span>{entry.category}</span>
														<span>· {entry.meta.duration.toFixed(2)}s</span>
														<span>· {entry.meta.frames}f</span>
													</div>
												</div>
												<span
													className={`shrink-0 rounded px-1.5 py-[2px] text-[9.5px] font-bold uppercase ${
														isCurrent
															? "bg-[var(--accent)] text-[var(--accent-ink)]"
															: "bg-[var(--cyan-soft)] text-[var(--cyan)]"
													}`}
												>
													{directorOpen ? "+ Queue" : isCurrent ? "Active" : "Apply"}
												</span>
											</button>

											{entry.autoChain.length > 1 && (
												<button
													type="button"
													onClick={() =>
														applyMotion(
															selectedDonor.id,
															entry.clipName,
															entry.autoChain,
														)
													}
													title={`Apply sequence: ${entry.autoChain.join(" → ")}`}
													className="grid h-6 w-6 shrink-0 place-items-center rounded border border-[var(--line)] bg-[var(--panel)] text-[var(--cyan)] hover:border-[var(--cyan)]"
												>
													<Link2 size={11} />
												</button>
											)}
										</div>
									);
								})}
							</div>
						)}
					</>
				)}
			</div>
		</div>
	);
}
