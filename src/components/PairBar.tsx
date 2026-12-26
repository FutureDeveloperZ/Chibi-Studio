import { ArrowLeftRight, Link2, Music2, RotateCcw } from "lucide-react";
import { getBuiltInDanceMeta, isCustomDanceId } from "../engine/BuiltInDances";
import { useStudioStore } from "../store/useStudioStore";
import { VariantAvatar } from "./ActorPicker";

export function PairBar() {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const userDances = useStudioStore((s) => s.userDances);
	const runtime = useStudioStore((s) => s.runtime);
	const target = useStudioStore((s) => s.ui.target);

	const setTarget = useStudioStore((s) => s.setTarget);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);
	const setActiveId = useStudioStore((s) => s.setActiveId);
	const restoreSlotMotionToActor = useStudioStore((s) => s.restoreSlotMotionToActor);

	const slot = slots.find((s) => s.id === activeId) ?? slots[0];
	if (!slot) return null;

	const actorVariant = variantMap[slot.actor];
	const isDance = isCustomDanceId(slot.motion);
	const danceMeta = isDance
		? (getBuiltInDanceMeta(slot.motion) ??
			userDances.find((d) => d.id === slot.motion))
		: undefined;
	const motionVariant = isDance ? undefined : variantMap[slot.motion];
	const localActor = slot.actor.startsWith("local:") ? localModels[slot.actor] : undefined;
	const localMotion = slot.motion.startsWith("local:") ? localModels[slot.motion] : undefined;

	const actorName = actorVariant?.name ?? localActor?.name ?? slot.actor;
	const actorSub = actorVariant ? actorVariant.id : localActor ? "LOCAL GLB" : slot.actor;
	const motionName =
		danceMeta?.name ?? motionVariant?.name ?? localMotion?.name ?? slot.motion;

	const isRetargeted = slot.actor !== slot.motion;
	const slotRuntime = runtime[slot.id];
	const isLoading = slotRuntime?.status === "loading";

	return (
		<div className="flex flex-none flex-col gap-1.5 border-b border-[var(--line)] bg-[var(--surface)] px-2.5 py-2">
			{/* Top micro-strip when multi-slot or retargeted */}
			{(slots.length > 1 || isRetargeted) && (
				<div className="flex items-center justify-between gap-1.5">
					{slots.length > 1 ? (
						<div className="flex items-center gap-1 overflow-x-auto">
							<span className="text-[9.5px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Slot
							</span>
							{slots.map((s) => {
								const isCurrent = s.id === slot.id;
								return (
									<button
										key={s.id}
										type="button"
										onClick={() => setActiveId(s.id)}
										className={`enikk-mono rounded px-1.5 py-[1px] text-[10px] font-bold transition ${
											isCurrent
												? "bg-[var(--accent)] text-[var(--accent-ink)]"
												: "border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:text-[var(--text)]"
										}`}
									>
										#{s.id}
									</button>
								);
							})}
						</div>
					) : (
						<span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--cyan)]">
							<ArrowLeftRight size={11} />
							<span>Cross-Rig</span>
						</span>
					)}

					{isRetargeted && (
						<div className="flex shrink-0 items-center gap-1">
							<span className="rounded border border-[var(--cyan)] bg-[var(--cyan-soft)] px-1.5 py-[1px] text-[9.5px] font-bold uppercase tracking-wider text-[var(--cyan)]">
								{isDance ? "DANCE" : "RETARGET"}
							</span>
							<button
								type="button"
								onClick={() => restoreSlotMotionToActor(slot.id)}
								title="Restore Motion B back to Actor A"
								className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[20px] !px-1.5 !text-[10px]"
							>
								<RotateCcw size={10} />
								<span>↺</span>
							</button>
						</div>
					)}
				</div>
			)}

			{/* Side-by-side Actor A <-> Motion B cards */}
			<div className="grid grid-cols-2 gap-1.5">
				{/* Actor A (Model) */}
				<button
					type="button"
					onClick={() => {
						setTarget("actor");
						setLeftMode("characters");
					}}
					className={`flex min-w-0 flex-col gap-1 rounded border p-1.5 text-left transition ${
						target === "actor"
							? "border-[var(--accent)] bg-[var(--panel)] shadow-[inset_0_2px_0_var(--accent)]"
							: "border-[var(--line)] bg-[var(--panel-subtle)] hover:border-[var(--card-border)]"
					}`}
				>
					<div className="flex items-center justify-between gap-1">
						<span
							className={`text-[9.5px] font-bold uppercase tracking-wider ${
								target === "actor" ? "text-[var(--accent)]" : "text-[var(--muted)]"
							}`}
						>
							Actor A
						</span>
						<span className="text-[9px] uppercase tracking-wider text-[var(--muted)]">
							Model
						</span>
					</div>

					<div className="flex min-w-0 items-center gap-1.5">
						<VariantAvatar
							variant={actorVariant}
							localName={localActor?.name}
							size={30}
						/>
						<div className="min-w-0 flex-1">
							<div className="truncate text-[11.5px] font-bold leading-tight text-[var(--text)]">
								{actorName}
							</div>
							<div className="enikk-mono truncate text-[9.5px] leading-tight text-[var(--muted)]">
								{actorSub}
							</div>
						</div>
					</div>
				</button>

				{/* Motion B (Driver) */}
				<button
					type="button"
					onClick={() => {
						setTarget("motion");
						setLeftMode(isDance ? "dances" : "motions");
					}}
					className={`flex min-w-0 flex-col gap-1 rounded border p-1.5 text-left transition ${
						target === "motion"
							? "border-[var(--cyan)] bg-[var(--cyan-soft)] shadow-[inset_0_2px_0_var(--cyan)]"
							: isRetargeted
								? "border-[var(--cyan)]/60 bg-[var(--panel-subtle)] hover:border-[var(--cyan)]"
								: "border-[var(--line)] bg-[var(--panel-subtle)] hover:border-[var(--card-border)]"
					}`}
				>
					<div className="flex items-center justify-between gap-1">
						<span
							className={`text-[9.5px] font-bold uppercase tracking-wider ${
								target === "motion" || isRetargeted
									? "text-[var(--cyan)]"
									: "text-[var(--muted)]"
							}`}
						>
							{isDance ? "Dance" : "Motion B"}
						</span>
						<span className="text-[9px] uppercase tracking-wider text-[var(--muted)]">
							{danceMeta ? `${danceMeta.bpm} BPM` : "Driver"}
						</span>
					</div>

					<div className="flex min-w-0 items-center gap-1.5">
						{isDance ? (
							<div className="grid h-[30px] w-[30px] shrink-0 place-items-center rounded border border-[var(--cyan)]/50 bg-[var(--cyan-soft)] text-[var(--cyan)]">
								<Music2 size={15} />
							</div>
						) : (
							<VariantAvatar
								variant={motionVariant}
								localName={localMotion?.name}
								size={30}
							/>
						)}
						<div className="min-w-0 flex-1">
							<div className="truncate text-[11.5px] font-bold leading-tight text-[var(--text)]">
								{motionName}
							</div>
							<div
								className={`enikk-mono flex items-center gap-1 truncate text-[9.5px] leading-tight ${
									isRetargeted ? "text-[var(--cyan)]" : "text-[var(--muted)]"
								}`}
							>
								{slot.clipChain.length > 1 && <Link2 size={9} className="shrink-0" />}
								<span className="truncate">
									{isDance ? (danceMeta?.format.toUpperCase() ?? "DANCE") : (slot.clip || "idle")}
								</span>
							</div>
						</div>
					</div>
				</button>
			</div>

			{/* Subtle live pack download progress bar */}
			{isLoading && (
				<div className="h-[2px] w-full overflow-hidden rounded bg-[var(--panel-subtle)]">
					<div
						className="h-full bg-[var(--accent)] transition-all duration-150"
						style={{ width: `${Math.max(8, Math.round((slotRuntime?.progress ?? 0) * 100))}%` }}
					/>
				</div>
			)}
		</div>
	);
}
