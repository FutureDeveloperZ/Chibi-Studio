import { CloudDownload, Globe2, Loader2, Play, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
	fetchLibraryDanceIndex,
	importLibraryDance,
	libraryDanceFile,
	libraryDanceId,
	type LibraryDanceEntry,
	type LibraryDanceIndex,
} from "../services/chibiLibrary";
import { useStudioStore } from "../store/useStudioStore";
import type { CustomDanceEntry } from "../types/studio";

const PAGE_SIZE = 48;

const SOURCE_ORDER: Record<string, number> = {
	fortnite: 0,
	pubg: 1,
	ffxiv: 2,
	mixamo: 3,
	misc: 4,
	uma: 5,
};

interface FilterChip {
	key: string;
	label: string;
}

const FILTER_CHIPS: FilterChip[] = [
	{ key: "all", label: "All" },
	{ key: "fortnite", label: "Fortnite" },
	{ key: "pubg", label: "PUBG" },
	{ key: "ffxiv", label: "FFXIV" },
	{ key: "mixamo", label: "Mixamo" },
	{ key: "misc", label: "Misc" },
	{ key: "uma", label: "Uma Musume" },
	{ key: "emotes", label: "Emotes" },
];

function formatSize(bytes?: number): string {
	if (!bytes) return "";
	if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function groupBadge(entry: LibraryDanceEntry): string {
	switch (entry.group) {
		case "intro":
			return "Intro";
		case "variant":
			return "Variant";
		case "clip":
			return "Clip";
		case "emote":
			return entry.idle ? "Idle" : "Emote";
		default:
			return "Loop";
	}
}

function matchesQuery(entry: LibraryDanceEntry, q: string): boolean {
	if (!q) return true;
	return (
		entry.name.toLowerCase().includes(q) ||
		entry.id.toLowerCase().includes(q) ||
		entry.source.toLowerCase().includes(q) ||
		entry.group.toLowerCase().includes(q)
	);
}

export function CommunityDanceLibrary({
	query,
	activeMotionId,
	onActivate,
}: {
	query: string;
	activeMotionId: string;
	onActivate: (meta: CustomDanceEntry) => void;
}) {
	const userDances = useStudioStore((s) => s.userDances);
	const addUserDance = useStudioStore((s) => s.addUserDance);

	const [index, setIndex] = useState<LibraryDanceIndex | null>(null);
	const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");
	const [loadError, setLoadError] = useState<string | null>(null);
	const [chip, setChip] = useState<string>("all");
	const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
	const [loadingId, setLoadingId] = useState<string | null>(null);
	const [actionError, setActionError] = useState<string | null>(null);

	const loadIndex = useCallback(async (force = false) => {
		setStatus("loading");
		setLoadError(null);
		try {
			const data = await fetchLibraryDanceIndex(force);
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

	const allEntries = useMemo(() => {
		if (!index) return [] as LibraryDanceEntry[];
		const dances = index.dances.filter((d) => libraryDanceFile(d));
		const emotes = index.emotes.filter((e) => libraryDanceFile(e));
		return [...dances, ...emotes];
	}, [index]);

	const counts = useMemo(() => {
		const c: Record<string, number> = { all: allEntries.length, emotes: 0 };
		for (const e of allEntries) {
			if (e.group === "emote") {
				c.emotes = (c.emotes ?? 0) + 1;
				c.uma = (c.uma ?? 0) + 1;
			} else {
				c[e.sourceKey] = (c[e.sourceKey] ?? 0) + 1;
			}
		}
		for (const key of ["fortnite", "pubg", "ffxiv", "mixamo", "misc", "uma"]) {
			c[key] = c[key] ?? 0;
		}
		return c;
	}, [allEntries]);

	const filtered = useMemo(() => {
		const q = query.trim().toLowerCase();
		const out = allEntries.filter((e) => {
			if (chip === "emotes") {
				if (e.group !== "emote") return false;
			} else if (chip === "uma") {
				if (e.sourceKey !== "uma") return false;
			} else if (chip !== "all") {
				if (e.group === "emote" || e.sourceKey !== chip) return false;
			}
			return matchesQuery(e, q);
		});
		if (chip === "all") {
			out.sort((a, b) => {
				const ga = a.group === "emote" ? 1 : 0;
				const gb = b.group === "emote" ? 1 : 0;
				if (ga !== gb) return ga - gb;
				const sa = SOURCE_ORDER[a.sourceKey] ?? 9;
				const sb = SOURCE_ORDER[b.sourceKey] ?? 9;
				if (sa !== sb) return sa - sb;
				return a.name.localeCompare(b.name);
			});
		}
		return out;
	}, [allEntries, chip, query]);

	const visible = useMemo(() => filtered.slice(0, visibleCount), [filtered, visibleCount]);

	useEffect(() => {
		setVisibleCount(PAGE_SIZE);
	}, [chip, query]);

	const handlePlay = async (entry: LibraryDanceEntry) => {
		if (loadingId) return;
		setLoadingId(entry.id);
		setActionError(null);
		try {
			const meta = await importLibraryDance(entry);
			addUserDance(meta);
			onActivate(meta);
		} catch (err) {
			setActionError(
				err instanceof Error ? err.message : "Failed to load library motion",
			);
		} finally {
			setLoadingId(null);
		}
	};

	const totalReady = counts.all ?? 0;

	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2">
				<span className="inline-flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
					<Globe2 size={12} />
					Community Library
					{status === "ready" && (
						<span className="enikk-mono font-normal text-[var(--muted)]">
							({totalReady})
						</span>
					)}
				</span>
				{status === "ready" && (
					<button
						type="button"
						title="Refresh library catalogue"
						onClick={() => void loadIndex(true)}
						className="inline-flex items-center gap-1 text-[10px] font-bold uppercase text-[var(--muted)] hover:text-[var(--accent)]"
					>
						<RefreshCw size={10} />
						Refresh
					</button>
				)}
			</div>

			<div className="text-[10px] leading-snug text-[var(--muted)]">
				Fortnite, PUBG, FFXIV, Mixamo &amp; Uma Musume dances + emotes mirrored from{" "}
				<span className="enikk-mono">umadle.me</span>. Loaded on demand into your browser —
				nothing is uploaded.
			</div>

			{status === "loading" && !index && (
				<div className="flex items-center gap-2 rounded border border-[var(--line)] bg-[var(--panel-subtle)] px-2.5 py-2 text-[11px] text-[var(--muted)]">
					<Loader2 size={13} className="animate-spin text-[var(--cyan)]" />
					<span>Loading community catalogue...</span>
				</div>
			)}

			{status === "error" && (
				<div className="flex items-center justify-between gap-2 rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] px-2.5 py-2 text-[10.5px] text-[var(--danger)]">
					<span>{loadError ?? "Community library is unavailable right now."}</span>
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
					{/* Source / category filter chips */}
					<div className="flex flex-wrap gap-1">
						{FILTER_CHIPS.map((c) => {
							const count = counts[c.key] ?? 0;
							if (c.key !== "all" && count === 0) return null;
							const active = chip === c.key;
							return (
								<button
									key={c.key}
									type="button"
									onClick={() => setChip(c.key)}
									className={`shrink-0 rounded border px-1.5 py-[2px] text-[9.5px] font-bold uppercase tracking-wide transition ${
										active
											? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
											: "border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
									}`}
								>
									{c.label} ({count})
								</button>
							);
						})}
					</div>

					{actionError && (
						<div className="rounded border border-[var(--danger)]/60 bg-[var(--danger-soft)] px-2 py-1.5 text-[10.5px] text-[var(--danger)]">
							{actionError}
						</div>
					)}

					{filtered.length === 0 ? (
						<div className="rounded border border-dashed border-[var(--card-border)] bg-[var(--panel-subtle)] px-2.5 py-2 text-center text-[10.5px] text-[var(--muted)]">
							No library motions match {query.trim() ? `"${query.trim()}"` : "this filter"}.
						</div>
					) : (
						<div className="grid grid-cols-2 gap-1.5">
							{visible.map((entry) => {
								const targetId = libraryDanceId(entry.id);
								const active =
									activeMotionId === targetId ||
									userDances.some((d) => d.id === targetId && d.id === activeMotionId);
								const busy = loadingId === entry.id;
								const disabled = Boolean(loadingId);
								return (
									<button
										key={`${entry.group}:${entry.id}`}
										type="button"
										disabled={disabled && !busy}
										onClick={() => void handlePlay(entry)}
										title={`${entry.name} — ${entry.source}`}
										className={`cmd-item group relative flex flex-col gap-1 p-2 text-left ${
											active ? "is-selected" : ""
										} ${disabled && !busy ? "opacity-50" : ""}`}
									>
										<div className="flex items-start justify-between gap-1">
											<div className="min-w-0 flex-1">
												<div className="flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider text-[var(--cyan)]">
													<span className="truncate">{entry.source}</span>
													<span className="text-[var(--muted)]">·</span>
													<span className="shrink-0 text-[var(--muted)]">
														{groupBadge(entry)}
													</span>
												</div>
												<div className="line-clamp-2 text-[11.5px] font-bold leading-tight text-[var(--text)]">
													{entry.name}
												</div>
											</div>
											<span
												className={`grid h-5 w-5 shrink-0 place-items-center rounded border ${
													busy
														? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]"
														: "border-[var(--cyan)]/40 bg-[var(--cyan-soft)] text-[var(--cyan)]"
												}`}
											>
												{busy ? (
													<Loader2 size={11} className="animate-spin" />
												) : (
													<Play size={10} />
												)}
											</span>
										</div>

										{typeof entry.energy === "number" && (
											<div className="h-1 w-full overflow-hidden rounded-full bg-[var(--panel-subtle)]">
												<div
													className="h-full rounded-full bg-gradient-to-r from-[var(--cyan)] to-[var(--accent)]"
													style={{
														width: `${Math.round(
															Math.max(0, Math.min(1, entry.energy)) * 100,
														)}%`,
													}}
												/>
											</div>
										)}

										<div className="enikk-mono flex items-center justify-between text-[9px] text-[var(--muted)]">
											<span className="truncate">{busy ? "Loading..." : entry.id}</span>
											{entry.bytes ? (
												<span className="shrink-0">{formatSize(entry.bytes)}</span>
											) : null}
										</div>
									</button>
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
							<CloudDownload size={12} />
							<span>
								Show more ({visible.length}/{filtered.length})
							</span>
						</button>
					)}
				</>
			)}
		</div>
	);
}
