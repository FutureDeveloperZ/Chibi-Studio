import { Check as CheckIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useRef } from "react";
import type { ExportAspect, ExportSettings } from "../../types/studio";
import { NumberInput } from "../director/fields";
import { type OptionItem, SHAPE_OPTIONS } from "./exportOptions";

function moveRadioFocus<T>(
	e: KeyboardEvent<HTMLButtonElement>,
	index: number,
	items: readonly OptionItem<T>[],
	buttonsRef: React.RefObject<(HTMLButtonElement | null)[]>,
	onChange: (value: T) => void,
) {
	let next = -1;
	if (e.key === "ArrowRight" || e.key === "ArrowDown") {
		next = (index + 1) % items.length;
	} else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
		next = (index - 1 + items.length) % items.length;
	} else if (e.key === "Home") {
		next = 0;
	} else if (e.key === "End") {
		next = items.length - 1;
	}
	if (next < 0) return;
	e.preventDefault();
	onChange(items[next].value);
	buttonsRef.current[next]?.focus();
}

export function OptionCard({
	title,
	badge,
	children,
}: {
	title: string;
	badge?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section className="enikk-card p-3 flex flex-col gap-2.5">
			<div className="flex items-center justify-between gap-2">
				<h3 className="m-0 text-[13px] font-bold tracking-[0.01em] text-[var(--text)] flex items-center gap-2">
					<span
						className="inline-block h-1.5 w-1.5 rotate-45 bg-[var(--accent)] flex-none"
						aria-hidden="true"
					/>
					<span>{title}</span>
				</h3>
				{badge && <div className="shrink-0">{badge}</div>}
			</div>
			{children}
		</section>
	);
}

export function RadioPills<T extends string | number>({
	label,
	value,
	options,
	onChange,
	compact = false,
	accent = "cyan",
}: {
	label: string;
	value: T;
	options: readonly OptionItem<T>[];
	onChange: (value: T) => void;
	compact?: boolean;
	accent?: "cyan" | "gold";
}) {
	const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);
	const hasSelection = options.some((opt) => opt.value === value);

	return (
		<div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
			{options.map((opt, idx) => {
				const selected = opt.value === value;
				const tabIndex = selected || (!hasSelection && idx === 0) ? 0 : -1;
				const activeClasses =
					accent === "gold"
						? "border-[var(--accent)] bg-[color-mix(in_srgb,var(--accent)_16%,var(--panel))] text-[var(--text)] ring-1 ring-[var(--accent)]/40"
						: "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--text)] ring-1 ring-[var(--cyan)]/35";
				return (
					<button
						key={String(opt.value)}
						ref={(el) => {
							buttonsRef.current[idx] = el;
						}}
						type="button"
						role="radio"
						aria-checked={selected}
						tabIndex={tabIndex}
						onClick={() => onChange(opt.value)}
						onKeyDown={(e) => moveRadioFocus(e, idx, options, buttonsRef, onChange)}
						className={`inline-flex items-center gap-1.5 rounded-full border font-semibold transition-colors ${
							compact ? "min-h-[28px] px-2.5 text-[11.5px]" : "min-h-[30px] px-3 text-[12px]"
						} ${
							selected
								? `${activeClasses} font-bold`
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
						}`}
					>
						{selected && (
							<CheckIcon
								className={`w-3 h-3 shrink-0 ${
									accent === "gold" ? "text-[var(--accent)]" : "text-[var(--cyan)]"
								}`}
								strokeWidth={2.75}
								aria-hidden="true"
							/>
						)}
						<span>{opt.label}</span>
					</button>
				);
			})}
		</div>
	);
}

export function SegmentedRadio<T extends string | number>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: readonly OptionItem<T>[];
	onChange: (value: T) => void;
}) {
	const buttonsRef = useRef<(HTMLButtonElement | null)[]>([]);
	const hasSelection = options.some((opt) => opt.value === value);

	return (
		<div
			role="radiogroup"
			aria-label={label}
			className="grid gap-1 rounded-[7px] border border-[var(--line)] bg-[var(--panel-subtle)] p-1"
			style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
		>
			{options.map((opt, idx) => {
				const selected = opt.value === value;
				const tabIndex = selected || (!hasSelection && idx === 0) ? 0 : -1;
				return (
					<button
						key={String(opt.value)}
						ref={(el) => {
							buttonsRef.current[idx] = el;
						}}
						type="button"
						role="radio"
						aria-checked={selected}
						tabIndex={tabIndex}
						onClick={() => onChange(opt.value)}
						onKeyDown={(e) => moveRadioFocus(e, idx, options, buttonsRef, onChange)}
						className={`flex min-h-[30px] flex-col items-center justify-center rounded-[5px] border px-2 py-1 text-center transition-colors ${
							selected
								? "border-[var(--cyan)] bg-[var(--panel)] text-[var(--text)] shadow-xs"
								: "border-transparent bg-transparent text-[var(--muted)] hover:text-[var(--text)]"
						}`}
					>
						<span className="inline-flex items-center gap-1 text-[12px] font-bold leading-tight">
							{selected && (
								<CheckIcon
									className="w-3 h-3 shrink-0 text-[var(--cyan)]"
									strokeWidth={2.75}
									aria-hidden="true"
								/>
							)}
							<span className="truncate">{opt.label}</span>
						</span>
						{opt.hint && (
							<span className="text-[10.5px] font-normal text-[var(--muted)] leading-tight mt-0.5">
								{opt.hint}
							</span>
						)}
					</button>
				);
			})}
		</div>
	);
}

export function ToggleSwitch({
	label,
	description,
	checked,
	onChange,
	prominent = false,
}: {
	label: string;
	description?: string;
	checked: boolean;
	onChange: (checked: boolean) => void;
	prominent?: boolean;
}) {
	return (
		<button
			type="button"
			role="switch"
			aria-checked={checked}
			onClick={() => onChange(!checked)}
			className={`flex w-full items-center justify-between gap-3 rounded-[6px] border px-3 py-2 text-left transition-colors ${
				checked
					? "border-[var(--cyan)] bg-[var(--cyan-soft)]"
					: prominent
						? "border-[var(--card-border)] bg-[var(--panel-subtle)] hover:border-[var(--accent)]"
						: "border-[var(--line)] bg-[var(--panel-subtle)] hover:border-[var(--card-border)]"
			}`}
		>
			<div className="min-w-0 flex-1">
				<div className="text-[12.5px] font-bold text-[var(--text)]">{label}</div>
				{description && (
					<div className="text-[11px] text-[var(--muted)] leading-snug mt-0.5">{description}</div>
				)}
			</div>
			<div className="flex items-center gap-2 shrink-0">
				<span className="enikk-mono text-[10.5px] font-bold text-[var(--muted)]">
					{checked ? "On" : "Off"}
				</span>
				<span
					aria-hidden="true"
					className={`relative inline-flex h-5 w-9 items-center rounded-full border transition-colors ${
						checked
							? "border-[var(--cyan)] bg-[var(--cyan)]"
							: "border-[var(--card-border)] bg-[var(--panel)]"
					}`}
				>
					<span
						className={`inline-block h-3.5 w-3.5 rounded-full transition-transform ${
							checked
								? "translate-x-[17px] bg-[#04111a]"
								: "translate-x-[2px] bg-[var(--muted)]"
						}`}
					/>
				</span>
			</div>
		</button>
	);
}

export function ShapePicker({
	aspect,
	customWidth,
	customHeight,
	onChange,
	compact = false,
}: {
	aspect: ExportAspect;
	customWidth: number;
	customHeight: number;
	onChange: (patch: Partial<Pick<ExportSettings, "aspect" | "customWidth" | "customHeight">>) => void;
	compact?: boolean;
}) {
	return (
		<div className="flex flex-col gap-2">
			<RadioPills
				label="Shape"
				value={aspect}
				options={SHAPE_OPTIONS}
				onChange={(next) => onChange({ aspect: next })}
				compact={compact}
			/>
			{aspect === "custom" && (
				<div className="enikk-subcard p-2 grid grid-cols-2 gap-2">
					<div className="flex flex-col gap-1">
						<span className="text-[11px] font-semibold text-[var(--muted)]">Width</span>
						<NumberInput
							label="Custom width in pixels"
							value={customWidth}
							min={64}
							max={3840}
							step={2}
							decimals={0}
							suffix="px"
							onChange={(v) =>
								onChange({ customWidth: Math.max(64, Math.min(3840, Math.round(v))) })
							}
						/>
					</div>
					<div className="flex flex-col gap-1">
						<span className="text-[11px] font-semibold text-[var(--muted)]">Height</span>
						<NumberInput
							label="Custom height in pixels"
							value={customHeight}
							min={64}
							max={3840}
							step={2}
							decimals={0}
							suffix="px"
							onChange={(v) =>
								onChange({ customHeight: Math.max(64, Math.min(3840, Math.round(v))) })
							}
						/>
					</div>
				</div>
			)}
		</div>
	);
}
