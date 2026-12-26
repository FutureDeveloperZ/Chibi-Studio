import * as THREE from "three";
import type { Slot, Vec3, WalkPathConfig } from "../types/studio";

export interface WalkSampleResult {
	active: boolean;
	position: Vec3;
	yawRad: number;
	speed: number;
	distance: number;
	totalLength: number;
	cycleDuration: number;
	recommendedClip: "idle" | "walk" | "run";
	cadenceRate: number;
}

interface BuiltSpline {
	points: THREE.Vector3[];
	cumLen: Float32Array;
	totalLength: number;
}

const splineCache = new WeakMap<Vec3[], BuiltSpline>();

function evalCatmullRomSegment(
	p0: THREE.Vector3,
	p1: THREE.Vector3,
	p2: THREE.Vector3,
	p3: THREE.Vector3,
	t: number,
	out: THREE.Vector3,
): void {
	// Centripetal Catmull-Rom (alpha = 0.5) prevents cusps & overshoot loops on tight curves
	const d01 = Math.pow(Math.max(1e-5, p0.distanceTo(p1)), 0.5);
	const d12 = Math.pow(Math.max(1e-5, p1.distanceTo(p2)), 0.5);
	const d23 = Math.pow(Math.max(1e-5, p2.distanceTo(p3)), 0.5);

	const t0 = 0;
	const t1 = t0 + d01;
	const t2 = t1 + d12;
	const t3 = t2 + d23;
	const u = t1 + t * (t2 - t1);

	const lerpV = (a: THREE.Vector3, b: THREE.Vector3, ta: number, tb: number) => {
		const w = (u - ta) / Math.max(1e-6, tb - ta);
		return new THREE.Vector3(
			a.x + (b.x - a.x) * w,
			a.y + (b.y - a.y) * w,
			a.z + (b.z - a.z) * w,
		);
	};

	const a1 = lerpV(p0, p1, t0, t1);
	const a2 = lerpV(p1, p2, t1, t2);
	const a3 = lerpV(p2, p3, t2, t3);
	const b1 = lerpV(a1, a2, t0, t2);
	const b2 = lerpV(a2, a3, t1, t3);
	const c = lerpV(b1, b2, t1, t2);
	out.copy(c);
}

export function buildWalkSpline(waypoints: Vec3[]): BuiltSpline | null {
	if (!waypoints || waypoints.length < 2) return null;
	const cached = splineCache.get(waypoints);
	if (cached) return cached;

	const ctrl = waypoints.map((w) => new THREE.Vector3(w[0], w[1], w[2]));
	const segSamples = 14;
	const pts: THREE.Vector3[] = [];

	for (let i = 0; i < ctrl.length - 1; i++) {
		const p0 = ctrl[Math.max(0, i - 1)];
		const p1 = ctrl[i];
		const p2 = ctrl[i + 1];
		const p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
		const steps = i === ctrl.length - 2 ? segSamples : segSamples - 1;
		for (let s = 0; s <= steps; s++) {
			const t = s / segSamples;
			const v = new THREE.Vector3();
			evalCatmullRomSegment(p0, p1, p2, p3, t, v);
			pts.push(v);
		}
	}

	const cumLen = new Float32Array(pts.length);
	let total = 0;
	for (let i = 1; i < pts.length; i++) {
		total += pts[i - 1].distanceTo(pts[i]);
		cumLen[i] = total;
	}

	const built: BuiltSpline = { points: pts, cumLen, totalLength: Math.max(1e-4, total) };
	splineCache.set(waypoints, built);
	return built;
}

function sampleSplineAtDist(spline: BuiltSpline, dist: number, out: THREE.Vector3): void {
	const d = Math.max(0, Math.min(spline.totalLength, dist));
	const cum = spline.cumLen;
	let lo = 0;
	let hi = cum.length - 1;
	while (lo + 1 < hi) {
		const mid = (lo + hi) >> 1;
		if (cum[mid] <= d) lo = mid;
		else hi = mid;
	}
	const span = Math.max(1e-6, cum[hi] - cum[lo]);
	const w = (d - cum[lo]) / span;
	out.lerpVectors(spline.points[lo], spline.points[hi], w);
}

export function getWalkPathCycleDuration(walkPath: WalkPathConfig): number {
	if (!walkPath.enabled || walkPath.waypoints.length < 2) return 0;
	const spline = buildWalkSpline(walkPath.waypoints);
	if (!spline) return 0;
	const speed = Math.max(0.25, Math.min(5, walkPath.speed || 1.15));
	const oneWay = Math.max(0.4, spline.totalLength / speed);
	return walkPath.loopMode === "pingpong" ? oneWay * 2 : oneWay;
}

const _pCur = new THREE.Vector3();
const _pPrev = new THREE.Vector3();
const _pNext = new THREE.Vector3();

/**
 * Deterministically evaluates a slot's walk path at `timeSec`.
 * Returns exact world position, smooth facing yaw, ground speed, and recommended gait clip.
 */
export function sampleWalkPath(
	walkPath: WalkPathConfig,
	timeSec: number,
	fallbackOrigin: Vec3,
): WalkSampleResult {
	const spline = walkPath.enabled ? buildWalkSpline(walkPath.waypoints) : null;
	if (!spline) {
		return {
			active: false,
			position: [...fallbackOrigin],
			yawRad: 0,
			speed: 0,
			distance: 0,
			totalLength: 0,
			cycleDuration: 0,
			recommendedClip: "idle",
			cadenceRate: 1,
		};
	}

	const speed = Math.max(0.25, Math.min(5, walkPath.speed || 1.15));
	const oneWay = Math.max(0.4, spline.totalLength / speed);
	const cycleDuration = walkPath.loopMode === "pingpong" ? oneWay * 2 : oneWay;

	const distAt = (tSec: number): number => {
		if (walkPath.loopMode === "once") {
			return Math.max(0, Math.min(spline.totalLength, tSec * speed));
		}
		if (walkPath.loopMode === "pingpong") {
			const phase = ((tSec % cycleDuration) + cycleDuration) % cycleDuration;
			const frac = phase <= oneWay ? phase / oneWay : 2 - phase / oneWay;
			// Gentle ease near turnaround endpoints
			const smooth = frac < 0.06
				? (frac / 0.06) * (frac / 0.06) * 0.06
				: frac > 0.94
					? 1 - ((1 - frac) / 0.06) * ((1 - frac) / 0.06) * 0.06
					: frac;
			return smooth * spline.totalLength;
		}
		// loop
		const phase = ((tSec % oneWay) + oneWay) % oneWay;
		return (phase / oneWay) * spline.totalLength;
	};

	const dNow = distAt(timeSec);
	const dt = 0.06;
	const dPrev = distAt(Math.max(0, timeSec - dt));
	const dNext = distAt(
		walkPath.loopMode === "once" ? Math.min(oneWay, timeSec + dt) : timeSec + dt,
	);

	sampleSplineAtDist(spline, dNow, _pCur);
	sampleSplineAtDist(spline, dPrev, _pPrev);
	sampleSplineAtDist(spline, dNext, _pNext);

	const dx = _pNext.x - _pPrev.x;
	const dz = _pNext.z - _pPrev.z;
	const horizStep = Math.hypot(dx, dz);
	const instSpeed =
		walkPath.loopMode === "once" && timeSec >= oneWay - 0.02
			? 0
			: horizStep / Math.max(1e-4, dt * 2);

	let yawRad = 0;
	if (horizStep > 1e-4) {
		yawRad = Math.atan2(dx, dz);
	} else if (dNow > 1e-3) {
		sampleSplineAtDist(spline, Math.max(0, dNow - 0.1), _pPrev);
		yawRad = Math.atan2(_pCur.x - _pPrev.x, _pCur.z - _pPrev.z);
	} else {
		sampleSplineAtDist(spline, Math.min(spline.totalLength, 0.1), _pNext);
		yawRad = Math.atan2(_pNext.x - _pCur.x, _pNext.z - _pCur.z);
	}

	const recommendedClip: "idle" | "walk" | "run" =
		instSpeed < 0.08 ? "idle" : instSpeed >= 1.85 ? "run" : "walk";
	const naturalPace = recommendedClip === "run" ? 2.25 : 1.05;
	const cadenceRate = Math.max(0.45, Math.min(2.2, instSpeed / naturalPace));

	return {
		active: true,
		position: [_pCur.x, _pCur.y, _pCur.z],
		yawRad,
		speed: instSpeed,
		distance: dNow,
		totalLength: spline.totalLength,
		cycleDuration,
		recommendedClip,
		cadenceRate,
	};
}

// ── Ramer–Douglas–Peucker Stroke Simplifier ───────────────────────────────────

function simplifyStroke(points: Vec3[], tolerance = 0.12, maxPoints = 20): Vec3[] {
	if (points.length <= 2) return points;

	const perpDist = (pt: Vec3, a: Vec3, b: Vec3): number => {
		const dx = b[0] - a[0];
		const dz = b[2] - a[2];
		const lenSq = dx * dx + dz * dz;
		if (lenSq < 1e-8) return Math.hypot(pt[0] - a[0], pt[2] - a[2]);
		const t = Math.max(0, Math.min(1, ((pt[0] - a[0]) * dx + (pt[2] - a[2]) * dz) / lenSq));
		return Math.hypot(pt[0] - (a[0] + dx * t), pt[2] - (a[2] + dz * t));
	};

	const rdp = (list: Vec3[], eps: number): Vec3[] => {
		let maxD = 0;
		let idx = 0;
		const end = list.length - 1;
		for (let i = 1; i < end; i++) {
			const d = perpDist(list[i], list[0], list[end]);
			if (d > maxD) {
				maxD = d;
				idx = i;
			}
		}
		if (maxD > eps && end > 1) {
			const left = rdp(list.slice(0, idx + 1), eps);
			const right = rdp(list.slice(idx), eps);
			return [...left.slice(0, -1), ...right];
		}
		return [list[0], list[end]];
	};

	let eps = tolerance;
	let out = rdp(points, eps);
	while (out.length > maxPoints && eps < 2.0) {
		eps *= 1.35;
		out = rdp(points, eps);
	}
	return out;
}

// ── Interactive 3D Viewport Walk-Path Drawer & Handle Editor ─────────────────

export interface PathDrawControllerOptions {
	canvas: HTMLCanvasElement;
	camera: THREE.PerspectiveCamera;
	getGroundAt: (x: number, z: number, maxY?: number) => number;
	getActiveSlot: () => Slot | undefined;
	isDrawModeActive: () => boolean;
	setOrbitEnabled: (enabled: boolean) => void;
	onCommitWaypoints: (slotId: number, waypoints: Vec3[], enable?: boolean) => void;
}

export class PathDrawController {
	readonly group = new THREE.Group();

	private readonly opts: PathDrawControllerOptions;
	private readonly abort = new AbortController();
	private readonly raycaster = new THREE.Raycaster();
	private readonly floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
	private readonly ndc = new THREE.Vector2();
	private readonly hitPt = new THREE.Vector3();

	// Visual overlay elements
	private readonly curveMesh: THREE.Mesh;
	private readonly curveMat: THREE.MeshBasicMaterial;
	private readonly handleGroup = new THREE.Group();
	private readonly handleGeo = new THREE.OctahedronGeometry(0.11, 0);
	private readonly handleMatNormal = new THREE.MeshBasicMaterial({
		color: 0xefcf62,
		depthTest: false,
	});
	private readonly handleMatStart = new THREE.MeshBasicMaterial({
		color: 0x22b3fa,
		depthTest: false,
	});
	private readonly handleMatActive = new THREE.MeshBasicMaterial({
		color: 0xffffff,
		depthTest: false,
	});
	private readonly handleMeshes: THREE.Mesh[] = [];

	// Interactive stroke / drag state
	private mode: "idle" | "drawing" | "draggingHandle" = "idle";
	private activePointerId: number | null = null;
	private dragSlotId: number | null = null;
	private dragHandleIdx = -1;
	private strokePoints: Vec3[] = [];
	private lastWaypointsSig = "";

	constructor(opts: PathDrawControllerOptions) {
		this.opts = opts;
		this.group.name = "EnikkWalkPathOverlay";
		this.group.renderOrder = 50;

		this.curveMat = new THREE.MeshBasicMaterial({
			color: 0xefcf62,
			transparent: true,
			opacity: 0.9,
			depthTest: false,
		});
		this.curveMesh = new THREE.Mesh(new THREE.BufferGeometry(), this.curveMat);
		this.curveMesh.frustumCulled = false;
		this.curveMesh.renderOrder = 51;
		this.group.add(this.curveMesh);
		this.group.add(this.handleGroup);

		this.bindEvents();
	}

	private screenToFloor(clientX: number, clientY: number, refY = 0): Vec3 | null {
		const rect = this.opts.canvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return null;
		this.ndc.set(
			((clientX - rect.left) / rect.width) * 2 - 1,
			1 - ((clientY - rect.top) / rect.height) * 2,
		);
		this.raycaster.setFromCamera(this.ndc, this.opts.camera);
		this.floorPlane.constant = -refY;
		if (!this.raycaster.ray.intersectPlane(this.floorPlane, this.hitPt)) return null;
		const x = Math.max(-35, Math.min(35, this.hitPt.x));
		const z = Math.max(-35, Math.min(35, this.hitPt.z));
		const rawY = this.opts.getGroundAt(x, z, refY + 0.65);
		const y = Math.abs(rawY - refY) <= 0.75 ? rawY : refY;
		return [x, y, z];
	}

	private hitTestHandle(clientX: number, clientY: number, waypoints: Vec3[]): number {
		const rect = this.opts.canvas.getBoundingClientRect();
		if (rect.width <= 0 || rect.height <= 0) return -1;
		const proj = new THREE.Vector3();
		let bestIdx = -1;
		let bestDist = 18; // px hit radius

		for (let i = 0; i < waypoints.length; i++) {
			const w = waypoints[i];
			proj.set(w[0], w[1] + 0.12, w[2]).project(this.opts.camera);
			if (proj.z > 1) continue;
			const sx = rect.left + (proj.x * 0.5 + 0.5) * rect.width;
			const sy = rect.top + (1 - (proj.y * 0.5 + 0.5)) * rect.height;
			const d = Math.hypot(clientX - sx, clientY - sy);
			if (d < bestDist) {
				bestDist = d;
				bestIdx = i;
			}
		}
		return bestIdx;
	}

	private bindEvents(): void {
		const canvas = this.opts.canvas;
		const signal = this.abort.signal;

		canvas.addEventListener(
			"pointerdown",
			(e: PointerEvent) => {
				if (!this.opts.isDrawModeActive()) return;
				const slot = this.opts.getActiveSlot();
				if (!slot) return;

				const wps = slot.walkPath.waypoints;
				const hitIdx = this.hitTestHandle(e.clientX, e.clientY, wps);

				// Right-click waypoint handle -> delete waypoint
				if (e.button === 2 && hitIdx >= 0) {
					e.preventDefault();
					e.stopPropagation();
					const next = wps.filter((_, idx) => idx !== hitIdx);
					this.opts.onCommitWaypoints(slot.id, next, next.length >= 2);
					return;
				}

				if (e.button !== 0) return;

				// Left-drag existing waypoint handle
				if (hitIdx >= 0) {
					e.preventDefault();
					e.stopPropagation();
					this.mode = "draggingHandle";
					this.activePointerId = e.pointerId;
					this.dragSlotId = slot.id;
					this.dragHandleIdx = hitIdx;
					this.opts.setOrbitEnabled(false);
					canvas.setPointerCapture(e.pointerId);
					return;
				}

				// Left-drag on floor -> start drawing a new walk path
				const pt = this.screenToFloor(e.clientX, e.clientY, slot.position[1]);
				if (!pt) return;
				e.preventDefault();
				e.stopPropagation();
				this.mode = "drawing";
				this.activePointerId = e.pointerId;
				this.dragSlotId = slot.id;
				this.strokePoints = [pt];
				this.opts.setOrbitEnabled(false);
				canvas.setPointerCapture(e.pointerId);
				this.rebuildVisual(this.strokePoints, -1);
			},
			{ signal, capture: true },
		);

		canvas.addEventListener(
			"pointermove",
			(e: PointerEvent) => {
				if (this.mode === "idle" || e.pointerId !== this.activePointerId) return;
				const slot = this.opts.getActiveSlot();
				if (!slot || slot.id !== this.dragSlotId) return;

				if (this.mode === "draggingHandle") {
					const cur = slot.walkPath.waypoints[this.dragHandleIdx];
					const pt = this.screenToFloor(e.clientX, e.clientY, cur ? cur[1] : 0);
					if (!pt) return;
					const next = slot.walkPath.waypoints.map((w, i) =>
						i === this.dragHandleIdx ? pt : w,
					);
					this.opts.onCommitWaypoints(slot.id, next, next.length >= 2);
					this.rebuildVisual(next, this.dragHandleIdx);
					return;
				}

				if (this.mode === "drawing") {
					const last = this.strokePoints[this.strokePoints.length - 1];
					const pt = this.screenToFloor(e.clientX, e.clientY, last ? last[1] : 0);
					if (!pt) return;
					if (!last || Math.hypot(pt[0] - last[0], pt[2] - last[2]) > 0.14) {
						this.strokePoints.push(pt);
						this.rebuildVisual(this.strokePoints, -1);
					}
				}
			},
			{ signal },
		);

		const finish = (e: PointerEvent) => {
			if (this.mode === "idle" || e.pointerId !== this.activePointerId) return;
			const prevMode = this.mode;
			const slotId = this.dragSlotId;
			this.mode = "idle";
			this.activePointerId = null;
			this.dragHandleIdx = -1;
			this.opts.setOrbitEnabled(true);
			if (canvas.hasPointerCapture(e.pointerId)) {
				canvas.releasePointerCapture(e.pointerId);
			}

			if (prevMode === "drawing" && slotId !== null) {
				const slot = this.opts.getActiveSlot();
				if (!slot || slot.id !== slotId) return;
				if (this.strokePoints.length >= 2) {
					const simplified = simplifyStroke(this.strokePoints, 0.12, 18);
					this.opts.onCommitWaypoints(slot.id, simplified, true);
				} else if (this.strokePoints.length === 1) {
					// Single click appends a waypoint extending from the existing path or slot origin
					const clickPt = this.strokePoints[0];
					const base =
						slot.walkPath.waypoints.length >= 1
							? [...slot.walkPath.waypoints, clickPt]
							: [[slot.position[0], this.opts.getGroundAt(slot.position[0], slot.position[2]), slot.position[2]] as Vec3, clickPt];
					this.opts.onCommitWaypoints(slot.id, base, base.length >= 2);
				}
				this.strokePoints = [];
			}
		};

		canvas.addEventListener("pointerup", finish, { signal });
		canvas.addEventListener("pointercancel", finish, { signal });
		canvas.addEventListener(
			"contextmenu",
			(e: MouseEvent) => {
				if (!this.opts.isDrawModeActive()) return;
				const slot = this.opts.getActiveSlot();
				if (slot && this.hitTestHandle(e.clientX, e.clientY, slot.walkPath.waypoints) >= 0) {
					e.preventDefault();
				}
			},
			{ signal },
		);
	}

	private rebuildVisual(waypoints: Vec3[], activeIdx: number): void {
		if (waypoints.length === 0) {
			this.curveMesh.geometry.dispose();
			this.curveMesh.geometry = new THREE.BufferGeometry();
			this.curveMesh.visible = false;
			for (const m of this.handleMeshes) m.visible = false;
			return;
		}

		const spline = buildWalkSpline(waypoints);
		if (spline && spline.points.length >= 2) {
			const raised: THREE.Vector3[] = [];
			for (let i = 0; i < spline.points.length; i++) {
				const p = spline.points[i];
				if (
					raised.length === 0 ||
					raised[raised.length - 1].distanceToSquared(p) > 1e-4
				) {
					raised.push(new THREE.Vector3(p.x, p.y + 0.06, p.z));
				}
			}
			if (raised.length >= 2) {
				const curve = new THREE.CatmullRomCurve3(raised, false, "centripetal", 0.5);
				const tubularSegments = Math.max(16, Math.min(120, raised.length * 2));
				this.curveMesh.geometry.dispose();
				this.curveMesh.geometry = new THREE.TubeGeometry(curve, tubularSegments, 0.024, 6, false);
				this.curveMesh.visible = true;
			} else {
				this.curveMesh.visible = false;
			}
		} else {
			this.curveMesh.geometry.dispose();
			this.curveMesh.geometry = new THREE.BufferGeometry();
			this.curveMesh.visible = false;
		}

		while (this.handleMeshes.length < waypoints.length) {
			const m = new THREE.Mesh(this.handleGeo, this.handleMatNormal);
			m.renderOrder = 52;
			m.frustumCulled = false;
			this.handleGroup.add(m);
			this.handleMeshes.push(m);
		}

		for (let i = 0; i < this.handleMeshes.length; i++) {
			const m = this.handleMeshes[i];
			if (i < waypoints.length) {
				const w = waypoints[i];
				m.visible = true;
				m.position.set(w[0], w[1] + 0.12, w[2]);
				m.material =
					i === activeIdx
						? this.handleMatActive
						: i === 0
							? this.handleMatStart
							: this.handleMatNormal;
			} else {
				m.visible = false;
			}
		}
	}

	syncOverlay(slot: Slot | undefined, drawMode: boolean, capturing: boolean): void {
		if (capturing || !slot) {
			this.group.visible = false;
			return;
		}
		const show = drawMode || (slot.walkPath.enabled && slot.walkPath.waypoints.length >= 2);
		this.group.visible = show;
		if (!show || this.mode !== "idle") return;

		const sig = `${slot.id}|${drawMode ? 1 : 0}|${slot.walkPath.waypoints.map((w) => `${w[0].toFixed(2)},${w[1].toFixed(2)},${w[2].toFixed(2)}`).join(";")}`;
		if (sig !== this.lastWaypointsSig) {
			this.lastWaypointsSig = sig;
			this.rebuildVisual(slot.walkPath.waypoints, -1);
		}
	}

	dispose(): void {
		this.abort.abort();
		this.curveMesh.geometry.dispose();
		this.curveMat.dispose();
		this.handleGeo.dispose();
		this.handleMatNormal.dispose();
		this.handleMatStart.dispose();
		this.handleMatActive.dispose();
	}
}
