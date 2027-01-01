import { readTime } from "../useTimelineClock";
import {
	Clock,
	Copy,
	Minus,
	Music2,
	Plus,
	Scissors,
	SkipForward,
	Sliders,
	Trash2,
} from "lucide-react";
import { getBuiltInDanceMeta, isCustomDanceId } from "../../engine/BuiltInDances";
import { clipLoopSeconds } from "../../engine/directorClips";
import { MAX_TIMELINE_SEC, useStudioStore } from "../../store/useStudioStore";
import type { DirectorDanceCue } from "../../types/studio";
import { VariantAvatar } from "../ActorPicker";
import { computeHoldStart, formatClipDuration, formatRepeatCount } from "./ClipBlock";
import {
	type ActionTileItem,
	ActionTiles,
	Check,
	CollapsibleCard,
	MenuRow,
	NumberInput,
	ObjectHeader,
	PanelButton,
	Row,
	Slider,
} from "./fields";

const MIN_CLIP_SEC = 0.2;
const MIN_TIMELINE_SEC = 0.5;

function clamp(value: number, min: number, max: number): number {
	return Math.max(min, Math.min(max, value));
}

function round3(value: number): number {
	return Number(value.toFixed(3));
}

export function ClipInspector({
	cue,
	resting,
}: {
	cue: DirectorDanceCue;
	resting: boolean;
}) {
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const runtime = useStudioStore((s) => s.runtime);
	const userDances = useStudioStore((s) => s.userDances);
	const beatSync = useStudioStore((s) => s.beatSync);
	const director = useStudioStore((s) => s.director);
	const duration = useStudioStore((s) => s.timeline.duration);

	const store = useStudioStore.getState();
	const isDance = isCustomDanceId(cue.motionId);
	const motionVariant = !isDance ? variantMap[cue.motionId] : undefined;
	const localModel = !isDance && cue.motionId.startsWith("local:") ? localModels[cue.motionId] : undefined;
	const danceMeta = isDance
		? (getBuiltInDanceMeta(cue.motionId) ?? userDances.find((d) => d.id === cue.motionId))
		: undefined;

	const defaultLabel = isDance ? (danceMeta?.name ?? cue.clip) : cue.clip;
	const displayName = cue.label ?? defaultLabel;

	const ownerName = motionVariant?.baseName ?? motionVariant?.name ?? localModel?.name;
	const kindLabel = isDance ? "Dance" : ownerName ? `${ownerName} motion` : "Motion";
	const subtitle = resting ? `${kindLabel} · Playing now` : kindLabel;

	const timelineEnd =
		director.durationFixed && director.durationSec !== null
			? clamp(director.durationSec, MIN_TIMELINE_SEC, MAX_TIMELINE_SEC)
			: Math.max(duration, director.durationSec ?? 0, MIN_TIMELINE_SEC);

	const loopSec = clipLoopSeconds(cue, { variantMap, runtime, userDances, beatSync });
	const speed = cue.speed ?? 1;
	const offsetSec = cue.offsetSec ?? 0;
	const isLooping = cue.loop !== false;

	const canSplit = useStudioStore(({ timeline: { time } }) =>
		time > cue.startSec + 0.16 && time < cue.startSec + cue.durationSec - 0.16,
	);

	const setLength = (nextSec: number) => {
		store.resizeDirectorDanceCue(cue.id, clamp(round3(nextSec), MIN_CLIP_SEC, MAX_TIMELINE_SEC));
	};

	const toEndSec = round3(timelineEnd - cue.startSec);
	const canReachEnd = toEndSec >= MIN_CLIP_SEC;
	const isAtEnd = canReachEnd && Math.abs(cue.durationSec - toEndSec) < 0.05;

	const repeats = loopSec !== null && loopSec > 1e-3 ? cue.durationSec / loopSec : null;
	const holdStart = !isLooping
		? computeHoldStart(cue.durationSec, loopSec, offsetSec, speed)
		: null;

	const playSummary = (() => {
		if (loopSec === null || repeats === null) return null;
		if (!isLooping && holdStart !== null) {
			const heldSec = Math.max(0, cue.durationSec - holdStart);
			return `Plays once, then holds for ${formatClipDuration(heldSec)}.`;
		}
		const countText = formatRepeatCount(repeats);
		return countText === "1"
			? `Plays 1 time · ${formatClipDuration(loopSec)} per loop`
			: `Plays ${countText} times · ${formatClipDuration(loopSec)} per loop`;
	})();

	const tiles: ActionTileItem[] = [
		{
			id: "split",
			label: "Split",
			icon: <Scissors size={15} />,
			disabled: !canSplit,
			title: canSplit
				? "Split clip at playhead"
				: "Move playhead inside this clip to split",
			onClick: () => store.splitDirectorDanceCue(cue.id, readTime()),
		},
		{
			id: "duplicate",
			label: "Duplicate",
			icon: <Copy size={15} />,
			title: "Duplicate clip after this one",
			onClick: () => store.duplicateDirectorDanceCue(cue.id),
		},
		{
			id: "jump",
			label: "Jump to it",
			icon: <SkipForward size={15} />,
			title: `Move playhead to ${cue.startSec.toFixed(2)}s`,
			onClick: () => store.seekTimeline(cue.startSec),
		},
		{
			id: "delete",
			label: "Delete",
			icon: <Trash2 size={15} />,
			danger: true,
			title: "Delete clip",
			onClick: () => store.removeDirectorSelection(),
		},
	];

	return (
		<div className="flex flex-col gap-2.5">
			<ObjectHeader
				color={isDance ? "var(--cyan)" : "var(--accent)"}
				icon={
					isDance ? (
						<Music2 size={16} />
					) : (
						<VariantAvatar
							variant={motionVariant}
							localName={localModel?.name}
							size={32}
							className="!rounded-full !border-0"
						/>
					)
				}
				name={displayName}
				nameLabel="Clip name"
				subtitle={subtitle}
				onNameChange={(label) => store.updateDirectorDanceCue(cue.id, { label })}
				menuContent={(close) => (
					<div className="flex flex-col gap-0.5">
						<MenuRow
							icon={<Copy size={13} />}
							label="Duplicate"
							onClick={() => {
								store.duplicateDirectorDanceCue(cue.id);
								close();
							}}
						/>
						<div className="my-0.5 border-t border-[var(--line)] pt-1">
							<MenuRow
								icon={<Trash2 size={13} />}
								label="Delete"
								danger
								onClick={() => {
									close();
									store.removeDirectorSelection();
								}}
							/>
						</div>
					</div>
				)}
			/>

			<ActionTiles tiles={tiles} />

			<CollapsibleCard title="Length" icon={<Clock size={12} />} defaultOpen>
				<div className="flex min-h-7 items-center gap-2">
					<span className="w-[92px] flex-none text-[11.5px] text-[var(--muted)]">Lasts</span>
					<div className="flex min-w-0 flex-1 items-center gap-1">
						<button
							type="button"
							disabled={cue.durationSec <= MIN_CLIP_SEC}
							onClick={(e) => setLength(cue.durationSec - (e.shiftKey ? 5 : 1))}
							aria-label="Shorten clip by 1 second"
							title="Shorten by 1 s (Shift: 5 s)"
							className="grid h-7 w-7 flex-none place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
						>
							<Minus size={12} />
						</button>
						<NumberInput
							label="Clip length in seconds"
							value={cue.durationSec}
							min={MIN_CLIP_SEC}
							max={MAX_TIMELINE_SEC}
							step={0.1}
							decimals={2}
							suffix="s"
							onChange={setLength}
						/>
						<button
							type="button"
							disabled={cue.durationSec >= MAX_TIMELINE_SEC}
							onClick={(e) => setLength(cue.durationSec + (e.shiftKey ? 5 : 1))}
							aria-label="Extend clip by 1 second"
							title="Extend by 1 s (Shift: 5 s)"
							className="grid h-7 w-7 flex-none place-items-center rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--text)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
						>
							<Plus size={12} />
						</button>
					</div>
				</div>

				{loopSec !== null ? (
					<div className="grid grid-cols-2 gap-1.5">
						<PanelButton
							active={Math.abs(cue.durationSec - loopSec) < 0.05}
							onClick={() => setLength(loopSec)}
						>
							Play once
						</PanelButton>
						<PanelButton
							active={Math.abs(cue.durationSec - loopSec * 2) < 0.05}
							onClick={() => setLength(loopSec * 2)}
						>
							2 times
						</PanelButton>
						<PanelButton
							active={Math.abs(cue.durationSec - loopSec * 4) < 0.05}
							onClick={() => setLength(loopSec * 4)}
						>
							4 times
						</PanelButton>
						<PanelButton
							active={isAtEnd}
							disabled={!canReachEnd}
							onClick={() => setLength(toEndSec)}
						>
							To the end
						</PanelButton>
					</div>
				) : (
					<PanelButton
						className="w-full"
						active={isAtEnd}
						disabled={!canReachEnd}
						onClick={() => setLength(toEndSec)}
					>
						To the end
					</PanelButton>
				)}

				{playSummary && (
					<p className="m-0 text-[11px] leading-snug text-[var(--muted)]">{playSummary}</p>
				)}
			</CollapsibleCard>

			<CollapsibleCard title="Timing" icon={<Sliders size={12} />} defaultOpen>
				<Row label="Starts at">
					<NumberInput
						label="Clip start in seconds"
						value={cue.startSec}
						min={0}
						max={MAX_TIMELINE_SEC}
						step={0.1}
						decimals={2}
						suffix="s"
						onChange={(startSec) => store.updateDirectorDanceCue(cue.id, { startSec })}
					/>
				</Row>

				<Slider
					label="Speed"
					value={speed}
					min={0.25}
					max={2.5}
					step={0.05}
					format={(v) => `${Number(v.toFixed(2))}×`}
					onChange={(nextSpeed) => store.updateDirectorDanceCue(cue.id, { speed: nextSpeed })}
				/>

				<div className="flex flex-col gap-1">
					<Check
						label="Repeat until it ends"
						checked={isLooping}
						onChange={(loop) => store.updateDirectorDanceCue(cue.id, { loop })}
					/>
					<p className="m-0 pl-5 text-[10.5px] leading-snug text-[var(--muted)]">
						When off, holds the last pose after playing once.
					</p>
				</div>

				<Row label="Skip into it">
					<NumberInput
						label="Skip into clip in seconds"
						value={offsetSec}
						min={0}
						max={MAX_TIMELINE_SEC}
						step={0.1}
						decimals={2}
						suffix="s"
						onChange={(nextOffset) =>
							store.updateDirectorDanceCue(cue.id, { offsetSec: nextOffset })
						}
					/>
				</Row>
			</CollapsibleCard>
		</div>
	);
}
