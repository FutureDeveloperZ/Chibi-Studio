import { ChevronRight, Eye, EyeOff, Layers, Music2, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { isCustomDanceId } from "../engine/BuiltInDances";
import { friendlyPartLabel } from "../engine/primaryRig";
import { useStudioStore } from "../store/useStudioStore";
import type { DanceRigTarget, Slot } from "../types/studio";

export const partLabel = friendlyPartLabel;

interface ExtraPartItem {
	key: string;
	label: string;
	isBoneProp: boolean;
	rawTitle: string;
}

export function DanceRigTargetBar({
	slot,
	compact = false,
}: {
	slot: Slot;
	compact?: boolean;
}) {
	const companionRigs = useStudioStore((s) => s.runtime[slot.id]?.companionRigs ?? []);
	const variantName = useStudioStore(
		(s) => s.variantMap[slot.actor]?.baseName ?? s.variantMap[slot.actor]?.name,
	);
	const updateSlotRig = useStudioStore((s) => s.updateSlotRig);
	const setLeftMode = useStudioStore((s) => s.setLeftMode);

	if (companionRigs.length === 0) return null;

	const current: DanceRigTarget = slot.rig.danceRigTarget ?? "body";
	const companionLabel =
		companionRigs.length === 1
			? companionRigs[0].label
			: `${companionRigs[0].label}s`;
	const actorShort = variantName || "NIKKE";
	const isDancing = isCustomDanceId(slot.motion);

	const options: { id: DanceRigTarget; label: string }[] = [
		{ id: "body", label: actorShort },
		{ id: "companion", label: companionLabel },
		{ id: "both", label: "Both" },
	];

	const hint =
		current === "companion"
			? `${companionLabel} dances while ${actorShort} idles`
			: current === "both"
				? `${actorShort} & ${companionLabel} dance together`
				: `${actorShort} dances while ${companionLabel} idles`;

	return (
		<div
			className={`flex flex-col gap-1.5 ${
				compact
					? "rounded-[6px] border border-[var(--cyan)]/30 bg-[var(--cyan-soft)]/35 p-1.5"
					: "enikk-subcard border-[var(--cyan)]/40 p-2.5"
			}`}
		>
			<div className="flex items-center justify-between gap-1.5">
				<span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--cyan)]">
					<Sparkles size={11} />
					<span>Dance Target</span>
				</span>
				{!isDancing && (
					<button
						type="button"
						onClick={() => setLeftMode("dances")}
						className="inline-flex items-center gap-1 rounded border border-[var(--cyan)]/40 bg-[var(--panel)] px-1.5 py-[1px] text-[9.5px] font-bold uppercase tracking-wide text-[var(--cyan)] transition hover:bg-[var(--cyan)] hover:text-black"
					>
						<Music2 size={9} />
						<span>Pick Dance</span>
					</button>
				)}
			</div>

			<div className="grid grid-cols-3 gap-1 rounded-[6px] border border-[var(--line)] bg-[var(--panel-subtle)] p-[2px]">
				{options.map((opt) => {
					const active = current === opt.id;
					return (
						<button
							key={opt.id}
							type="button"
							aria-pressed={active}
							onClick={() => updateSlotRig(slot.id, { danceRigTarget: opt.id })}
							className={`truncate rounded-[4px] px-1.5 py-1 text-[10.5px] font-bold transition ${
								active
									? opt.id === "body"
										? "bg-[var(--accent)] text-[var(--accent-ink)] shadow-xs"
										: "bg-[var(--cyan)] text-black shadow-xs"
									: "text-[var(--muted)] hover:bg-[var(--panel)]/60 hover:text-[var(--text)]"
							}`}
						>
							{opt.label}
						</button>
					);
				})}
			</div>

			<div className="truncate text-[10px] text-[var(--muted)]">{hint}</div>
		</div>
	);
}

export function ModelParts({
	slot,
	defaultOpen = false,
}: {
	slot: Slot;
	defaultOpen?: boolean;
}) {
	const [open, setOpen] = useState(defaultOpen);
	const parts = useStudioStore((s) => s.variantMap[slot.actor]?.parts);
	const companionRigs = useStudioStore((s) => s.runtime[slot.id]?.companionRigs ?? []);
	const stowedProps = useStudioStore((s) => s.runtime[slot.id]?.stowedProps ?? []);
	const update = useStudioStore((s) => s.updateEmbedded);

	const items = useMemo<ExtraPartItem[]>(() => {
		const roles = [...new Set(parts?.map((part) => part.role) ?? [])];
		const body = roles.find((role) => /^(?:c\d+_\d+_)?skin$/i.test(role));
		const meshExtras = body ? roles.filter((role) => role !== body) : [];

		const list: ExtraPartItem[] = meshExtras.map((role) => ({
			key: role,
			label: friendlyPartLabel(slot.actor, role),
			isBoneProp: false,
			rawTitle: role,
		}));

		const existingLabels = new Set(list.map((it) => it.label.toLowerCase()));
		for (const sp of stowedProps) {
			if (existingLabels.has(sp.label.toLowerCase())) continue;
			list.push({
				key: sp.key,
				label: sp.label,
				isBoneProp: true,
				rawTitle: sp.bonePath,
			});
		}

		return list;
	}, [parts, slot.actor, stowedProps]);

	if (items.length === 0 && companionRigs.length === 0) return null;

	const keys = items.map((it) => it.key);
	const hiddenCount = keys.filter((key) => slot.embedded[key] === false).length;
	const shownCount = keys.filter((key) => slot.embedded[key] === true).length;
	const allHidden = keys.length > 0 && hiddenCount === keys.length;
	const companionTag = companionRigs[0]?.label;

	return (
		<section className="enikk-card overflow-hidden">
			<div className="flex items-center gap-1.5 px-2.5 py-2">
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen((prev) => !prev)}
					className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left text-[11px] font-bold text-[var(--text)] transition hover:text-[var(--accent)]"
				>
					<ChevronRight
						size={12}
						className={`shrink-0 text-[var(--muted)] transition-transform duration-150 ${
							open ? "rotate-90 text-[var(--accent)]" : ""
						}`}
					/>
					<Layers size={11} className="shrink-0 text-[var(--muted)]" />
					<span className="truncate">
						{companionRigs.length > 0 ? "Extras & Rig" : "Model Extras"}
					</span>

					{items.length > 0 && (
						<span
							className={`enikk-mono shrink-0 rounded px-1.5 py-[1px] text-[9.5px] font-bold ${
								hiddenCount > 0
									? "bg-[var(--accent)]/15 text-[var(--accent)]"
									: shownCount > 0
										? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
										: "bg-[var(--panel)] text-[var(--muted)]"
							}`}
						>
							{hiddenCount > 0
								? `${hiddenCount}/${items.length} off`
								: shownCount > 0
									? `${shownCount} on`
									: items.length}
						</span>
					)}

					{companionTag && (
						<span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[var(--cyan-soft)] px-1.5 py-[1px] text-[9.5px] font-bold text-[var(--cyan)]">
							<Sparkles size={9} />
							<span>{companionTag}</span>
						</span>
					)}
				</button>

				{keys.length > 0 && (
					<button
						type="button"
						onClick={() => update(slot.id, keys, allHidden ? undefined : false)}
						className={`inline-flex shrink-0 items-center gap-1 rounded-[5px] border px-1.5 py-[2px] text-[10px] font-bold transition ${
							allHidden
								? "border-[var(--accent)]/50 bg-[var(--accent)]/15 text-[var(--accent)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
								: "border-[var(--line)] bg-[var(--panel)] text-[var(--muted)] hover:border-[var(--cyan)]/60 hover:text-[var(--cyan)]"
						}`}
					>
						{allHidden ? <Eye size={11} /> : <EyeOff size={11} />}
						<span>{allHidden ? "Restore" : "Hide All"}</span>
					</button>
				)}
			</div>

			{open && (
				<div className="flex flex-col gap-2 border-t border-[var(--line)] bg-[var(--panel)]/85 p-2">
					{companionRigs.length > 0 && <DanceRigTargetBar slot={slot} compact />}

					{items.length > 0 && (
						<div className="flex max-h-52 flex-col gap-1 overflow-y-auto pr-0.5">
							{items.map((item) => {
								const mode =
									slot.embedded[item.key] === undefined
										? "auto"
										: slot.embedded[item.key]
											? "show"
											: "hide";
								return (
									<div
										key={item.key}
										title={item.rawTitle}
										className="flex items-center justify-between gap-2 rounded-[5px] px-1.5 py-0.5 transition hover:bg-[var(--panel-subtle)]"
									>
										<div className="flex min-w-0 items-center gap-1.5">
											<span className="truncate text-[11px] font-semibold text-[var(--text)]">
												{item.label}
											</span>
											{item.isBoneProp && (
												<span className="enikk-mono shrink-0 rounded border border-[var(--line)] bg-[var(--panel-subtle)] px-1 text-[8.5px] uppercase text-[var(--muted)]">
													prop
												</span>
											)}
										</div>

										<div className="grid shrink-0 grid-cols-3 gap-[2px] rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] p-[2px]">
											{(
												[
													{ id: "auto", label: "Auto", val: undefined },
													{ id: "hide", label: "Hide", val: false },
													{ id: "show", label: "Show", val: true },
												] as const
											).map((opt) => {
												const active = mode === opt.id;
												return (
													<button
														key={opt.id}
														type="button"
														aria-pressed={active}
														onClick={() => update(slot.id, [item.key], opt.val)}
														className={`rounded-[3px] px-1.5 py-[1px] text-[9.5px] font-bold transition ${
															active
																? opt.id === "hide"
																	? "bg-[var(--danger-soft)] text-[var(--danger)]"
																	: opt.id === "show"
																		? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
																		: "bg-[var(--panel)] text-[var(--text)] shadow-xs"
																: "text-[var(--muted)] hover:text-[var(--text)]"
														}`}
													>
														{opt.label}
													</button>
												);
											})}
										</div>
									</div>
								);
							})}
						</div>
					)}
				</div>
			)}
		</section>
	);
}
