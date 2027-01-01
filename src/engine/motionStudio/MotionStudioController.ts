import * as THREE from "three";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import { useMotionStudioStore } from "../../store/useMotionStudioStore";
import {
	MOTION_BONE_META,
	type MotionBaseMode,
	type MotionBoneRole,
	type MotionIkHandleId,
	type MotionPose,
} from "../../types/motionStudio";
import type { ParsedChibiInstance } from "../../types/sdp";
import type { Vec3 } from "../../types/studio";
import { isFaceBone } from "../canonicalBones";
import { solveTwoBoneIK } from "../FootIK";
import { isCompanionBone } from "../primaryRig";
import type { SkeletonOverlay } from "../SkeletonOverlay";
import { setPosedSkeleton } from "./BvhExporter";
import {
	applyMotionPoseToInstance,
	degreesFromQuaternion,
	findAdjacentKeyframes,
	getMotionRig,
	type MotionRig,
	type MotionRigBone,
	parentSpaceDelta,
	PoseSolution,
	quaternionFromDegrees,
} from "./MotionEvaluator";

const PREV_COLOR = "#22b3fa";
const NEXT_COLOR = "#efcf62";
const HANDLE_COLOR = "#c084fc";
const HANDLE_ACTIVE_COLOR = "#efcf62";
const GHOST_OPACITY = 0.45;
/** Handle radius as a share of its distance from the camera, so it stays the same size on screen. */
const HANDLE_SCREEN_SIZE = 0.011;

const IK_CHAINS: Record<MotionIkHandleId, { upper: MotionBoneRole; mid: MotionBoneRole }> = {
	lHand: { upper: "lUpperArm", mid: "lForearm" },
	rHand: { upper: "rUpperArm", mid: "rForearm" },
	lFoot: { upper: "lThigh", mid: "lCalf" },
	rFoot: { upper: "rThigh", mid: "rCalf" },
};
const IK_HANDLE_IDS: readonly MotionIkHandleId[] = ["lHand", "rHand", "lFoot", "rFoot"];

type HandleMesh = THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
type GizmoTarget =
	| { kind: "rotate"; bone: MotionRigBone }
	| { kind: "move"; bone: MotionRigBone }
	| { kind: "ik"; handle: MotionIkHandleId };

interface RestPose {
	quats: Map<string, THREE.Quaternion>;
	positions: Map<string, THREE.Vector3>;
}

interface MotionStudioHost {
	canvas: HTMLCanvasElement;
	camera: THREE.PerspectiveCamera;
	scene: THREE.Scene;
	setOrbitEnabled: (enabled: boolean) => void;
}

function roundVec(v: Vec3, decimals: number): Vec3 {
	const scale = 10 ** decimals;
	const round = (n: number) => Math.round(n * scale) / scale || 0;
	return [round(v[0]), round(v[1]), round(v[2])];
}

/** A wireframe stand-in for a neighbouring keyframe's pose. */
class PoseGhost {
	readonly lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
	private rig: MotionRig | null = null;
	private edges: [MotionBoneRole, MotionBoneRole][] = [];
	private readonly solution = new PoseSolution();
	private readonly world = new Map<MotionBoneRole, THREE.Matrix4>();
	private readonly local = new THREE.Matrix4();
	private readonly quat = new THREE.Quaternion();
	private readonly pos = new THREE.Vector3();

	constructor(color: string) {
		this.lines = new THREE.LineSegments(
			new THREE.BufferGeometry(),
			new THREE.LineBasicMaterial({
				color,
				transparent: true,
				opacity: GHOST_OPACITY,
				depthTest: false,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		this.lines.frustumCulled = false;
		this.lines.renderOrder = 998;
		this.lines.visible = false;
	}

	/** Works out where the joints would be without moving the real ones. */
	show(rig: MotionRig, pose: MotionPose, base: ReadonlyMap<MotionBoneRole, BoneBase>): void {
		if (this.rig !== rig) this.bind(rig);
		this.solution.solve(rig, pose);
		for (const bone of rig.bones) {
			const from = base.get(bone.role);
			const world = this.world.get(bone.role);
			if (!from || !world) continue;
			const ancestor = bone.ancestor ? this.world.get(bone.ancestor) : undefined;
			if (ancestor) {
				world.copy(ancestor);
				for (const node of bone.between) world.multiply(node.matrix);
			} else if (bone.node.parent) {
				world.copy(bone.node.parent.matrixWorld);
			} else {
				world.identity();
			}
			this.pos.copy(from.position);
			if (bone.role === "hips") this.pos.add(hipsMove(bone, pose.hipsOffset));
			parentSpaceDelta(bone, pose, this.solution, this.quat).multiply(from.quaternion);
			world.multiply(this.local.compose(this.pos, this.quat, bone.node.scale));
		}

		const attr = this.lines.geometry.getAttribute("position");
		this.edges.forEach(([a, b], i) => {
			for (const [end, role] of [a, b].entries()) {
				this.pos.setFromMatrixPosition(this.world.get(role)!);
				attr.setXYZ(i * 2 + end, this.pos.x, this.pos.y, this.pos.z);
			}
		});
		attr.needsUpdate = true;
		this.lines.visible = true;
	}

	hide(): void {
		this.lines.visible = false;
	}

	private bind(rig: MotionRig): void {
		this.rig = rig;
		this.world.clear();
		this.edges = [];
		for (const { role } of rig.bones) {
			this.world.set(role, new THREE.Matrix4());
			let parent = MOTION_BONE_META[role].parent;
			while (parent && !rig.byRole.has(parent)) parent = MOTION_BONE_META[parent].parent;
			if (parent) this.edges.push([parent, role]);
		}
		this.lines.geometry.dispose();
		this.lines.geometry = new THREE.BufferGeometry();
		this.lines.geometry.setAttribute(
			"position",
			new THREE.BufferAttribute(new Float32Array(this.edges.length * 6), 3),
		);
	}

	dispose(): void {
		this.lines.geometry.dispose();
		this.lines.material.dispose();
	}
}

/** What a bone held before the pose went on: the rest pose, or this frame of the clip underneath. */
interface BoneBase {
	quaternion: THREE.Quaternion;
	position: THREE.Vector3;
}

const _move = new THREE.Vector3();
function hipsMove(hips: MotionRigBone, offset: Vec3): THREE.Vector3 {
	return _move.fromArray(offset).applyMatrix3(hips.offsetToParent);
}

/**
 * Puts Motion Studio's pose on the active chibi, and turns gizmo and IK handle drags back into pose
 * edits. `SceneManager` drives it: `advance`, then `applyPose` per frame, then `syncOverlays`.
 */
export class MotionStudioController {
	private readonly host: MotionStudioHost;
	private readonly group = new THREE.Group();
	private readonly gizmo: TransformControls;
	private readonly gizmoHelper: THREE.Object3D;
	/** The gizmo turns this rather than the bone, so its rings line up with the pose's X, Y and Z. */
	private readonly proxy = new THREE.Object3D();
	private readonly handles: Record<MotionIkHandleId, HandleMesh>;
	private readonly handleGeometry = new THREE.SphereGeometry(1, 16, 12);
	private readonly prevGhost = new PoseGhost(PREV_COLOR);
	private readonly nextGhost = new PoseGhost(NEXT_COLOR);

	private readonly restPoses = new WeakMap<ParsedChibiInstance, RestPose>();
	private readonly base = new Map<MotionBoneRole, BoneBase>();
	private readonly solution = new PoseSolution();
	/** The chibi posed this frame. */
	private posed: ParsedChibiInstance | null = null;
	private target: GizmoTarget | null = null;
	private lastRole: MotionBoneRole | null = null;
	private wasPlaying = false;

	private readonly raycaster = new THREE.Raycaster();
	private readonly ndc = new THREE.Vector2();
	private readonly vecA = new THREE.Vector3();
	private readonly vecB = new THREE.Vector3();
	private readonly vecC = new THREE.Vector3();
	private readonly quatA = new THREE.Quaternion();
	private readonly quatB = new THREE.Quaternion();
	private readonly moveInverse = new THREE.Matrix3();

	constructor(host: MotionStudioHost) {
		this.host = host;
		this.group.name = "EnikkMotionStudio";
		this.group.add(this.proxy, this.prevGhost.lines, this.nextGhost.lines);

		const makeHandle = (id: MotionIkHandleId): HandleMesh => {
			const mesh = new THREE.Mesh(
				this.handleGeometry,
				new THREE.MeshBasicMaterial({
					color: HANDLE_COLOR,
					transparent: true,
					opacity: 0.85,
					depthTest: false,
					depthWrite: false,
					toneMapped: false,
				}),
			);
			mesh.name = `MotionIk_${id}`;
			mesh.renderOrder = 1003;
			mesh.visible = false;
			this.group.add(mesh);
			return mesh;
		};
		this.handles = {
			lHand: makeHandle("lHand"),
			rHand: makeHandle("rHand"),
			lFoot: makeHandle("lFoot"),
			rFoot: makeHandle("rFoot"),
		};

		this.gizmo = new TransformControls(host.camera, host.canvas);
		this.gizmo.setSize(0.6);
		this.gizmoHelper = this.gizmo.getHelper();
		this.gizmoHelper.visible = false;
		this.gizmo.addEventListener("dragging-changed", (event) => {
			const dragging = Boolean((event as { value?: unknown }).value);
			host.setOrbitEnabled(!dragging);
			if (!dragging) this.finishDrag();
		});
		this.gizmo.addEventListener("objectChange", () => this.commitDrag());

		host.scene.add(this.group, this.gizmoHelper);
	}

	get open(): boolean {
		return useMotionStudioStore.getState().open;
	}

	/** How the studio poses the active chibi, or `null` while it's closed. */
	get baseMode(): MotionBaseMode | null {
		const { open, project } = useMotionStudioStore.getState();
		return open ? project.baseMode : null;
	}

	get isDragging(): boolean {
		return this.gizmo.dragging;
	}

	get isPointerOnGizmo(): boolean {
		return Boolean(this.gizmo.object && this.gizmo.axis);
	}

	// ── Frame steps ─────────────────────────────────────────────────────────────

	/** Moves the playhead while playing. The store samples `workingPose` at each new time. */
	advance(dtSec: number): void {
		const s = useMotionStudioStore.getState();
		const starting = s.playing && !this.wasPlaying;
		this.wasPlaying = s.open && s.playing;
		if (!this.wasPlaying) return;

		const { duration } = s.project;
		// Pressing play on the last frame starts over.
		const from = starting && !s.loop && s.currentTime >= duration ? 0 : s.currentTime;
		const time = from + dtSec * s.playbackSpeed;
		if (time < duration) {
			s.setCurrentTime(time);
		} else if (s.loop && duration > 0) {
			s.setCurrentTime(time % duration);
		} else {
			s.setCurrentTime(duration);
			s.setPlaying(false);
		}
	}

	/** Poses the chibi. Runs after its clip is sampled and before its hair and skirt are simulated. */
	applyPose(instance: ParsedChibiInstance): void {
		const { project, workingPose } = useMotionStudioStore.getState();
		const rig = getMotionRig(instance);
		const rest = this.restPoseOf(instance);
		const isRest = project.baseMode === "rest";

		for (const { role, path, node } of rig.bones) {
			let base = this.base.get(role);
			if (!base) {
				base = { quaternion: new THREE.Quaternion(), position: new THREE.Vector3() };
				this.base.set(role, base);
			}
			base.quaternion.copy((isRest && rest.quats.get(path)) || node.quaternion);
			base.position.copy((isRest && rest.positions.get(path)) || node.position);
		}

		// Clips may turn the model for a rifle stance. The rest pose already faces forward.
		if (isRest) instance.scene.rotation.set(0, Math.PI, 0);
		applyMotionPoseToInstance(instance, workingPose, project.baseMode, rest.quats, rest.positions);
		this.solution.solve(rig, workingPose);
		this.posed = instance;
		setPosedSkeleton(rig.restOffsets);
	}

	/** Places the gizmo, IK handles and onion skins. Pass `null` when there's no chibi to edit. */
	syncOverlays(instance: ParsedChibiInstance | null): void {
		const s = useMotionStudioStore.getState();
		if (!s.open || !instance || this.posed !== instance) {
			this.hideOverlays();
			if (!instance) this.posed = null;
			return;
		}
		const rig = getMotionRig(instance);

		const { prev, next } = s.onionSkin
			? findAdjacentKeyframes(s.project, s.currentTime)
			: { prev: null, next: null };
		if (prev) this.prevGhost.show(rig, prev.pose, this.base);
		else this.prevGhost.hide();
		if (next) this.nextGhost.show(rig, next.pose, this.base);
		else this.nextGhost.hide();

		// Choosing another bone, here or in the panel, takes the gizmo off the IK handle.
		if (s.selectedBoneRole !== this.lastRole) {
			this.lastRole = s.selectedBoneRole;
			if (s.activeIkHandle && s.activeIkHandle !== s.selectedBoneRole) s.setActiveIkHandle(null);
		}
		const { activeIkHandle } = useMotionStudioStore.getState();
		this.syncHandles(rig, s.ikEnabled && !s.playing, activeIkHandle);
		this.syncGizmo(rig, s.playing, s.ikEnabled ? activeIkHandle : null);
	}

	/** Takes every editing aid out of the picture, for exports and while the studio is closed. */
	hideOverlays(): void {
		this.detachGizmo();
		this.prevGhost.hide();
		this.nextGhost.hide();
		for (const id of IK_HANDLE_IDS) this.handles[id].visible = false;
	}

	// ── Picking ─────────────────────────────────────────────────────────────────

	/** The selected bone's path on this chibi, for the skeleton overlay to mark. */
	selectedBonePath(instance: ParsedChibiInstance): string | null {
		const role = useMotionStudioStore.getState().selectedBoneRole;
		return (role && getMotionRig(instance).byRole.get(role)?.path) ?? null;
	}

	/** Handles a click on an IK handle or, when the skeleton is showing, a joint. `false` if it hit neither. */
	handleClick(
		ndcX: number,
		ndcY: number,
		instance: ParsedChibiInstance,
		skeleton: SkeletonOverlay | null,
	): boolean {
		const store = useMotionStudioStore.getState();
		const visible = IK_HANDLE_IDS.filter((id) => this.handles[id].visible);
		this.raycaster.setFromCamera(this.ndc.set(ndcX, ndcY), this.host.camera);
		const hit = this.raycaster.intersectObjects(visible.map((id) => this.handles[id]), false)[0];
		const handle = hit && visible.find((id) => this.handles[id] === hit.object);
		if (handle) {
			store.selectBoneRole(handle);
			store.setActiveIkHandle(handle);
			return true;
		}

		const path = skeleton?.pickBone(ndcX, ndcY, this.host.camera, instance);
		if (!path) return false;
		const role = this.roleAt(instance, path);
		if (role) {
			store.selectBoneRole(role);
			store.setActiveIkHandle(null);
		}
		return true;
	}

	/** The role a joint belongs to. Fingers count as the hand, hair as the head, and so on. */
	private roleAt(instance: ParsedChibiInstance, path: string): MotionBoneRole | null {
		const { bones } = getMotionRig(instance);
		for (let node: THREE.Object3D | null = instance.boneMap[path] ?? null; node; node = node.parent) {
			const bone = bones.find((b) => b.node === node);
			if (bone) return bone.role;
		}
		return null;
	}

	// ── Gizmo & IK ──────────────────────────────────────────────────────────────

	private syncHandles(rig: MotionRig, show: boolean, active: MotionIkHandleId | null): void {
		for (const id of IK_HANDLE_IDS) {
			const mesh = this.handles[id];
			const end = rig.byRole.get(id);
			const chain = IK_CHAINS[id];
			mesh.visible = show && Boolean(end && rig.byRole.has(chain.upper) && rig.byRole.has(chain.mid));
			if (!mesh.visible || !end) continue;
			// A dragged handle follows the pointer, even where the limb can't reach.
			const held = this.isDragging && this.target?.kind === "ik" && this.target.handle === id;
			if (!held) mesh.position.setFromMatrixPosition(end.node.matrixWorld);
			mesh.scale.setScalar(mesh.position.distanceTo(this.host.camera.position) * HANDLE_SCREEN_SIZE);
			mesh.material.color.set(id === active ? HANDLE_ACTIVE_COLOR : HANDLE_COLOR);
		}
	}

	private syncGizmo(rig: MotionRig, playing: boolean, ikHandle: MotionIkHandleId | null): void {
		if (this.isDragging && !playing) return;
		const { gizmoTool, selectedBoneRole } = useMotionStudioStore.getState();
		const bone = selectedBoneRole ? rig.byRole.get(selectedBoneRole) : undefined;

		if (playing) {
			this.target = null;
		} else if (ikHandle && this.handles[ikHandle].visible) {
			this.target = { kind: "ik", handle: ikHandle };
		} else if (bone) {
			this.target = { kind: gizmoTool === "move" && bone.role === "hips" ? "move" : "rotate", bone };
		} else {
			this.target = null;
		}
		if (!this.target) {
			this.detachGizmo();
			return;
		}

		let object: THREE.Object3D;
		if (this.target.kind === "ik") {
			object = this.handles[this.target.handle];
			this.gizmo.setSpace("world");
		} else {
			object = this.proxy;
			const { workingPose } = useMotionStudioStore.getState();
			const posed = this.target.bone;
			this.proxy.position.setFromMatrixPosition(posed.node.matrixWorld);
			this.poseSpace(posed, this.proxy.quaternion);
			if (this.target.kind === "rotate") {
				this.proxy.quaternion.multiply(
					quaternionFromDegrees(workingPose.rotations[posed.role], this.quatA),
				);
			}
			this.gizmo.setSpace("local");
		}
		const mode = this.target.kind === "rotate" ? "rotate" : "translate";
		if (this.gizmo.mode !== mode) this.gizmo.setMode(mode);
		if (this.gizmo.object !== object) this.gizmo.attach(object);
		this.gizmoHelper.visible = true;
	}

	private detachGizmo(): void {
		if (this.gizmo.object) this.gizmo.detach();
		this.gizmoHelper.visible = false;
		this.target = null;
	}

	/** World orientation of the frame a bone's pose angles are measured in. */
	private poseSpace(bone: MotionRigBone, out: THREE.Quaternion): THREE.Quaternion {
		if (bone.node.parent) bone.node.parent.getWorldQuaternion(out);
		else out.identity();
		return out.multiply(bone.fromCanon).multiply(this.solution.carry(bone.role)).normalize();
	}

	private commitDrag(): void {
		if (!this.isDragging || !this.target || !this.posed) return;
		const store = useMotionStudioStore.getState();
		switch (this.target.kind) {
			case "rotate": {
				const { bone } = this.target;
				const turn = this.poseSpace(bone, this.quatA).invert().multiply(this.proxy.quaternion);
				store.setBoneRotation(bone.role, roundVec(degreesFromQuaternion(turn), 2), {
					skipHistory: true,
				});
				return;
			}
			case "move": {
				const { node, offsetToParent } = this.target.bone;
				const base = this.base.get("hips");
				if (!base || !node.parent) return;
				const moved = node.parent.worldToLocal(this.vecA.copy(this.proxy.position)).sub(base.position);
				moved.applyMatrix3(this.moveInverse.copy(offsetToParent).invert());
				store.setHipsOffset(roundVec([moved.x, moved.y, moved.z], 4), { skipHistory: true });
				return;
			}
			case "ik":
				this.solveIk(getMotionRig(this.posed), this.target.handle);
				return;
			default: {
				const _exhaustive: never = this.target;
				return _exhaustive;
			}
		}
	}

	private finishDrag(): void {
		const store = useMotionStudioStore.getState();
		if (!store.open) return; // closing mid-drag already kept the edit
		if (this.target?.kind === "ik") store.setIkTarget(this.target.handle, null);
		store.commitHistorySnapshot();
	}

	private solveIk(rig: MotionRig, handle: MotionIkHandleId): void {
		const chain = IK_CHAINS[handle];
		const upper = rig.byRole.get(chain.upper);
		const mid = rig.byRole.get(chain.mid);
		const end = rig.byRole.get(handle);
		if (!upper || !mid || !end) return;

		const goal = this.handles[handle].position;
		useMotionStudioStore.getState().setIkTarget(handle, [goal.x, goal.y, goal.z]);
		const pole = this.bendHint(rig, handle, upper, mid, end);
		if (!solveTwoBoneIK(upper.node, mid.node, end.node, goal, pole)) return;

		// Top down, so the lower bone is read against the turn its parent has just been given.
		for (const bone of [upper, mid]) {
			const base = this.base.get(bone.role);
			if (!base) return;
			const turn = this.quatA
				.copy(this.solution.carry(bone.role))
				.invert()
				.multiply(bone.toCanon)
				.multiply(bone.node.quaternion)
				.multiply(this.quatB.copy(base.quaternion).invert())
				.multiply(bone.fromCanon)
				.normalize();
			useMotionStudioStore
				.getState()
				.setBoneRotation(bone.role, roundVec(degreesFromQuaternion(turn), 2), { skipHistory: true });
		}
	}

	/** Which way the joint should fold: knees forward; elbows as they already bend, else backward. */
	private bendHint(
		rig: MotionRig,
		handle: MotionIkHandleId,
		upper: MotionRigBone,
		mid: MotionRigBone,
		end: MotionRigBone,
	): THREE.Vector3 {
		const isArm = handle === "lHand" || handle === "rHand";
		if (isArm) {
			const from = this.vecA.setFromMatrixPosition(upper.node.matrixWorld);
			const along = this.vecB.setFromMatrixPosition(end.node.matrixWorld).sub(from);
			const elbow = this.vecC.setFromMatrixPosition(mid.node.matrixWorld).sub(from);
			const reach = elbow.length();
			elbow.addScaledVector(along, -elbow.dot(along) / Math.max(1e-8, along.lengthSq()));
			if (elbow.length() > reach * 0.12) return elbow.normalize();
		}
		const hips = this.solution.turn(isArm ? "spine1" : "hips");
		if (this.posed) this.posed.scene.getWorldQuaternion(this.quatA);
		this.quatA.multiply(rig.canonToModel).multiply(hips);
		return this.vecC.set(0, isArm ? -0.4 : 0, isArm ? -1 : 1).applyQuaternion(this.quatA).normalize();
	}

	// ── Rest pose & cleanup ─────────────────────────────────────────────────────

	/** Everything but the face and companions, which keep the life their own clips give them. */
	private restPoseOf(instance: ParsedChibiInstance): RestPose {
		let rest = this.restPoses.get(instance);
		if (!rest) {
			rest = { quats: new Map(), positions: new Map() };
			for (const { path, quaternion, position } of instance.restPoses) {
				if (isFaceBone(path) || isCompanionBone(path, instance.pack?.hdr.hips)) continue;
				rest.quats.set(path, quaternion);
				rest.positions.set(path, position);
			}
			this.restPoses.set(instance, rest);
		}
		return rest;
	}

	dispose(): void {
		this.detachGizmo();
		this.gizmoHelper.removeFromParent();
		this.gizmo.dispose();
		this.group.removeFromParent();
		this.prevGhost.dispose();
		this.nextGhost.dispose();
		this.handleGeometry.dispose();
		for (const id of IK_HANDLE_IDS) this.handles[id].material.dispose();
		this.base.clear();
		this.posed = null;
	}
}
