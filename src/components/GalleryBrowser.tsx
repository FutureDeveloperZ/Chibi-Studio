import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	Check,
	Image as ImageIcon,
	RefreshCw,
	RotateCcw,
	Search,
	X,
} from "lucide-react";
import { fetchGalleryAlbums, getGalleryImageUrl } from "../services/nkasMedia";
import { useStudioStore } from "../store/useStudioStore";

const SCENE_BATCH_SIZE = 10;

interface SceneCardEntry {
	key: string;
	albumName: string;
	category: string;
	imageName: string;
	title: string;
	url: string;
}

function formatSceneTitle(filename: string): string {
	return filename
		.replace(/\.[a-z0-9]+$/i, "")
		.replace(/[_-]+/g, " ")
		.replace(/\s+/g, " ")
		.trim();
}

function SceneThumbCard({
	entry,
	isActive,
	onSelect,
}: {
	entry: SceneCardEntry;
	isActive: boolean;
	onSelect: (entry: SceneCardEntry) => void;
}) {
	const [loaded, setLoaded] = useState(false);
	const [errored, setErrored] = useState(false);

	return (
		<button
			type="button"
			onClick={() => onSelect(entry)}
			title={`${entry.albumName} — ${entry.title}`}
			className={`cmd-item group relative flex flex-col overflow-hidden text-left ${
				isActive ? "is-selected" : ""
			}`}
		>
			<div className="relative aspect-video w-full overflow-hidden bg-[var(--panel-subtle)]">
				{!errored ? (
					<>
						{!loaded && (
							<div className="absolute inset-0 animate-pulse bg-[var(--panel-subtle)]" />
						)}
						<img
							src={entry.url}
							alt={`${entry.albumName} ${entry.title}`}
							crossOrigin="anonymous"
							loading="lazy"
							decoding="async"
							fetchPriority="low"
							onLoad={() => setLoaded(true)}
							onError={() => setErrored(true)}
							className={`h-full w-full object-cover transition-all duration-200 group-hover:scale-[1.05] ${
								loaded ? "opacity-100" : "opacity-0"
							}`}
						/>
					</>
				) : (
					<div className="grid h-full w-full place-items-center text-[var(--muted)]">
						<ImageIcon size={18} />
					</div>
				)}

				{isActive && (
					<span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-[var(--accent)] px-1.5 py-[1px] text-[9px] font-bold uppercase text-[var(--accent-ink)] shadow">
						<Check size={9} />
						Active
					</span>
				)}
			</div>

			<div className="flex flex-col gap-0.5 p-1.5">
				<div className="truncate text-[11px] font-bold leading-tight text-[var(--text)]">
					{entry.title || entry.imageName}
				</div>
				<div className="truncate text-[9.5px] leading-tight text-[var(--muted)]">
					{entry.albumName}
				</div>
			</div>
		</button>
	);
}

export function GalleryBrowser() {
	const galleryStatus = useStudioStore((s) => s.galleryStatus);
	const galleryAlbums = useStudioStore((s) => s.galleryAlbums);
	const stage = useStudioStore((s) => s.stage);

	const setGalleryStatus = useStudioStore((s) => s.setGalleryStatus);
	const updateStage = useStudioStore((s) => s.updateStage);

	const [category, setCategory] = useState<string>("All");
	const [albumFilter, setAlbumFilter] = useState<string>("");
	const [query, setQuery] = useState("");
	const [visibleCount, setVisibleCount] = useState(SCENE_BATCH_SIZE);

	const scrollRef = useRef<HTMLDivElement>(null);
	const sentinelRef = useRef<HTMLDivElement>(null);

	const loadAlbums = useCallback(async () => {
		setGalleryStatus("loading");
		try {
			const albums = await fetchGalleryAlbums();
			setGalleryStatus("ready", albums);
		} catch {
			setGalleryStatus("error");
		}
	}, [setGalleryStatus]);

	// Lazy-fetch the 97 official NIKKE gallery albums on first open.
	// Note: intentionally NOT aborted on unmount so React StrictMode double-mount
	// or switching tabs mid-fetch never wedges `galleryStatus` in "loading".
	useEffect(() => {
		if (galleryStatus === "idle" || (galleryStatus === "loading" && galleryAlbums.length === 0)) {
			void loadAlbums();
		}
	}, [galleryStatus, galleryAlbums.length, loadAlbums]);

	const categories = useMemo(() => {
		const counts = new Map<string, number>();
		for (const album of galleryAlbums) {
			const cat = album.category || "Gallery";
			counts.set(cat, (counts.get(cat) ?? 0) + 1);
		}
		return [
			{ name: "All", count: galleryAlbums.length },
			...Array.from(counts.entries())
				.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
				.map(([name, count]) => ({ name, count })),
		];
	}, [galleryAlbums]);

	const visibleAlbums = useMemo(() => {
		if (category === "All") return galleryAlbums;
		return galleryAlbums.filter((a) => (a.category || "Gallery") === category);
	}, [galleryAlbums, category]);

	// Reset album dropdown if category switched away from it
	useEffect(() => {
		if (albumFilter && !visibleAlbums.some((a) => a.name === albumFilter)) {
			setAlbumFilter("");
		}
	}, [visibleAlbums, albumFilter]);

	const filteredScenes = useMemo(() => {
		const q = query.trim().toLowerCase();
		const list: SceneCardEntry[] = [];
		for (const album of visibleAlbums) {
			if (albumFilter && album.name !== albumFilter) continue;
			const albumLower = album.name.toLowerCase();
			const catLower = (album.category || "").toLowerCase();

			for (const img of album.images) {
				const title = formatSceneTitle(img);
				if (q) {
					const matches =
						albumLower.includes(q) ||
						catLower.includes(q) ||
						img.toLowerCase().includes(q) ||
						title.toLowerCase().includes(q);
					if (!matches) continue;
				}
				list.push({
					key: `${album.name}::${img}`,
					albumName: album.name,
					category: album.category || "Gallery",
					imageName: img,
					title,
					url: getGalleryImageUrl(album.name, img),
				});
			}
		}
		return list;
	}, [visibleAlbums, albumFilter, query]);

	useEffect(() => {
		setVisibleCount(SCENE_BATCH_SIZE);
		if (scrollRef.current) scrollRef.current.scrollTop = 0;
	}, [category, albumFilter, query]);

	useEffect(() => {
		const sentinel = sentinelRef.current;
		const root = scrollRef.current;
		if (!sentinel || !root || visibleCount >= filteredScenes.length) return;
		const observer = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					setVisibleCount((prev) =>
						Math.min(filteredScenes.length, prev + SCENE_BATCH_SIZE),
					);
				}
			},
			{ root, rootMargin: "240px" },
		);
		observer.observe(sentinel);
		return () => observer.disconnect();
	}, [visibleCount, filteredScenes.length]);

	const hasActiveBackdrop = stage.background === "gallery" && Boolean(stage.galleryUrl);

	const handleSelectScene = (entry: SceneCardEntry) => {
		updateStage({
			background: "gallery",
			galleryUrl: entry.url,
			galleryLabel: `${entry.albumName} — ${entry.title || entry.imageName}`,
		});
	};

	const handleClearBackdrop = () => {
		updateStage({
			background: "studio",
			galleryUrl: null,
			galleryLabel: null,
		});
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
			{/* Top Header & Filters */}
			<div className="flex flex-none flex-col gap-2 border-b border-[var(--line)] bg-[var(--panel)] p-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						NIKKE Stage Gallery ({galleryAlbums.length})
					</span>
					<button
						type="button"
						disabled={!hasActiveBackdrop}
						onClick={handleClearBackdrop}
						className={`enikk-btn enikk-btn-sm !min-h-[25px] !px-2 !text-[10px] ${
							hasActiveBackdrop ? "enikk-btn-danger" : ""
						}`}
					>
						<RotateCcw size={11} />
						<span>Clear Backdrop</span>
					</button>
				</div>

				{/* Active Backdrop Banner */}
				{hasActiveBackdrop && (
					<div className="flex items-center gap-2 rounded border border-[var(--accent)] bg-[var(--panel-subtle)] p-1.5">
						{stage.galleryUrl && (
							<img
								src={stage.galleryUrl}
								alt={stage.galleryLabel || "Active Backdrop"}
								crossOrigin="anonymous"
								className="h-9 w-16 shrink-0 rounded object-cover border border-[var(--line)]"
							/>
						)}
						<div className="min-w-0 flex-1">
							<div className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--accent)]">
								Active Stage Backdrop
							</div>
							<div className="truncate text-[11px] font-bold text-[var(--text)]">
								{stage.galleryLabel || "Gallery Backdrop"}
							</div>
						</div>
						<button
							type="button"
							onClick={handleClearBackdrop}
							title="Clear Backdrop (Return to Studio)"
							className="enikk-btn enikk-btn-sm shrink-0 !min-h-[24px] !px-1.5"
						>
							<X size={12} />
						</button>
					</div>
				)}

				{/* Category Tabs */}
				{categories.length > 1 && (
					<div className="flex items-center gap-1 overflow-x-auto pb-0.5">
						{categories.map((cat) => {
							const active = category === cat.name;
							return (
								<button
									key={cat.name}
									type="button"
									onClick={() => setCategory(cat.name)}
									className={`shrink-0 rounded border px-2 py-[2px] text-[10px] font-bold uppercase tracking-wide transition ${
										active
											? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
											: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
									}`}
								>
									{cat.name} ({cat.count})
								</button>
							);
						})}
					</div>
				)}

				{/* Search + Album Filter */}
				<div className="flex flex-col gap-1.5">
					<div className="relative">
						<Search
							size={13}
							className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
						/>
						<input
							type="text"
							value={query}
							onChange={(e) => setQuery(e.target.value)}
							placeholder="Search Outpost, Event, Story scenes..."
							className="enikk-input !min-h-[30px] !py-1 !pl-8 !pr-7 text-[12px]"
						/>
						{query && (
							<button
								type="button"
								onClick={() => setQuery("")}
								aria-label="Clear gallery search"
								className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
							>
								<X size={13} />
							</button>
						)}
					</div>

					{visibleAlbums.length > 0 && (
						<select
							value={albumFilter}
							onChange={(e) => setAlbumFilter(e.target.value)}
							className="enikk-select !min-h-[28px] !py-0.5 text-[11.5px]"
						>
							<option value="">All Albums ({visibleAlbums.length})</option>
							{visibleAlbums.map((album) => (
								<option key={album.name} value={album.name}>
									{album.name} ({album.images.length})
								</option>
							))}
						</select>
					)}
				</div>
			</div>

			{/* Scenes Grid */}
			<div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto p-2.5">
				{galleryStatus === "loading" || galleryStatus === "idle" ? (
					<div className="flex flex-col gap-2">
						<div className="home-eyebrow">Loading Official NIKKE Albums...</div>
						<div className="grid grid-cols-2 gap-2">
							{Array.from({ length: 8 }).map((_, idx) => (
								<div
									key={idx}
									className="enikk-subcard aspect-video animate-pulse opacity-60"
								/>
							))}
						</div>
					</div>
				) : galleryStatus === "error" ? (
					<div className="enikk-card flex flex-col items-center gap-2 p-4 text-center">
						<div className="text-[12.5px] font-bold text-[var(--danger)]">
							Failed to Load Gallery Albums
						</div>
						<div className="text-[11px] text-[var(--muted)]">
							Check network connection and try fetching the NIKKE gallery index again.
						</div>
						<button
							type="button"
							onClick={() => void loadAlbums()}
							className="enikk-btn enikk-btn-sm enikk-btn-accent mt-1"
						>
							<RefreshCw size={12} />
							<span>Retry</span>
						</button>
					</div>
				) : filteredScenes.length === 0 ? (
					<div className="enikk-subcard flex flex-col items-center gap-2 p-5 text-center">
						<div className="text-[12px] font-bold">No Matching Scenes</div>
						<div className="text-[11px] text-[var(--muted)]">
							Try clearing your search or choosing another album category.
						</div>
						<button
							type="button"
							onClick={() => {
								setQuery("");
								setAlbumFilter("");
								setCategory("All");
							}}
							className="enikk-btn enikk-btn-sm mt-1"
						>
							Reset Gallery Filter
						</button>
					</div>
				) : (
					<>
						<div className="mb-2 flex items-center justify-between text-[10.5px] text-[var(--muted)]">
							<span>Click any scene to set 3D backdrop</span>
							<span className="enikk-mono">
								{filteredScenes.length.toLocaleString()} scenes
							</span>
						</div>

						<div className="grid grid-cols-2 gap-2">
							{filteredScenes.slice(0, visibleCount).map((entry) => (
								<SceneThumbCard
									key={entry.key}
									entry={entry}
									isActive={
										stage.background === "gallery" &&
										stage.galleryUrl === entry.url
									}
									onSelect={handleSelectScene}
								/>
							))}
						</div>

						{filteredScenes.length > visibleCount && (
							<div ref={sentinelRef} className="mt-3 flex justify-center">
								<button
									type="button"
									onClick={() =>
										setVisibleCount((prev) =>
											Math.min(
												filteredScenes.length,
												prev + SCENE_BATCH_SIZE,
											),
										)
									}
									className="enikk-btn enikk-btn-sm w-full"
								>
									Load More ({filteredScenes.length - visibleCount} remaining)
								</button>
							</div>
						)}

						{hasActiveBackdrop && (
							<div className="mt-3 pt-2 border-t border-[var(--line)]">
								<button
									type="button"
									onClick={handleClearBackdrop}
									className="enikk-btn enikk-btn-sm w-full"
								>
									<RotateCcw size={12} />
									<span>Clear Backdrop (Return to Studio)</span>
								</button>
							</div>
						)}
					</>
				)}
			</div>
		</div>
	);
}
