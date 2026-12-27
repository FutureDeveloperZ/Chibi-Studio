import { partLabel } from "./ModelParts";
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
	AlertCircle,
	Box,
	Eye,
	EyeOff,
	Loader2,
	PackagePlus,
	Shield,
	Sparkles,
	Swords,
	Trash2,
	Upload,
} from "lucide-react";
import { useStudioStore } from "../store/useStudioStore";
import type { PartSourceKind } from "../types/studio";
import { CompactVariantSelect } from "./ActorPicker";

const PART_SOURCE_OPTIONS: Array<{ id: PartSourceKind; label: string }> = [
	{ id: "actorA", label: "Actor A" },
	{ id: "motionB", label: "Motion B" },
	{ id: "donorC", label: "Donor" },
	{ id: "hidden", label: "Hide" },
];

const NIKKE_BONE_SOCKETS: Array<{ value: string; label: string }> = [
	{
		value: "Bip001/Bip001 Pelvis/Bip001 Spine/Bip001 Prop1",
		label: "Weapon Mount (Bip001 Prop1)",
	},
	{ value: "socket_rifle", label: "Rifle Socket (socket_rifle)" },
	{ value: "Bip001 R Hand", label: "Right Hand (Bip001 R Hand)" },
	{ value: "Bip001 L Hand", label: "Left Hand (Bip001 L Hand)" },
	{ value: "Bip001 Head", label: "Head (Bip001 Head)" },
	{ value: "socket_position_top", label: "Top Socket (socket_position_top)" },
	{ value: "socket_position_center01", label: "Center Socket (socket_position_center01)" },
	{ value: "Bip001 Pelvis", label: "Pelvis (Bip001 Pelvis)" },
	{ value: "", label: "Root (Slot Origin)" },
];

const SOCKET_VALUE_SET = new Set(NIKKE_BONE_SOCKETS.map((b) => b.value));

function formatCount(n: number): string {
	return n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

export function PropLibrary() {
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const runtime = useStudioStore((s) => s.runtime);
	const variants = useStudioStore((s) => s.variants);
	const variantMap = useStudioStore((s) => s.variantMap);
	const propsList = useStudioStore((s) => s.props);
	const selectedProp = useStudioStore((s) => s.selectedProp);

	const updateEmbedded = useStudioStore((s) => s.updateEmbedded);
	const setSlotWeapon = useStudioStore((s) => s.setSlotWeapon);
	const setSlotAccessory = useStudioStore((s) => s.setSlotAccessory);
	const addProp = useStudioStore((s) => s.addProp);
	const updateProp = useStudioStore((s) => s.updateProp);
	const removeProp = useStudioStore((s) => s.removeProp);
	const setSelectedProp = useStudioStore((s) => s.setSelectedProp);
	const registerLocalModel = useStudioStore((s) => s.registerLocalModel);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	const activeRuntime = activeSlot ? runtime[activeSlot.id] : undefined;
	const activeActorVariant = activeSlot ? variantMap[activeSlot.actor] : undefined;

	// Any-Donor Mesh Inspector state
	const [donorId, setDonorId] = useState<string>(activeSlot?.actor || "c010_00");
	const [selectedPartRole, setSelectedPartRole] = useState<string>("weapon_skin");
	const [attachSlotId, setAttachSlotId] = useState<number | null>(activeSlot?.id ?? 1);
	const [attachBone, setAttachBone] = useState<string>(NIKKE_BONE_SOCKETS[0].value);

	const propFileInputRef = useRef<HTMLInputElement>(null);

	// Ensure donorId resolves to an available variant
	const inspectorDonor = variantMap[donorId] ?? variants[0];

	// Reset selected part when donor changes
	useEffect(() => {
		if (!inspectorDonor) return;
		const preferred =
			inspectorDonor.parts.find((p) => p.role === "weapon_skin") ??
			inspectorDonor.parts.find((p) => p.role === "acc") ??
			inspectorDonor.parts[0];
		setSelectedPartRole(preferred ? preferred.role : "all");
	}, [inspectorDonor?.id]);

	// Keep attachSlotId valid if slots change
	useEffect(() => {
		if (attachSlotId !== null && !slots.some((s) => s.id === attachSlotId)) {
			setAttachSlotId(activeId);
		}
	}, [slots, attachSlotId, activeId]);

	// Embedded parts on active slot (runtime first, manifest fallback)
	const embeddedParts = useMemo(() => {
		if (activeRuntime && activeRuntime.meshRoles.length > 0) {
			const grouped = new Map<
				string,
				{ role: string; count: number; verts: number; tris: number }
			>();
			for (const m of activeRuntime.meshRoles) {
				const existing = grouped.get(m.role);
				if (existing) {
					existing.count += 1;
					existing.verts += m.verts;
					existing.tris += m.tris;
				} else {
					grouped.set(m.role, {
						role: m.role,
						count: 1,
						verts: m.verts,
						tris: m.tris,
					});
				}
			}
			return Array.from(grouped.values());
		}

		if (activeActorVariant && activeActorVariant.parts.length > 0) {
			const grouped = new Map<
				string,
				{ role: string; count: number; verts: number; tris: number }
			>();
			for (const p of activeActorVariant.parts) {
				const existing = grouped.get(p.role);
				if (existing) {
					existing.count += 1;
					existing.verts += p.verts;
					existing.tris += p.tris;
				} else {
					grouped.set(p.role, {
						role: p.role,
						count: 1,
						verts: p.verts,
						tris: p.tris,
					});
				}
			}
			return Array.from(grouped.values());
		}

		return [];
	}, [activeRuntime, activeActorVariant]);

	const targetSlotBones = useMemo(() => {
		if (attachSlotId === null) return [];
		const rt = runtime[attachSlotId];
		if (!rt) return [];
		return rt.bones.filter((b) => !SOCKET_VALUE_SET.has(b));
	}, [attachSlotId, runtime]);

	if (!activeSlot) return null;

	const handleMountDonorPart = () => {
		if (!inspectorDonor) return;
		const selectedLabel = selectedPartRole === "all" ? "Full Mesh" : selectedPartRole;
		addProp({
			label: `${inspectorDonor.baseName || inspectorDonor.name} · ${selectedLabel}`,
			sourceType: "nkas",
			variantId: inspectorDonor.id,
			meshRole: selectedPartRole,
			slotId: attachSlotId,
			bone: attachSlotId === null ? "" : attachBone,
			visible: true,
			transform: {
				position: [0, 0, 0],
				rotation: [0, 0, 0],
				scale: [1, 1, 1],
			},
		});
	};

	const handleImportLocalProp = (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = "";
		if (!file) return;
		const entry = registerLocalModel(file);
		addProp({
			label: entry.name,
			sourceType: "local",
			localFileId: entry.id,
			meshRole: "all",
			slotId: attachSlotId,
			bone: attachSlotId === null ? "" : attachBone,
			visible: true,
			transform: {
				position: [0, 0, 0],
				rotation: [0, 0, 0],
				scale: [1, 1, 1],
			},
		});
	};

	return (
		<div className="min-h-0 flex-1 overflow-y-auto p-2.5 flex flex-col gap-3">
			{/* Section 1: Active Slot Parts & Weapon Swapper */}
			<details className="enikk-details" open>
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<Swords size={13} className="text-[var(--accent)]" />
						<span>Slot #{activeSlot.id} Parts & Swap</span>
					</span>
					<span className="enikk-mono text-[10px] text-[var(--muted)]">
						{activeActorVariant?.baseName || activeSlot.actor}
					</span>
				</summary>

				<div className="enikk-details-body">
					{/* Embedded Parts Toggles */}
					<div className="flex flex-col gap-1.5">
						<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
							Embedded Meshes
						</span>
						{embeddedParts.length === 0 ? (
							<div className="rounded border border-[var(--line)] bg-[var(--panel)] px-2.5 py-2 text-[11px] text-[var(--muted)]">
								Embedded part roles appear once model loads.
							</div>
						) : (
							<div className="flex flex-col gap-1">
								{embeddedParts.map((part) => {
									const isVisible = activeSlot.embedded[part.role] !== false;
									return (
										<button
											key={part.role}
											type="button"
											onClick={() =>
												updateEmbedded(activeSlot.id, [part.role], !isVisible)
											}
											className={`cmd-item flex items-center justify-between gap-2 px-2 py-1.5 text-left ${
												isVisible ? "is-selected" : "opacity-65"
											}`}
										>
											<span className="flex min-w-0 items-center gap-1.5">
												{isVisible ? (
													<Eye
														size={13}
														className="shrink-0 text-[var(--accent)]"
													/>
												) : (
													<EyeOff
														size={13}
														className="shrink-0 text-[var(--muted)]"
													/>
												)}
												<span className="enikk-mono truncate text-[11.5px] font-bold">
													{partLabel(activeSlot.actor, part.role)}
												</span>
												{part.count > 1 && (
													<span className="enikk-mono text-[9.5px] text-[var(--muted)]">
														×{part.count}
													</span>
												)}
											</span>
											<span className="enikk-mono shrink-0 text-[10px] text-[var(--muted)]">
												{formatCount(part.tris)}t / {formatCount(part.verts)}v
											</span>
										</button>
									);
								})}
							</div>
						)}
					</div>

					{/* Weapon Donor Swapper */}
					<div className="flex flex-col gap-1.5 border-t border-[var(--line)] pt-2">
						<div className="flex items-center justify-between">
							<span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								<Shield size={11} className="text-[var(--accent)]" />
								<span>Weapon Donor</span>
							</span>
							<span className="enikk-mono text-[10px] text-[var(--cyan)]">
								{activeSlot.weapon.source}
							</span>
						</div>

						<div className="grid grid-cols-4 gap-1">
							{PART_SOURCE_OPTIONS.map((opt) => (
								<button
									key={opt.id}
									type="button"
									onClick={() =>
										setSlotWeapon(activeSlot.id, {
											source: opt.id,
											donorId:
												opt.id === "donorC"
													? activeSlot.weapon.donorId || activeSlot.actor
													: activeSlot.weapon.donorId,
										})
									}
									className={`enikk-btn enikk-btn-sm !min-h-[25px] !px-1 !text-[10px] ${
										activeSlot.weapon.source === opt.id
											? opt.id === "hidden"
												? "enikk-btn-danger"
												: "enikk-btn-accent"
											: ""
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>

						{activeSlot.weapon.source === "donorC" && (
							<CompactVariantSelect
								value={activeSlot.weapon.donorId}
								onChange={(id) =>
									setSlotWeapon(activeSlot.id, { donorId: id })
								}
								placeholder="Borrow weapon from NIKKE..."
							/>
						)}
					</div>

					{/* Accessory Donor Swapper */}
					<div className="flex flex-col gap-1.5 border-t border-[var(--line)] pt-2">
						<div className="flex items-center justify-between">
							<span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								<Sparkles size={11} className="text-[var(--cyan)]" />
								<span>Accessory Donor</span>
							</span>
							<span className="enikk-mono text-[10px] text-[var(--cyan)]">
								{activeSlot.accessory.source}
							</span>
						</div>

						<div className="grid grid-cols-4 gap-1">
							{PART_SOURCE_OPTIONS.map((opt) => (
								<button
									key={opt.id}
									type="button"
									onClick={() =>
										setSlotAccessory(activeSlot.id, {
											source: opt.id,
											donorId:
												opt.id === "donorC"
													? activeSlot.accessory.donorId || activeSlot.actor
													: activeSlot.accessory.donorId,
										})
									}
									className={`enikk-btn enikk-btn-sm !min-h-[25px] !px-1 !text-[10px] ${
										activeSlot.accessory.source === opt.id
											? opt.id === "hidden"
												? "enikk-btn-danger"
												: "enikk-btn-cyan"
											: ""
									}`}
								>
									{opt.label}
								</button>
							))}
						</div>

						{activeSlot.accessory.source === "donorC" && (
							<CompactVariantSelect
								value={activeSlot.accessory.donorId}
								onChange={(id) =>
									setSlotAccessory(activeSlot.id, { donorId: id })
								}
								placeholder="Borrow accessory from NIKKE..."
							/>
						)}
					</div>
				</div>
			</details>

			{/* Section 2: Any-Donor Mesh Inspector */}
			<details className="enikk-details" open>
				<summary>
					<span className="inline-flex items-center gap-1.5">
						<PackagePlus size={13} className="text-[var(--cyan)]" />
						<span>Any-Donor Mesh Inspector</span>
					</span>
					<span className="enikk-mono text-[10px] text-[var(--muted)]">
						{variants.length} chibis
					</span>
				</summary>

				<div className="enikk-details-body">
					<CompactVariantSelect
						value={inspectorDonor?.id ?? null}
						onChange={(id) => setDonorId(id)}
						label="Donor NIKKE"
						placeholder="Inspect any NKAS chibi..."
					/>

					{/* Donor Parts List */}
					{inspectorDonor && (
						<div className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Manifest Parts ({inspectorDonor.parts.length})
							</span>
							<div className="flex max-h-36 flex-col gap-1 overflow-y-auto pr-0.5">
								{inspectorDonor.parts.map((part, idx) => {
									const key = `${part.role}-${part.node}-${idx}`;
									const isChosen = selectedPartRole === part.role;
									return (
										<button
											key={key}
											type="button"
											onClick={() => setSelectedPartRole(part.role)}
											className={`cmd-item flex items-center justify-between gap-2 px-2 py-1.5 text-left ${
												isChosen ? "is-selected" : ""
											}`}
										>
											<div className="min-w-0">
												<div className="enikk-mono truncate text-[11.5px] font-bold">
													{partLabel(inspectorDonor.id, part.role)}
												</div>
												<div className="enikk-mono truncate text-[9.5px] text-[var(--muted)]">
													{part.node}
												</div>
											</div>
											<div className="enikk-mono shrink-0 text-right text-[9.5px] text-[var(--muted)]">
												<div>{part.tris.toLocaleString()} tris</div>
												<div>{part.verts.toLocaleString()} verts</div>
											</div>
										</button>
									);
								})}

								<button
									type="button"
									onClick={() => setSelectedPartRole("all")}
									className={`cmd-item flex items-center justify-between gap-2 px-2 py-1.5 text-left ${
										selectedPartRole === "all" ? "is-selected" : ""
									}`}
								>
									<span className="enikk-mono text-[11px] font-bold">all</span>
									<span className="text-[10px] text-[var(--muted)]">
										Entire donor mesh
									</span>
								</button>
							</div>
						</div>
					)}

					{/* Attach Slot & Bone Socket */}
					<div className="grid grid-cols-1 gap-2">
						<label className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Attach To
							</span>
							<select
								value={attachSlotId === null ? "world" : String(attachSlotId)}
								onChange={(e) =>
									setAttachSlotId(
										e.target.value === "world" ? null : Number(e.target.value),
									)
								}
								className="enikk-select !min-h-[30px] !py-1 text-[12px]"
							>
								<option value="world">World Origin (Free Prop)</option>
								{slots.map((s) => {
									const v = variantMap[s.actor];
									return (
										<option key={s.id} value={String(s.id)}>
											Slot #{s.id} — {v?.baseName || s.actor}
										</option>
									);
								})}
							</select>
						</label>

						<label className="flex flex-col gap-1">
							<span className="text-[10px] font-bold uppercase tracking-wider text-[var(--muted)]">
								Bone / Socket
							</span>
							<select
								disabled={attachSlotId === null}
								value={attachSlotId === null ? "" : attachBone}
								onChange={(e) => setAttachBone(e.target.value)}
								className="enikk-select !min-h-[30px] !py-1 text-[11.5px] disabled:opacity-50"
							>
								<optgroup label="Standard NIKKE Rig Sockets">
									{NIKKE_BONE_SOCKETS.map((b) => (
										<option key={b.value || "root"} value={b.value}>
											{b.label}
										</option>
									))}
								</optgroup>
								{targetSlotBones.length > 0 && (
									<optgroup label="Detected Slot Bones">
										{targetSlotBones.map((bonePath) => (
											<option key={bonePath} value={bonePath}>
												{bonePath}
											</option>
										))}
									</optgroup>
								)}
							</select>
						</label>
					</div>

					<button
						type="button"
						disabled={!inspectorDonor}
						onClick={handleMountDonorPart}
						className="enikk-btn enikk-btn-accent w-full"
					>
						<PackagePlus size={14} />
						<span>Mount Part</span>
					</button>
				</div>
			</details>

			{/* Section 3: Import Local .glb Prop + Mounted Props List */}
			<section className="flex flex-col gap-2">
				<div className="flex items-center justify-between gap-2">
					<span className="diamond-heading">
						Mounted Props ({propsList.length})
					</span>
					<button
						type="button"
						onClick={() => propFileInputRef.current?.click()}
						className="enikk-btn enikk-btn-sm enikk-btn-cyan !min-h-[26px]"
					>
						<Upload size={12} />
						<span>Local .glb Prop</span>
					</button>
					<input
						ref={propFileInputRef}
						type="file"
						accept=".glb,.gltf"
						onChange={handleImportLocalProp}
						className="hidden"
					/>
				</div>

				{propsList.length === 0 ? (
					<div className="enikk-subcard p-3.5 text-center text-[11px] text-[var(--muted)]">
						No props mounted yet. Mount any NIKKE weapon/part above or import a local{" "}
						<span className="enikk-mono">.glb</span>.
					</div>
				) : (
					<div className="flex flex-col gap-1.5">
						{propsList.map((prop) => {
							const isSelected = selectedProp === prop.id;
							const shortBone = prop.bone
								? prop.bone.split("/").pop() || prop.bone
								: "Root";
							const targetLabel =
								prop.slotId === null
									? "World Origin"
									: `Slot #${prop.slotId} · ${shortBone}`;

							return (
								<div
									key={prop.id}
									className={`cmd-item flex items-center gap-2 px-2 py-1.5 ${
										isSelected ? "is-selected" : ""
									} ${!prop.visible ? "opacity-60" : ""}`}
								>
									<button
										type="button"
										onClick={() =>
											setSelectedProp(isSelected ? null : prop.id)
										}
										className="flex min-w-0 flex-1 items-center gap-2 text-left"
									>
										<div className="grid h-6 w-6 shrink-0 place-items-center rounded border border-[var(--line)] bg-[var(--panel)] text-[var(--cyan)]">
											{prop.status === "loading" ? (
												<Loader2 size={12} className="animate-spin" />
											) : prop.status === "error" ? (
												<AlertCircle
													size={12}
													className="text-[var(--danger)]"
												/>
											) : (
												<Box size={12} />
											)}
										</div>
										<div className="min-w-0 flex-1">
											<div className="truncate text-[11.5px] font-bold leading-tight">
												{prop.label}
											</div>
											<div
												className="enikk-mono truncate text-[9.5px] text-[var(--muted)]"
												title={prop.error || targetLabel}
											>
												{prop.status === "error"
													? prop.error || "Load error"
													: targetLabel}
											</div>
										</div>
									</button>

									<div className="flex shrink-0 items-center gap-1">
										<button
											type="button"
											onClick={() =>
												updateProp(prop.id, { visible: !prop.visible })
											}
											title={prop.visible ? "Hide Prop" : "Show Prop"}
											className="enikk-btn enikk-btn-sm !min-h-[24px] !px-1.5"
										>
											{prop.visible ? (
												<Eye size={11} />
											) : (
												<EyeOff size={11} />
											)}
										</button>
										<button
											type="button"
											onClick={() => removeProp(prop.id)}
											title="Remove Prop"
											className="enikk-btn enikk-btn-sm enikk-btn-danger !min-h-[24px] !px-1.5"
										>
											<Trash2 size={11} />
										</button>
									</div>
								</div>
							);
						})}
					</div>
				)}
			</section>
		</div>
	);
}
