import { Check, Dices, Loader2, Plus, Search, Star, X } from "lucide-react";
import { useMemo, useState } from "react";
import {
	applyMobileBackdrop,
	type MobileBackdrop,
} from "../../services/mobileQuickActions";
import { pickDefaultIdleClip } from "../../services/nkasCatalog";
import { useStudioStore } from "../../store/useStudioStore";
import type { NkasChibiVariant } from "../../types/studio";

type ChibiFilter = "all" | "recent" | "favorites";

const BACKDROP_OPTIONS: ReadonlyArray<{ id: MobileBackdrop; label: string }> = [
	{ id: "studio", label: "Studio" },
	{ id: "transparent", label: "Transparent" },
	{ id: "chroma", label: "Green screen" },
	{ id: "solid", label: "Solid" },
];

const VISIBLE_LIMIT = 60;

export function MobileCharacterSheet({
	onNotify,
}: {
	onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
	const catalogStatus = useStudioStore((s) => s.catalogStatus);
	const variants = useStudioStore((s) => s.variants);
	const favorites = useStudioStore((s) => s.favorites);
	const recents = useStudioStore((s) => s.recents);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const stageBackground = useStudioStore((s) => s.stage.background);

	const setActiveId = useStudioStore((s) => s.setActiveId);
	const addSlot = useStudioStore((s) => s.addSlot);
	const removeSlot = useStudioStore((s) => s.removeSlot);
	const setSlotActor = useStudioStore((s) => s.setSlotActor);
	const setSlotClip = useStudioStore((s) => s.setSlotClip);
	const toggleFavorite = useStudioStore((s) => s.toggleFavorite);

	const [filter, setFilter] = useState<ChibiFilter>("all");
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(VISIBLE_LIMIT);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const activeActorId = activeSlot?.actor ?? "";
	const favSet = useMemo(() => new Set(favorites), [favorites]);

	const filteredVariants = useMemo(() => {
		let list: NkasChibiVariant[];
		if (filter === "favorites") {
			list = variants.filter((v) => favSet.has(v.id));
		} else if (filter === "recent") {
			const map = new Map(variants.map((v) => [v.id, v]));
			list = recents
				.map((id) => map.get(id))
				.filter((v): v is NkasChibiVariant => v !== undefined);
		} else {
			list = variants;
		}

		const q = query.trim().toLowerCase();
		if (!q) return list;
		return list.filter(
			(v) =>
				v.name.toLowerCase().includes(q) ||
				v.baseName.toLowerCase().includes(q) ||
				(v.costumeName?.toLowerCase().includes(q) ?? false) ||
				v.squad.toLowerCase().includes(q) ||
				v.id.toLowerCase().includes(q),
		);
	}, [variants, filter, favSet, recents, query]);

	const visibleVariants = useMemo(
		() => filteredVariants.slice(0, limit),
		[filteredVariants, limit],
	);

	const selectVariant = (variant: NkasChibiVariant) => {
		if (!activeSlot) return;
		const clipNames = Object.keys(variant.clips);
		const wasSame = activeSlot.actor === activeSlot.motion;
		setSlotActor(activeSlot.id, variant.id, true);
		if (wasSame && clipNames.length > 0 && !clipNames.includes(activeSlot.clip)) {
			const fallback = pickDefaultIdleClip(variant.id, clipNames) || clipNames[0];
			if (fallback) setSlotClip(activeSlot.id, fallback);
		}
		onNotify(`Switched to ${variant.name}`, "ok");
	};

	const handleRandomChibi = () => {
		if (variants.length === 0) return;
		const pick = variants[Math.floor(Math.random() * variants.length)];
		if (pick) selectVariant(pick);
	};

	return (
		<div className="flex flex-col gap-3">
			{/* Squad Slot Bar + Backdrop Strip */}
			<div className="flex flex-wrap items-center justify-between gap-2">
				<div className="flex items-center gap-1" role="group" aria-label="Chibi slots">
					{slots.map((slot) => {
						const isCurrent = slot.id === activeId;
						return (
							<button
								key={slot.id}
								type="button"
								onClick={() => setActiveId(slot.id)}
								aria-pressed={isCurrent}
								className={`enikk-mono inline-flex h-8 min-w-[36px] items-center justify-center rounded-[8px] border px-2 text-[12px] font-bold transition ${
									isCurrent
										? "border-[var(--cyan)] bg-[var(--cyan)] text-[#04111a]"
										: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)]"
								}`}
							>
								#{slot.id}
							</button>
						);
					})}
					{slots.length < 5 && (
						<button
							type="button"
							onClick={() => addSlot()}
							aria-label="Add chibi slot"
							className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)]"
						>
							<Plus size={15} />
						</button>
					)}
					{slots.length > 1 && (
						<button
							type="button"
							onClick={() => removeSlot(activeId)}
							aria-label={`Remove slot #${activeId}`}
							className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--danger)]"
						>
							<X size={14} />
						</button>
					)}
				</div>

				<button
					type="button"
					onClick={handleRandomChibi}
					disabled={variants.length === 0}
					className="enikk-btn enikk-btn-sm !min-h-[32px] !rounded-[8px]"
				>
					<Dices size={14} className="text-[var(--accent)]" />
					<span>Random</span>
				</button>
			</div>

			{/* Quick Backdrop Strip */}
			<div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="Backdrop">
				{BACKDROP_OPTIONS.map((opt) => {
					const active = stageBackground === opt.id;
					return (
						<button
							key={opt.id}
							type="button"
							onClick={() => {
								applyMobileBackdrop(opt.id);
								onNotify(`Backdrop: ${opt.label}`, "ok");
							}}
							aria-pressed={active}
							className={`shrink-0 rounded-[8px] border px-2.5 py-1.5 text-[12px] font-bold transition ${
								active
									? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
									: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)]"
							}`}
						>
							{opt.label}
						</button>
					);
				})}
			</div>

			{/* Search */}
			<div className="relative">
				<Search
					size={15}
					className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
				/>
				<input
					type="search"
					value={query}
					onChange={(e) => {
						setQuery(e.target.value);
						setLimit(VISIBLE_LIMIT);
					}}
					placeholder="Search chibi name, outfit, or squad..."
					className="enikk-input !min-h-[40px] !rounded-[10px] !pl-9 !pr-8 text-[13.5px]"
				/>
				{query && (
					<button
						type="button"
						onClick={() => setQuery("")}
						aria-label="Clear search"
						className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[var(--muted)]"
					>
						<X size={15} />
					</button>
				)}
			</div>

			{/* Filter Tabs */}
			<div className="mobile-seg-tabs" role="tablist" aria-label="Chibi filters">
				<button
					type="button"
					role="tab"
					aria-selected={filter === "all"}
					onClick={() => setFilter("all")}
					className="mobile-seg-tab"
				>
					All ({variants.length})
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={filter === "recent"}
					onClick={() => setFilter("recent")}
					className="mobile-seg-tab"
				>
					Recent
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={filter === "favorites"}
					onClick={() => setFilter("favorites")}
					className="mobile-seg-tab"
				>
					Favorites
				</button>
			</div>

			{/* Grid */}
			{catalogStatus === "loading" || catalogStatus === "idle" ? (
				<div className="flex items-center justify-center gap-2 py-8 text-[13px] text-[var(--muted)]">
					<Loader2 size={16} className="animate-spin text-[var(--cyan)]" />
					<span>Loading chibis...</span>
				</div>
			) : visibleVariants.length === 0 ? (
				<p className="py-6 text-center text-[13px] text-[var(--muted)]">
					{filter === "favorites"
						? "Star a chibi to keep them in your favorites."
						: filter === "recent"
							? "Chibis you pick will appear here."
							: `No chibis match “${query}”.`}
				</p>
			) : (
				<>
					<div className="grid grid-cols-2 gap-2">
						{visibleVariants.map((variant) => {
							const isSelected = activeActorId === variant.id;
							const isFav = favSet.has(variant.id);
							return (
								<div
									key={variant.id}
									className={`relative flex items-center gap-2 rounded-[10px] border p-2 transition ${
										isSelected
											? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_14%,var(--panel-subtle))]"
											: "border-[var(--card-border)] bg-[var(--panel-subtle)]"
									}`}
								>
									<button
										type="button"
										onClick={() => selectVariant(variant)}
										className="flex min-w-0 flex-1 items-center gap-2 border-0 bg-transparent p-0 text-left text-inherit"
									>
										<img
											src={variant.thumbUrl}
											alt={variant.baseName}
											loading="lazy"
											width={40}
											height={40}
											onError={(e) => {
												if (e.currentTarget.src !== variant.thumbFallbackUrl && variant.thumbFallbackUrl) {
													e.currentTarget.src = variant.thumbFallbackUrl;
												}
											}}
											className="h-10 w-10 shrink-0 rounded-[7px] border border-[var(--line)] bg-[var(--panel)] object-cover"
										/>
										<div className="min-w-0 flex-1">
											<div className="truncate text-[13px] font-bold text-[var(--text)]">
												{variant.baseName}
											</div>
											<div className="truncate text-[11px] text-[var(--muted)]">
												{variant.costumeName ?? "Default"}
											</div>
										</div>
									</button>

									<button
										type="button"
										onClick={() => toggleFavorite(variant.id)}
										aria-label={isFav ? `Unfavorite ${variant.name}` : `Favorite ${variant.name}`}
										className="inline-grid h-8 w-8 shrink-0 place-items-center rounded-[7px] border-0 bg-transparent text-[var(--muted)]"
									>
										{isSelected ? (
											<Check size={15} className="text-[var(--accent)]" />
										) : (
											<Star
												size={15}
												className={isFav ? "fill-[var(--accent)] text-[var(--accent)]" : ""}
											/>
										)}
									</button>
								</div>
							);
						})}
					</div>

					{filteredVariants.length > visibleVariants.length && (
						<button
							type="button"
							onClick={() => setLimit((n) => n + VISIBLE_LIMIT)}
							className="enikk-btn !min-h-[40px] w-full !rounded-[10px]"
						>
							Show more ({filteredVariants.length - visibleVariants.length} left)
						</button>
					)}
				</>
			)}
		</div>
	);
}
