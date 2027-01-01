import {
	ArrowLeftRight,
	Box,
	ChevronDown,
	Dices,
	Download,
	Loader2,
	Lock,
	Music2,
	Plus,
	RotateCcw,
	Sparkles,
	Swords,
	Unlock,
	User,
} from "lucide-react";
import { useState } from "react";
import { getBuiltInDanceMeta, isCustomDanceId } from "../engine/BuiltInDances";
import { downloadNikkeModelGlb } from "../services/assetDownload";
import { createDefaultPartSwap, useStudioStore } from "../store/useStudioStore";
import type { PartSourceKind, PartSwapConfig } from "../types/studio";
import { AxisSliders } from "./AxisSliders";

const PART_SOURCES: { id: PartSourceKind; label: string }[] = [
	{ id: "actorA", label: "Actor A" },
	{ id: "motionB", label: "Motion B" },
	{ id: "donorC", label: "Donor C" },
	{ id: "hidden", label: "Hidden" },
];

function PortraitMedallion({
	actorId,
	size = "md",
}: {
	actorId: string;
	size?: "sm" | "md";
}) {
	const variant = useStudioStore((s) => s.variantMap[actorId]);
	const localModel = useStudioStore((s) => s.localModels[actorId]);
	const userDances = useStudioStore((s) => s.userDances);
	const [fallback, setFallback] = useState(false);

	const dim = size === "sm" ? "w-7 h-7" : "w-10 h-10";

	if (isCustomDanceId(actorId)) {
		const dance =
			getBuiltInDanceMeta(actorId) ?? userDances.find((d) => d.id === actorId);
		return (
			<div
				className={`${dim} rounded-md border border-[var(--cyan)]/50 bg-[var(--cyan-soft)] grid place-items-center text-[var(--cyan)] shrink-0`}
				title={dance?.name ?? "Custom Dance"}
			>
				<Music2 className={size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"} />
			</div>
		);
	}

	if (actorId.startsWith("local:")) {
		return (
			<div
				className={`${dim} rounded-md border border-[var(--card-border)] bg-[var(--panel)] grid place-items-center text-[var(--cyan)] shrink-0`}
				title={localModel?.name ?? actorId}
			>
				<Box className={size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"} />
			</div>
		);
	}

	const src = variant ? (fallback ? variant.thumbFallbackUrl : variant.thumbUrl) : "";

	return (
		<div
			className={`${dim} rounded-md overflow-hidden border border-[var(--card-border)] bg-[var(--panel)] shrink-0 relative`}
			style={variant?.colorPrimary ? { borderColor: variant.colorPrimary } : undefined}
		>
			{src ? (
				<img
					src={src}
					alt={variant?.name ?? actorId}
					className="w-full h-full object-cover object-top"
					loading="lazy"
					onError={() => {
						if (!fallback) setFallback(true);
					}}
				/>
			) : (
				<div className="w-full h-full grid place-items-center text-[var(--muted)]">
					<User className={size === "sm" ? "w-3.5 h-3.5" : "w-4 h-4"} />
				</div>
			)}
		</div>
	);
}

interface PartSourceEditorProps {
	title: string;
	icon: "weapon" | "accessory";
	config: PartSwapConfig;
	onUpdate: (patch: Partial<PartSwapConfig>) => void;
}

function PartSourceEditor({ title, icon, config, onUpdate }: PartSourceEditorProps) {
	const variants = useStudioStore((s) => s.variants);
	const variantMap = useStudioStore((s) => s.variantMap);
	const [donorSearch, setDonorSearch] = useState("");

	const isSwapped = config.source === "motionB" || config.source === "donorC";

	const filteredDonors = donorSearch.trim()
		? variants
				.filter((v) => v.searchText.includes(donorSearch.trim().toLowerCase()))
				.slice(0, 60)
		: variants.slice(0, 60);

	const selectedDonor = config.donorId ? variantMap[config.donorId] : null;

	return (
		<div className="flex flex-col gap-1.5 pt-2 border-t border-[var(--line)]">
			<div className="flex items-center justify-between gap-2">
				<span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
					{icon === "weapon" ? (
						<Swords className="w-3.5 h-3.5 text-[var(--accent)]" />
					) : (
						<Sparkles className="w-3.5 h-3.5 text-[var(--cyan)]" />
					)}
					{title}
				</span>
				{selectedDonor && config.source === "donorC" && (
					<span className="text-[10.5px] text-[var(--cyan)] truncate max-w-[140px]">
						{selectedDonor.name}
					</span>
				)}
			</div>

			<div className="grid grid-cols-4 gap-1">
				{PART_SOURCES.map((opt) => {
					const active = config.source === opt.id;
					return (
						<button
							key={opt.id}
							type="button"
							onClick={() => {
								if (opt.id === "donorC" && !config.donorId && variants.length > 0) {
									onUpdate({ source: opt.id, donorId: variants[0].id });
								} else {
									onUpdate({ source: opt.id });
								}
							}}
							className={`enikk-btn enikk-btn-sm !px-1 !min-h-[26px] !text-[10.5px] ${
								active
									? opt.id === "hidden"
										? "enikk-btn-danger"
										: "enikk-btn-cyan"
									: ""
							}`}
						>
							{opt.label}
						</button>
					);
				})}
			</div>

			{config.source === "donorC" && (
				<div className="flex flex-col gap-1 mt-0.5">
					<input
						type="search"
						className="enikk-input !min-h-[28px] !py-1 !text-[12px]"
						placeholder="Filter donor Nikke..."
						value={donorSearch}
						onChange={(e) => setDonorSearch(e.target.value)}
					/>
					<select
						className="enikk-select !min-h-[30px] !py-1 !text-[12px]"
						value={config.donorId ?? ""}
						aria-label={`${title} donor character`}
						onChange={(e) => onUpdate({ donorId: e.target.value || null })}
					>
						<option value="">Select Donor Character...</option>
						{selectedDonor && !filteredDonors.some((v) => v.id === selectedDonor.id) && (
							<option value={selectedDonor.id}>
								{selectedDonor.name} ({selectedDonor.id})
							</option>
						)}
						{filteredDonors.map((v) => (
							<option key={v.id} value={v.id}>
								{v.name} ({v.id})
							</option>
						))}
					</select>
				</div>
			)}

			{isSwapped && (
				<details className="enikk-details mt-1">
					<summary className="!py-1.5 !px-2.5 !text-[11px]">
						<span>{title} Fine-Tune</span>
						<ChevronDown className="w-3.5 h-3.5 text-[var(--muted)]" />
					</summary>
					<div className="enikk-details-body !p-2.5 !gap-2.5">
						<AxisSliders
							label="Position"
							value={config.position}
							min={-0.5}
							max={0.5}
							step={0.005}
							unit="m"
							onChange={(position) => onUpdate({ position })}
							onReset={() => onUpdate({ position: [0, 0, 0] })}
						/>
						<AxisSliders
							label="Rotation"
							value={config.rotation}
							min={-180}
							max={180}
							step={1}
							unit="°"
							onChange={(rotation) => onUpdate({ rotation })}
							onReset={() => onUpdate({ rotation: [0, 0, 0] })}
						/>
						<div className="flex flex-col gap-1">
							<div className="flex items-center justify-between text-[11px]">
								<span className="font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
									Scale
								</span>
								<span className="enikk-mono text-[var(--text)]">
									{config.scale.toFixed(2)}×
								</span>
							</div>
							<input
								type="range"
								className="enikk-range"
								min={0.2}
								max={2.5}
								step={0.01}
								value={config.scale}
								onChange={(e) => onUpdate({ scale: Number.parseFloat(e.target.value) })}
							/>
						</div>
						<button
							type="button"
							className="enikk-btn enikk-btn-sm w-full"
							onClick={() => {
								const def = createDefaultPartSwap();
								onUpdate({
									position: def.position,
									rotation: def.rotation,
									scale: def.scale,
								});
							}}
						>
							<RotateCcw className="w-3 h-3" />
							Reset {title} Transform
						</button>
					</div>
				</details>
			)}
		</div>
	);
}

export function CastPanel() {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const runtime = useStudioStore((s) => s.runtime);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const userDances = useStudioStore((s) => s.userDances);
	const variantsCount = useStudioStore((s) => s.variants.length);

	const setActiveId = useStudioStore((s) => s.setActiveId);
	const addSlot = useStudioStore((s) => s.addSlot);
	const swapSlotActors = useStudioStore((s) => s.swapSlotActors);
	const randomizeCast = useStudioStore((s) => s.randomizeCast);
	const setSlotLocked = useStudioStore((s) => s.setSlotLocked);
	const setSlotWeapon = useStudioStore((s) => s.setSlotWeapon);
	const setSlotAccessory = useStudioStore((s) => s.setSlotAccessory);
	const restoreSlotMotionToActor = useStudioStore((s) => s.restoreSlotMotionToActor);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);
	const setTarget = useStudioStore((s) => s.setTarget);

	const [swapMenuOpen, setSwapMenuOpen] = useState(false);
	const [downloadingModel, setDownloadingModel] = useState(false);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	if (!activeSlot) return null;

	const handleDownloadActiveModel = async () => {
		if (downloadingModel) return;
		setDownloadingModel(true);
		try {
			const res = await downloadNikkeModelGlb(activeSlot.actor);
			useStudioStore.getState().notify("ok", `Downloaded ${res.fileName}`);
		} catch (err) {
			useStudioStore
				.getState()
				.notify("error", err instanceof Error ? err.message : "Model download failed.");
		} finally {
			setDownloadingModel(false);
		}
	};

	const resolveLabel = (id: string) => {
		if (isCustomDanceId(id)) {
			return (
				getBuiltInDanceMeta(id)?.name ??
				userDances.find((d) => d.id === id)?.name ??
				"Custom Dance"
			);
		}
		if (id.startsWith("local:")) return localModels[id]?.name ?? "Local GLB";
		return variantMap[id]?.name ?? id;
	};

	const otherSlots = slots.filter((s) => s.id !== activeSlot.id);
	const allLocked = slots.every((s) => s.locked);
	const isRetargeting = activeSlot.actor !== activeSlot.motion;

	const handleSwapClick = () => {
		if (otherSlots.length === 1) {
			swapSlotActors(activeSlot.id, otherSlots[0].id);
			setSwapMenuOpen(false);
		} else if (otherSlots.length > 1) {
			setSwapMenuOpen((v) => !v);
		}
	};

	return (
		<section className="enikk-card p-2.5 flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-2">
				<span className="diamond-heading">Stage Cast ({slots.length}/5)</span>
				<span className="enikk-mono text-[10.5px] text-[var(--muted)]">
					SLOT #{activeSlot.id}
				</span>
			</div>

			{/* Visual Seat Strip */}
			<div className="grid grid-cols-5 gap-1.5">
				{slots.map((slot) => {
					const rt = runtime[slot.id];
					const isActive = slot.id === activeSlot.id;
					const isLoading = rt?.status === "loading";
					const isError = rt?.status === "error";
					return (
						<button
							key={slot.id}
							type="button"
							onClick={() => {
								setActiveId(slot.id);
								setSwapMenuOpen(false);
							}}
							title={`Slot #${slot.id} — ${resolveLabel(slot.actor)}`}
							className={`cmd-item relative flex flex-col items-center gap-1 p-1.5 ${
								isActive ? "is-selected" : ""
							}`}
						>
							<div className="relative">
								<PortraitMedallion actorId={slot.actor} size="md" />
								{isLoading && (
									<div className="absolute inset-0 rounded-md bg-black/65 grid place-items-center">
										<Loader2 className="w-4 h-4 text-[var(--accent)] animate-spin" />
									</div>
								)}
								{slot.locked && (
									<span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] grid place-items-center shadow">
										<Lock className="w-2.5 h-2.5" />
									</span>
								)}
								{isError && (
									<span
										className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[var(--danger)] border border-[var(--panel)]"
										title={rt?.error ?? "Load error"}
									/>
								)}
							</div>
							<span className="enikk-mono text-[10px] font-bold leading-none text-[var(--muted)]">
								#{slot.id}
							</span>
							{isLoading && rt.progress > 0 && (
								<div className="w-full h-0.5 bg-[var(--line)] rounded overflow-hidden">
									<div
										className="h-full bg-[var(--accent)] transition-all"
										style={{ width: `${Math.round(rt.progress * 100)}%` }}
									/>
								</div>
							)}
						</button>
					);
				})}
			</div>

			{/* Quick Cast Actions */}
			<div className="flex flex-wrap items-center gap-1.5">
				{slots.length > 1 && (
					<button
						type="button"
						onClick={handleSwapClick}
						className={`enikk-btn enikk-btn-sm flex-1 ${swapMenuOpen ? "enikk-btn-cyan" : ""}`}
						title="Swap Body Actor A with another slot"
					>
						<ArrowLeftRight className="w-3.5 h-3.5" />
						Swap
					</button>
				)}
				<button
					type="button"
					onClick={() => randomizeCast()}
					disabled={allLocked || variantsCount === 0}
					className="enikk-btn enikk-btn-sm flex-1"
					title="Randomize all unlocked slots"
				>
					<Dices className="w-3.5 h-3.5" />
					Random
				</button>
				<button
					type="button"
					onClick={() => setSlotLocked(activeSlot.id, !activeSlot.locked)}
					className={`enikk-btn enikk-btn-sm ${activeSlot.locked ? "enikk-btn-accent" : ""}`}
					title={activeSlot.locked ? "Unlock active slot" : "Lock active slot"}
					aria-pressed={activeSlot.locked}
				>
					{activeSlot.locked ? (
						<Lock className="w-3.5 h-3.5" />
					) : (
						<Unlock className="w-3.5 h-3.5" />
					)}
				</button>
				<button
					type="button"
					onClick={() => addSlot()}
					disabled={slots.length >= 5}
					className="enikk-btn enikk-btn-sm"
					title="Add stage slot (max 5)"
				>
					<Plus className="w-3.5 h-3.5" />
				</button>
			</div>

			{/* Swap Target Picker (when >2 slots) */}
			{swapMenuOpen && otherSlots.length > 1 && (
				<div className="enikk-subcard p-2 flex flex-col gap-1.5">
					<span className="text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
						Swap Slot #{activeSlot.id} With:
					</span>
					<div className="flex flex-wrap gap-1">
						{otherSlots.map((other) => (
							<button
								key={other.id}
								type="button"
								onClick={() => {
									swapSlotActors(activeSlot.id, other.id);
									setSwapMenuOpen(false);
								}}
								className="enikk-btn enikk-btn-sm !text-[11px]"
							>
								#{other.id} {resolveLabel(other.actor)}
							</button>
						))}
					</div>
				</div>
			)}

			{/* Active Slot Summary Card */}
			<div className="enikk-subcard p-2.5 flex flex-col gap-2">
				{/* Body Actor A */}
				<div className="flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<PortraitMedallion actorId={activeSlot.actor} size="sm" />
						<div className="min-w-0">
							<div className="text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
								Body Actor A
							</div>
							<div className="text-[12.5px] font-bold truncate">
								{resolveLabel(activeSlot.actor)}
							</div>
						</div>
					</div>
					<div className="flex items-center gap-1 shrink-0">
						<button
							type="button"
							disabled={downloadingModel}
							title={`Download ${resolveLabel(activeSlot.actor)} (.glb)`}
							aria-label={`Download ${resolveLabel(activeSlot.actor)} 3D model`}
							className="enikk-btn enikk-btn-sm !px-1.5"
							onClick={() => void handleDownloadActiveModel()}
						>
							{downloadingModel ? (
								<Loader2 className="w-3 h-3 animate-spin text-[var(--accent)]" />
							) : (
								<Download className="w-3 h-3 text-[var(--accent)]" />
							)}
						</button>
						<button
							type="button"
							className="enikk-btn enikk-btn-sm !text-[11px]"
							onClick={() => {
								setTarget("actor");
								setLeftMode("characters");
							}}
						>
							Pick
						</button>
					</div>
				</div>

				{/* Motion Driver B */}
				<div className="flex items-center justify-between gap-2 pt-2 border-t border-[var(--line)]">
					<div className="flex items-center gap-2 min-w-0">
						<PortraitMedallion actorId={activeSlot.motion} size="sm" />
						<div className="min-w-0">
							<div className="flex items-center gap-1.5">
								<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--cyan)]">
									Motion Driver B
								</span>
								{isRetargeting && (
									<span className="px-1 py-0.2 rounded text-[9px] font-bold uppercase bg-[var(--cyan-soft)] text-[var(--cyan)] border border-[var(--cyan)]/40">
										{isCustomDanceId(activeSlot.motion) ? "Dance" : "Retarget"}
									</span>
								)}
							</div>
							<div className="text-[12.5px] font-bold truncate">
								{resolveLabel(activeSlot.motion)}
							</div>
							<div className="enikk-mono text-[10.5px] text-[var(--muted)] truncate">
								Clip: {activeSlot.clip}
							</div>
						</div>
					</div>
					<div className="flex items-center gap-1 shrink-0">
						{isRetargeting && (
							<button
								type="button"
								className="enikk-btn enikk-btn-sm !px-1.5"
								title="Restore Motion B to match Actor A"
								onClick={() => restoreSlotMotionToActor(activeSlot.id)}
							>
								<RotateCcw className="w-3 h-3" />
							</button>
						)}
						<button
							type="button"
							className="enikk-btn enikk-btn-sm !text-[11px]"
							onClick={() => {
								setTarget("motion");
								setLeftMode(isCustomDanceId(activeSlot.motion) ? "dances" : "motions");
							}}
						>
							Pick
						</button>
					</div>
				</div>

				{/* Weapon Source */}
				<PartSourceEditor
					title="Weapon"
					icon="weapon"
					config={activeSlot.weapon}
					onUpdate={(patch) => setSlotWeapon(activeSlot.id, patch)}
				/>

				{/* Accessory Source */}
				<PartSourceEditor
					title="Accessory"
					icon="accessory"
					config={activeSlot.accessory}
					onUpdate={(patch) => setSlotAccessory(activeSlot.id, patch)}
				/>
			</div>
		</section>
	);
}
