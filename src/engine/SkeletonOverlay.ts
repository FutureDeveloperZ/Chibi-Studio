import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";

interface SkeletonEdge {
	parentNode: THREE.Object3D;
	childNode: THREE.Object3D;
	parentPath: string;
	childPath: string;
}

const DEFAULT_CYAN = new THREE.Color("#22b3fa");
const SELECTED_GOLD = new THREE.Color("#efcf62");

export class SkeletonOverlay {
	readonly group: THREE.Group;
	private lines: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
	private jointDots: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
	private selectedDot: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;

	private boundInstance: ParsedChibiInstance | null = null;
	private meshVisibility: boolean[] = [];
	private edges: SkeletonEdge[] = [];
	private jointNodes: { path: string; node: THREE.Object3D }[] = [];

	private readonly tmpPos = new THREE.Vector3();
	private readonly tmpNdc = new THREE.Vector3();

	constructor() {
		this.group = new THREE.Group();
		this.group.name = "EnikkSkeletonOverlay";
		this.group.visible = false;

		const lineGeo = new THREE.BufferGeometry();
		lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
		lineGeo.setAttribute("color", new THREE.BufferAttribute(new Float32Array(0), 3));
		this.lines = new THREE.LineSegments(
			lineGeo,
			new THREE.LineBasicMaterial({
				vertexColors: true,
				transparent: true,
				opacity: 0.9,
				depthTest: false,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		this.lines.frustumCulled = false;
		this.lines.renderOrder = 1000;

		const dotsGeo = new THREE.BufferGeometry();
		dotsGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(0), 3));
		this.jointDots = new THREE.Points(
			dotsGeo,
			new THREE.PointsMaterial({
				size: 5,
				sizeAttenuation: false,
				color: DEFAULT_CYAN,
				transparent: true,
				opacity: 0.85,
				depthTest: false,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		this.jointDots.frustumCulled = false;
		this.jointDots.renderOrder = 1001;

		const selGeo = new THREE.BufferGeometry();
		selGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3), 3));
		this.selectedDot = new THREE.Points(
			selGeo,
			new THREE.PointsMaterial({
				size: 11,
				sizeAttenuation: false,
				color: SELECTED_GOLD,
				transparent: true,
				opacity: 1,
				depthTest: false,
				depthWrite: false,
				toneMapped: false,
			}),
		);
		this.selectedDot.frustumCulled = false;
		this.selectedDot.renderOrder = 1002;
		this.selectedDot.visible = false;

		this.group.add(this.lines, this.jointDots, this.selectedDot);
	}

	setVisible(visible: boolean): void {
		this.group.visible = visible;
	}

	private rebuildForInstance(instance: ParsedChibiInstance): void {
		this.boundInstance = instance;
		this.edges = [];
		this.jointNodes = [];

		this.meshVisibility = instance.skinnedMeshes.map((mesh) => mesh.visible);
		// Keep shared joints if a visible mesh still depends on them.
		const excluded = new Set<THREE.Object3D>();
		if (this.meshVisibility.includes(false)) {
			const visible = new Set<THREE.Object3D>();
			for (const mesh of instance.skinnedMeshes) {
				const set = mesh.visible ? visible : excluded;
				for (const bone of mesh.skeleton.bones) {
					let node: THREE.Object3D | null = bone;
					while (node && node !== instance.root && !set.has(node)) {
						set.add(node);
						node = node.parent;
					}
				}
			}
			for (const node of visible) excluded.delete(node);
		}
		const nodeToPath = new Map<THREE.Object3D, string>();
		for (const path of instance.bonePaths) {
			const node = instance.boneMap[path];
			if (!node || excluded.has(node) || !node.visible) continue;
			let ancestor = node.parent;
			while (ancestor && ancestor !== instance.root && !excluded.has(ancestor)) ancestor = ancestor.parent;
			if (ancestor && excluded.has(ancestor)) continue;
			nodeToPath.set(node, path);
			this.jointNodes.push({ path, node });
		}

		for (const { path, node } of this.jointNodes) {
			let parent = node.parent;
			while (parent && !nodeToPath.has(parent)) {
				parent = parent.parent;
			}
			if (parent) {
				this.edges.push({
					parentNode: parent,
					childNode: node,
					parentPath: nodeToPath.get(parent)!,
					childPath: path,
				});
			}
		}

		const edgeCount = this.edges.length;
		this.lines.geometry.dispose();
		this.jointDots.geometry.dispose();
		this.lines.geometry = new THREE.BufferGeometry();
		this.jointDots.geometry = new THREE.BufferGeometry();
		const lineGeo = this.lines.geometry;
		lineGeo.setAttribute(
			"position",
			new THREE.BufferAttribute(new Float32Array(edgeCount * 6), 3),
		);
		lineGeo.setAttribute(
			"color",
			new THREE.BufferAttribute(new Float32Array(edgeCount * 6), 3),
		);

		const dotsGeo = this.jointDots.geometry;
		dotsGeo.setAttribute(
			"position",
			new THREE.BufferAttribute(new Float32Array(this.jointNodes.length * 3), 3),
		);
	}

	/**
	 * Updates world-space bone edge lines and selected joint marker for the given
	 * chibi instance.
	 */
	update(instance: ParsedChibiInstance | null, selectedBonePath: string | null): void {
		if (!instance) {
			this.lines.visible = false;
			this.jointDots.visible = false;
			this.selectedDot.visible = false;
			return;
		}

		if (this.boundInstance !== instance ||
			instance.skinnedMeshes.some((mesh, i) => mesh.visible !== this.meshVisibility[i])) {
			this.rebuildForInstance(instance);
		}

		this.lines.visible = true;
		this.jointDots.visible = true;

		const posAttr = this.lines.geometry.getAttribute("position") as THREE.BufferAttribute;
		const colAttr = this.lines.geometry.getAttribute("color") as THREE.BufferAttribute;

		for (let i = 0; i < this.edges.length; i++) {
			const edge = this.edges[i];
			const isSelected =
				selectedBonePath !== null &&
				(edge.childPath === selectedBonePath || edge.parentPath === selectedBonePath);
			const col = isSelected ? SELECTED_GOLD : DEFAULT_CYAN;

			this.tmpPos.setFromMatrixPosition(edge.parentNode.matrixWorld);
			posAttr.setXYZ(i * 2, this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);
			colAttr.setXYZ(i * 2, col.r, col.g, col.b);

			this.tmpPos.setFromMatrixPosition(edge.childNode.matrixWorld);
			posAttr.setXYZ(i * 2 + 1, this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);
			colAttr.setXYZ(i * 2 + 1, col.r, col.g, col.b);
		}
		posAttr.needsUpdate = true;
		colAttr.needsUpdate = true;

		const dotPosAttr = this.jointDots.geometry.getAttribute("position") as THREE.BufferAttribute;
		for (let i = 0; i < this.jointNodes.length; i++) {
			this.tmpPos.setFromMatrixPosition(this.jointNodes[i].node.matrixWorld);
			dotPosAttr.setXYZ(i, this.tmpPos.x, this.tmpPos.y, this.tmpPos.z);
		}
		dotPosAttr.needsUpdate = true;

		const selectedNode = selectedBonePath ? instance.boneMap[selectedBonePath] : null;
		if (selectedNode && this.jointNodes.some(({ node }) => node === selectedNode)) {
			this.selectedDot.visible = true;
			this.selectedDot.position.setFromMatrixPosition(selectedNode.matrixWorld);
		} else {
			this.selectedDot.visible = false;
		}
	}

	/**
	 * Picks the nearest bone joint in screen space (NDC `[-1, 1]`) when clicking
	 * while the skeleton overlay is visible.
	 */
	pickBone(
		ndcX: number,
		ndcY: number,
		camera: THREE.Camera,
		instance: ParsedChibiInstance,
		maxNdcRadius = 0.06,
	): string | null {
		let bestPath: string | null = null;
		let bestScore = maxNdcRadius;
		let bestDepth = Infinity;

		if (this.boundInstance !== instance) this.rebuildForInstance(instance);
		for (const { path, node } of this.jointNodes) {
			this.tmpPos.setFromMatrixPosition(node.matrixWorld);
			this.tmpNdc.copy(this.tmpPos).project(camera);

			// Ignore points outside clip depth
			if (this.tmpNdc.z < -1 || this.tmpNdc.z > 1) continue;

			const dist = Math.hypot(this.tmpNdc.x - ndcX, this.tmpNdc.y - ndcY);
			if (dist <= maxNdcRadius) {
				// Prefer closer screen distance; break tight ties by front-most depth
				if (dist < bestScore - 0.008 || (Math.abs(dist - bestScore) <= 0.008 && this.tmpNdc.z < bestDepth)) {
					bestScore = dist;
					bestDepth = this.tmpNdc.z;
					bestPath = path;
				}
			}
		}

		return bestPath;
	}

	dispose(): void {
		this.group.removeFromParent();
		this.lines.geometry.dispose();
		this.lines.material.dispose();
		this.jointDots.geometry.dispose();
		this.jointDots.material.dispose();
		this.selectedDot.geometry.dispose();
		this.selectedDot.material.dispose();
		this.edges.length = 0;
		this.jointNodes.length = 0;
		this.boundInstance = null;
	}
}
