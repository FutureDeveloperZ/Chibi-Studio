import { readTime } from "../useTimelineClock";
import {
	AlertTriangle,
	Camera,
	Clock,
	Copy,
	Crosshair,
	Diamond,
	Eye,
	EyeOff,
	FolderOpen,
	Layers,
	Lightbulb,
	Move,
	Scissors,
	SkipForward,
	Sliders,
	Trash2,
	Type,
	Volume2,
	VolumeX,
} from "lucide-react";
import { evaluateItemPose, KEYFRAME_EASES } from "../../engine/DirectorEngine";
import { moveItem } from "../../engine/directorDefaults";
import { isMediaItem, mediaPlayback } from "../../engine/MediaPlayback";
import { TEXT_FONTS } from "../../engine/OverlayRenderer";
import { aimLightAtCharacter, lightFromView, replaceMedia } from "../../services/directorActions";
import { useStudioStore } from "../../store/useStudioStore";
import type {
	DirectorCamera,
	DirectorCameraCut,
	DirectorItem,
	LightItem,
	LightPose,
	OverlayItem,
	OverlayPose,
	ScreenItem,
	ScreenPose,
	TextFont,
	TextItem,
} from "../../types/studio";
import {
	type ActionTileItem,
	ActionTiles,
	AxisGroup,
	Check,
	Choice,
	CollapsibleCard,
	ColorInput,
	MenuRow,
	NumberInput,
	ObjectHeader,
	PanelButton,
	Row,
	Slider,
} from "./fields";
import { itemColor, itemIcon, itemLabel } from "./ItemRow";

const percent = (v: number) => `${Math.round(v * 100)}%`;
const degrees = (v: number) => `${Math.round(v)}°`;
const seconds = (v: number) => `${v.toFixed(1)}s`;

const FONT_IDS: readonly TextFont[] = ["display", "sans", "book", "serif", "mono"];
const FONT_OPTIONS = FONT_IDS.map((id) => ({ id, label: TEXT_FONTS[id].label }));
const ALIGN_OPTIONS = [
	{ id: "left", label: "Left" },
	{ id: "center", label: "Center" },
	{ id: "right", label: "Right" },
] as const;

type Change = (change: (item: DirectorItem) => DirectorItem) => void;

export function CutInspector({
	cut,
	cameras,
}: {
	cut: DirectorCameraCut;
	cameras: DirectorCamera[];
}) {
	const { updateCameraCut, removeDirectorSelection, seekTimeline } = useStudioStore.getState();
	const targetCam = cameras.find((c) => c.id === cut.cameraId);
	const color = targetCam?.color ?? "var(--accent)";

	const tiles: ActionTileItem[] = [
		{
			id: "jump",
			label: "Jump to cut",
			icon: <SkipForward size={15} />,
			title: `Move playhead to ${cut.t.toFixed(2)}s`,
			onClick: () => seekTimeline(cut.t),
		},
		{
			id: "delete",
			label: "Delete cut",
			icon: <Trash2 size={15} />,
			danger: true,
			onClick: removeDirectorSelection,
		},
	];

	return (
		<div className="flex flex-col gap-2.5">
			<ObjectHeader
				color={color}
				icon={<Scissors size={16} />}
				name="Camera cut"
				nameLabel="Camera cut"
				subtitle={targetCam ? `Switches to ${targetCam.name}` : undefined}
				menuContent={(close) => (
					<MenuRow
						icon={<Trash2 size={13} />}
						label="Delete cut"
						danger
						onClick={() => {
							close();
							removeDirectorSelection();
						}}
					/>
				)}
			/>

			<ActionTiles tiles={tiles} />

			<CollapsibleCard title="Cut" icon={<Scissors size={12} />} defaultOpen>
				<Choice
					label="Cut to"
					value={cut.cameraId}
					options={cameras.map((c) => ({ id: c.id, label: c.name }))}
					onChange={(cameraId) => updateCameraCut(cut.id, { cameraId })}
				/>
				<Row label="At">
					<NumberInput
						label="Cut time in seconds"
						value={cut.t}
						min={0}
						step={0.1}
						decimals={2}
						suffix="s"
						onChange={(t) => updateCameraCut(cut.id, { t })}
					/>
				</Row>
				<Slider
					label="Glide"
					value={cut.blendSec}
					min={0}
					max={4}
					step={0.1}
					format={(v) => (v === 0 ? "Cut" : seconds(v))}
					onChange={(blendSec) => updateCameraCut(cut.id, { blendSec })}
				/>
			</CollapsibleCard>
		</div>
	);
}

function itemKindSubtitle(item: DirectorItem): string {
	switch (item.kind) {
		case "light":
			return item.light === "spot"
				? "Spotlight"
				: item.light === "point"
					? "Point light"
					: "Sun light";
		case "text":
			return "Text overlay";
		case "image":
			return "Picture overlay";
		case "video":
			return "Video overlay";
		case "screen":
			return item.media === "video" ? "Stage video" : "Stage picture";
		case "sound":
			return "Sound";
	}
}

export function ItemInspector({
	item,
	keyId,
}: {
	item: DirectorItem;
	keyId: string | null;
}) {
	const store = useStudioStore.getState();
	const change: Change = (fn) => store.updateDirectorItem(item.id, fn);
	const setPose = (patch: Record<string, number>) => store.poseDirectorItem(item.id, patch, readTime());
	const key = item.keyframes.find((k) => k.id === keyId);
	const missing = isMediaItem(item) && mediaPlayback.isMissing(item.mediaId);
	const Icon = itemIcon(item);
	const color = itemColor(item);
	const toggleVisible = () => change((i) => ({ ...i, visible: !i.visible }));

	const visibilityTile: ActionTileItem =
		item.kind === "sound"
			? {
					id: "visible",
					label: item.visible ? "Mute" : "Unmute",
					icon: item.visible ? <Volume2 size={15} /> : <VolumeX size={15} />,
					active: !item.visible,
					title: item.visible ? "Mute sound" : "Unmute sound",
					onClick: toggleVisible,
				}
			: {
					id: "visible",
					label: item.visible ? "Hide" : "Show",
					icon: item.visible ? <Eye size={15} /> : <EyeOff size={15} />,
					active: !item.visible,
					title: item.visible ? "Hide item" : "Show item",
					onClick: toggleVisible,
				};

	const duplicateTile: ActionTileItem = {
		id: "duplicate",
		label: "Duplicate",
		icon: <Copy size={15} />,
		title: "Duplicate item",
		onClick: () => store.duplicateDirectorItem(item.id),
	};

	const keyframeTile: ActionTileItem = {
		id: "keyframe",
		label: "Keyframe",
		icon: <Diamond size={15} />,
		title: "Add keyframe at the playhead",
		onClick: () => store.keyDirectorItem(item.id, readTime()),
	};

	const replaceTile: ActionTileItem = {
		id: "replace",
		label: "Replace file",
		icon: <FolderOpen size={15} />,
		title: "Pick a different file",
		onClick: () => void replaceMedia(item.id),
	};

	const tiles: ActionTileItem[] =
		item.kind === "light"
			? item.light !== "point"
				? [
						keyframeTile,
						{
							id: "aim",
							label: "Aim at cast",
							icon: <Crosshair size={15} />,
							title: "Point light at active character",
							onClick: () => aimLightAtCharacter(item.id),
						},
						{
							id: "fromView",
							label: "From view",
							icon: <Camera size={15} />,
							title: "Shine from current camera view",
							onClick: () => lightFromView(item.id),
						},
						visibilityTile,
					]
				: [
						keyframeTile,
						{
							id: "fromView",
							label: "From view",
							icon: <Camera size={15} />,
							title: "Place light at current camera view",
							onClick: () => lightFromView(item.id),
						},
						visibilityTile,
						duplicateTile,
					]
			: isMediaItem(item)
				? [keyframeTile, replaceTile, visibilityTile, duplicateTile]
				: [keyframeTile, visibilityTile, duplicateTile];

	return (
		<div className="flex flex-col gap-2.5">
			<ObjectHeader
				color={color}
				icon={<Icon size={16} />}
				name={item.kind === "text" ? itemLabel(item) : item.name}
				nameLabel="Name"
				subtitle={itemKindSubtitle(item)}
				onNameChange={
					item.kind !== "text" ? (name) => change((i) => ({ ...i, name })) : undefined
				}
				menuContent={(close) => (
					<div className="flex flex-col gap-0.5">
						<MenuRow
							icon={
								item.kind === "sound" ? (
									item.visible ? (
										<VolumeX size={13} />
									) : (
										<Volume2 size={13} />
									)
								) : item.visible ? (
									<EyeOff size={13} />
								) : (
									<Eye size={13} />
								)
							}
							label={
								item.kind === "sound"
									? item.visible
										? "Mute"
										: "Unmute"
									: item.visible
										? "Hide"
										: "Show"
							}
							onClick={() => {
								toggleVisible();
								close();
							}}
						/>
						{isMediaItem(item) && (
							<MenuRow
								icon={<FolderOpen size={13} />}
								label="Replace file..."
								onClick={() => {
									close();
									void replaceMedia(item.id);
								}}
							/>
						)}
						<MenuRow
							icon={<Copy size={13} />}
							label="Duplicate"
							onClick={() => {
								store.duplicateDirectorItem(item.id);
								close();
							}}
						/>
						<div className="my-0.5 border-t border-[var(--line)] pt-1">
							{key && (
								<MenuRow
									icon={<Trash2 size={13} />}
									label="Delete keyframe"
									danger
									onClick={() => {
										close();
										store.removeDirectorSelection();
									}}
								/>
							)}
							<MenuRow
								icon={<Trash2 size={13} />}
								label="Delete"
								danger
								onClick={() => {
									close();
									if (key) {
										store.removeDirectorItem(item.id);
									} else {
										store.removeDirectorSelection();
									}
								}}
							/>
						</div>
					</div>
				)}
			/>

			<ActionTiles tiles={tiles} />

			{missing && (
				<div className="flex flex-col gap-2 rounded-[6px] border border-[var(--danger)] bg-[var(--danger-soft)] px-2.5 py-2 text-[11.5px] text-[var(--text)]">
					<div className="flex items-start gap-2">
						<AlertTriangle size={14} className="mt-0.5 flex-none text-[var(--danger)]" />
						<p className="m-0 leading-snug">
							This file isn't in this browser. Pick it again to bring it back.
						</p>
					</div>
					<PanelButton onClick={() => void replaceMedia(item.id)} className="w-full">
						<FolderOpen size={12} />
						Replace file...
					</PanelButton>
				</div>
			)}

			{key && (
				<CollapsibleCard title="Keyframe" icon={<Diamond size={12} />} defaultOpen>
					<Row label="Keyframe at">
						<NumberInput
							label="Keyframe time in seconds"
							value={key.t}
							min={0}
							step={0.1}
							decimals={2}
							suffix="s"
							onChange={(t) =>
								change((i) => {
									const next = structuredClone(i);
									const hit = next.keyframes.find((k) => k.id === key.id);
									if (hit) hit.t = t;
									next.keyframes.sort((a, b) => a.t - b.t);
									return next;
								})
							}
						/>
					</Row>
					<Choice
						label="Then moves"
						value={key.ease}
						options={KEYFRAME_EASES}
						onChange={(ease) =>
							change((i) => {
								const next = structuredClone(i);
								const hit = next.keyframes.find((k) => k.id === key.id);
								if (hit) hit.ease = ease;
								return next;
							})
						}
					/>
					<PanelButton danger className="w-full" onClick={store.removeDirectorSelection}>
						<Trash2 size={12} />
						Delete keyframe
					</PanelButton>
				</CollapsibleCard>
			)}

			{item.kind === "light" && (
				<LightCards
					item={item}
					pose={evaluateItemPose(item, readTime())}
					change={change}
					setPose={setPose}
				/>
			)}

			{item.kind === "text" && <TextCard item={item} change={change} />}

			{(item.kind === "text" || item.kind === "image" || item.kind === "video") && (
				<OverlayCard item={item} pose={evaluateItemPose(item, readTime())} setPose={setPose} />
			)}

			{item.kind === "screen" && (
				<ScreenCard item={item} pose={evaluateItemPose(item, readTime())} setPose={setPose} />
			)}

			{item.kind === "sound" && (
				<CollapsibleCard title="Sound" icon={<Volume2 size={12} />} defaultOpen>
					<Slider
						label="Volume"
						value={item.pose.volume}
						liveValue={(t) => evaluateItemPose(item, t).volume}
						min={0}
						max={1}
						format={percent}
						onChange={(volume) => setPose({ volume })}
					/>
					<Check
						label="Loop the file"
						checked={item.loop}
						onChange={(loop) => change((i) => ("loop" in i ? { ...i, loop } : i))}
					/>
				</CollapsibleCard>
			)}

			{(item.kind === "video" || (item.kind === "screen" && item.media === "video")) && (
				<CollapsibleCard title="Playback" icon={<Volume2 size={12} />} defaultOpen>
					<Slider
						label="Volume"
						value={item.volume}
						min={0}
						max={1}
						format={percent}
						onChange={(volume) => change((i) => ("volume" in i ? { ...i, volume } : i))}
					/>
					<Check
						label="Loop the file"
						checked={item.loop}
						onChange={(loop) => change((i) => ("loop" in i ? { ...i, loop } : i))}
					/>
				</CollapsibleCard>
			)}

			<TimingCard item={item} change={change} defaultOpen={item.kind !== "light"} />
		</div>
	);
}

function LightCards({
	item,
	pose,
	change,
	setPose,
}: {
	item: LightItem;
	pose: LightPose;
	change: Change;
	setPose: (patch: Partial<LightPose>) => void;
}) {
	const { castLight, stageLight } = useStudioStore((s) => s.director);
	const updateDirector = useStudioStore((s) => s.updateDirector);
	const set = (patch: Partial<LightItem>) =>
		change((i) => (i.kind === "light" ? { ...i, ...patch } : i));

	const posAxes = ["x", "y", "z"] as const;
	const targetAxes = ["tx", "ty", "tz"] as const;

	return (
		<>
			<CollapsibleCard title="Light" icon={<Lightbulb size={12} />} defaultOpen>
				<ColorInput label="Color" value={item.color} onChange={(color) => set({ color })} />
				<Slider
					label="Brightness"
					value={pose.intensity}
					liveValue={(t) => evaluateItemPose(item, t).intensity}
					min={0}
					max={4}
					step={0.05}
					onChange={(intensity) => setPose({ intensity })}
				/>
				{item.light !== "sun" && (
					<Slider
						label="Reach"
						value={item.range}
						min={1}
						max={40}
						step={0.5}
						format={(v) => `${v}m`}
						onChange={(range) => set({ range })}
					/>
				)}
				{item.light === "spot" && (
					<>
						<Slider
							label="Cone"
							value={item.angle}
							min={4}
							max={70}
							step={1}
							format={degrees}
							onChange={(angle) => set({ angle })}
						/>
						<Slider
							label="Soft edge"
							value={item.soft}
							min={0}
							max={1}
							format={percent}
							onChange={(soft) => set({ soft })}
						/>
						<Slider
							label="Visible beam"
							value={item.beam}
							min={0}
							max={1}
							format={percent}
							onChange={(beam) => set({ beam })}
						/>
					</>
				)}
				<Slider
					label="Beat flash"
					value={item.strobe}
					min={0}
					max={1}
					format={percent}
					onChange={(strobe) => set({ strobe })}
				/>
			</CollapsibleCard>

			<CollapsibleCard title="Placement" icon={<Move size={12} />} defaultOpen>
				<AxisGroup
					label="Position"
					values={[pose.x, pose.y, pose.z]}
					liveValues={(t) => { const p = evaluateItemPose(item, t); return [p.x, p.y, p.z]; }}
					step={0.1}
					decimals={2}
					onChange={(i, v) => setPose({ [posAxes[i]]: v })}
				/>
				{item.light !== "point" && (
					<AxisGroup
						label="Points at"
						values={[pose.tx, pose.ty, pose.tz]}
						liveValues={(t) => { const p = evaluateItemPose(item, t); return [p.tx, p.ty, p.tz]; }}
						step={0.1}
						decimals={2}
						onChange={(i, v) => setPose({ [targetAxes[i]]: v })}
					/>
				)}
				<div className="flex flex-wrap gap-1.5 pt-0.5">
					{item.light !== "point" && (
						<PanelButton className="flex-1" onClick={() => aimLightAtCharacter(item.id)}>
							Aim at character
						</PanelButton>
					)}
					<PanelButton className="flex-1" onClick={() => lightFromView(item.id)}>
						Shine from this view
					</PanelButton>
				</div>
			</CollapsibleCard>

			<CollapsibleCard title="Affects" icon={<Sliders size={12} />} defaultOpen>
				<div className="flex flex-wrap gap-x-4 gap-y-1">
					<Check
						label="Lights the cast"
						checked={item.onCast}
						onChange={(onCast) => set({ onCast })}
					/>
					<Check
						label="Lights the stage"
						checked={item.onStage}
						onChange={(onStage) => set({ onStage })}
					/>
				</div>
				<div className="border-t border-[var(--line)] pt-2 flex flex-col gap-2">
					<Slider
						label="Cast brightness"
						value={castLight}
						min={0}
						max={1.5}
						format={percent}
						onChange={(v) => updateDirector({ castLight: v })}
					/>
					<Slider
						label="Stage brightness"
						value={stageLight}
						min={0}
						max={1.5}
						format={percent}
						onChange={(v) => updateDirector({ stageLight: v })}
					/>
					<p className="m-0 text-[11px] leading-snug text-[var(--muted)]">
						How bright the cast and stage are before any added lights.
					</p>
				</div>
			</CollapsibleCard>
		</>
	);
}

function TextCard({ item, change }: { item: TextItem; change: Change }) {
	const set = (patch: Partial<TextItem>) =>
		change((i) => (i.kind === "text" ? { ...i, ...patch } : i));
	return (
		<CollapsibleCard title="Text" icon={<Type size={12} />} defaultOpen>
			<textarea
				aria-label="Text"
				rows={2}
				value={item.text}
				onChange={(e) => set({ text: e.target.value })}
				className="min-h-[52px] w-full resize-y rounded-[5px] border border-[var(--line)] bg-[var(--panel-subtle)] px-2 py-1.5 text-[12px] text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
			/>
			<Choice
				label="Font"
				value={item.font}
				options={FONT_OPTIONS}
				onChange={(font) => set({ font })}
			/>
			<Choice
				label="Align"
				value={item.align}
				options={ALIGN_OPTIONS}
				onChange={(align) => set({ align })}
			/>
			<ColorInput label="Color" value={item.color} onChange={(color) => set({ color })} />
			<ColorInput label="Outline" value={item.stroke} onChange={(stroke) => set({ stroke })} />
			<Slider
				label="Outline size"
				value={item.strokeWidth}
				min={0}
				max={0.3}
				format={percent}
				onChange={(strokeWidth) => set({ strokeWidth })}
			/>
		</CollapsibleCard>
	);
}

function OverlayCard({
	item,
	pose,
	setPose,
}: {
	item: OverlayItem;
	pose: OverlayPose;
	setPose: (patch: Partial<OverlayPose>) => void;
}) {
	const asPercent = (v: number) => `${Math.round(v)}%`;
	return (
		<CollapsibleCard title="Layout" icon={<Layers size={12} />} defaultOpen>
			<Slider
				label="Size"
				value={pose.size}
				liveValue={(t) => evaluateItemPose(item, t).size}
				min={1}
				max={item.kind === "text" ? 50 : 200}
				step={0.5}
				format={asPercent}
				onChange={(size) => setPose({ size })}
			/>
			<Slider
				label="Across"
				value={pose.x}
				liveValue={(t) => evaluateItemPose(item, t).x}
				min={-50}
				max={150}
				step={0.5}
				format={asPercent}
				onChange={(x) => setPose({ x })}
			/>
			<Slider
				label="Down"
				value={pose.y}
				liveValue={(t) => evaluateItemPose(item, t).y}
				min={-50}
				max={150}
				step={0.5}
				format={asPercent}
				onChange={(y) => setPose({ y })}
			/>
			<Slider
				label="Rotation"
				value={pose.rotation}
				liveValue={(t) => evaluateItemPose(item, t).rotation}
				min={-180}
				max={180}
				step={1}
				format={degrees}
				onChange={(rotation) => setPose({ rotation })}
			/>
			<Slider
				label="Opacity"
				value={pose.opacity}
				liveValue={(t) => evaluateItemPose(item, t).opacity}
				min={0}
				max={1}
				format={percent}
				onChange={(opacity) => setPose({ opacity })}
			/>
		</CollapsibleCard>
	);
}

function ScreenCard({
	item,
	pose,
	setPose,
}: {
	item: ScreenItem;
	pose: ScreenPose;
	setPose: (patch: Partial<ScreenPose>) => void;
}) {
	const posAxes = ["x", "y", "z"] as const;
	const rotAxes = ["rx", "ry", "rz"] as const;
	return (
		<CollapsibleCard title="Placement" icon={<Move size={12} />} defaultOpen>
			<Slider
				label="Width"
				value={pose.size}
				liveValue={(t) => evaluateItemPose(item, t).size}
				min={0.2}
				max={30}
				step={0.1}
				format={(v) => `${v.toFixed(1)}m`}
				onChange={(size) => setPose({ size })}
			/>
			<AxisGroup
				label="Position"
				values={[pose.x, pose.y, pose.z]}
				liveValues={(t) => { const p = evaluateItemPose(item, t); return [p.x, p.y, p.z]; }}
				step={0.1}
				decimals={2}
				onChange={(i, v) => setPose({ [posAxes[i]]: v })}
			/>
			<AxisGroup
				label="Rotation"
				values={[pose.rx, pose.ry, pose.rz]}
				liveValues={(t) => { const p = evaluateItemPose(item, t); return [p.rx, p.ry, p.rz]; }}
				step={5}
				decimals={1}
				suffix="°"
				onChange={(i, v) => setPose({ [rotAxes[i]]: v })}
			/>
			<Slider
				label="Opacity"
				value={pose.opacity}
				liveValue={(t) => evaluateItemPose(item, t).opacity}
				min={0}
				max={1}
				format={percent}
				onChange={(opacity) => setPose({ opacity })}
			/>
		</CollapsibleCard>
	);
}

function TimingCard({
	item,
	change,
	defaultOpen,
}: {
	item: DirectorItem;
	change: Change;
	defaultOpen: boolean;
}) {
	const duration = useStudioStore((s) => s.timeline.duration);
	const open = item.durationSec === null;
	return (
		<CollapsibleCard title="Timing" icon={<Clock size={12} />} defaultOpen={defaultOpen}>
			<Row label="Starts at">
				<NumberInput
					label="Start in seconds"
					value={item.startSec}
					min={0}
					step={0.1}
					decimals={2}
					suffix="s"
					onChange={(startSec) => change((i) => moveItem(i, startSec))}
				/>
			</Row>
			<Row label="Lasts">
				{item.durationSec !== null && (
					<NumberInput
						label="Length in seconds"
						value={item.durationSec}
						min={0.1}
						step={0.1}
						decimals={2}
						suffix="s"
						onChange={(durationSec) => change((i) => ({ ...i, durationSec }))}
					/>
				)}
				<Check
					label="Until the end"
					checked={open}
					onChange={(on) =>
						change((i) => ({
							...i,
							durationSec: on ? null : Math.max(0.1, duration - i.startSec),
						}))
					}
				/>
			</Row>
			{"fadeIn" in item && (
				<>
					<Slider
						label="Fade in"
						value={item.fadeIn}
						min={0}
						max={3}
						step={0.05}
						format={seconds}
						onChange={(fadeIn) => change((i) => ("fadeIn" in i ? { ...i, fadeIn } : i))}
					/>
					{!open && (
						<Slider
							label="Fade out"
							value={item.fadeOut}
							min={0}
							max={3}
							step={0.05}
							format={seconds}
							onChange={(fadeOut) => change((i) => ("fadeOut" in i ? { ...i, fadeOut } : i))}
						/>
					)}
				</>
			)}
		</CollapsibleCard>
	);
}
