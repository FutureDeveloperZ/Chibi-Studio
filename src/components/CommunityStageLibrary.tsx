import { Box, Check, Globe2, Loader2, RefreshCw, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
	fetchLibraryStageIndex,
	libraryStageAssetUrl,
	libraryStageFogColor,
	libraryStageFogDensity,
	libraryStageId,
	type LibraryStageEntry,
	type LibraryStageIndex,
} from "../services/chibiLibrary";
import { useStudioStore } from "../store/useStudioStore";

const PAGE_SIZE = 24;

function formatSize(bytes: number): string {
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function LibraryStageCard({
	entry,
	active,
	busy,
	onSelect,
}: {
	entry: LibraryStageEntry;
	active: boolean;
	busy: boolean;
	onSelect: (entry: LibraryStageEntry) => void;
}) {
	const [thumbFailed, setThumbFailed] = useState(false);
	const thumbUrl = entry.thumb ? libraryStageAssetUrl(entry.thumb, entry) : null;

	return (
		<button
			type="button"
			onClick={() => onSelect(entry)}
			title={`${entry.name} — ${entry.game}`}
			className={`cmd-item group relative flex flex-col overflow-hidden text-left ${
				active ? "is-selected" : ""
			}`}
		>
			<div className="relative aspect-video w-full overflow-hidden bg-[var(--panel-subtle)]">
				{thumbUrl && !thumbFailed ? (
					<img
						src={thumbUrl}
						alt={entry.name}
						loading="lazy"
						decoding="async"
						onError={() => setThumbFailed(true)}
						className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.05]"
					/>
				) : (
					<div className="grid h-full w-full place-items-center bg-gradient-to-br from-[var(--panel-subtle)] to-[var(--panel)] text-[var(--muted)]">
						<Box size={20} />
					</div>
				)}

				{busy && (
					<span className="absolute inset-0 grid place-items-center bg-black/45 text-[var(--accent)]">
						<Loader2 size={18} className="animate-spin" />
					</span>
				)}

				{active && (
					<span className="absolute right-1.5 top-1.5 inline-flex items-center gap-0.5 rounded bg-[var(--accent)] px-1.5 py-[1px] text-[9px] font-bold uppercase text-[var(--accent-ink)] shadow">
						<Check size={9} />
						Active
					</span>
				)}
			</div>
			<div className="flex flex-col gap-0.5 p-1.5">
				<div className="truncate text-[11px] font-bold leading-tight text-[var(--text)]">
					{entry.name}
				</div>
				<div className="flex items-center justify-between gap-1 text-[9px] leading-tight text-[var(--muted)]">
					<span className="truncate text-[var(--cyan)]">{entry.game}</span>
					<span className="enikk-mono shrink-0">{formatSize(entry.bytes)}</span>
				</div>
			</div>
		</button>
	);
}

export function CommunityStageLibrary() {
	const stage = useStudioStore((s) => s.stage);
	const selectStage3D = useStudioStore((s) => s.selectStage3D);
	const updateStage3D = useStudioStore((s) => s.updateStage3D);

	const [index, setIndex] = useState<LibraryStageIndex | null>(null);
	const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
	const [loadError, setLoadError] = useState<string | null>(null);
	const [query, setQuery] = useState("");
	const [game, setGame] = useState("");
	const [quickFilter, setQuickFilter] = useState<"all" | "nikke" | "dioramas">("all");
	const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

	const loadIndex = useCallback(async (force = false) => {
		setStatus("loading");
		setLoadError(null);
		try {
			const data = await fetchLibraryStageIndex(force);
			setIndex(data);
			setStatus("ready");
		} catch (err) {
			setStatus("error");
			setLoadError(err instanceof Error ? err.message : "Could not reach the community library");
		}
	}, []);

	useEffect(() => {
		if (status === "idle") void loadIndex(false);
	}, [status, loadIndex]);

	const games = useMemo(() => {
		if (!index) return [] as { name: string; count: number }[];
		const counts = new Map<string, number>();
		for (const s of index.stages) {
			counts.set(s.game, (counts.get(s.game) ?? 0) + 1);
		}
		return Array.from(counts.entries())
			.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
			.map(([name, count]) => ({ name, count }));
	}, [index]);

	const dioramaCount = useMemo(() => {
		if (!index) return 0;
		return index.stages.filter(
			(s) =>
				s.name.toLowerCase().includes("diorama") ||
				s.id.includes("diorama"),
		).length;
	}, [index]);

	const nikkeCount = useMemo(() => {
		if (!index) return 0;
		return index.stages.filter((s) => s.game === "GODDESS OF VICTORY: NIKKE").length;
	}, [index]);

	const filtered = useMemo(() => {
		if (!index) return [] as LibraryStageEntry[];
		const q = query.trim().toLowerCase();
		return index.stages
			.filter((s) => {
				if (quickFilter === "nikke" && s.game !== "GODDESS OF VICTORY: NIKKE") return false;
				if (
					quickFilter === "dioramas" &&
					!s.name.toLowerCase().includes("diorama") &&
					!s.id.includes("diorama")
				) {
					return false;
				}
				if (game && s.game !== game) return false;
				if (!q) return true;
				return (
					s.name.toLowerCase().includes(q) ||
					s.id.toLowerCase().includes(q) ||
					s.game.toLowerCase().includes(q) ||
					(s.credit ?? "").toLowerCase().includes(q)
				);
			})
			.sort((a, b) => a.name.localeCompare(b.name));
	}, [index, game, query, quickFilter]);

	useEffect(() => {
		setVisibleCount(PAGE_SIZE);
	}, [game, query, quickFilter]);

	const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);
	const activeId = stage.stage3d.activeId;
	const activeLoading = stage.background === "stage3d" && stage.stage3d.status === "loading";

	const handleSelect = (entry: LibraryStageEntry) => {
		const id = libraryStageId(entry.id);
		selectStage3D(id);
		updateStage3D({
			scale: 1,
			floorOffset: 0,
			rotationY: 0,
			activeSpawnId: null,
			exposure: typeof entry.exposure === "number" ? entry.exposure : 1,
			fogColor: libraryStageFogColor(entry),
			fogDensity: libraryStageFogDensity(entry),
		});
	};

	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2">
				<span className="diamond-heading">
					<Globe2 size={13} className="text-[var(--cyan)]" />
					Community 3D Stages
					{status === "ready" && index && (
						<span className="enikk-mono font-normal text-[var(--muted)]">
							({index.count})
						</span>
					)}
				</span>
				{status === "ready" && (
					<button
						type="button"
						title="Refresh stage catalogue"
						onClick={() => void loadIndex(true)}
						className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
					>
						<RefreshCw size={10} />
						Refresh
					</button>
				)}
			</div>

			<div className="text-[10px] leading-snug text-[var(--muted)]">
				Hundreds of game stages from{" "}
				<span className="enikk-mono">umadle.me</span> — Nintendo, Mario Kart, Zelda, Dark
				Souls, GTA, CS, Overwatch, Final Fantasy, Resident Evil &amp; more. Streamed on demand
				for the session; nothing is stored on the server.
			</div>

			{status === "loading" && !index && (
				<div className="flex items-center gap-2 rounded border border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-2 text-[11px] text-[var(--muted)]">
					<Loader2 size={13} className="animate-spin text-[var(--cyan)]" />
					<span>Loading community stage catalogue...</span>
				</div>
			)}

			{status === "error" && (
				<div className="flex items-center justify-between gap-2 rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] px-2.5 py-2 text-[10.5px] text-[var(--danger)]">
					<span>{loadError ?? "Community stage library is unavailable right now."}</span>
					<button
						type="button"
						onClick={() => void loadIndex(true)}
						className="enikk-btn enikk-btn-sm shrink-0 !min-h-[24px] !px-2 !text-[10px]"
					>
						Retry
					</button>
				</div>
			)}

			{index && (
				<>
					<div className="flex flex-col gap-1.5">
						<div className="grid grid-cols-3 gap-1">
							<button
								type="button"
								onClick={() => {
									setQuickFilter("all");
									setGame("");
								}}
								className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
									quickFilter === "all" && !game ? "enikk-btn-cyan" : ""
								}`}
							>
								All ({index.stages.length})
							</button>
							<button
								type="button"
								onClick={() => {
									setQuickFilter("nikke");
									setGame("");
								}}
								className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
									quickFilter === "nikke" ? "enikk-btn-accent" : ""
								}`}
							>
								NIKKE ({nikkeCount})
							</button>
							<button
								type="button"
								onClick={() => {
									setQuickFilter("dioramas");
									setGame("");
								}}
								className={`enikk-btn enikk-btn-sm !min-h-[24px] !px-1 !text-[10px] ${
									quickFilter === "dioramas" ? "enikk-btn-accent" : ""
								}`}
							>
								Dioramas ({dioramaCount})
							</button>
						</div>
						<div className="relative">
							<Search
								size={13}
								className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--muted)]"
							/>
							<input
								type="text"
								value={query}
								onChange={(e) => setQuery(e.target.value)}
								placeholder="Search stages, games, or credits..."
								className="enikk-input !min-h-[30px] !py-1 !pl-8 !pr-7 text-[12px]"
							/>
							{query && (
								<button
									type="button"
									onClick={() => setQuery("")}
									aria-label="Clear stage search"
									className="absolute right-2 top-1/2 -translate-y-1/2 text-[var(--muted)] hover:text-[var(--text)]"
								>
									<X size={13} />
								</button>
							)}
						</div>
						<select
							value={game}
							onChange={(e) => {
								setGame(e.target.value);
								if (e.target.value) setQuickFilter("all");
							}}
							className="enikk-select !min-h-[28px] !py-0.5 text-[11.5px]"
						>
							<option value="">All Games ({index.stages.length})</option>
							{games.map((g) => (
								<option key={g.name} value={g.name}>
									{g.name} ({g.count})
								</option>
							))}
						</select>
					</div>

					{filtered.length === 0 ? (
						<div className="rounded border border-dashed border-[var(--card-border)] bg-[var(--panel-subtle)] px-2.5 py-2 text-center text-[10.5px] text-[var(--muted)]">
							No community stages match your filters.
						</div>
					) : (
						<div className="grid grid-cols-2 gap-2">
							{visible.map((entry) => {
								const id = libraryStageId(entry.id);
								const active = stage.background === "stage3d" && activeId === id;
								return (
									<LibraryStageCard
										key={entry.id}
										entry={entry}
										active={active}
										busy={active && activeLoading}
										onSelect={handleSelect}
									/>
								);
							})}
						</div>
					)}

					{visible.length < filtered.length && (
						<button
							type="button"
							onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}
							className="enikk-btn enikk-btn-sm enikk-btn-cyan w-full"
						>
							<span>
								Show more stages ({visible.length}/{filtered.length})
							</span>
						</button>
					)}
				</>
			)}
		</div>
	);
}
