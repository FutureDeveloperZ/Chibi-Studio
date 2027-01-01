import { useMemo, useState } from "react";
import {
	MOTION_BONE_META,
	MOTION_BONE_ROLES,
	type MotionBoneRole,
	type MotionIkHandleId,
	type MotionPose,
} from "../../types/motionStudio";

interface JointNodePos {
	role: MotionBoneRole;
	x: number;
	y: number;
	r: number;
}

/**
 * 2D anatomical coordinates in a 220x260 SVG viewBox (viewer facing the chibi:
 * character's Left is on the viewer's Right, matching 3D front view!).
 */
const JOINT_POSITIONS: JointNodePos[] = [
	{ role: "head", x: 110, y: 42, r: 7 },
	{ role: "neck", x: 110, y: 74, r: 5 },
	{ role: "spine1", x: 110, y: 98, r: 6 },
	{ role: "spine", x: 110, y: 122, r: 5.5 },
	{ role: "hips", x: 110, y: 146, r: 7.5 },

	// Character's Right Arm (viewer's Left)
	{ role: "rClavicle", x: 92, y: 90, r: 4.5 },
	{ role: "rUpperArm", x: 72, y: 98, r: 5.5 },
	{ role: "rForearm", x: 52, y: 124, r: 5 },
	{ role: "rHand", x: 38, y: 150, r: 5.5 },

	// Character's Left Arm (viewer's Right)
	{ role: "lClavicle", x: 128, y: 90, r: 4.5 },
	{ role: "lUpperArm", x: 148, y: 98, r: 5.5 },
	{ role: "lForearm", x: 168, y: 124, r: 5 },
	{ role: "lHand", x: 182, y: 150, r: 5.5 },

	// Character's Right Leg (viewer's Left)
	{ role: "rThigh", x: 94, y: 162, r: 5.5 },
	{ role: "rCalf", x: 88, y: 196, r: 5 },
	{ role: "rFoot", x: 84, y: 228, r: 5.5 },
	{ role: "rToe", x: 74, y: 242, r: 4 },

	// Character's Left Leg (viewer's Right)
	{ role: "lThigh", x: 126, y: 162, r: 5.5 },
	{ role: "lCalf", x: 132, y: 196, r: 5 },
	{ role: "lFoot", x: 136, y: 228, r: 5.5 },
	{ role: "lToe", x: 146, y: 242, r: 4 },
];

const BONE_LINKS: [MotionBoneRole, MotionBoneRole][] = [
	["hips", "spine"],
	["spine", "spine1"],
	["spine1", "neck"],
	["neck", "head"],
	["spine1", "rClavicle"],
	["rClavicle", "rUpperArm"],
	["rUpperArm", "rForearm"],
	["rForearm", "rHand"],
	["spine1", "lClavicle"],
	["lClavicle", "lUpperArm"],
	["lUpperArm", "lForearm"],
	["lForearm", "lHand"],
	["hips", "rThigh"],
	["rThigh", "rCalf"],
	["rCalf", "rFoot"],
	["rFoot", "rToe"],
	["hips", "lThigh"],
	["lThigh", "lCalf"],
	["lCalf", "lFoot"],
	["lFoot", "lToe"],
];

const IK_ROLE_SET = new Set<MotionBoneRole>(["lHand", "rHand", "lFoot", "rFoot"]);

export interface ChibiBodyMapProps {
	selectedRole: MotionBoneRole | null;
	pose: MotionPose;
	ikEnabled: boolean;
	activeIkHandle: MotionIkHandleId | null;
	onSelectRole: (role: MotionBoneRole) => void;
	onSelectIkHandle?: (handle: MotionIkHandleId) => void;
}

function isNonZeroVec3(v?: [number, number, number]): boolean {
	if (!v) return false;
	return Math.abs(v[0]) > 0.05 || Math.abs(v[1]) > 0.05 || Math.abs(v[2]) > 0.05;
}

export function ChibiBodyMap({
	selectedRole,
	pose,
	ikEnabled,
	activeIkHandle,
	onSelectRole,
	onSelectIkHandle,
}: ChibiBodyMapProps) {
	const [hovered, setHovered] = useState<MotionBoneRole | null>(null);

	const posByRole = useMemo(() => {
		const map = new Map<MotionBoneRole, JointNodePos>();
		for (const item of JOINT_POSITIONS) map.set(item.role, item);
		return map;
	}, []);

	const activeCount = useMemo(() => {
		let n = 0;
		for (const role of MOTION_BONE_ROLES) {
			if (isNonZeroVec3(pose.rotations[role])) n++;
		}
		return n;
	}, [pose]);

	const displayRole = hovered ?? selectedRole;
	const displayMeta = displayRole ? MOTION_BONE_META[displayRole] : null;
	const displayRot = displayRole ? pose.rotations[displayRole] : undefined;

	return (
		<div className="motion-bodymap-card">
			<div className="flex items-center justify-between gap-2 mb-1.5">
				<span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--muted)]">
					Chibi Rig Picker
				</span>
				<span className="enikk-mono text-[10px] text-[var(--cyan)]">
					{activeCount}/21 posed
				</span>
			</div>

			<div className="relative rounded-[6px] border border-[var(--line)] bg-[var(--panel-subtle)] overflow-hidden">
				{/* Viewer orientation labels */}
				<span className="pointer-events-none absolute left-2 top-1.5 enikk-mono text-[9.5px] font-bold uppercase tracking-wider text-[var(--muted)] opacity-70">
					R
				</span>
				<span className="pointer-events-none absolute right-2 top-1.5 enikk-mono text-[9.5px] font-bold uppercase tracking-wider text-[var(--muted)] opacity-70">
					L
				</span>

				<svg
					viewBox="0 0 220 258"
					className="w-full h-[216px] select-none block"
					role="img"
					aria-label="Interactive chibi skeleton rig picker"
				>
					{/* Subtle Chibi Silhouette Guide */}
					<g opacity="0.16" fill="var(--text)">
						<circle cx="110" cy="42" r="28" />
						<rect x="88" y="84" width="44" height="68" rx="18" />
						<path d="M88 94 L34 150 L46 158 L92 110 Z" />
						<path d="M132 94 L186 150 L174 158 L128 110 Z" />
						<rect x="84" y="152" width="20" height="84" rx="10" />
						<rect x="116" y="152" width="20" height="84" rx="10" />
					</g>

					{/* Bone Connector Lines */}
					<g strokeLinecap="round">
						{BONE_LINKS.map(([a, b]) => {
							const pA = posByRole.get(a);
							const pB = posByRole.get(b);
							if (!pA || !pB) return null;
							const isHighlighted = selectedRole === a || selectedRole === b;
							const isModified =
								isNonZeroVec3(pose.rotations[a]) || isNonZeroVec3(pose.rotations[b]);
							return (
								<line
									key={`${a}-${b}`}
									x1={pA.x}
									y1={pA.y}
									x2={pB.x}
									y2={pB.y}
									stroke={
										isHighlighted
											? "var(--accent)"
											: isModified
												? "var(--cyan)"
												: "var(--muted)"
									}
									strokeOpacity={isHighlighted ? 0.95 : isModified ? 0.7 : 0.45}
									strokeWidth={isHighlighted ? 2.6 : 1.8}
								/>
							);
						})}
					</g>

					{/* Interactive Joint Nodes */}
					{JOINT_POSITIONS.map((joint) => {
						const isSelected = selectedRole === joint.role;
						const isHovered = hovered === joint.role;
						const isModified =
							isNonZeroVec3(pose.rotations[joint.role]) ||
							(joint.role === "hips" && isNonZeroVec3(pose.hipsOffset));
						const isIkJoint = ikEnabled && IK_ROLE_SET.has(joint.role);
						const isActiveIk = isIkJoint && activeIkHandle === joint.role;

						const fill = isSelected
							? "var(--accent)"
							: isActiveIk
								? "#a855f7"
								: isModified
									? "var(--cyan)"
									: "var(--panel)";

						const stroke = isSelected
							? "var(--accent-ink)"
							: isIkJoint
								? "#a855f7"
								: isHovered
									? "var(--accent)"
									: isModified
										? "var(--cyan)"
										: "var(--muted)";

						return (
							<g
								key={joint.role}
								className="cursor-pointer"
								onMouseEnter={() => setHovered(joint.role)}
								onMouseLeave={() => setHovered(null)}
								onClick={() => {
									onSelectRole(joint.role);
									if (isIkJoint && onSelectIkHandle) {
										onSelectIkHandle(joint.role as MotionIkHandleId);
									}
								}}
							>
								{/* Generous hit target */}
								<circle cx={joint.x} cy={joint.y} r={12} fill="transparent" />

								{/* Outer selection / IK halo */}
								{(isSelected || isActiveIk) && (
									<circle
										cx={joint.x}
										cy={joint.y}
										r={joint.r + 4.5}
										fill="none"
										stroke={isActiveIk ? "#a855f7" : "var(--accent)"}
										strokeWidth={1.6}
										strokeDasharray={isActiveIk ? "3 2" : undefined}
									/>
								)}

								{/* Joint dot */}
								<circle
									cx={joint.x}
									cy={joint.y}
									r={isHovered ? joint.r + 1.2 : joint.r}
									fill={fill}
									stroke={stroke}
									strokeWidth={isSelected || isIkJoint ? 2 : 1.5}
								/>
							</g>
						);
					})}
				</svg>

				{/* Hover / Selection Footer Readout */}
				<div className="flex items-center justify-between gap-2 border-t border-[var(--line)] bg-[var(--panel)] px-2.5 py-1.5 text-[11px]">
					<span className="font-bold text-[var(--text)] truncate">
						{displayMeta ? displayMeta.label : "Click any joint to pose"}
					</span>
					<span className="enikk-mono text-[10px] text-[var(--muted)] shrink-0">
						{displayRot
							? `${Math.round(displayRot[0])}° ${Math.round(displayRot[1])}° ${Math.round(displayRot[2])}°`
							: "0° 0° 0°"}
					</span>
				</div>
			</div>
		</div>
	);
}
