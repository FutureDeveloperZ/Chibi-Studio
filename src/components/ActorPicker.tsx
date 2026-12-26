import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type ChangeEvent,
	type MouseEvent,
} from "react";
import {
	Box,
	Check,
	ChevronDown,
	Dices,
	Film,
	RotateCcw,
	Search,
	SlidersHorizontal,
	Star,
	Upload,
	X,
} from "lucide-react";
import {
	getBurstIconUrl,
	getElementIconUrl,
	getManufacturerIconUrl,
	getWeaponIconUrl,
	pickDefaultIdleClip,
} from "../services/nkasCatalog";
import { useStudioStore } from "../store/useStudioStore";
import type { NkasChibiVariant } from "../types/studio";

type ActorTab = "all" | "recent" | "favorites";

const BATCH_SIZE = 48;

const MANUFACTURERS = [
	"Elysion",
	"Missilis",
	"Tetra",
	"Pilgrim",
	"Abnormal",
	"Other",
] as const;

const KNOWN_MANUFACTURERS = new Set([
	"elysion",
	"missilis",
	"tetra",
	"pilgrim",
	"abnormal",
]);

const WEAPONS = ["AR", "SMG", "SG", "SR", "RL", "MG"] as const;

const ELEMENTS = [
	{ key: "Fire", color: "#ef4444", className: "el-fire" },
	{ key: "Water", color: "#38bdf8", className: "el-water" },
	{ key: "Wind", color: "#22c55e", className: "el-wind" },
	{ key: "Electric", color: "#a855f7", className: "el-electric" },
	{ key: "Iron", color: "#f59e0b", className: "el-iron" },
] as const;

const ELEMENT_COLOR_MAP: Record<string, string> = {
	fire: "#ef4444",
	water: "#38bdf8",
	wind: "#22c55e",
	electric: "#a855f7",
	electronic: "#a855f7",
	iron: "#f59e0b",
};

const BURSTS = ["I", "II", "III", "A"] as const;

function normalizeManufacturer(raw: string): string {
	const lower = raw.trim().toLowerCase();
	if (KNOWN_MANUFACTURERS.has(lower)) {
		return lower[0].toUpperCase() + lower.slice(1);
	}
	return "Other";
}

function normalizeElement(raw: string): string {
	const lower = raw.trim().toLowerCase();
	if (lower === "electronic" || lower === "electric") return "Electric";
	if (lower === "fire") return "Fire";
	if (lower === "water") return "Water";
	if (lower === "wind") return "Wind";
	if (lower === "iron") return "Iron";
	return raw.trim();
}

function normalizeBurst(raw: string): string {
	const upper = raw.trim().toUpperCase();
	if (upper === "1" || upper === "I" || upper === "STEP1") return "I";
	if (upper === "2" || upper === "II" || upper === "STEP2") return "II";
	if (upper === "3" || upper === "III" || upper === "STEP3") return "III";
	if (upper === "A" || upper === "ALL" || upper === "0" || upper === "LAMBDA") return "A";
	return upper;
}

export function formatPackBytes(bytes: number): string {
	if (!Number.isFinite(bytes) || bytes <= 0) return "—";
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getInitials(name: string): string {
	const parts = name
		.replace(/[^a-zA-Z0-9\s]/g, " ")
		.trim()
		.split(/\s+/)
		.filter(Boolean);
	if (parts.length === 0) return "NK";
	if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
	return (parts[0][0] + parts[1][0]).toUpperCase();
}

function FacetIcon({ url, alt }: { url?: string | null; alt: string }) {
	const [hidden, setHidden] = useState(false);
	if (!url || hidden) return null;
	return (
		<img
			src={url}
			alt={alt}
			className="h-3.5 w-3.5 shrink-0 object-contain"
			loading="lazy"
			decoding="async"
			onError={() => setHidden(true)}
		/>
	);
}

export interface VariantAvatarProps {
	variant?: NkasChibiVariant;
	localName?: string;
	size?: number;
	className?: string;
}

export function VariantAvatar({
	variant,
	localName,
	size = 32,
	className = "",
}: VariantAvatarProps) {
	const [stage, setStage] = useState<0 | 1 | 2>(0);

	useEffect(() => {
		setStage(0);
	}, [variant?.id]);

	const style = { width: size, height: size };

	if (!variant) {
		return (
			<div
				style={style}
				className={`shrink-0 grid place-items-center rounded border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--cyan)] ${className}`}
			>
				{localName ? (
					<Box size={Math.max(12, Math.round(size * 0.48))} />
				) : (
					<span className="enikk-mono text-[10px] font-bold text-[var(--muted)]">?</span>
				)}
			</div>
		);
	}

	const accent = variant.colorPrimary || "var(--accent)";
	const primaryUrl = stage === 0 ? variant.thumbUrl : stage === 1 ? variant.thumbFallbackUrl : "";

	return (
		<div
			style={{
				...style,
				borderColor: accent,
			}}
			className={`relative shrink-0 overflow-hidden rounded border bg-[var(--panel-subtle)] ${className}`}
		>
			{primaryUrl ? (
				<img
					src={primaryUrl}
					alt={variant.name}
					className="h-full w-full object-cover"
					loading="lazy"
					decoding="async"
					onError={() => {
						if (stage === 0 && variant.thumbFallbackUrl && variant.thumbFallbackUrl !== variant.thumbUrl) {
							setStage(1);
						} else {
							setStage(2);
						}
					}}
				/>
			) : (
				<div
					className="h-full w-full grid place-items-center text-[10px] font-bold tracking-wider"
					style={{
						background: `linear-gradient(135deg, ${accent}33, var(--panel-subtle))`,
						color: "var(--text)",
					}}
				>
					{getInitials(variant.baseName || variant.name)}
				</div>
			)}
		</div>
	);
}

export interface CompactVariantSelectProps {
	value: string | null;
	onChange: (variantId: string) => void;
	placeholder?: string;
	label?: string;
	disabled?: boolean;
	filter?: (variant: NkasChibiVariant) => boolean;
}

export function CompactVariantSelect({
	value,
	onChange,
	placeholder = "Select NIKKE...",
	label,
	disabled = false,
	filter,
}: CompactVariantSelectProps) {
	const variants = useStudioStore((s) => s.variants);
	const variantMap = useStudioStore((s) => s.variantMap);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [baseOnly, setBaseOnly] = useState(false);
	const [limit, setLimit] = useState(36);
	const containerRef = useRef<HTMLDivElement>(null);
	const inputRef = useRef<HTMLInputElement>(null);

	const selected = value ? variantMap[value] : undefined;

	useEffect(() => {
		if (!open) return;
		inputRef.current?.focus();
		const onKey = (e: KeyboardEvent) => {
			if (e.key === "Escape") setOpen(false);
		};
		const onClickOutside = (e: globalThis.MouseEvent) => {
			if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
				setOpen(false);
			}
		};
		window.addEventListener("keydown", onKey);
		window.addEventListener("mousedown", onClickOutside);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("mousedown", onClickOutside);
		};
	}, [open]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		return variants.filter((v) => {
			if (filter && !filter(v)) return false;
			if (baseOnly && v.isCostume) return false;
			if (!q) return true;
			return (
				v.searchText.includes(q) ||
				v.name.toLowerCase().includes(q) ||
				v.id.toLowerCase().includes(q) ||
				v.squad.toLowerCase().includes(q)
			);
		});
	}, [variants, filter, baseOnly, query]);

	useEffect(() => {
		setLimit(36);
	}, [query, baseOnly, open]);

	const shown = filtered.slice(0, limit);

	return (
		<div ref={containerRef} className="flex flex-col gap-1">
			{label && (
				<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
					{label}
				</span>
			)}
			<button
				type="button"
				disabled={disabled}
				onClick={() => setOpen((prev) => !prev)}
				className="enikk-input flex items-center justify-between gap-2 text-left disabled:opacity-50"
				aria-expanded={open}
			>
				<span className="flex min-w-0 items-center gap-2">
					{selected ? (
						<>
							<VariantAvatar variant={selected} size={22} />
							<span className="min-w-0 truncate text-[12.5px] font-bold">
								{selected.name}
							</span>
							<span className="enikk-mono shrink-0 text-[10px] text-[var(--muted)]">
								{selected.id}
							</span>
						</>
					) : (
						<span className="text-[12.5px] text-[var(--muted)]">{placeholder}</span>
					)}
				</span>
				<ChevronDown
					size={14}
					className={`shrink-0 text-[var(--muted)] transition-transform ${open ? "rotate-180" : ""}`}
				/>
			</button>

			{open && (
				<div className="enikk-card flex flex-col overflow-hidden shadow-lg">
					<div className="flex items-center gap-1.5 border-b border-[var(--line)] bg-[var(--panel-subtle)] p-1.5">
						<div className="relative flex-1">
							<Search
								size={12}
								className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 text-[var(--muted)]"
							/>
							<input
								ref={inputRef}
								type="text"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Search NIKKE or ID..."
								className="enikk-input !min-h-[28px] !py-1 !pl-7 !pr-6 text-[12px]"
							/>
							{query && (
								<button
									type="button"
									onClick={() => setQuery("")}
									className="absolute right-1.5 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
									aria-label="Clear search"
								>
									<X size={12} />
								</button>
							)}
						</div>
						<button
							type="button"
							onClick={() => setBaseOnly((b) => !b)}
							className={`enikk-btn enikk-btn-sm !px-2 text-[10.5px] ${
								baseOnly ? "enikk-btn-accent" : ""
							}`}
						>
							Base
						</button>
					</div>

					<div className="max-h-56 overflow-y-auto p-1">
						{shown.length === 0 ? (
							<div className="py-5 text-center text-[11.5px] text-[var(--muted)]">
								No matching NIKKEs
							</div>
						) : (
							<div className="flex flex-col gap-1">
								{shown.map((v) => {
									const isCurrent = v.id === value;
									return (
										<button
											key={v.id}
											type="button"
											onClick={() => {
												onChange(v.id);
												setOpen(false);
											}}
											className={`cmd-item flex w-full items-center gap-2 px-2 py-1.5 text-left ${
												isCurrent ? "is-selected" : ""
											}`}
										>
											<VariantAvatar variant={v} size={26} />
											<div className="min-w-0 flex-1">
												<div className="truncate text-[12px] font-bold leading-tight">
													{v.baseName || v.name}
												</div>
												<div className="flex items-center gap-1.5 truncate text-[10px] text-[var(--muted)]">
													<span className="enikk-mono">{v.id}</span>
													{v.costumeName && (
														<span className="truncate">· {v.costumeName}</span>
													)}
												</div>
											</div>
											{isCurrent && (
												<Check size={13} className="shrink-0 text-[var(--accent)]" />
											)}
										</button>
									);
								})}
								{filtered.length > shown.length && (
									<button
										type="button"
										onClick={() => setLimit((prev) => prev + 48)}
										className="enikk-btn enikk-btn-sm mt-1 w-full"
									>
										Load More ({filtered.length - shown.length} left)
									</button>
								)}
							</div>
						)}
					</div>
				</div>
			)}
		</div>
	);
}

interface ChibiCardProps {
	variant: NkasChibiVariant;
	isActor: boolean;
	isMotion: boolean;
	isFavorite: boolean;
	targetMode: "actor" | "motion";
	onSelect: (v: NkasChibiVariant) => void;
	onAssignMotionOnly: (v: NkasChibiVariant) => void;
	onToggleFavorite: (id: string) => void;
}

function ChibiCard({
	variant,
	isActor,
	isMotion,
	isFavorite,
	targetMode,
	onSelect,
	onAssignMotionOnly,
	onToggleFavorite,
}: ChibiCardProps) {
	const [imgStage, setImgStage] = useState<0 | 1 | 2>(0);

	useEffect(() => {
		setImgStage(0);
	}, [variant.id]);

	const accent = variant.colorPrimary || "var(--accent)";
	const elColor = ELEMENT_COLOR_MAP[variant.element.trim().toLowerCase()] ?? "#94a3b8";
	const imgSrc =
		imgStage === 0
			? variant.thumbUrl
			: imgStage === 1
				? variant.thumbFallbackUrl
				: "";

	const isSelected = (targetMode === "actor" && isActor) || (targetMode === "motion" && isMotion);

	const handleFavoriteClick = (e: MouseEvent) => {
		e.stopPropagation();
		onToggleFavorite(variant.id);
	};

	const handleMotionClick = (e: MouseEvent) => {
		e.stopPropagation();
		onAssignMotionOnly(variant);
	};

	return (
		<div
			role="button"
			tabIndex={0}
			onClick={() => onSelect(variant)}
			onKeyDown={(e) => {
				if (e.key === "Enter" || e.key === " ") {
					e.preventDefault();
					onSelect(variant);
				}
			}}
			className={`cmd-item group relative flex flex-col overflow-hidden text-left cursor-pointer ${
				isSelected ? "is-selected" : ""
			}`}
		>
			{/* Character signature color stripe */}
			<div className="h-[3px] w-full shrink-0" style={{ backgroundColor: accent }} />

			{/* Square Portrait */}
			<div className="relative aspect-square w-full overflow-hidden bg-[var(--panel-subtle)]">
				{imgSrc ? (
					<img
						src={imgSrc}
						alt={variant.name}
						loading="lazy"
						decoding="async"
						className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.04]"
						onError={() => {
							if (
								imgStage === 0 &&
								variant.thumbFallbackUrl &&
								variant.thumbFallbackUrl !== variant.thumbUrl
							) {
								setImgStage(1);
							} else {
								setImgStage(2);
							}
						}}
					/>
				) : (
					<div
						className="h-full w-full grid place-items-center"
						style={{
							background: `radial-gradient(circle at 30% 25%, ${accent}44, var(--panel-subtle) 75%)`,
						}}
					>
						<span className="text-lg font-bold tracking-widest text-[var(--text)] opacity-80">
							{getInitials(variant.baseName || variant.name)}
						</span>
					</div>
				)}

				{/* Top-left badges: NEW / Actor A / Motion B */}
				<div className="pointer-events-none absolute left-1.5 top-1.5 flex flex-wrap items-center gap-1">
					{variant.isNew && (
						<span className="rounded bg-[var(--accent)] px-1 py-[1px] text-[9px] font-bold uppercase tracking-wider text-[var(--accent-ink)] shadow">
							NEW
						</span>
					)}
					{isActor && (
						<span className="rounded bg-[var(--accent)] px-1.5 py-[1px] text-[9px] font-bold text-[var(--accent-ink)] shadow">
							A
						</span>
					)}
					{isMotion && (
						<span className="rounded bg-[var(--cyan)] px-1.5 py-[1px] text-[9px] font-bold text-black shadow">
							B
						</span>
					)}
				</div>

				{/* Top-right favorite star */}
				<button
					type="button"
					onClick={handleFavoriteClick}
					title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
					aria-label={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
					className={`absolute right-1.5 top-1.5 grid h-6 w-6 place-items-center rounded bg-black/55 backdrop-blur-xs transition ${
						isFavorite
							? "text-[var(--accent)] opacity-100"
							: "text-white/75 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-white"
					}`}
				>
					<Star size={12} fill={isFavorite ? "currentColor" : "none"} />
				</button>

				{/* Bottom-left tactical meta pill (Element dot + Weapon) */}
				<div className="pointer-events-none absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-black/65 px-1.5 py-[2px] text-[9.5px] font-bold text-white backdrop-blur-xs">
					<span className="el-dot" style={{ backgroundColor: elColor }} />
					<span>{variant.weapon || "—"}</span>
				</div>

				{/* Bottom-right quick hover Motion button */}
				<button
					type="button"
					onClick={handleMotionClick}
					title={`Use ${variant.name}'s motion only (keep Actor A)`}
					className="absolute bottom-1.5 right-1.5 inline-flex items-center gap-1 rounded border border-[var(--cyan)] bg-black/80 px-1.5 py-[2px] text-[9.5px] font-bold uppercase tracking-wide text-[var(--cyan)] opacity-0 backdrop-blur-xs transition group-hover:opacity-100 focus:opacity-100 hover:bg-[var(--cyan)] hover:text-black"
				>
					<Film size={10} />
					<span>Motion</span>
				</button>
			</div>

			{/* Card Metadata */}
			<div className="flex flex-1 flex-col justify-between gap-1 p-2">
				<div className="min-w-0">
					<div className="truncate text-[12px] font-bold leading-tight text-[var(--text)]">
						{variant.baseName || variant.name}
					</div>
					<div className="truncate text-[10.5px] leading-tight text-[var(--muted)]">
						{variant.costumeName || variant.squad || variant.manufacturer || "Standard"}
					</div>
				</div>

				<div className="flex items-center justify-between gap-1 pt-0.5">
					<span className="enikk-mono truncate text-[10px] text-[var(--muted)]">
						{variant.id}
					</span>
					<span className="enikk-mono shrink-0 rounded bg-[var(--panel-subtle)] px-1 py-[1px] text-[9.5px] text-[var(--muted)] border border-[var(--line)]">
						{formatPackBytes(variant.packBytes)}
					</span>
				</div>
			</div>
		</div>
	);
}

export function ActorPicker() {
	const catalogStatus = useStudioStore((s) => s.catalogStatus);
	const catalogError = useStudioStore((s) => s.catalogError);
	const variants = useStudioStore((s) => s.variants);
	const variantMap = useStudioStore((s) => s.variantMap);
	const squads = useStudioStore((s) => s.squads);
	const favorites = useStudioStore((s) => s.favorites);
	const recents = useStudioStore((s) => s.recents);
	const ui = useStudioStore((s) => s.ui);
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);

	const setActorFilters = useStudioStore((s) => s.setActorFilters);
	const resetActorFilters = useStudioStore((s) => s.resetActorFilters);
	const setSlotActor = useStudioStore((s) => s.setSlotActor);
	const setSlotMotion = useStudioStore((s) => s.setSlotMotion);
	const setSlotClip = useStudioStore((s) => s.setSlotClip);
	const toggleFavorite = useStudioStore((s) => s.toggleFavorite);
	const registerLocalModel = useStudioStore((s) => s.registerLocalModel);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const filters = ui.actorFilters;

	const [tab, setTab] = useState<ActorTab>("all");
	const [query, setQuery] = useState("");
	const [filtersOpen, setFiltersOpen] = useState(false);
	const [visibleCount, setVisibleCount] = useState(BATCH_SIZE);

	const searchInputRef = useRef<HTMLInputElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const scrollContainerRef = useRef<HTMLDivElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);

	// Auto-focus when searchTrigger increments
	useEffect(() => {
		if (ui.searchTrigger > 0) {
			searchInputRef.current?.focus();
			searchInputRef.current?.select();
		}
	}, [ui.searchTrigger]);

	// `/` shortcut to focus search while Characters mode is open
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
			if (!ui.leftOpen || ui.left !== "characters") return;
			const target = e.target as HTMLElement | null;
			if (
				target &&
				(target.tagName === "INPUT" ||
					target.tagName === "TEXTAREA" ||
					target.tagName === "SELECT" ||
					target.isContentEditable)
			) {
				return;
			}
			e.preventDefault();
			searchInputRef.current?.focus();
			searchInputRef.current?.select();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [ui.leftOpen, ui.left]);

	const activeFilterCount =
		filters.manufacturers.length +
		filters.weapons.length +
		filters.elements.length +
		filters.bursts.length +
		(filters.squad ? 1 : 0) +
		(filters.variantMode !== "all" ? 1 : 0);

	const favoriteSet = useMemo(() => new Set(favorites), [favorites]);

	const basePool = useMemo(() => {
		if (tab === "recent") {
			return recents
				.map((id) => variantMap[id])
				.filter((v): v is NkasChibiVariant => Boolean(v));
		}
		if (tab === "favorites") {
			return favorites
				.map((id) => variantMap[id])
				.filter((v): v is NkasChibiVariant => Boolean(v));
		}
		return variants;
	}, [tab, recents, favorites, variantMap, variants]);

	const filteredVariants = useMemo(() => {
		const q = query.trim().toLowerCase();
		return basePool.filter((v) => {
			if (filters.variantMode === "base" && v.isCostume) return false;
			if (filters.variantMode === "costumes" && !v.isCostume) return false;

			if (filters.manufacturers.length > 0) {
				const normMan = normalizeManufacturer(v.manufacturer);
				if (!filters.manufacturers.includes(normMan)) return false;
			}

			if (filters.weapons.length > 0) {
				const w = v.weapon.trim().toUpperCase();
				if (!filters.weapons.includes(w)) return false;
			}

			if (filters.elements.length > 0) {
				const normEl = normalizeElement(v.element);
				if (!filters.elements.includes(normEl)) return false;
			}

			if (filters.bursts.length > 0) {
				const normBurst = normalizeBurst(v.burst);
				if (!filters.bursts.includes(normBurst)) return false;
			}

			if (filters.squad && v.squad !== filters.squad) return false;

			if (q) {
				const matches =
					v.searchText.includes(q) ||
					v.name.toLowerCase().includes(q) ||
					v.id.toLowerCase().includes(q) ||
					v.squad.toLowerCase().includes(q) ||
					v.manufacturer.toLowerCase().includes(q) ||
					(v.costumeName ? v.costumeName.toLowerCase().includes(q) : false);
				if (!matches) return false;
			}

			return true;
		});
	}, [basePool, filters, query]);

	// Reset batching when filters/query/tab change
	useEffect(() => {
		setVisibleCount(BATCH_SIZE);
		if (scrollContainerRef.current) {
			scrollContainerRef.current.scrollTop = 0;
		}
	}, [tab, query, filters]);

	// IntersectionObserver for smooth 48-card infinite scroll
	useEffect(() => {
		const sentinel = sentinelRef.current;
		const root = scrollContainerRef.current;
		if (!sentinel || !root || visibleCount >= filteredVariants.length) return;

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((entry) => entry.isIntersecting)) {
					setVisibleCount((prev) => Math.min(filteredVariants.length, prev + BATCH_SIZE));
				}
			},
			{ root, rootMargin: "240px" },
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, [visibleCount, filteredVariants.length]);

	const sortedSquads = useMemo(
		() => [...squads].sort((a, b) => a.name.localeCompare(b.name)),
		[squads],
	);

	const toggleArrayFilter = (
		key: "manufacturers" | "weapons" | "elements" | "bursts",
		item: string,
	) => {
		const current = filters[key];
		const next = current.includes(item)
			? current.filter((x) => x !== item)
			: [...current, item];
		setActorFilters({ [key]: next });
	};

	const handleSelectVariant = (v: NkasChibiVariant) => {
		if (!activeSlot) return;
		const clipNames = Object.keys(v.clips);
		if (ui.target === "actor") {
			const wasSame = activeSlot.actor === activeSlot.motion;
			setSlotActor(activeSlot.id, v.id, true);
			if (wasSame && clipNames.length > 0 && !clipNames.includes(activeSlot.clip)) {
				const fallback = pickDefaultIdleClip(v.id, clipNames) || clipNames[0];
				setSlotClip(activeSlot.id, fallback);
			}
		} else {
			const nextClip = clipNames.includes(activeSlot.clip)
				? activeSlot.clip
				: pickDefaultIdleClip(v.id, clipNames) || clipNames[0] || "idle";
			setSlotMotion(activeSlot.id, v.id, nextClip);
		}
	};

	const handleAssignMotionOnly = (v: NkasChibiVariant) => {
		if (!activeSlot) return;
		const clipNames = Object.keys(v.clips);
		const nextClip = clipNames.includes(activeSlot.clip)
			? activeSlot.clip
			: pickDefaultIdleClip(v.id, clipNames) || clipNames[0] || "idle";
		setSlotMotion(activeSlot.id, v.id, nextClip);
	};

	const handleRandomPick = () => {
		const pool = filteredVariants.length > 0 ? filteredVariants : variants;
		if (pool.length === 0) return;
		const chosen = pool[Math.floor(Math.random() * pool.length)];
		handleSelectVariant(chosen);
	};

	const handleLocalGlbChange = (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file || !activeSlot) return;
		const entry = registerLocalModel(file);
		setSlotActor(activeSlot.id, entry.id, true);
	};

	const visibleVariants = filteredVariants.slice(0, visibleCount);
	const remaining = Math.max(0, filteredVariants.length - visibleVariants.length);

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
			{/* Top Tabs + Search Header */}
			<div className="flex flex-none flex-col gap-2 border-b border-[var(--line)] bg-[var(--panel)] p-2.5">
				{/* Tabs: All | Recent | Favorites */}
				<div className="grid grid-cols-3 gap-1 rounded bg-[var(--panel-subtle)] p-0.5 border border-[var(--line)]">
					{(
						[
							{ id: "all", label: `All (${variants.length})` },
							{ id: "recent", label: `Recent (${recents.length})` },
							{ id: "favorites", label: `Favs (${favorites.length})` },
						] as const
					).map((item) => {
						const active = tab === item.id;
						return (
							<button
								key={item.id}
								type="button"
								onClick={() => setTab(item.id)}
								className={`rounded px-2 py-1 text-[11px] font-bold uppercase tracking-wide transition ${
									active
										? "bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs"
										: "text-[var(--muted)] hover:text-[var(--text)]"
								}`}
							>
								{item.label}
							</button>
						);
					})}
				</div>

				{/* Search + Filter / Random / Local GLB Controls */}
				<div className="flex items-center gap-1.5">
					<div className="relative flex-1 min-w-0">
						<Search
							size={13}
							className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
						/>
						<input
							ref={searchInputRef}
							type="text"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder={
								ui.target === "motion"
									? "Search Motion B (/)..."
									: "Search NIKKE, squad, ID (/)..."
							}
							className="enikk-input !min-h-[32px] !py-1 !pl-8 !pr-7 text-[12.5px]"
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
						onClick={() => setFiltersOpen((o) => !o)}
						title="Toggle NIKKE Facet Filters"
						aria-expanded={filtersOpen}
						className={`enikk-btn !min-h-[32px] !px-2 relative ${
							filtersOpen || activeFilterCount > 0 ? "enikk-btn-cyan" : ""
						}`}
					>
						<SlidersHorizontal size={14} />
						{activeFilterCount > 0 && (
							<span className="enikk-mono rounded-full bg-[var(--cyan)] px-1 text-[9.5px] font-bold text-black">
								{activeFilterCount}
							</span>
						)}
					</button>

					<button
						type="button"
						onClick={handleRandomPick}
						disabled={variants.length === 0}
						title="Pick Random NIKKE"
						className="enikk-btn !min-h-[32px] !px-2"
					>
						<Dices size={14} />
					</button>

					<button
						type="button"
						onClick={() => fileInputRef.current?.click()}
						title="Upload Local .glb Model"
						className="enikk-btn !min-h-[32px] !px-2"
					>
						<Upload size={14} />
					</button>
					<input
						ref={fileInputRef}
						type="file"
						accept=".glb,.gltf"
						onChange={handleLocalGlbChange}
						className="hidden"
					/>
				</div>

				{/* Collapsible NIKKE Facet Filter Bar */}
				{filtersOpen && (
					<div className="enikk-subcard flex flex-col gap-2.5 p-2.5 text-[11px]">
						{/* Manufacturer */}
						<div className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Manufacturer
							</span>
							<div className="flex flex-wrap gap-1">
								{MANUFACTURERS.map((m) => {
									const active = filters.manufacturers.includes(m);
									const iconUrl = m !== "Other" ? getManufacturerIconUrl(m) : null;
									return (
										<button
											key={m}
											type="button"
											onClick={() => toggleArrayFilter("manufacturers", m)}
											className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px] ${
												active ? "enikk-btn-accent" : ""
											}`}
										>
											<FacetIcon url={iconUrl} alt={m} />
											<span>{m}</span>
										</button>
									);
								})}
							</div>
						</div>

						{/* Weapon */}
						<div className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Weapon
							</span>
							<div className="grid grid-cols-6 gap-1">
								{WEAPONS.map((w) => {
									const active = filters.weapons.includes(w);
									return (
										<button
											key={w}
											type="button"
											onClick={() => toggleArrayFilter("weapons", w)}
											className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10.5px] ${
												active ? "enikk-btn-accent" : ""
											}`}
										>
											<FacetIcon url={getWeaponIconUrl(w)} alt={w} />
											<span>{w}</span>
										</button>
									);
								})}
							</div>
						</div>

						{/* Element */}
						<div className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Element
							</span>
							<div className="flex flex-wrap gap-1">
								{ELEMENTS.map((el) => {
									const active = filters.elements.includes(el.key);
									return (
										<button
											key={el.key}
											type="button"
											onClick={() => toggleArrayFilter("elements", el.key)}
											className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10.5px] ${
												active ? "enikk-btn-accent" : ""
											}`}
										>
											<span
												className="el-dot"
												style={{ backgroundColor: el.color }}
											/>
											<FacetIcon url={getElementIconUrl(el.key)} alt={el.key} />
											<span>{el.key}</span>
										</button>
									);
								})}
							</div>
						</div>

						{/* Burst + Variant Mode */}
						<div className="grid grid-cols-2 gap-2">
							<div className="flex flex-col gap-1">
								<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
									Burst
								</span>
								<div className="grid grid-cols-4 gap-1">
									{BURSTS.map((b) => {
										const active = filters.bursts.includes(b);
										return (
											<button
												key={b}
												type="button"
												onClick={() => toggleArrayFilter("bursts", b)}
												className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10.5px] ${
													active ? "enikk-btn-accent" : ""
												}`}
											>
												<FacetIcon url={getBurstIconUrl(b)} alt={`Burst ${b}`} />
												<span>{b}</span>
											</button>
										);
									})}
								</div>
							</div>

							<div className="flex flex-col gap-1">
								<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
									Variant
								</span>
								<div className="grid grid-cols-3 gap-1">
									{(
										[
											{ id: "all", label: "All" },
											{ id: "base", label: "Base" },
											{ id: "costumes", label: "Skins" },
										] as const
									).map((opt) => (
										<button
											key={opt.id}
											type="button"
											onClick={() => setActorFilters({ variantMode: opt.id })}
											className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
												filters.variantMode === opt.id ? "enikk-btn-accent" : ""
											}`}
										>
											{opt.label}
										</button>
									))}
								</div>
							</div>
						</div>

						{/* Squad Select */}
						<div className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Squad ({sortedSquads.length})
							</span>
							<select
								value={filters.squad}
								onChange={(e) => setActorFilters({ squad: e.target.value })}
								className="enikk-select !min-h-[28px] !py-1 text-[12px]"
							>
								<option value="">All Squads</option>
								{sortedSquads.map((sq) => (
									<option key={sq.name} value={sq.name}>
										{sq.name} ({sq.memberIds.length})
									</option>
								))}
							</select>
						</div>

						{/* Actions Footer */}
						<div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-[var(--line)] pt-2">
							<div className="flex items-center gap-1">
								<button
									type="button"
									onClick={resetActorFilters}
									disabled={activeFilterCount === 0}
									className="enikk-btn enikk-btn-sm !min-h-[26px]"
								>
									<RotateCcw size={11} />
									<span>Reset</span>
								</button>
								<button
									type="button"
									onClick={handleRandomPick}
									disabled={variants.length === 0}
									className="enikk-btn enikk-btn-sm !min-h-[26px]"
								>
									<Dices size={11} />
									<span>Random</span>
								</button>
								<button
									type="button"
									onClick={() => fileInputRef.current?.click()}
									className="enikk-btn enikk-btn-sm !min-h-[26px]"
								>
									<Upload size={11} />
									<span>.glb</span>
								</button>
							</div>
							<span className="enikk-mono text-[10px] text-[var(--muted)]">
								{filteredVariants.length}/{basePool.length}
							</span>
						</div>
					</div>
				)}
			</div>

			{/* Grid Container */}
			<div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto p-2.5">
				{catalogStatus === "loading" || catalogStatus === "idle" ? (
					<div className="flex flex-col gap-2">
						<div className="home-eyebrow">Syncing NKAS Chibi Index...</div>
						<div className="grid grid-cols-2 gap-2">
							{Array.from({ length: 8 }).map((_, idx) => (
								<div
									key={idx}
									className="enikk-subcard aspect-[3/4] animate-pulse opacity-60"
								/>
							))}
						</div>
					</div>
				) : catalogStatus === "error" ? (
					<div className="enikk-card flex flex-col gap-2 p-3 text-[12px]">
						<div className="font-bold text-[var(--danger)]">Catalog Load Failed</div>
						<div className="text-[var(--muted)]">{catalogError || "Unable to fetch NKAS catalog."}</div>
					</div>
				) : filteredVariants.length === 0 ? (
					<div className="enikk-subcard flex flex-col items-center gap-2 p-6 text-center">
						<div className="text-[12.5px] font-bold">
							{tab === "favorites"
								? "No Favorite NIKKEs Yet"
								: tab === "recent"
									? "No Recent Selections"
									: "No Matching NIKKEs"}
						</div>
						<div className="text-[11.5px] text-[var(--muted)]">
							{tab === "favorites"
								? "Click the star icon on any chibi card to pin them here."
								: "Try clearing search terms or adjusting tactical filters."}
						</div>
						{(activeFilterCount > 0 || query) && (
							<button
								type="button"
								onClick={() => {
									setQuery("");
									resetActorFilters();
								}}
								className="enikk-btn enikk-btn-sm enikk-btn-accent mt-1"
							>
								<RotateCcw size={12} />
								<span>Reset Filters</span>
							</button>
						)}
					</div>
				) : (
					<>
						<div className="mb-2 flex items-center justify-between text-[10.5px] text-[var(--muted)]">
							<span>
								Target:{" "}
								<strong
									className={
										ui.target === "motion"
											? "text-[var(--cyan)]"
											: "text-[var(--accent)]"
									}
								>
									{ui.target === "motion" ? "Motion B (Driver)" : "Actor A (Model)"}
								</strong>
							</span>
							<span className="enikk-mono">
								{filteredVariants.length} {filteredVariants.length === 1 ? "unit" : "units"}
							</span>
						</div>

						<div className="grid grid-cols-2 gap-2">
							{visibleVariants.map((v) => (
								<ChibiCard
									key={v.id}
									variant={v}
									isActor={activeSlot?.actor === v.id}
									isMotion={activeSlot?.motion === v.id}
									isFavorite={favoriteSet.has(v.id)}
									targetMode={ui.target}
									onSelect={handleSelectVariant}
									onAssignMotionOnly={handleAssignMotionOnly}
									onToggleFavorite={toggleFavorite}
								/>
							))}
						</div>

						{remaining > 0 && (
							<div ref={sentinelRef} className="mt-3 flex justify-center">
								<button
									type="button"
									onClick={() =>
										setVisibleCount((prev) =>
											Math.min(filteredVariants.length, prev + BATCH_SIZE),
										)
									}
									className="enikk-btn enikk-btn-sm w-full"
								>
									Load More ({remaining} remaining)
								</button>
							</div>
						)}
					</>
				)}
			</div>
		</div>
	);
}
