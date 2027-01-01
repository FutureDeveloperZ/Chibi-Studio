import { readTime, useTimelineClock } from "../useTimelineClock";
import { ChevronDown, ChevronRight, MoreHorizontal } from "lucide-react";
import {
	type KeyboardEvent,
	type ReactNode,
	type RefObject,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import type { Vec3 } from "../../types/studio";

const INPUT_BASE =
	"h-7 min-w-0 rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] px-2 text-[12px] text-[var(--text)] transition-colors hover:border-[var(--card-border)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] focus-visible:outline-offset-0 disabled:cursor-not-allowed disabled:opacity-45";

const POPOVER_GAP = 6;
const POPOVER_EDGE = 8;

function formatNumber(value: number, decimals: number): string {
	if (!Number.isFinite(value)) return "0";
	const rounded = Number(value.toFixed(decimals));
	return Object.is(rounded, -0) ? "0" : String(rounded);
}

function clampValue(value: number, min?: number, max?: number): number {
	let out = value;
	if (min !== undefined && out < min) out = min;
	if (max !== undefined && out > max) out = max;
	return out;
}

/** Floating panel portaled into .redesign so it never clips inside scroll containers or narrow sidebars. */
export function PortalPopover({
	anchor,
	onClose,
	align = "left",
	minWidth = 180,
	ariaLabel,
	role = "menu",
	children,
}: {
	anchor: RefObject<HTMLElement | null>;
	onClose: () => void;
	align?: "left" | "right" | "match";
	minWidth?: number;
	ariaLabel: string;
	role?: "menu" | "dialog" | "listbox";
	children: ReactNode;
}) {
	const panelRef = useRef<HTMLDivElement | null>(null);
	const onCloseRef = useRef(onClose);
	onCloseRef.current = onClose;

	const [box, setBox] = useState<{
		left: number;
		top?: number;
		bottom?: number;
		width?: number;
		maxHeight: number;
	} | null>(null);

	useLayoutEffect(() => {
		const place = () => {
			const rect = anchor.current?.getBoundingClientRect();
			const panel = panelRef.current;
			if (!rect || !panel) return;

			const width = align === "match" ? Math.max(rect.width, minWidth) : Math.max(panel.offsetWidth, minWidth);
			const above = rect.top - POPOVER_GAP - POPOVER_EDGE;
			const below = window.innerHeight - rect.bottom - POPOVER_GAP - POPOVER_EDGE;

			const rawLeft = align === "right" ? rect.right - width : rect.left;
			const left = Math.max(POPOVER_EDGE, Math.min(rawLeft, window.innerWidth - width - POPOVER_EDGE));

			const needed = panel.scrollHeight + 4;
			const openBelow = below >= needed || below >= above;
			if (openBelow) {
				setBox({
					left,
					top: rect.bottom + POPOVER_GAP,
					width: align === "match" ? width : undefined,
					maxHeight: Math.max(120, below),
				});
			} else {
				setBox({
					left,
					bottom: window.innerHeight - rect.top + POPOVER_GAP,
					width: align === "match" ? width : undefined,
					maxHeight: Math.max(120, above),
				});
			}
		};

		place();
		window.addEventListener("resize", place);
		window.addEventListener("scroll", place, true);
		return () => {
			window.removeEventListener("resize", place);
			window.removeEventListener("scroll", place, true);
		};
	}, [anchor, align, minWidth]);

	useLayoutEffect(() => {
		const onPointerDown = (e: PointerEvent) => {
			const target = e.target;
			if (!(target instanceof Node)) return;
			if (!panelRef.current?.contains(target) && !anchor.current?.contains(target)) {
				onCloseRef.current();
			}
		};
		const onKeyDown = (e: globalThis.KeyboardEvent) => {
			if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				onCloseRef.current();
				anchor.current?.focus();
			}
		};
		window.addEventListener("pointerdown", onPointerDown, true);
		window.addEventListener("keydown", onKeyDown, true);
		return () => {
			window.removeEventListener("pointerdown", onPointerDown, true);
			window.removeEventListener("keydown", onKeyDown, true);
		};
	}, [anchor]);

	return createPortal(
		<div
			ref={panelRef}
			role={role}
			aria-label={ariaLabel}
			onKeyDown={(e) => {
				if (e.key === " ") e.stopPropagation();
			}}
			style={{
				...box,
				minWidth: `${minWidth}px`,
				visibility: box ? "visible" : "hidden",
			}}
			className="fixed z-50 flex max-w-[calc(100vw-16px)] flex-col overflow-y-auto rounded-[7px] border border-[var(--card-border)] bg-[var(--panel)] p-1.5 text-[12px] text-[var(--text)] shadow-[var(--shadow-panel)]"
		>
			{children}
		</div>,
		document.querySelector(".redesign") ?? document.body,
	);
}

/** Single collapsible card component used across all ObjectInspector sections. */
export function CollapsibleCard({
	title,
	icon,
	defaultOpen = true,
	badge,
	trailing,
	children,
}: {
	title: string;
	icon?: ReactNode;
	defaultOpen?: boolean;
	badge?: ReactNode;
	trailing?: ReactNode;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(defaultOpen);

	return (
		<section className="enikk-card overflow-hidden">
			<div className="flex items-center">
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen((prev) => !prev)}
					className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-[var(--panel-subtle)]"
				>
					{icon && (
						<span className="grid h-5 w-5 flex-none place-items-center rounded-[4px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--accent)]">
							{icon}
						</span>
					)}
					<span className="min-w-0 flex-1 truncate text-[12px] font-bold text-[var(--text)]">
						{title}
					</span>
					{badge}
					<span className="flex-none text-[var(--muted)]" aria-hidden="true">
						{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
					</span>
				</button>
				{trailing && <div className="flex-none pr-1.5">{trailing}</div>}
			</div>
			{open && (
				<div className="flex flex-col gap-2.5 border-t border-[var(--line)] px-2.5 py-2.5">
					{children}
				</div>
			)}
		</section>
	);
}

/** Header row with round colored icon, editable or static name, and a ... overflow menu. */
export function ObjectHeader({
	color,
	icon,
	name,
	nameLabel,
	subtitle,
	onNameChange,
	menuContent,
}: {
	color: string;
	icon: ReactNode;
	name: string;
	nameLabel: string;
	subtitle?: string;
	onNameChange?: (next: string) => void;
	menuContent?: (close: () => void) => ReactNode;
}) {
	const [menuOpen, setMenuOpen] = useState(false);
	const menuBtnRef = useRef<HTMLButtonElement | null>(null);

	return (
		<div className="flex items-center gap-2.5">
			<span
				className="grid h-9 w-9 flex-none place-items-center overflow-hidden rounded-full border-2"
				style={{
					color: `color-mix(in srgb, ${color} 68%, var(--text))`,
					borderColor: `color-mix(in srgb, ${color} 72%, var(--text))`,
					backgroundColor: `color-mix(in srgb, ${color} 24%, var(--panel-subtle))`,
				}}
				aria-hidden="true"
			>
				{icon}
			</span>

			<div className="min-w-0 flex-1">
				{onNameChange ? (
					<input
						type="text"
						aria-label={nameLabel}
						title={nameLabel}
						value={name}
						onChange={(e) => onNameChange(e.target.value)}
						className="h-7 w-full min-w-0 rounded-[5px] border border-transparent bg-transparent px-1.5 -ml-1.5 text-[14px] font-bold text-[var(--text)] transition-colors hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] focus:border-[var(--accent)] focus:bg-[var(--panel-subtle)] focus:outline-none"
					/>
				) : (
					<div className="truncate text-[14px] font-bold text-[var(--text)]" title={name}>
						{name}
					</div>
				)}
				{subtitle && (
					<div className="truncate text-[10.5px] text-[var(--muted)]">{subtitle}</div>
				)}
			</div>

			{menuContent && (
				<>
					<button
						ref={menuBtnRef}
						type="button"
						aria-haspopup="menu"
						aria-expanded={menuOpen}
						aria-label="More options"
						title="More options"
						onClick={() => setMenuOpen((prev) => !prev)}
						className={`grid h-8 w-8 flex-none place-items-center rounded-[5px] border transition-colors ${
							menuOpen
								? "border-[var(--accent)] bg-[var(--panel-subtle)] text-[var(--text)]"
								: "border-transparent text-[var(--muted)] hover:border-[var(--line)] hover:bg-[var(--panel-subtle)] hover:text-[var(--text)]"
						}`}
					>
						<MoreHorizontal size={16} />
					</button>
					{menuOpen && (
						<PortalPopover
							anchor={menuBtnRef}
							onClose={() => setMenuOpen(false)}
							align="right"
							minWidth={196}
							ariaLabel="Object options"
						>
							{menuContent(() => setMenuOpen(false))}
						</PortalPopover>
					)}
				</>
			)}
		</div>
	);
}

export function MenuRow({
	icon,
	label,
	danger = false,
	active = false,
	onClick,
}: {
	icon?: ReactNode;
	label: string;
	danger?: boolean;
	active?: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			role="menuitem"
			onClick={onClick}
			className={`flex h-8 w-full items-center gap-2 rounded-[5px] px-2 text-left text-[12px] font-semibold transition-colors ${
				danger
					? "text-[var(--danger)] hover:bg-[var(--danger-soft)]"
					: active
						? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
						: "text-[var(--text)] hover:bg-[var(--panel-subtle)]"
			}`}
		>
			{icon && <span className="flex-none">{icon}</span>}
			<span className="min-w-0 flex-1 truncate">{label}</span>
		</button>
	);
}

export interface ActionTileItem {
	id: string;
	label: string;
	icon: ReactNode;
	title?: string;
	active?: boolean;
	danger?: boolean;
	disabled?: boolean;
	hasPopup?: boolean;
	expanded?: boolean;
	buttonRef?: RefObject<HTMLButtonElement | null>;
	onClick: () => void;
}

/** Row of big icon tiles under the object header. */
export function ActionTiles({ tiles }: { tiles: readonly ActionTileItem[] }) {
	const cols =
		tiles.length <= 2 ? "grid-cols-2" : tiles.length === 3 ? "grid-cols-3" : "grid-cols-4";
	return (
		<div className={`grid ${cols} gap-1.5`}>
			{tiles.map((tile) => (
				<button
					key={tile.id}
					ref={tile.buttonRef}
					type="button"
					disabled={tile.disabled}
					title={tile.title ?? tile.label}
					aria-pressed={tile.hasPopup ? undefined : tile.active}
					aria-haspopup={tile.hasPopup ? "menu" : undefined}
					aria-expanded={tile.hasPopup ? tile.expanded : undefined}
					onClick={tile.onClick}
					className={`flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-1 rounded-[6px] border px-1.5 py-1.5 text-center transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
						tile.danger
							? "border-[var(--danger)]/50 bg-[var(--danger-soft)] text-[var(--danger)] hover:border-[var(--danger)]"
							: tile.active
								? "border-[var(--cyan)] bg-[var(--cyan-soft)] text-[var(--cyan)]"
								: "border-[var(--card-border)] bg-[var(--panel-subtle)] text-[var(--text)] hover:border-[var(--accent)] hover:bg-[var(--panel)]"
					}`}
				>
					<span
						className={
							tile.danger || tile.active ? "text-current" : "text-[var(--accent)]"
						}
						aria-hidden="true"
					>
						{tile.icon}
					</span>
					<span className="w-full text-[10.5px] font-bold leading-[1.15]">{tile.label}</span>
				</button>
			))}
		</div>
	);
}

export function Row({ label, children }: { label: string; children: ReactNode }) {
	return (
		<label className="flex min-h-7 items-center gap-2">
			<span className="w-[92px] flex-none text-[11.5px] text-[var(--muted)]">{label}</span>
			<span className="flex min-w-0 flex-1 items-center gap-1.5">{children}</span>
		</label>
	);
}

export function Slider({
	liveValue,
	label,
	value,
	min,
	max,
	step = 0.01,
	format = (v) => v.toFixed(2),
	onChange,
}: {
	label: string;
	value: number;
	min: number;
	max: number;
	step?: number;
	format?: (v: number) => string;
	liveValue?: (time: number) => number;
	onChange: (v: number) => void;
}) {
	const input = useRef<HTMLInputElement>(null);
	const output = useRef<HTMLSpanElement>(null);
	useTimelineClock(liveValue ? (time) => {
		const v = liveValue(time);
		if (input.current) input.current.value = String(v);
		if (output.current) output.current.textContent = format(v);
	} : null);
	return (
		<Row label={label}>
			<input
				ref={input}
				type="range"
				min={min}
				max={max}
				step={step}
				value={value}
				onChange={(e) => onChange(Number(e.target.value))}
				className="enikk-range min-w-0 flex-1"
			/>
			<span ref={output} className="enikk-mono w-[42px] flex-none text-right text-[11px] text-[var(--text)]">
				{format(value)}
			</span>
		</Row>
	);
}

interface NumberFieldProps {
	liveValue?: (time: number) => number;
	label: string;
	value: number;
	step?: number;
	min?: number;
	max?: number;
	decimals?: number;
	suffix?: string;
	disabled?: boolean;
	onChange: (v: number) => void;
}

/**
 * Applies each valid number as it's typed, keeping a draft so half-typed input ("-", "12.") stays put.
 * Leaving the field applies nothing: by then the playhead may have moved, and the old value would
 * land on the new time.
 */
function NumberField({
	liveValue,
	label,
	value,
	step = 0.1,
	min,
	max,
	decimals = 2,
	suffix,
	disabled = false,
	onChange,
}: NumberFieldProps) {
	const [draft, setDraft] = useState<string | null>(null);
	const input = useRef<HTMLInputElement>(null);
	useTimelineClock(liveValue && draft === null ? (time) => {
		if (input.current) input.current.value = formatNumber(liveValue(time), decimals);
	} : null);

	const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "Enter") {
			e.currentTarget.blur();
		} else if (e.key === "Escape") {
			e.stopPropagation();
			e.currentTarget.blur();
		} else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
			e.preventDefault();
			const delta = step * (e.shiftKey ? 10 : 1) * (e.key === "ArrowUp" ? 1 : -1);
			const next = clampValue(Number(((liveValue?.(readTime()) ?? value) + delta).toFixed(Math.max(decimals, 3))), min, max);
			onChange(next);
			setDraft(null);
		}
	};

	return (
		<>
			<input
				type="text"
				ref={input}
				inputMode="decimal"
				aria-label={label}
				title={label}
				disabled={disabled}
				value={draft ?? formatNumber(value, decimals)}
				onChange={(e) => {
					const raw = e.target.value;
					setDraft(raw);
					const parsed = Number(raw);
					if (raw.trim() !== "" && Number.isFinite(parsed)) onChange(clampValue(parsed, min, max));
				}}
				onBlur={() => setDraft(null)}
				onKeyDown={handleKeyDown}
				className="enikk-mono h-full w-full min-w-0 bg-transparent text-right text-[11.5px] text-[var(--text)] outline-none disabled:cursor-not-allowed"
			/>
			{suffix && (
				<span className="enikk-mono ml-0.5 flex-none text-[10.5px] text-[var(--muted)]">
					{suffix}
				</span>
			)}
		</>
	);
}

export function NumberInput(props: NumberFieldProps) {
	return (
		<div
			className={`flex h-7 min-w-0 flex-1 items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] px-1.5 transition-colors hover:border-[var(--card-border)] focus-within:border-[var(--accent)] focus-within:ring-1 focus-within:ring-[var(--accent)] ${
				props.disabled ? "cursor-not-allowed opacity-45" : ""
			}`}
		>
			<NumberField {...props} />
		</div>
	);
}

const AXIS_META = [
	{ key: "X", color: "var(--danger)" },
	{ key: "Y", color: "var(--ok)" },
	{ key: "Z", color: "var(--cyan)" },
] as const;

/** 3-column X / Y / Z axis group modeled after the reference panel, fitting comfortably in 344 px. */
export function AxisGroup({
	liveValues,
	label,
	values,
	step = 0.1,
	decimals = 2,
	suffix,
	disabledAxes,
	hint,
	onChange,
}: {
	label: string;
	values: Vec3;
	liveValues?: (time: number) => Vec3;
	step?: number;
	decimals?: number;
	suffix?: string;
	disabledAxes?: readonly [boolean, boolean, boolean];
	hint?: string;
	onChange: (index: 0 | 1 | 2, v: number) => void;
}) {
	const indices: readonly [0, 1, 2] = [0, 1, 2];

	return (
		<div className="flex flex-col gap-1" role="group" aria-label={label}>
			<span className="text-[11.5px] font-semibold text-[var(--muted)]">{label}</span>
			<div className="grid grid-cols-3 gap-1.5">
				{indices.map((i) => {
					const axis = AXIS_META[i];
					const disabled = disabledAxes?.[i] ?? false;
					return (
						<div
							key={axis.key}
							className={`flex h-7 min-w-0 items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] pl-1.5 pr-1 transition-colors hover:border-[var(--card-border)] focus-within:border-[var(--accent)] focus-within:ring-1 focus-within:ring-[var(--accent)] ${
								disabled ? "cursor-not-allowed opacity-45" : ""
							}`}
						>
							<span
								className="enikk-mono mr-1 flex-none text-[10.5px] font-bold select-none"
								style={{ color: axis.color }}
								aria-hidden="true"
							>
								{axis.key}
							</span>
							<NumberField
								label={`${label} ${axis.key}`}
								value={values[i]}
								liveValue={liveValues && ((time) => liveValues(time)[i])}
								step={step}
								decimals={decimals}
								suffix={suffix}
								disabled={disabled}
								onChange={(v) => onChange(i, v)}
							/>
						</div>
					);
				})}
			</div>
			{hint && <p className="m-0 text-[10.5px] leading-snug text-[var(--muted)]">{hint}</p>}
		</div>
	);
}

export function Check({
	label,
	checked,
	onChange,
}: {
	label: string;
	checked: boolean;
	onChange: (on: boolean) => void;
}) {
	return (
		<label className="inline-flex min-h-6 cursor-pointer items-center gap-1.5 text-[12px] text-[var(--text)]">
			<input
				type="checkbox"
				checked={checked}
				onChange={(e) => onChange(e.target.checked)}
				className="h-3.5 w-3.5 accent-[var(--accent)]"
			/>
			<span>{label}</span>
		</label>
	);
}

export function Choice<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: ReadonlyArray<{ id: T; label: string }>;
	onChange: (v: T) => void;
}) {
	return (
		<Row label={label}>
			<select
				value={value}
				onChange={(e) => {
					const hit = options.find((o) => o.id === e.target.value);
					if (hit) onChange(hit.id);
				}}
				className={`w-full flex-1 ${INPUT_BASE}`}
			>
				{options.map((o) => (
					<option key={o.id} value={o.id}>
						{o.label}
					</option>
				))}
			</select>
		</Row>
	);
}

export function ColorInput({
	label,
	value,
	onChange,
}: {
	label: string;
	value: string;
	onChange: (v: string) => void;
}) {
	return (
		<Row label={label}>
			<input
				type="color"
				aria-label={label}
				value={value}
				onChange={(e) => onChange(e.target.value)}
				className="h-7 w-10 flex-none cursor-pointer rounded-[5px] border border-[var(--line)] bg-transparent p-0.5"
			/>
			<span className="enikk-mono text-[11px] text-[var(--muted)]">{value}</span>
		</Row>
	);
}

export function PanelButton({
	onClick,
	danger = false,
	active = false,
	disabled = false,
	title,
	className = "",
	children,
}: {
	onClick: () => void;
	danger?: boolean;
	active?: boolean;
	disabled?: boolean;
	title?: string;
	className?: string;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={disabled}
			title={title}
			aria-pressed={active ? true : undefined}
			className={`enikk-btn enikk-btn-sm !min-h-[28px] !px-2.5 !text-[11.5px] ${
				danger ? "enikk-btn-danger" : active ? "enikk-btn-cyan" : ""
			} ${className}`}
		>
			{children}
		</button>
	);
}
