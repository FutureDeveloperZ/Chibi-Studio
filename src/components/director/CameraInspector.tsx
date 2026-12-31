import {
	Activity,
	Box,
	Camera,
	Check as CheckIcon,
	ChevronDown,
	Clapperboard,
	Crosshair,
	Diamond,
	Eye,
	Film,
	Link2,
	Move,
	Trash2,
	Users,
	X,
} from "lucide-react";
import { useRef, useState } from "react";
import { KEYFRAME_EASES } from "../../engine/DirectorEngine";
import {
	CAMERA_MOVES,
	type CameraMoveId,
	cameraAngles,
	withCameraAngles,
	withCameraPosition,
} from "../../engine/cameraPose";
import {
	adjustCamera,
	applyCameraMove,
	cameraPoseNow,
	cutToCamera,
	fitCast,
	keyCamera,
	lookThrough,
	rideAlong,
	toggleTether,
	trackWith,
} from "../../services/directorActions";
import { useStudioStore } from "../../store/useStudioStore";
import type { CameraTrackTarget, DirectorCamera, Vec3 } from "../../types/studio";
import { VariantAvatar } from "../ActorPicker";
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
	PortalPopover,
	Row,
	Slider,
} from "./fields";
import { itemColor, itemIcon } from "./ItemRow";

const CAMERA_MOVE_IDS: readonly CameraMoveId[] = [
	"pushIn",
	"pullBack",
	"orbitLeft",
	"orbitRight",
	"fullOrbit",
	"slideLeft",
	"slideRight",
	"craneUp",
	"riseFromFloor",
	"dollyZoom",
];

const percent = (v: number) => `${Math.round(v * 100)}%`;
const degrees = (v: number) => `${Math.round(v)}°`;

function sameTrackTarget(a: CameraTrackTarget | null, b: CameraTrackTarget | null): boolean {
	if (a === b) return true;
	if (!a || !b || a.kind !== b.kind) return false;
	if (a.kind === "slot" && b.kind === "slot") return a.slotId === b.slotId;
	if (a.kind === "prop" && b.kind === "prop") return a.propId === b.propId;
	if (a.kind === "item" && b.kind === "item") return a.itemId === b.itemId;
	return false;
}

export function CameraInspector({
	camera,
	keyId,
}: {
	camera: DirectorCamera;
	keyId: string | null;
}) {
	const viewed = useStudioStore(
		(s) => s.cameraView.kind === "camera" && s.cameraView.id === camera.id,
	);
	const tetherCameraId = useStudioStore((s) => s.tetherCameraId);
	const slots = useStudioStore((s) => s.slots);
	const propsList = useStudioStore((s) => s.props);
	const items = useStudioStore((s) => s.director.items);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);

	const [movesOpen, setMovesOpen] = useState(false);
	const [moveSeconds, setMoveSeconds] = useState(3);
	const [trackOpen, setTrackOpen] = useState(false);

	const movesBtnRef = useRef<HTMLButtonElement | null>(null);
	const trackBtnRef = useRef<HTMLButtonElement | null>(null);

	const store = useStudioStore.getState();
	const pose = cameraPoseNow(camera);
	const key = camera.keyframes.find((k) => k.id === keyId);
	const { vmd } = camera;
	const isTethering = tetherCameraId === camera.id;
	const isTracking = camera.track !== null;

	const setVmd = (patch: Partial<NonNullable<DirectorCamera["vmd"]>>) => {
		if (vmd) store.updateDirectorCamera(camera.id, { vmd: { ...vmd, ...patch } });
	};

	const tiles: ActionTileItem[] = [
		{
			id: "cut",
			label: "Cut to it",
			icon: <Clapperboard size={15} />,
			title: `Cut to ${camera.name} at the playhead`,
			onClick: () => cutToCamera(camera.id),
		},
		{
			id: "look",
			label: viewed ? "Back to Live" : "Look through",
			icon: <Eye size={15} />,
			active: viewed,
			title: viewed ? "Return to Live view" : `Look through ${camera.name}`,
			onClick: () => (viewed ? store.setCameraView({ kind: "live" }) : lookThrough(camera.id)),
		},
		...(!vmd
			? [
					{
						id: "moves",
						label: "Moves",
						icon: <Move size={15} />,
						active: movesOpen,
						hasPopup: true,
						expanded: movesOpen,
						buttonRef: movesBtnRef,
						title: "Add a ready-made camera move",
						onClick: () => setMovesOpen((prev) => !prev),
					},
					{
						id: "fit",
						label: "Fit all",
						icon: <Users size={15} />,
						title: "Frame everyone on stage",
						onClick: () => fitCast(camera),
					},
				]
			: []),
	];

	const trackableItems = items.filter((i) => i.kind === "light" || i.kind === "screen");

	const resolveSlotLabel = (slotId: number) => {
		const slot = slots.find((s) => s.id === slotId);
		if (!slot) return `Slot #${slotId}`;
		const variant = variantMap[slot.actor];
		const local = slot.actor.startsWith("local:") ? localModels[slot.actor] : undefined;
		return variant?.baseName ?? variant?.name ?? local?.name ?? `Slot #${slot.id}`;
	};

	const renderTrackSummary = () => {
		const track = camera.track;
		if (!track) {
			return (
				<>
					<span className="grid h-5 w-5 flex-none place-items-center rounded-full bg-[var(--panel)] text-[var(--muted)]">
						<X size={11} />
					</span>
					<span className="min-w-0 flex-1 truncate text-[12px] text-[var(--muted)]">None</span>
				</>
			);
		}
		if (track.kind === "slot") {
			const slot = slots.find((s) => s.id === track.slotId);
			const variant = slot ? variantMap[slot.actor] : undefined;
			const local = slot && slot.actor.startsWith("local:") ? localModels[slot.actor] : undefined;
			return (
				<>
					<VariantAvatar
						variant={variant}
						localName={local?.name}
						size={20}
						className="!rounded-full"
					/>
					<span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text)]">
						{resolveSlotLabel(track.slotId)}
					</span>
				</>
			);
		}
		if (track.kind === "prop") {
			const prop = propsList.find((p) => p.id === track.propId);
			return (
				<>
					<span className="grid h-5 w-5 flex-none place-items-center rounded-full border border-[var(--line)] bg-[var(--panel)] text-[var(--accent)]">
						<Box size={11} />
					</span>
					<span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text)]">
						{prop?.label ?? "Missing prop"}
					</span>
				</>
			);
		}
		const item = trackableItems.find((i) => i.id === track.itemId);
		const Icon = item ? itemIcon(item) : Crosshair;
		const col = item ? itemColor(item) : "var(--muted)";
		return (
			<>
				<span
					className="grid h-5 w-5 flex-none place-items-center rounded-full border"
					style={{
						color: col,
						borderColor: col,
						backgroundColor: `color-mix(in srgb, ${col} 18%, var(--panel))`,
					}}
				>
					<Icon size={11} />
				</span>
				<span className="min-w-0 flex-1 truncate text-[12px] font-semibold text-[var(--text)]">
					{item?.name ?? "Missing item"}
				</span>
			</>
		);
	};

	const angles = pose ? cameraAngles(pose) : null;

	return (
		<div className="flex flex-col gap-2.5">
			<ObjectHeader
				color={camera.color}
				icon={vmd ? <Film size={16} /> : <Camera size={16} />}
				name={camera.name}
				nameLabel="Camera name"
				subtitle={vmd ? `MMD camera · ${vmd.fileName}` : undefined}
				onNameChange={(name) => store.updateDirectorCamera(camera.id, { name })}
				menuContent={(close) => (
					<div className="flex flex-col gap-1.5">
						<div className="px-1.5 py-1">
							<ColorInput
								label="Color"
								value={camera.color}
								onChange={(color) => store.updateDirectorCamera(camera.id, { color })}
							/>
						</div>
						<div className="border-t border-[var(--line)] pt-1">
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
								label="Delete camera"
								danger
								onClick={() => {
									close();
									if (key) {
										store.removeDirectorCamera(camera.id);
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

			{movesOpen && !vmd && (
				<PortalPopover
					anchor={movesBtnRef}
					onClose={() => setMovesOpen(false)}
					align="right"
					minWidth={264}
					ariaLabel="Camera moves"
					role="dialog"
				>
					<div className="flex flex-col gap-1.5 p-1">
						<div className="flex items-center justify-between gap-2 border-b border-[var(--line)] pb-1.5">
							<span className="text-[11.5px] font-bold text-[var(--text)]">Camera moves</span>
							<div className="flex items-center gap-1.5">
								<span className="text-[11px] text-[var(--muted)]">Length</span>
								<div className="w-[68px]">
									<NumberInput
										label="Move length in seconds"
										value={moveSeconds}
										min={0.2}
										max={60}
										step={0.5}
										decimals={1}
										suffix="s"
										onChange={setMoveSeconds}
									/>
								</div>
							</div>
						</div>
						<div className="grid max-h-[280px] grid-cols-1 gap-0.5 overflow-y-auto">
							{CAMERA_MOVE_IDS.map((id) => {
								const move = CAMERA_MOVES[id];
								return (
									<button
										key={id}
										type="button"
										onClick={() => {
											applyCameraMove(camera, id, moveSeconds);
											setMovesOpen(false);
										}}
										className="flex flex-col rounded-[5px] px-2 py-1.5 text-left transition-colors hover:bg-[var(--panel-subtle)]"
									>
										<span className="text-[12px] font-bold text-[var(--text)]">
											{move.label}
										</span>
										<span className="text-[10.5px] leading-snug text-[var(--muted)]">
											{move.hint}
										</span>
									</button>
								);
							})}
						</div>
					</div>
				</PortalPopover>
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
							onChange={(t) => store.updateDirectorCameraKeyframe(camera.id, key.id, { t })}
						/>
					</Row>
					<Choice
						label="Then moves"
						value={key.ease}
						options={KEYFRAME_EASES}
						onChange={(ease) => store.updateDirectorCameraKeyframe(camera.id, key.id, { ease })}
					/>
					<div className="flex flex-wrap gap-1.5 pt-0.5">
						{!vmd && (
							<PanelButton
								className="flex-1"
								onClick={() => keyCamera(camera.id, key.t)}
							>
								<Diamond size={12} />
								Update to this view
							</PanelButton>
						)}
						<PanelButton danger onClick={store.removeDirectorSelection}>
							<Trash2 size={12} />
							Delete keyframe
						</PanelButton>
					</div>
				</CollapsibleCard>
			)}

			{vmd ? (
				<CollapsibleCard title="MMD motion" icon={<Film size={12} />} defaultOpen>
					<Row label="Starts at">
						<NumberInput
							label="Start in seconds"
							value={vmd.startSec}
							min={0}
							step={0.1}
							decimals={2}
							suffix="s"
							onChange={(startSec) => setVmd({ startSec })}
						/>
					</Row>
					<Slider
						label="Size"
						value={vmd.scale}
						min={0.02}
						max={0.3}
						step={0.002}
						format={(v) => v.toFixed(3)}
						onChange={(scale) => setVmd({ scale })}
					/>
					<AxisGroup
						label="Offset"
						values={vmd.offset}
						step={0.1}
						decimals={2}
						onChange={(i, v) => {
							const offset: Vec3 = [vmd.offset[0], vmd.offset[1], vmd.offset[2]];
							offset[i] = v;
							setVmd({ offset });
						}}
					/>
				</CollapsibleCard>
			) : (
				<>
					<CollapsibleCard title="Camera" icon={<Camera size={12} />} defaultOpen>
						{pose && angles ? (
							<>
								<AxisGroup
									label="Position"
									values={pose.position}
									step={0.1}
									decimals={2}
									onChange={(i, v) => {
										const next: Vec3 = [pose.position[0], pose.position[1], pose.position[2]];
										next[i] = v;
										adjustCamera(camera, withCameraPosition(pose, next));
									}}
								/>
								<AxisGroup
									label="Rotation"
									values={angles}
									step={1}
									decimals={1}
									suffix="°"
									disabledAxes={isTracking ? [true, true, false] : undefined}
									hint={
										isTracking
											? "Aim follows the tracked target. Tilt (Z) still works."
											: undefined
									}
									onChange={(i, v) => {
										const next: Vec3 = [angles[0], angles[1], angles[2]];
										next[i] = v;
										adjustCamera(camera, withCameraAngles(pose, next));
									}}
								/>
								<Slider
									label="Field of view"
									value={pose.fov}
									min={12}
									max={100}
									step={1}
									format={degrees}
									onChange={(fov) => adjustCamera(camera, { fov })}
								/>
								<PanelButton
									className="w-full"
									onClick={() => keyCamera(camera.id, key?.t)}
								>
									<Diamond size={12} />
									{key ? "Update to this view" : "Keyframe this view"}
								</PanelButton>
							</>
						) : (
							<div className="flex flex-col gap-2">
								<p className="m-0 text-[11.5px] text-[var(--muted)]">
									This camera has not been placed yet.
								</p>
								<PanelButton className="w-full" onClick={() => lookThrough(camera.id)}>
									<Eye size={12} />
									Place it at this view
								</PanelButton>
							</div>
						)}
					</CollapsibleCard>

					<CollapsibleCard title="Track target" icon={<Crosshair size={12} />} defaultOpen>
						<div className="flex items-center gap-1.5">
							<button
								ref={trackBtnRef}
								type="button"
								aria-haspopup="listbox"
								aria-expanded={trackOpen}
								aria-label="Choose track target"
								onClick={() => setTrackOpen((prev) => !prev)}
								className={`flex h-8 min-w-0 flex-1 items-center gap-2 rounded-[5px] border px-2 text-left transition-colors ${
									trackOpen
										? "border-[var(--accent)] bg-[var(--panel-subtle)]"
										: "border-[var(--card-border)] bg-[var(--panel-subtle)] hover:border-[var(--accent)]"
								}`}
							>
								{renderTrackSummary()}
								<ChevronDown
									size={13}
									className={`flex-none text-[var(--muted)] transition-transform ${
										trackOpen ? "rotate-180" : ""
									}`}
								/>
							</button>

							<PanelButton
								active={isTethering}
								title={
									isTethering
										? "Cancel picking a target"
										: "Click something in the viewport to track it"
								}
								onClick={() => toggleTether(camera)}
								className="flex-none !min-h-[32px]"
							>
								<Link2 size={13} />
								Tether
							</PanelButton>
						</div>

						{trackOpen && (
							<PortalPopover
								anchor={trackBtnRef}
								onClose={() => setTrackOpen(false)}
								align="match"
								minWidth={224}
								ariaLabel="Choose track target"
								role="listbox"
							>
								<div className="flex max-h-[260px] flex-col gap-0.5 overflow-y-auto">
									<TrackOptionRow
										selected={camera.track === null}
										onSelect={() => {
											trackWith(camera, null);
											setTrackOpen(false);
										}}
										icon={
											<span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-[var(--panel-subtle)] text-[var(--muted)]">
												<X size={12} />
											</span>
										}
										label="None"
									/>

									{slots.length > 0 && (
										<div className="mt-1 border-t border-[var(--line)] pt-1">
											{slots.map((slot) => {
												const variant = variantMap[slot.actor];
												const local = slot.actor.startsWith("local:")
													? localModels[slot.actor]
													: undefined;
												const currentPart =
													camera.track?.kind === "slot" ? camera.track.part : "body";
												const nextTarget: CameraTrackTarget = {
													kind: "slot",
													slotId: slot.id,
													part: currentPart,
												};
												return (
													<TrackOptionRow
														key={`slot-${slot.id}`}
														selected={sameTrackTarget(camera.track, nextTarget)}
														onSelect={() => {
															trackWith(camera, nextTarget);
															setTrackOpen(false);
														}}
														icon={
															<VariantAvatar
																variant={variant}
																localName={local?.name}
																size={24}
																className="!rounded-full"
															/>
														}
														label={resolveSlotLabel(slot.id)}
														meta={slots.length > 1 ? `#${slot.id}` : undefined}
													/>
												);
											})}
										</div>
									)}

									{propsList.length > 0 && (
										<div className="mt-1 border-t border-[var(--line)] pt-1">
											{propsList.map((prop) => {
												const nextTarget: CameraTrackTarget = {
													kind: "prop",
													propId: prop.id,
												};
												return (
													<TrackOptionRow
														key={`prop-${prop.id}`}
														selected={sameTrackTarget(camera.track, nextTarget)}
														onSelect={() => {
															trackWith(camera, nextTarget);
															setTrackOpen(false);
														}}
														icon={
															<span className="grid h-6 w-6 flex-none place-items-center rounded-full border border-[var(--line)] bg-[var(--panel-subtle)] text-[var(--accent)]">
																<Box size={12} />
															</span>
														}
														label={prop.label}
														meta="Prop"
													/>
												);
											})}
										</div>
									)}

									{trackableItems.length > 0 && (
										<div className="mt-1 border-t border-[var(--line)] pt-1">
											{trackableItems.map((item) => {
												const Icon = itemIcon(item);
												const col = itemColor(item);
												const nextTarget: CameraTrackTarget = {
													kind: "item",
													itemId: item.id,
												};
												return (
													<TrackOptionRow
														key={`item-${item.id}`}
														selected={sameTrackTarget(camera.track, nextTarget)}
														onSelect={() => {
															trackWith(camera, nextTarget);
															setTrackOpen(false);
														}}
														icon={
															<span
																className="grid h-6 w-6 flex-none place-items-center rounded-full border"
																style={{
																	color: col,
																	borderColor: col,
																	backgroundColor: `color-mix(in srgb, ${col} 18%, var(--panel-subtle))`,
																}}
															>
																<Icon size={12} />
															</span>
														}
														label={item.name}
														meta={item.kind === "light" ? "Light" : "Screen"}
													/>
												);
											})}
										</div>
									)}
								</div>
							</PortalPopover>
						)}

						{camera.track?.kind === "slot" && (
							<div className="flex items-center gap-2">
								<span className="w-[92px] flex-none text-[11.5px] text-[var(--muted)]">
									Aim at
								</span>
								<div className="grid flex-1 grid-cols-2 gap-1">
									{(["head", "body"] as const).map((part) => {
										const active = camera.track?.kind === "slot" && camera.track.part === part;
										const slotTrack = camera.track;
										return (
											<button
												key={part}
												type="button"
												aria-pressed={active}
												onClick={() => {
													if (slotTrack?.kind === "slot") {
														trackWith(camera, { ...slotTrack, part });
													}
												}}
												className={`enikk-btn enikk-btn-sm !min-h-[26px] !text-[11px] ${
													active ? "enikk-btn-cyan" : ""
												}`}
											>
												{part === "head" ? "Head" : "Body"}
											</button>
										);
									})}
								</div>
							</div>
						)}

						{isTracking && (
							<Check
								label="Move along with it"
								checked={camera.rideFrom !== null}
								onChange={(on) => rideAlong(camera, on)}
							/>
						)}
					</CollapsibleCard>
				</>
			)}

			<CollapsibleCard title="Shake" icon={<Activity size={12} />} defaultOpen={false}>
				<Slider
					label="Handheld"
					value={camera.shake}
					min={0}
					max={1}
					step={0.01}
					format={percent}
					onChange={(shake) => store.updateDirectorCamera(camera.id, { shake })}
				/>
				<Slider
					label="Beat kick"
					value={camera.beatShake}
					min={0}
					max={1}
					step={0.01}
					format={percent}
					onChange={(beatShake) => store.updateDirectorCamera(camera.id, { beatShake })}
				/>
			</CollapsibleCard>
		</div>
	);
}

function TrackOptionRow({
	selected,
	icon,
	label,
	meta,
	onSelect,
}: {
	selected: boolean;
	icon: React.ReactNode;
	label: string;
	meta?: string;
	onSelect: () => void;
}) {
	return (
		<button
			type="button"
			role="option"
			aria-selected={selected}
			onClick={onSelect}
			className={`flex h-9 w-full items-center gap-2 rounded-[5px] px-2 text-left transition-colors ${
				selected
					? "bg-[var(--cyan-soft)] text-[var(--cyan)]"
					: "text-[var(--text)] hover:bg-[var(--panel-subtle)]"
			}`}
		>
			{icon}
			<span className="min-w-0 flex-1 truncate text-[12px] font-semibold">{label}</span>
			{meta && <span className="enikk-mono flex-none text-[10px] text-[var(--muted)]">{meta}</span>}
			{selected && <CheckIcon size={13} className="flex-none" />}
		</button>
	);
}
