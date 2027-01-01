import {
	Check,
	Loader2,
	Music2,
	Play,
	Search,
	Square,
	Trash2,
	Upload,
	Users,
	X,
} from "lucide-react";
import { type ChangeEvent, useMemo, useRef, useState } from "react";
import { BUILT_IN_DANCES } from "../../engine/BuiltInDances";
import { deleteUserDanceRecord } from "../../services/customAssetStore";
import {
	applyMobileDance,
	importAndApplyMobileDance,
	type MobileDanceScope,
	stopMobileDance,
} from "../../services/mobileQuickActions";
import { useStudioStore } from "../../store/useStudioStore";
import type { CustomDanceEntry } from "../../types/studio";
import { CommunityDanceLibrary } from "../CommunityDanceLibrary";

type DanceTab = "builtin" | "community" | "mine";

function formatDuration(sec: number): string {
	return `${Math.max(0.1, sec).toFixed(1)}s`;
}

export function MobileDanceSheet({
	onNotify,
}: {
	onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const userDances = useStudioStore((s) => s.userDances);
	const removeUserDance = useStudioStore((s) => s.removeUserDance);

	const [tab, setTab] = useState<DanceTab>("builtin");
	const [query, setQuery] = useState("");
	const [scope, setScope] = useState<MobileDanceScope>("active");
	const [importing, setImporting] = useState(false);
	const fileInputRef = useRef<HTMLInputElement>(null);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const activeMotionId = activeSlot?.motion ?? "";
	const hasSquad = slots.length > 1;
	const effectiveScope: MobileDanceScope = hasSquad ? scope : "active";

	const activeDance = useMemo(
		() =>
			BUILT_IN_DANCES.find((d) => d.id === activeMotionId) ??
			userDances.find((d) => d.id === activeMotionId) ??
			null,
		[activeMotionId, userDances],
	);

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

	const handleSelectDance = (dance: CustomDanceEntry) => {
		applyMobileDance(dance, effectiveScope);
		onNotify(
			effectiveScope === "squad" ? `Squad dancing: ${dance.name}` : `Dancing: ${dance.name}`,
			"ok",
		);
	};

	const handleStopDance = () => {
		stopMobileDance(effectiveScope);
		onNotify(effectiveScope === "squad" ? "Squad returned to idle" : "Returned to idle", "ok");
	};

	const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		setImporting(true);
		try {
			const meta = await importAndApplyMobileDance(file, effectiveScope);
			setTab("mine");
			onNotify(`Loaded ${meta.name}`, "ok");
		} catch (err) {
			onNotify(err instanceof Error ? err.message : "Could not load dance file", "error");
		} finally {
			setImporting(false);
			if (fileInputRef.current) fileInputRef.current.value = "";
		}
	};

	const handleDeleteUserDance = async (dance: CustomDanceEntry) => {
		await deleteUserDanceRecord(dance.id);
		removeUserDance(dance.id);
		onNotify(`Removed ${dance.name}`, "ok");
	};

	return (
		<div className="flex flex-col gap-3">
			{/* Active Dance Status + Scope */}
			<div className="flex items-center justify-between gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--panel-subtle)] px-3 py-2.5">
				<div className="min-w-0 flex-1">
					<div className="truncate text-[13px] font-bold text-[var(--text)]">
						{activeDance ? activeDance.name : "Standing idle"}
					</div>
					<div className="enikk-mono text-[11px] text-[var(--muted)]">
						{activeDance
							? `${activeDance.bpm} BPM · ${formatDuration(activeDance.duration)}`
							: "Pick a dance below to start"}
					</div>
				</div>

				<div className="flex shrink-0 items-center gap-1.5">
					{hasSquad && (
						<button
							type="button"
							onClick={() => setScope(scope === "squad" ? "active" : "squad")}
							aria-pressed={scope === "squad"}
							className={`enikk-btn enikk-btn-sm !min-h-[34px] !rounded-[8px] ${
								scope === "squad" ? "enikk-btn-cyan" : ""
							}`}
						>
							<Users size={13} />
							<span>{scope === "squad" ? "All" : `#${activeSlot?.id ?? 1}`}</span>
						</button>
					)}

					{activeDance && (
						<button
							type="button"
							onClick={handleStopDance}
							className="enikk-btn enikk-btn-sm !min-h-[34px] !rounded-[8px]"
							aria-label="Stop dance"
						>
							<Square size={12} />
							<span>Stop</span>
						</button>
					)}
				</div>
			</div>

			{/* Search + Upload */}
			<div className="flex items-center gap-2">
				<div className="relative min-w-0 flex-1">
					<Search
						size={15}
						className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[var(--muted)]"
					/>
					<input
						type="search"
						value={query}
						onChange={(e) => setQuery(e.target.value)}
						placeholder="Search dances or BPM..."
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

				<input
					ref={fileInputRef}
					type="file"
					accept=".vmd,.bvh,.fbx,.glb,.gltf"
					onChange={(e) => void handleFileChange(e)}
					className="hidden"
				/>
				<button
					type="button"
					onClick={() => fileInputRef.current?.click()}
					disabled={importing}
					className="enikk-btn !min-h-[40px] shrink-0 !rounded-[10px] !px-3"
					title="Import custom dance file (.vmd, .bvh, .fbx, .glb)"
				>
					{importing ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />}
					<span>Import</span>
				</button>
			</div>

			{/* Source Tabs */}
			<div className="mobile-seg-tabs" role="tablist" aria-label="Dance collections">
				<button
					type="button"
					role="tab"
					aria-selected={tab === "builtin"}
					onClick={() => setTab("builtin")}
					className="mobile-seg-tab"
				>
					Built-in ({BUILT_IN_DANCES.length})
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "community"}
					onClick={() => setTab("community")}
					className="mobile-seg-tab"
				>
					Community
				</button>
				<button
					type="button"
					role="tab"
					aria-selected={tab === "mine"}
					onClick={() => setTab("mine")}
					className="mobile-seg-tab"
				>
					My Dances{userDances.length > 0 ? ` (${userDances.length})` : ""}
				</button>
			</div>

			{/* Tab Content */}
			{tab === "builtin" && (
				<div className="flex flex-col gap-2">
					{filteredBuiltIn.length === 0 ? (
						<p className="py-6 text-center text-[13px] text-[var(--muted)]">
							No built-in dances match “{query}”.
						</p>
					) : (
						filteredBuiltIn.map((dance) => {
							const isActive = activeMotionId === dance.id;
							return (
								<button
									key={dance.id}
									type="button"
									onClick={() => handleSelectDance(dance)}
									className={`mobile-action-card ${isActive ? "is-selected" : ""}`}
								>
									<div className="min-w-0 flex-1">
										<div className="truncate text-[14px] font-bold">{dance.name}</div>
										<div className="mt-0.5 flex items-center gap-2 text-[11.5px] text-[var(--muted)]">
											<span className="enikk-mono">{dance.bpm} BPM</span>
											<span>·</span>
											<span className="enikk-mono">{formatDuration(dance.duration)}</span>
											{dance.tags[0] && (
												<>
													<span>·</span>
													<span className="truncate">{dance.tags[0]}</span>
												</>
											)}
										</div>
									</div>
									<span
										className={`inline-grid h-9 w-9 shrink-0 place-items-center rounded-full ${
											isActive
												? "bg-[var(--accent)] text-[var(--accent-ink)]"
												: "bg-[var(--panel)] text-[var(--text)] border border-[var(--line)]"
										}`}
									>
										{isActive ? <Check size={16} /> : <Play size={15} className="translate-x-[1px]" />}
									</span>
								</button>
							);
						})
					)}
				</div>
			)}

			{tab === "community" && (
				<CommunityDanceLibrary
					query={query}
					activeMotionId={activeMotionId}
					onActivate={handleSelectDance}
				/>
			)}

			{tab === "mine" && (
				<div className="flex flex-col gap-2">
					{filteredUser.length === 0 ? (
						<div className="flex flex-col items-center gap-3 rounded-[10px] border border-dashed border-[var(--card-border)] bg-[var(--panel-subtle)] px-4 py-7 text-center">
							<Music2 size={24} className="text-[var(--accent)]" />
							<div className="text-[13.5px] font-bold text-[var(--text)]">
								{userDances.length === 0 ? "No imported dances yet" : `No imported dances match “${query}”`}
							</div>
							<p className="m-0 max-w-[260px] text-[12px] text-[var(--muted)]">
								Import a VMD, BVH, FBX, or GLB dance file from your phone to play it on any chibi.
							</p>
							<button
								type="button"
								onClick={() => fileInputRef.current?.click()}
								disabled={importing}
								className="enikk-btn enikk-btn-accent !min-h-[40px] !rounded-[10px] !px-4"
							>
								<Upload size={15} />
								<span>Import dance file</span>
							</button>
						</div>
					) : (
						filteredUser.map((dance) => {
							const isActive = activeMotionId === dance.id;
							return (
								<div
									key={dance.id}
									className={`mobile-action-card !p-2 ${isActive ? "is-selected" : ""}`}
								>
									<button
										type="button"
										onClick={() => handleSelectDance(dance)}
										className="flex min-w-0 flex-1 items-center gap-3 bg-transparent border-0 p-1 text-left text-inherit"
									>
										<span
											className={`inline-grid h-9 w-9 shrink-0 place-items-center rounded-full ${
												isActive
													? "bg-[var(--accent)] text-[var(--accent-ink)]"
													: "bg-[var(--panel)] text-[var(--text)] border border-[var(--line)]"
											}`}
										>
											{isActive ? <Check size={16} /> : <Play size={15} className="translate-x-[1px]" />}
										</span>
										<div className="min-w-0 flex-1">
											<div className="truncate text-[14px] font-bold">{dance.name}</div>
											<div className="enikk-mono text-[11px] text-[var(--muted)]">
												{dance.format.toUpperCase()} · {formatDuration(dance.duration)}
											</div>
										</div>
									</button>
									<button
										type="button"
										onClick={() => void handleDeleteUserDance(dance)}
										aria-label={`Remove ${dance.name}`}
										className="inline-grid h-9 w-9 shrink-0 place-items-center rounded-[8px] border border-transparent text-[var(--muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
									>
										<Trash2 size={15} />
									</button>
								</div>
							);
						})
					)}
				</div>
			)}
		</div>
	);
}
