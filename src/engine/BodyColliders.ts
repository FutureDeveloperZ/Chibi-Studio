import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";
import { canonicalBoneKey, isChestBone, isSecondarySpringBone } from "./canonicalBones";

export const ColliderGroup = {
	head: 1,
	torso: 2,
	thigh: 4,
	calf: 8,
	legs: 4 | 8,
	arms: 16,
	floor: 32,
} as const;

export type ClothCategory = "hair" | "bangs" | "skirt" | "cloth" | "wing";

export const COLLISION_MASKS: Record<ClothCategory, number> = {
	hair: ColliderGroup.head | ColliderGroup.torso | ColliderGroup.arms | ColliderGroup.floor,
	bangs: ColliderGroup.head,
	skirt: ColliderGroup.torso | ColliderGroup.legs | ColliderGroup.floor,
	cloth: ColliderGroup.torso | ColliderGroup.arms | ColliderGroup.legs | ColliderGroup.floor,
	wing: ColliderGroup.torso | ColliderGroup.floor,
};

export interface BodyCapsule {
	start: THREE.Object3D;
	end?: THREE.Object3D;
	group: number;
	localOffset: THREE.Vector3;
	startFraction: number;
	bindAxis: THREE.Line3;
	bindRadius: number;
	bindScale: number;

	// Live world-space state updated each frame
	a: THREE.Vector3;
	b: THREE.Vector3;
	segment: THREE.Vector3;
	inverseLengthSq: number;
	radius: number;
	elevation: number;
}

export interface PointContactOptions {
	bindRadii?: Float32Array;
	skirtOutward?: THREE.Vector3;
	outward?: THREE.Vector3;
	panelScale?: number;
	legElevation?: number;
}

export interface BindWorldFrame {
	pos: THREE.Vector3;
	quat: THREE.Quaternion;
	scale: THREE.Vector3;
	matrix: THREE.Matrix4;
}

/**
 * Computes exact bind-pose world transforms for every bone in `instance.restPoses`
 * without mutating the currently posed scene graph.
 */
export function computeBindWorldFrames(
	instance: ParsedChibiInstance,
): Map<THREE.Object3D, BindWorldFrame> {
	const restByNode = new Map<
		THREE.Object3D,
		{ position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }
	>();
	for (const r of instance.restPoses) {
		restByNode.set(r.node, r);
	}

	const frames = new Map<THREE.Object3D, BindWorldFrame>();
	const localMat = new THREE.Matrix4();

	const build = (node: THREE.Object3D, parentWorld: THREE.Matrix4): void => {
		const rest = restByNode.get(node);
		if (rest) {
			localMat.compose(rest.position, rest.quaternion, rest.scale);
		} else if (node === instance.scene) {
			localMat.identity();
		} else {
			localMat.compose(node.position, node.quaternion, node.scale);
		}

		const matrix = new THREE.Matrix4().multiplyMatrices(parentWorld, localMat);
		const pos = new THREE.Vector3();
		const quat = new THREE.Quaternion();
		const scale = new THREE.Vector3();
		matrix.decompose(pos, quat, scale);
		quat.normalize();
		frames.set(node, { pos, quat, scale, matrix });

		for (const child of node.children) {
			build(child, matrix);
		}
	};

	build(instance.scene, new THREE.Matrix4());
	return frames;
}

function isBodySkinnedMesh(mesh: THREE.SkinnedMesh): boolean {
	if (mesh.userData?.isOutline || mesh.userData?.isWireframeOverlay) return false;
	const role = String(mesh.userData?.role || mesh.name);
	if (role === "weapon_skin" || /weapon/i.test(role)) return false;
	return true;
}

/**
 * Mesh-fitted anatomical capsule colliders + skinned-mesh surface probes for a NIKKE chibi.
 *
 * Built once on model load from actual bind-pose vertex distributions so capsules match
 * each character's real silhouette (head, upper chest/bust, lower torso, thighs, calves,
 * upper arms, forearms) regardless of body proportions or model unit scale.
 */
export class BodyColliders {
	readonly shapes: BodyCapsule[] = [];
	readonly skinnedBones = new Set<THREE.Object3D>();
	readonly relevantBones = new Set<THREE.Object3D>();
	readonly skinProbes = new Map<THREE.Object3D, THREE.Vector3[]>();
	readonly leafTips = new Map<THREE.Object3D, THREE.Vector3>();
	readonly legSurface = new Map<THREE.Object3D, THREE.Vector3[]>();
	readonly bindFrames: Map<THREE.Object3D, BindWorldFrame>;
	readonly hasSkin: boolean;
	readonly hipsHeight: number;
	readonly thickness: number;

	readonly up = new THREE.Vector3(0, 1, 0);
	readonly floorOrigin = new THREE.Vector3(0, 0, 0);

	private readonly instance: ParsedChibiInstance;
	private readonly normalMatrix = new THREE.Matrix3();
	private readonly closest = new THREE.Vector3();
	private readonly normal = new THREE.Vector3();
	private readonly tangent = new THREE.Vector3();

	constructor(instance: ParsedChibiInstance) {
		this.instance = instance;
		this.hipsHeight = Math.max(0.2, instance.hipsRestHeight || 0.76);
		this.thickness = 0.014 * this.hipsHeight;
		this.bindFrames = computeBindWorldFrames(instance);

		const samples = this.sampleBindVertices();
		this.hasSkin = this.skinnedBones.size > 0;

		for (const bone of this.skinnedBones) {
			let cur: THREE.Object3D | null = bone;
			while (cur && !this.relevantBones.has(cur)) {
				this.relevantBones.add(cur);
				if (cur === instance.scene) break;
				cur = cur.parent;
			}
		}

		this.buildLegSurface(samples);
		this.buildSecondaryProbesAndTips(samples);
		this.buildBodyCapsules(samples);
		this.update();
	}

	private sampleBindVertices(): Map<THREE.Object3D, THREE.Vector3[]> {
		const samples = new Map<THREE.Object3D, THREE.Vector3[]>();
		const v = new THREE.Vector3();
		const blended = new THREE.Vector3();
		const part = new THREE.Vector3();
		const skinMat = new THREE.Matrix4();

		for (const mesh of this.instance.skinnedMeshes) {
			if (!isBodySkinnedMesh(mesh)) continue;
			const geom = mesh.geometry;
			const posAttr = geom.getAttribute("position");
			const idxAttr = geom.getAttribute("skinIndex");
			const wgtAttr = geom.getAttribute("skinWeight");
			if (!posAttr || !idxAttr || !wgtAttr) continue;

			const { bones, boneInverses } = mesh.skeleton;
			const matrices: (THREE.Matrix4 | null)[] = bones.map((bone, i) => {
				const frame = this.bindFrames.get(bone);
				if (!frame) return null;
				return new THREE.Matrix4()
					.copy(frame.matrix)
					.multiply(boneInverses[i])
					.multiply(mesh.bindMatrix);
			});

			for (let i = 0; i < posAttr.count; i++) {
				let dominant = -1;
				let largest = 0;
				blended.set(0, 0, 0);
				v.fromBufferAttribute(posAttr, i);

				for (let k = 0; k < wgtAttr.itemSize; k++) {
					const w = wgtAttr.getComponent(i, k);
					const bi = idxAttr.getComponent(i, k);
					const m = matrices[bi];
					if (!(w > 0) || !m) continue;
					if (w >= 0.02) this.skinnedBones.add(bones[bi]);
					blended.addScaledVector(part.copy(v).applyMatrix4(skinMat.copy(m)), w);
					if (w > largest) {
						largest = w;
						dominant = bi;
					}
				}

				if (dominant < 0) continue;
				const owner = bones[dominant];
				let list = samples.get(owner);
				if (!list) {
					list = [];
					samples.set(owner, list);
				}
				list.push(blended.clone());
			}
		}

		return samples;
	}

	private buildLegSurface(samples: Map<THREE.Object3D, THREE.Vector3[]>): void {
		const spacing = this.hipsHeight / 34;
		for (const path of this.instance.bonePaths) {
			const canon = canonicalBoneKey(path);
			if (!/^bip001 [lr] (?:thigh|calf)$/.test(canon)) continue;
			const node = this.instance.boneMap[path];
			if (!node) continue;
			const points = samples.get(node);
			if (!points?.length) continue;

			const occupied = new Set<string>();
			const filtered: THREE.Vector3[] = [];
			for (const p of points) {
				const cell = `${Math.round(p.x / spacing)},${Math.round(p.y / spacing)},${Math.round(p.z / spacing)}`;
				if (occupied.has(cell)) continue;
				occupied.add(cell);
				filtered.push(p);
			}
			if (filtered.length > 0) {
				this.legSurface.set(node, filtered);
			}
		}
	}

	private buildSecondaryProbesAndTips(samples: Map<THREE.Object3D, THREE.Vector3[]>): void {
		const invMat = new THREE.Matrix4();
		const invQuat = new THREE.Quaternion();
		const axis = new THREE.Vector3();

		for (const path of this.instance.bonePaths) {
			if (!isSecondarySpringBone(path)) continue;
			const node = this.instance.boneMap[path];
			if (!node) continue;
			const points = samples.get(node);
			if (!points || points.length < 4) continue;
			const frame = this.bindFrames.get(node);
			if (!frame) continue;

			// 4 widely separated bone-local vertex probes (farthest-point sampling)
			// so wide skirt / jacket / cardigan panels collide across their full width.
			invMat.copy(frame.matrix).invert();
			const probes: THREE.Vector3[] = [points[0]];
			while (probes.length < 4) {
				let bestDistSq = 0;
				let furthest = points[0];
				for (const pt of points) {
					let minD = Infinity;
					for (const pr of probes) {
						const d = pt.distanceToSquared(pr);
						if (d < minD) minD = d;
					}
					if (minD > bestDistSq) {
						bestDistSq = minD;
						furthest = pt;
					}
				}
				if (bestDistSq < 1e-6) break;
				probes.push(furthest);
			}
			this.skinProbes.set(
				node,
				probes.map((pt) => pt.clone().applyMatrix4(invMat)),
			);

			// Real mesh-fitted distal tip for leaf secondary bones
			const hasSkinnedChild = node.children.some((c) => this.skinnedBones.has(c));
			const parentFrame = node.parent ? this.bindFrames.get(node.parent) : undefined;
			if (hasSkinnedChild || !parentFrame) continue;

			axis.subVectors(frame.pos, parentFrame.pos);
			const incoming = axis.length();
			if (incoming < 1e-5) continue;
			axis.divideScalar(incoming);

			const sorted = [...points].sort((a, b) => a.dot(axis) - b.dot(axis));
			const start = Math.floor(sorted.length * 0.75);
			const distal = new THREE.Vector3();
			for (let i = start; i < sorted.length; i++) distal.add(sorted[i]);
			distal.divideScalar(Math.max(1, sorted.length - start)).sub(frame.pos);

			if (distal.dot(axis) < incoming * 0.15) continue;
			distal.clampLength(0, 2.2 * incoming);

			const minS = Math.min(
				Math.abs(frame.scale.x),
				Math.abs(frame.scale.y),
				Math.abs(frame.scale.z),
			);
			if (minS < 1e-6) continue;

			invQuat.copy(frame.quat).invert();
			distal.applyQuaternion(invQuat).divide(frame.scale);
			this.leafTips.set(node, distal);
		}
	}

	private buildBodyCapsules(samples: Map<THREE.Object3D, THREE.Vector3[]>): void {
		const H = this.hipsHeight;
		const canonMap = new Map<string, THREE.Object3D>();
		const chestBones: THREE.Object3D[] = [];

		for (const path of this.instance.bonePaths) {
			const node = this.instance.boneMap[path];
			if (!node) continue;
			const key = canonicalBoneKey(path);
			if (key && !canonMap.has(key)) canonMap.set(key, node);
			if (isChestBone(path)) chestBones.push(node);
		}

		const tmp = new THREE.Vector3();
		const invQuat = new THREE.Quaternion();

		const fitCapsule = (
			group: number,
			startKey: string,
			endKey: string | undefined,
			ownerNodes: (THREE.Object3D | undefined)[],
			minR: number,
			maxR: number,
			fallbackR: number,
			startFraction = 0,
			percentile = 0.62,
		): void => {
			const from = canonMap.get(startKey);
			const to = endKey ? canonMap.get(endKey) : undefined;
			if (!from || (endKey && !to)) return;

			const bindFrom = this.bindFrames.get(from);
			if (!bindFrom) return;
			const bindTo = to ? this.bindFrames.get(to) : undefined;

			const a = bindFrom.pos.clone();
			const b = bindTo ? bindTo.pos.clone() : a.clone();

			const points: THREE.Vector3[] = [];
			for (const owner of ownerNodes) {
				if (!owner) continue;
				const pts = samples.get(owner);
				if (pts) points.push(...pts);
			}

			const localOffset = new THREE.Vector3();
			if (!to && points.length > 0) {
				for (const p of points) localOffset.add(p);
				localOffset.divideScalar(points.length).sub(a);
				a.add(localOffset);
				b.copy(a);
				invQuat.copy(bindFrom.quat).invert();
				if (
					Math.abs(bindFrom.scale.x) > 1e-6 &&
					Math.abs(bindFrom.scale.y) > 1e-6 &&
					Math.abs(bindFrom.scale.z) > 1e-6
				) {
					localOffset.applyQuaternion(invQuat).divide(bindFrom.scale);
				} else {
					localOffset.set(0, 0, 0);
				}
			}

			if (to && startFraction > 0) {
				a.lerp(b, startFraction);
			}

			const segment = new THREE.Vector3().subVectors(b, a);
			const lenSq = segment.lengthSq();
			let radius = fallbackR;
			if (points.length >= 6) {
				const dists = points.map((p) => {
					const t =
						lenSq > 1e-10
							? Math.max(0, Math.min(1, tmp.subVectors(p, a).dot(segment) / lenSq))
							: 0;
					return tmp.copy(a).addScaledVector(segment, t).distanceTo(p);
				});
				dists.sort((x, y) => x - y);
				const idx = Math.min(dists.length - 1, Math.floor(dists.length * percentile));
				radius = Math.max(minR, Math.min(maxR, dists[idx]));
			}

			const bindScale = Math.max(
				1e-6,
				Math.abs(bindFrom.scale.x),
				Math.abs(bindFrom.scale.y),
				Math.abs(bindFrom.scale.z),
			);

			this.shapes.push({
				start: from,
				end: to,
				group,
				localOffset,
				startFraction,
				bindAxis: new THREE.Line3(a.clone(), b.clone()),
				bindRadius: radius,
				bindScale,
				a: a.clone(),
				b: b.clone(),
				segment: segment.clone(),
				inverseLengthSq: lenSq > 1e-12 ? 1 / lenSq : 0,
				radius,
				elevation: 0,
			});
		};

		// Head sphere fitted to real head mesh vertices
		fitCapsule(
			ColliderGroup.head,
			"bip001 head",
			undefined,
			[canonMap.get("bip001 head")],
			0.24 * H,
			0.54 * H,
			0.38 * H,
			0,
			0.75,
		);

		// Lower torso (Pelvis -> Spine1)
		const spine1Key = canonMap.has("bip001 spine1") ? "bip001 spine1" : "bip001 spine";
		fitCapsule(
			ColliderGroup.torso,
			"bip001 pelvis",
			spine1Key,
			[canonMap.get("bip001 pelvis"), canonMap.get("bip001 spine")],
			0.14 * H,
			0.30 * H,
			0.21 * H,
			0,
			0.62,
		);

		// Upper torso (Spine -> Neck), including chest/bust vertices so jacket lapels
		// and swinging arms respect the real chest volume
		const upperStartKey = canonMap.has("bip001 spine") ? "bip001 spine" : spine1Key;
		const upperEndKey = canonMap.has("bip001 neck") ? "bip001 neck" : "bip001 head";
		fitCapsule(
			ColliderGroup.torso,
			upperStartKey,
			upperEndKey,
			[canonMap.get("bip001 spine1"), ...chestBones],
			0.14 * H,
			0.34 * H,
			0.22 * H,
			0,
			0.68,
		);

		// Dedicated front-chest sphere fitted from chest/bust bones when present
		const spine1Node = canonMap.get("bip001 spine1");
		if (spine1Node && chestBones.length > 0) {
			const chestPoints: THREE.Vector3[] = [];
			for (const cb of chestBones) {
				const pts = samples.get(cb);
				if (pts) chestPoints.push(...pts);
			}
			const bindSpine1 = this.bindFrames.get(spine1Node);
			if (chestPoints.length >= 6 && bindSpine1) {
				const centroid = new THREE.Vector3();
				for (const p of chestPoints) centroid.add(p);
				centroid.divideScalar(chestPoints.length);

				const dists = chestPoints.map((p) => p.distanceTo(centroid)).sort((x, y) => x - y);
				const chestR = Math.max(
					0.10 * H,
					Math.min(0.24 * H, dists[Math.floor(dists.length * 0.72)]),
				);

				invQuat.copy(bindSpine1.quat).invert();
				const localOff = centroid
					.clone()
					.sub(bindSpine1.pos)
					.applyQuaternion(invQuat)
					.divide(bindSpine1.scale);
				const bindScale = Math.max(
					1e-6,
					Math.abs(bindSpine1.scale.x),
					Math.abs(bindSpine1.scale.y),
					Math.abs(bindSpine1.scale.z),
				);
				this.shapes.push({
					start: spine1Node,
					end: undefined,
					group: ColliderGroup.torso,
					localOffset: localOff,
					startFraction: 0,
					bindAxis: new THREE.Line3(centroid.clone(), centroid.clone()),
					bindRadius: chestR,
					bindScale,
					a: centroid.clone(),
					b: centroid.clone(),
					segment: new THREE.Vector3(),
					inverseLengthSq: 0,
					radius: chestR,
					elevation: 0,
				});
			}
		}

		// Legs (thigh + calf) and Arms (upperarm + forearm)
		for (const side of ["l", "r"] as const) {
			fitCapsule(
				ColliderGroup.thigh,
				`bip001 ${side} thigh`,
				`bip001 ${side} calf`,
				[canonMap.get(`bip001 ${side} thigh`)],
				0.08 * H,
				0.21 * H,
				0.13 * H,
				0.14,
				0.64,
			);
			fitCapsule(
				ColliderGroup.calf,
				`bip001 ${side} calf`,
				`bip001 ${side} foot`,
				[canonMap.get(`bip001 ${side} calf`)],
				0.07 * H,
				0.18 * H,
				0.11 * H,
				0,
				0.62,
			);
			fitCapsule(
				ColliderGroup.arms,
				`bip001 ${side} upperarm`,
				`bip001 ${side} forearm`,
				[canonMap.get(`bip001 ${side} upperarm`)],
				0.065 * H,
				0.17 * H,
				0.105 * H,
				0,
				0.62,
			);
			fitCapsule(
				ColliderGroup.arms,
				`bip001 ${side} forearm`,
				`bip001 ${side} hand`,
				[canonMap.get(`bip001 ${side} forearm`)],
				0.055 * H,
				0.15 * H,
				0.095 * H,
				0,
				0.62,
			);
		}
	}

	update(): void {
		const stage = this.instance.scene.parent;
		this.floorOrigin.set(0, 0, 0);
		this.up.set(0, 1, 0);
		this.instance.scene.updateWorldMatrix(true, true);
		if (stage) {
			this.floorOrigin.applyMatrix4(stage.matrixWorld);
			this.up.applyNormalMatrix(this.normalMatrix.getNormalMatrix(stage.matrixWorld)).normalize();
		}
		for (const s of this.shapes) {
			this.updateShape(s);
		}
	}

	/** Re-reads torso capsules. The instance's world matrices must already be current. */
	updateTorso(): void {
		for (const s of this.shapes) {
			if (s.group === ColliderGroup.torso) {
				this.updateShape(s);
			}
		}
	}

	/** Callers refresh the whole scene first, so bone matrices are read as they are. */
	private updateShape(s: BodyCapsule): void {
		s.a.copy(s.localOffset).applyMatrix4(s.start.matrixWorld);
		if (s.end) {
			s.b.setFromMatrixPosition(s.end.matrixWorld);
			if (s.startFraction > 0) {
				s.a.lerp(s.b, s.startFraction);
			}
		} else {
			s.b.copy(s.a);
		}
		s.segment.subVectors(s.b, s.a);
		const lenSq = s.segment.lengthSq();
		s.inverseLengthSq = lenSq > 1e-12 ? 1 / lenSq : 0;

		if (s.group & ColliderGroup.legs) {
			const cos = -s.segment.dot(this.up) * Math.sqrt(s.inverseLengthSq);
			s.elevation = lenSq > 1e-12 ? Math.acos(Math.max(-1, Math.min(1, cos))) : 0;
		} else {
			s.elevation = 0;
		}
		s.radius = (s.bindRadius * (s.start.matrixWorld.getMaxScaleOnAxis() || 1)) / s.bindScale;
	}

	/**
	 * Computes per-capsule clearance radii in bind space so garments authored snug against
	 * the body never pop outward in rest pose, while any deeper penetration is rejected.
	 */
	bindRadii(bindPoint: THREE.Vector3, pointRadius: number, mask: number): Float32Array {
		const out = new Float32Array(this.shapes.length);
		const slack = 0.004 * this.hipsHeight;
		for (let i = 0; i < this.shapes.length; i++) {
			const s = this.shapes[i];
			if (!(s.group & mask)) continue;
			const { start, end } = s.bindAxis;
			const closest = start.equals(end)
				? start
				: s.bindAxis.closestPointToPoint(bindPoint, true, this.closest);
			const bindDist = closest.distanceTo(bindPoint);
			out[i] = Math.min(s.bindRadius + pointRadius, Math.max(0, bindDist - slack));
		}
		return out;
	}

	private overlap(
		p: THREE.Vector3,
		s: BodyCapsule,
		pointRadius: number,
		bindRadius?: number,
	): number {
		const n = this.normal.subVectors(p, s.a);
		const t = Math.max(0, Math.min(1, n.dot(s.segment) * s.inverseLengthSq));
		const dist = n.addScaledVector(s.segment, -t).length();
		const surface = s.radius + pointRadius;
		const effective =
			bindRadius === undefined
				? surface
				: Math.min(surface, (bindRadius * s.radius) / Math.max(1e-6, s.bindRadius));
		return effective - dist;
	}

	/**
	 * Maximum penetration depth of a world-space point (e.g. forearm/hand) into the torso capsules.
	 */
	torsoDepth(p: THREE.Vector3, pointRadius: number, bindRadii: Float32Array): number {
		let depth = 0;
		for (let i = 0; i < this.shapes.length; i++) {
			const s = this.shapes[i];
			if (s.group === ColliderGroup.torso && s.radius > 1e-6) {
				const d = this.overlap(p, s, pointRadius, bindRadii[i]);
				if (d > depth) depth = d;
			}
		}
		return depth;
	}

	floorDepth(p: THREE.Vector3, margin: number): number {
		return margin - this.closest.subVectors(p, this.floorOrigin).dot(this.up);
	}

	/**
	 * Anchor-preserving push onto the contact tangent plane along the sphere of reachable
	 * bone tips so subsequent distance normalization never re-penetrates the body.
	 */
	private push(
		p: THREE.Vector3,
		n: THREE.Vector3,
		depth: number,
		anchor?: THREE.Vector3,
		preferredTangent?: THREE.Vector3,
	): void {
		if (!anchor) {
			p.addScaledVector(n, depth);
			return;
		}
		const tangent = this.tangent.subVectors(p, anchor);
		const length = tangent.length();
		if (length < 1e-8) {
			p.addScaledVector(n, depth);
			return;
		}
		const oldHeight = tangent.dot(n);
		const height = Math.min(length, oldHeight + depth);
		tangent.addScaledVector(n, -oldHeight);

		if (
			preferredTangent &&
			preferredTangent.lengthSq() > 1e-8 &&
			tangent.dot(preferredTangent) <= 1e-8
		) {
			tangent.copy(preferredTangent);
		} else if (tangent.lengthSq() < 1e-12) {
			tangent.set(Math.abs(n.x) < 0.8 ? 1 : 0, 0, Math.abs(n.x) < 0.8 ? 0 : 1);
			tangent.addScaledVector(n, -tangent.dot(n));
		}
		const radialLen = Math.sqrt(Math.max(0, length * length - height * height));
		if (tangent.lengthSq() > 1e-12) {
			tangent.setLength(radialLen);
		}
		p.copy(anchor).addScaledVector(n, height).add(tangent);
	}

	resolvePoint(
		p: THREE.Vector3,
		pointRadius: number,
		mask: number,
		normalOut?: THREE.Vector3,
		anchor?: THREE.Vector3,
		options?: PointContactOptions,
	): boolean {
		const skirtOutward = options?.skirtOutward;
		const outward = options?.outward;
		let contact = false;
		normalOut?.set(0, 0, 0);

		for (let i = 0; i < this.shapes.length; i++) {
			const s = this.shapes[i];
			if (!(s.group & mask) || s.radius < 1e-6) continue;
			let overlap = this.overlap(p, s, pointRadius, options?.bindRadii?.[i]);
			if (overlap <= 1e-7) continue;

			const n = this.normal;
			const dist = n.length();
			if (dist > 1e-7) {
				n.divideScalar(dist);
			} else {
				n.set(0, 0, 1).addScaledVector(s.segment, -s.segment.z * s.inverseLengthSq);
				if (n.lengthSq() < 1e-7) n.set(1, 0, 0);
				n.normalize();
			}

			if (skirtOutward && s.group & ColliderGroup.legs) {
				// Keep skirt / coat hems deflecting horizontally outward around a raised knee
				n.addScaledVector(this.up, -n.dot(this.up));
				if (n.lengthSq() < 1e-8 || n.dot(skirtOutward) < 0) {
					n.copy(skirtOutward);
				}
				if (n.lengthSq() < 1e-8) continue;
				n.normalize();
			} else if (outward && (dist < 1e-7 || n.dot(outward) < 0) && outward.lengthSq() > 1e-8) {
				const escape = this.tangent.copy(outward);
				escape.addScaledVector(s.segment, -outward.dot(s.segment) * s.inverseLengthSq);
				if (escape.lengthSq() < 1e-8) escape.copy(outward);
				escape.normalize();
				overlap += dist * (1 - n.dot(escape));
				n.copy(escape);
			}

			if (options && options.legElevation !== undefined && s.group & ColliderGroup.legs) {
				options.legElevation = Math.max(options.legElevation, s.elevation);
			}

			const t = options?.panelScale
				? Math.min(1, Math.max(0, (overlap / options.panelScale - 0.002) / 0.012))
				: 1;
			if (t <= 0) continue;

			this.push(p, n, overlap * t * t * (3 - 2 * t), anchor);
			normalOut?.add(n);
			contact = true;
		}

		if (mask & ColliderGroup.floor) {
			const depth = this.floorDepth(p, pointRadius);
			if (depth > 1e-7) {
				this.push(p, this.up, depth, anchor, skirtOutward);
				normalOut?.add(this.up);
				contact = true;
			}
		}

		if (normalOut && normalOut.lengthSq() > 1e-10) {
			normalOut.normalize();
		}
		return contact;
	}
}
