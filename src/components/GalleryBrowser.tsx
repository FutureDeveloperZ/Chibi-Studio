import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	AlertTriangle,
	Box,
	Check,
	Download,
	Image as ImageIcon,
	Loader2,
	RefreshCw,
	RotateCcw,
	Search,
	Trash2,
	Upload,
	X,
} from "lucide-react";
import { BUILT_IN_STAGES_3D, importStage3DFile } from "../engine/StageManager";
import { downloadActiveGalleryImage, downloadActiveStage3D } from "../services/assetDownload";
import { deleteUserStageRecord } from "../services/customAssetStore";
import { fetchGalleryAlbums, getGalleryImageUrl } from "../services/nkasMedia";
import { CommunityStageLibrary } from "./CommunityStageLibrary";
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

function formatStageSize(bytes: number): string {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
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
	const userStages = useStudioStore((s) => s.userStages);

	const setGalleryStatus = useStudioStore((s) => s.setGalleryStatus);
	const updateStage = useStudioStore((s) => s.updateStage);
	const updateStage3D = useStudioStore((s) => s.updateStage3D);
	const selectStage3D = useStudioStore((s) => s.selectStage3D);
	const addUserStage = useStudioStore((s) => s.addUserStage);
	const removeUserStage = useStudioStore((s) => s.removeUserStage);

	const [stageTab, setStageTab] = useState<"3d" | "2d">(() =>
		stage.background === "gallery" ? "2d" : "3d",
	);
	const [category, setCategory] = useState<string>("All");
	const [albumFilter, setAlbumFilter] = useState<string>("");
	const [query, setQuery] = useState("");
	const [visibleCount, setVisibleCount] = useState(SCENE_BATCH_SIZE);

	const [importingStage, setImportingStage] = useState(false);
	const [importStageErr, setImportStageErr] = useState<string | null>(null);
	const [stageDragOver, setStageDragOver] = useState(false);
	const [downloadingStage, setDownloadingStage] = useState(false);
	const [downloadingBackdrop, setDownloadingBackdrop] = useState(false);

	const stageFileInputRef = useRef<HTMLInputElement>(null);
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

	// Lazy-fetch the 97 official NIKKE gallery albums when 2D tab is active.
	useEffect(() => {
		if (
			stageTab === "2d" &&
			(galleryStatus === "idle" || (galleryStatus === "loading" && galleryAlbums.length === 0))
		) {
			void loadAlbums();
		}
	}, [stageTab, galleryStatus, galleryAlbums.length, loadAlbums]);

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
		if (stageTab !== "2d" || !sentinel || !root || visibleCount >= filteredScenes.length) return;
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
	}, [stageTab, visibleCount, filteredScenes.length]);

	const hasActiveBackdrop = stage.background === "gallery" && Boolean(stage.galleryUrl);
	const is3DStageActive = stage.background === "stage3d" && Boolean(stage.stage3d.activeId);
	const activeUserStageEntry = userStages.find((u) => u.id === stage.stage3d.activeId);
	const activeSpawns = activeUserStageEntry?.meta?.spawns ?? [];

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

	const handleImportStageFiles = async (files: FileList | File[] | null) => {
		if (!files || files.length === 0) return;
		setImportStageErr(null);
		setImportingStage(true);
		try {
			const file = files[0];
			const { meta } = await importStage3DFile(file);
			addUserStage(meta);
			selectStage3D(meta.id);
		} catch (err) {
			setImportStageErr(err instanceof Error ? err.message : "Failed to import 3D stage");
		} finally {
			setImportingStage(false);
			if (stageFileInputRef.current) stageFileInputRef.current.value = "";
		}
	};

	const handleDeleteUserStage = async (id: string) => {
		await deleteUserStageRecord(id);
		removeUserStage(id);
	};

	const handleDownloadActiveStage = async () => {
		if (downloadingStage) return;
		setDownloadingStage(true);
		try {
			const res = await downloadActiveStage3D();
			useStudioStore.getState().notify("ok", `Downloaded ${res.fileName}`);
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Stage download failed.");
		} finally {
			setDownloadingStage(false);
		}
	};

	const handleDownloadBackdrop = async () => {
		if (downloadingBackdrop) return;
		setDownloadingBackdrop(true);
		try {
			const res = await downloadActiveGalleryImage();
			useStudioStore.getState().notify("ok", `Downloaded ${res.fileName}`);
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Scene image download failed.");
		} finally {
			setDownloadingBackdrop(false);
		}
	};

	return (
		<div className="flex min-h-0 flex-1 flex-col overflow-hidden">
			{/* Top Stage Mode Switcher */}
			<div className="flex flex-none flex-col gap-2 border-b border-[var(--line)] bg-[var(--panel)] p-2.5">
				<div className="grid grid-cols-2 gap-1.5">
					<button
						type="button"
						aria-pressed={stageTab === "3d"}
						onClick={() => setStageTab("3d")}
						className={`enikk-btn enikk-btn-sm !min-h-[28px] ${
							stageTab === "3d" ? "enikk-btn-accent" : ""
						}`}
					>
						<Box size={13} />
						<span>3D Stages</span>
					</button>
					<button
						type="button"
						aria-pressed={stageTab === "2d"}
						onClick={() => setStageTab("2d")}
						className={`enikk-btn enikk-btn-sm !min-h-[28px] ${
							stageTab === "2d" ? "enikk-btn-cyan" : ""
						}`}
					>
						<ImageIcon size={13} />
						<span>2D Gallery</span>
					</button>
				</div>

				{/* 2D Gallery Filters (only when 2D tab selected) */}
				{stageTab === "2d" && (
					<>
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
								<span>Clear</span>
							</button>
						</div>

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
								<div className="flex items-center gap-1 shrink-0">
									<button
										type="button"
										disabled={downloadingBackdrop}
										onClick={() => void handleDownloadBackdrop()}
										title="Download this 2D scene image"
										aria-label="Download active gallery scene image"
										className="enikk-btn enikk-btn-sm shrink-0 !min-h-[24px] !px-1.5"
									>
										{downloadingBackdrop ? (
											<Loader2 size={12} className="animate-spin text-[var(--cyan)]" />
										) : (
											<Download size={12} className="text-[var(--cyan)]" />
										)}
									</button>
									<button
										type="button"
										onClick={handleClearBackdrop}
										title="Clear Backdrop (Return to Studio)"
										className="enikk-btn enikk-btn-sm shrink-0 !min-h-[24px] !px-1.5"
									>
										<X size={12} />
									</button>
								</div>
							</div>
						)}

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
					</>
				)}
			</div>

			{/* 3D Stages Tab Content */}
			{stageTab === "3d" ? (
				<div className="min-h-0 flex-1 overflow-y-auto p-2.5 flex flex-col gap-3">
					<div className="flex items-center justify-between gap-2">
						<span className="diamond-heading">Built-In 3D Stages</span>
						<button
							type="button"
							disabled={!is3DStageActive}
							onClick={() => selectStage3D(null)}
							className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10px] ${
								is3DStageActive ? "enikk-btn-danger" : ""
							}`}
						>
							<RotateCcw size={11} />
							<span>Studio Grid</span>
						</button>
					</div>

					{/* Built-In Procedural 3D Stage Cards */}
					<div className="grid grid-cols-2 gap-2">
						{BUILT_IN_STAGES_3D.map((st) => {
							const active =
								stage.background === "stage3d" && stage.stage3d.activeId === st.id;
							return (
								<button
									key={st.id}
									type="button"
									onClick={() => selectStage3D(st.id)}
									className={`cmd-item group relative flex flex-col overflow-hidden text-left ${
										active ? "is-selected" : ""
									}`}
								>
									<div
										className="relative h-14 w-full overflow-hidden border-b border-[var(--line)]"
										style={{
											background: `radial-gradient(circle at 25% 20%, ${st.accentColor}55, transparent 58%), linear-gradient(150deg, ${st.defaultFogColor}, #07090d)`,
										}}
									>
										<div
											className="absolute inset-x-0 bottom-0 h-5 opacity-45"
											style={{
												background: `repeating-linear-gradient(90deg, ${st.accentColor}40 0 1px, transparent 1px 12px)`,
											}}
										/>
										<span
											className="absolute left-1.5 bottom-1.5 h-2 w-2 rounded-full shadow"
											style={{ backgroundColor: st.accentColor }}
										/>
										{active && (
											<span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-[var(--accent)] px-1.5 py-[1px] text-[9px] font-bold uppercase text-[var(--accent-ink)] shadow">
												<Check size={9} />
												Active
											</span>
										)}
									</div>
									<div className="flex flex-col gap-0.5 p-2">
										<div className="truncate text-[11.5px] font-bold leading-tight text-[var(--text)]">
											{st.name}
										</div>
										<div className="line-clamp-2 text-[9.5px] leading-snug text-[var(--muted)]">
											{st.subtitle}
										</div>
									</div>
								</button>
							);
						})}
					</div>

					{/* Community 3D Stage Library (umadle.me mirror) */}
					<CommunityStageLibrary />

					{/* Multi-Game 3D Stage & Stage Pack Importer */}
					<div
						onDragOver={(e) => {
							e.preventDefault();
							setStageDragOver(true);
						}}
						onDragLeave={() => setStageDragOver(false)}
						onDrop={(e) => {
							e.preventDefault();
							e.stopPropagation();
							setStageDragOver(false);
							void handleImportStageFiles(e.dataTransfer.files);
						}}
						className={`rounded border border-dashed p-2.5 text-center transition ${
							stageDragOver
								? "border-[var(--accent)] bg-[var(--accent)]/10"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)]"
						}`}
					>
						<input
							ref={stageFileInputRef}
							type="file"
							accept=".glb,.gltf,.fbx,.obj,.zip,.chibistage"
							onChange={(e) => void handleImportStageFiles(e.target.files)}
							className="hidden"
						/>
						<button
							type="button"
							disabled={importingStage}
							onClick={() => stageFileInputRef.current?.click()}
							className="enikk-btn enikk-btn-sm enikk-btn-cyan w-full"
						>
							{importingStage ? (
								<Loader2 size={13} className="animate-spin" />
							) : (
								<Upload size={13} />
							)}
							<span>
								{importingStage ? "Importing 3D Stage..." : "Import 3D Stage / Pack"}
							</span>
						</button>
						<div className="mt-1.5 text-[10px] leading-snug text-[var(--muted)]">
							Any game <span className="enikk-mono">.glb/.fbx/.obj</span> or{" "}
							<span className="enikk-mono">.chibistage / .zip</span> pack. Auto-scaled &amp;
							grounded locally in browser.
						</div>
						{importStageErr && (
							<div className="mt-1.5 flex items-start gap-1.5 rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] p-1.5 text-left text-[10.5px] text-[var(--danger)]">
								<AlertTriangle size={12} className="mt-0.5 shrink-0" />
								<span>{importStageErr}</span>
							</div>
						)}
					</div>

					{/* Saved Custom 3D Stages */}
					{userStages.length > 0 && (
						<div className="flex flex-col gap-1.5">
							<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
								Imported 3D Stages ({userStages.length})
							</span>
							{userStages.map((st) => {
								const active =
									stage.background === "stage3d" && stage.stage3d.activeId === st.id;
								return (
									<div
										key={st.id}
										className={`cmd-item flex items-center justify-between gap-2 p-2 ${
											active ? "is-selected" : ""
										}`}
									>
										<button
											type="button"
											onClick={() => selectStage3D(st.id)}
											className="flex min-w-0 flex-1 items-center gap-2 text-left"
										>
											<span className="grid h-7 w-7 shrink-0 place-items-center rounded border border-[var(--cyan)]/40 bg-[var(--cyan-soft)] text-[var(--cyan)]">
												<Box size={13} />
											</span>
											<div className="min-w-0 flex-1">
												<div className="truncate text-[11.5px] font-bold text-[var(--text)]">
													{st.name}
												</div>
												<div className="enikk-mono flex items-center gap-1.5 text-[9.5px] text-[var(--muted)]">
													<span className="uppercase text-[var(--cyan)]">
														{st.format}
													</span>
													<span>· {st.game}</span>
													<span>· {formatStageSize(st.bytes)}</span>
												</div>
											</div>
										</button>
										<button
											type="button"
											title="Delete custom 3D stage"
											onClick={() => void handleDeleteUserStage(st.id)}
											className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[24px] !px-1.5"
										>
											<Trash2 size={11} />
										</button>
									</div>
								);
							})}
						</div>
					)}

					{/* Active 3D Stage Live Tuning */}
					{is3DStageActive && (
						<section className="enikk-subcard p-2.5 flex flex-col gap-2">
							<div className="flex items-center justify-between gap-2">
								<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--accent)]">
									3D Stage Tuning
								</span>
								<div className="flex items-center gap-2">
									<button
										type="button"
										disabled={downloadingStage}
										onClick={() => void handleDownloadActiveStage()}
										title="Download active 3D stage (.glb)"
										className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--cyan)] hover:underline disabled:opacity-50"
									>
										{downloadingStage ? (
											<Loader2 size={10} className="animate-spin" />
										) : (
											<Download size={10} />
										)}
										Download
									</button>
									<button
										type="button"
										onClick={() =>
											updateStage3D({
												scale: 1,
												floorOffset: 0,
												rotationY: 0,
												exposure: 1,
												fogDensity: 35,
											})
										}
										className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
									>
										<RotateCcw size={10} />
										Reset
									</button>
								</div>
							</div>

							{stage.stage3d.status === "loading" && (
								<div className="flex items-center gap-1.5 text-[11px] text-[var(--cyan)]">
									<Loader2 size={12} className="animate-spin" />
									<span>Loading 3D stage geometry...</span>
								</div>
							)}

							{stage.stage3d.status === "error" && stage.stage3d.error && (
								<div className="rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] p-1.5 text-[10.5px] text-[var(--danger)]">
									{stage.stage3d.error}
								</div>
							)}

							{activeSpawns.length > 1 && (
								<div className="flex flex-col gap-1">
									<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
										Stage Spawn Point
									</span>
									<select
										value={stage.stage3d.activeSpawnId ?? activeSpawns[0].id}
										onChange={(e) =>
											updateStage3D({ activeSpawnId: e.target.value })
										}
										className="enikk-select !min-h-[28px] !py-0.5 text-[11.5px]"
									>
										{activeSpawns.map((sp) => (
											<option key={sp.id} value={sp.id}>
												{sp.name}
											</option>
										))}
									</select>
								</div>
							)}

							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[10.5px]">
									<span className="text-[var(--muted)]">Scale</span>
									<span className="enikk-mono">{stage.stage3d.scale.toFixed(2)}×</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={0.25}
									max={3.5}
									step={0.05}
									value={stage.stage3d.scale}
									onChange={(e) =>
										updateStage3D({ scale: Number.parseFloat(e.target.value) })
									}
								/>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[10.5px]">
									<span className="text-[var(--muted)]">Floor Offset Y</span>
									<span className="enikk-mono">
										{stage.stage3d.floorOffset.toFixed(2)} m
									</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={-2}
									max={2}
									step={0.02}
									value={stage.stage3d.floorOffset}
									onChange={(e) =>
										updateStage3D({ floorOffset: Number.parseFloat(e.target.value) })
									}
								/>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[10.5px]">
									<span className="text-[var(--muted)]">Rotate Y</span>
									<span className="enikk-mono">{Math.round(stage.stage3d.rotationY)}°</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={-180}
									max={180}
									step={1}
									value={stage.stage3d.rotationY}
									onChange={(e) =>
										updateStage3D({ rotationY: Number.parseInt(e.target.value, 10) })
									}
								/>
							</div>

							<div className="flex flex-col gap-1">
								<div className="flex justify-between text-[10.5px]">
									<span className="text-[var(--muted)]">Stage Exposure</span>
									<span className="enikk-mono">{stage.stage3d.exposure.toFixed(2)}×</span>
								</div>
								<input
									type="range"
									className="enikk-range"
									min={0.35}
									max={2.0}
									step={0.05}
									value={stage.stage3d.exposure}
									onChange={(e) =>
										updateStage3D({ exposure: Number.parseFloat(e.target.value) })
									}
								/>
							</div>

							<div className="flex items-center justify-between gap-2 pt-1 border-t border-[var(--line)]">
								<button
									type="button"
									aria-pressed={stage.stage3d.fogEnabled}
									onClick={() =>
										updateStage3D({ fogEnabled: !stage.stage3d.fogEnabled })
									}
									className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-2 !text-[10px] ${
										stage.stage3d.fogEnabled ? "enikk-btn-cyan" : ""
									}`}
								>
									Fog: {stage.stage3d.fogEnabled ? "ON" : "OFF"}
								</button>
								<input
									type="color"
									disabled={!stage.stage3d.fogEnabled}
									value={stage.stage3d.fogColor}
									onChange={(e) => updateStage3D({ fogColor: e.target.value })}
									className="h-6 w-7 cursor-pointer rounded border border-[var(--card-border)] bg-transparent p-0.5 disabled:opacity-40"
								/>
								<input
									type="range"
									className="enikk-range flex-1"
									min={0}
									max={100}
									step={1}
									disabled={!stage.stage3d.fogEnabled}
									value={stage.stage3d.fogDensity}
									onChange={(e) =>
										updateStage3D({ fogDensity: Number.parseInt(e.target.value, 10) })
									}
								/>
							</div>
						</section>
					)}
				</div>
			) : (
				/* 2D NIKKE Gallery Grid */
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
								<span>Click any scene to set 2D backdrop</span>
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
			)}
		</div>
	);
}
