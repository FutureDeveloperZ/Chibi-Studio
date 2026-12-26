import { RotateCcw } from "lucide-react";
import type { Vec3 } from "../types/studio";

export interface AxisSlidersProps {
	label: string;
	value: Vec3;
	min: number;
	max: number;
	step: number;
	unit?: string;
	onChange: (next: Vec3) => void;
	onReset?: () => void;
	disabled?: boolean;
}

const AXES = [
	{
		key: "X",
		index: 0 as const,
		chipClass: "text-rose-400 bg-rose-500/15 border-rose-500/40",
	},
	{
		key: "Y",
		index: 1 as const,
		chipClass: "text-emerald-400 bg-emerald-500/15 border-emerald-500/40",
	},
	{
		key: "Z",
		index: 2 as const,
		chipClass: "text-sky-400 bg-sky-500/15 border-sky-500/40",
	},
];

function decimalsForStep(step: number): number {
	if (!Number.isFinite(step) || step <= 0) return 2;
	const text = step.toString();
	const dot = text.indexOf(".");
	return dot === -1 ? 0 : Math.min(4, text.length - dot - 1);
}

function roundToStep(val: number, step: number): number {
	const dec = decimalsForStep(step);
	const factor = 10 ** dec;
	return Math.round(val * factor) / factor;
}

export function AxisSliders({
	label,
	value,
	min,
	max,
	step,
	unit = "",
	onChange,
	onReset,
	disabled = false,
}: AxisSlidersProps) {
	const updateAxis = (axisIndex: 0 | 1 | 2, raw: number) => {
		if (!Number.isFinite(raw)) return;
		const next: Vec3 = [value[0], value[1], value[2]];
		next[axisIndex] = roundToStep(raw, step);
		onChange(next);
	};

	const decimals = decimalsForStep(step);

	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between gap-2">
				<span className="text-[11px] font-bold uppercase tracking-[0.07em] text-[var(--muted)]">
					{label}
				</span>
				{onReset && (
					<button
						type="button"
						onClick={onReset}
						disabled={disabled}
						title={`Reset ${label}`}
						className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-wider text-[var(--muted)] hover:text-[var(--accent)] rounded border border-transparent hover:border-[var(--line)] transition-colors disabled:opacity-40"
					>
						<RotateCcw className="w-3 h-3" />
						Reset
					</button>
				)}
			</div>

			<div className="flex flex-col gap-1.5">
				{AXES.map((axis) => {
					const current = value[axis.index];
					const sliderVal = Math.max(min, Math.min(max, current));
					return (
						<div key={axis.key} className="flex items-center gap-1.5">
							<span
								className={`inline-grid place-items-center w-5 h-5 rounded text-[10px] font-bold border shrink-0 enikk-mono ${axis.chipClass}`}
							>
								{axis.key}
							</span>
							<input
								type="range"
								className="enikk-range flex-1 min-w-0"
								min={min}
								max={max}
								step={step}
								value={sliderVal}
								disabled={disabled}
								aria-label={`${label} ${axis.key}`}
								onChange={(e) => updateAxis(axis.index, Number.parseFloat(e.target.value))}
							/>
							<div className="flex items-center gap-0.5 shrink-0">
								<input
									type="number"
									className="enikk-input enikk-mono !w-[68px] !min-h-[26px] !py-0.5 !px-1.5 text-right !text-[11.5px]"
									min={min}
									max={max}
									step={step}
									value={Number.isFinite(current) ? Number(current.toFixed(decimals)) : 0}
									disabled={disabled}
									aria-label={`${label} ${axis.key} numeric`}
									onChange={(e) => {
										const parsed = Number.parseFloat(e.target.value);
										if (Number.isFinite(parsed)) {
											updateAxis(axis.index, parsed);
										}
									}}
								/>
								{unit && (
									<span className="text-[10.5px] text-[var(--muted)] enikk-mono w-3 text-left">
										{unit}
									</span>
								)}
							</div>
						</div>
					);
				})}
			</div>
		</div>
	);
}
