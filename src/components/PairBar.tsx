import { ModelParts } from "./ModelParts";
import { Link2, Music2, RotateCcw } from "lucide-react";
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
	const motionName =
		danceMeta?.name ?? motionVariant?.name ?? localMotion?.name ?? slot.motion;
	const motionSub = isDance
		? danceMeta
			? `${danceMeta.bpm} BPM`
			: "Dance"
		: slot.clip || "idle";

	const isRetargeted = slot.actor !== slot.motion;
	const slotRuntime = runtime[slot.id];
	const isLoading = slotRuntime?.status === "loading";

	return (
		<div className="flex flex-none flex-col gap-1.5 border-b border-[var(--line)] bg-[var(--surface)] px-2.5 py-2">
			{/* Multi-slot quick pills when >1 character is staged */}
			{slots.length > 1 && (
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
			)}

			{/* Compact unified Model | Motion paired bar */}
			<div className="grid grid-cols-2 overflow-hidden rounded-[8px] border border-[var(--line)] bg-[var(--panel-subtle)]">
				{/* Model (Actor A) */}
				<button
					type="button"
					onClick={() => {
						setTarget("actor");
						setLeftMode("characters");
					}}
					title={`Actor A (Model): ${actorName} (${slot.actor})`}
					className={`flex min-w-0 items-center gap-2 border-r border-[var(--line)] px-2 py-1.5 text-left transition ${
						target === "actor"
							? "bg-[var(--panel)] shadow-[inset_0_2px_0_var(--accent)]"
							: "hover:bg-[var(--panel)]/60"
					}`}
				>
					<VariantAvatar
						variant={actorVariant}
						localName={localActor?.name}
						size={28}
					/>
					<div className="min-w-0 flex-1">
						<div
							className={`truncate text-[10px] font-semibold leading-tight ${
								target === "actor" ? "text-[var(--accent)]" : "text-[var(--muted)]"
							}`}
						>
							Model
						</div>
						<div className="truncate text-[12px] font-bold leading-tight text-[var(--text)]">
							{actorName}
						</div>
					</div>
				</button>

				{/* Motion (Motion B / Dance) */}
				<div
					className={`relative flex min-w-0 items-center transition ${
						target === "motion"
							? "bg-[var(--cyan-soft)] shadow-[inset_0_2px_0_var(--cyan)]"
							: isRetargeted
								? "bg-[var(--cyan-soft)]/45 hover:bg-[var(--cyan-soft)]/70"
								: "hover:bg-[var(--panel)]/60"
					}`}
				>
					<button
						type="button"
						onClick={() => {
							setTarget("motion");
							setLeftMode(isDance ? "dances" : "motions");
						}}
						title={`Motion B (Driver): ${motionName} · ${motionSub}`}
						className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5 text-left"
					>
						{isDance ? (
							<div className="grid h-7 w-7 shrink-0 place-items-center rounded border border-[var(--cyan)]/50 bg-[var(--cyan-soft)] text-[var(--cyan)]">
								<Music2 size={14} />
							</div>
						) : (
							<VariantAvatar
								variant={motionVariant}
								localName={localMotion?.name}
								size={28}
							/>
						)}
						<div className="min-w-0 flex-1">
							<div
								className={`flex items-center gap-1 truncate text-[10px] font-semibold leading-tight ${
									target === "motion" || isRetargeted
										? "text-[var(--cyan)]"
										: "text-[var(--muted)]"
								}`}
							>
								{slot.clipChain.length > 1 && <Link2 size={9} className="shrink-0" />}
								<span className="truncate">
									{isDance ? "Dance" : "Motion"} · {motionSub}
								</span>
							</div>
							<div className="truncate text-[12px] font-bold leading-tight text-[var(--text)]">
								{motionName}
							</div>
						</div>
					</button>

					{isRetargeted && (
						<button
							type="button"
							onClick={() => restoreSlotMotionToActor(slot.id)}
							title="Reset Motion B back to Model"
							aria-label="Reset Motion B back to Model"
							className="mr-1.5 grid h-6 w-6 shrink-0 place-items-center rounded border border-[var(--cyan)]/40 bg-[var(--panel)]/80 text-[var(--cyan)] transition hover:bg-[var(--cyan)] hover:text-black"
						>
							<RotateCcw size={11} />
						</button>
					)}
				</div>
			</div>

			<ModelParts key={slot.actor} slot={slot} />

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
