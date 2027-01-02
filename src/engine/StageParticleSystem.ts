// Unity particle emitters carried by stage GLBs in `node.extras.stageParticles`.
//
// Every particle is a closed-form function of (emitter seed, slot, generation, absolute time), so
// pausing, scrubbing backwards and frame-by-frame export always give the same picture. Nothing is
// integrated from frame to frame; the only state kept is a cache of birth values.
import * as THREE from "three";

export type ParticleRange = number | { min: number; max: number };
type Triple = [number, number, number];
type Rgba = [number, number, number, number];
export interface ParticleColorStop {
	t: number;
	r: number;
	g: number;
	b: number;
	a: number;
}
export interface ParticleCurveStop {
	t: number;
	v: number;
}
export interface ParticleVectorRange {
	min: Triple;
	max: Triple;
	space?: "local" | "world";
}
export type ParticleRenderMode =
	| "billboard"
	| "stretchedBillboard"
	| "horizontalBillboard"
	| "verticalBillboard"
	| "mesh";

/**
 * One emitter, in glTF space (right-handed, metres, seconds, radians unless noted). Particle
 * colours are sRGB as in Unity; `tint` is linear like every glTF factor.
 */
export interface StageParticleSpec {
	name?: string;
	seed?: number;
	duration?: number;
	looping?: boolean;
	/** Looping emitters only: start as if one full cycle had already played. */
	prewarm?: boolean;
	startDelay?: number;
	simulationSpeed?: number;
	maxParticles?: number;
	/** Informational: world-space particles follow the emitter's current transform too. */
	simulationSpace?: "local" | "world";
	/** Which scale reaches the particles, as in Unity. Defaults to the whole hierarchy. */
	scalingMode?: "hierarchy" | "local" | "shape";
	startLifetime?: ParticleRange;
	startSpeed?: ParticleRange;
	startSize?: ParticleRange;
	/** Height, when it differs from the width. */
	startSizeY?: ParticleRange;
	startRotation?: ParticleRange;
	startColor?: {
		min?: Rgba;
		max?: Rgba;
		gradient?: ParticleColorStop[];
		/** Read the gradient at a random place, or by when in the cycle the particle was born. */
		mode?: "random" | "duration";
	};
	gravityModifier?: ParticleRange;
	emission?: {
		rateOverTime?: number;
		/** `cycles` 0 repeats until the emitter's duration ends. */
		bursts?: { time: number; count: ParticleRange; cycles?: number; interval?: number }[];
	};
	shape?: {
		type: "sphere" | "hemisphere" | "cone" | "box" | "circle" | "edge";
		radius?: number;
		/** 0 emits from the surface only, 1 from the whole volume. */
		radiusThickness?: number;
		/** Degrees. */
		angle?: number;
		/** Degrees. */
		arc?: number;
		/** Cones only: emit from inside the cone up to this height instead of from its base. */
		length?: number;
		scale?: Triple;
		position?: Triple;
		/** Quaternion, xyzw. */
		rotation?: Rgba;
		randomDirection?: number;
		alignToDirection?: boolean;
	} | null;
	velocityOverLifetime?: ParticleVectorRange;
	forceOverLifetime?: ParticleVectorRange;
	noise?: { strength: number | Triple; frequency?: number; scrollSpeed?: number; damping?: boolean };
	colorOverLifetime?: ParticleColorStop[];
	sizeOverLifetime?: ParticleCurveStop[];
	sizeOverLifetimeY?: ParticleCurveStop[];
	/** Radians per second. */
	rotationOverLifetime?: ParticleRange;
	textureSheet?: {
		tilesX: number;
		tilesY: number;
		cycles?: number;
		animationType?: "wholeSheet" | "singleRow";
		rowIndex?: number;
		randomRow?: boolean;
		/** Fractions of the animation, 0..1. */
		startFrame?: ParticleRange;
		/** Playhead over lifetime; defaults to a straight run through every frame. */
		frameOverTime?: ParticleCurveStop[];
		/** A fixed playhead picked per particle, instead of `frameOverTime`. */
		frameRange?: ParticleRange;
		/** Frames per second, instead of playing over the lifetime. */
		fps?: number;
	};
	renderMode?: ParticleRenderMode;
	lengthScale?: number;
	velocityScale?: number;
	blendMode?: "alpha" | "additive";
	tint?: Rgba;
	/** glTF `textures[]` index. Without one, particles are soft round dots. */
	textureIndex?: number;
}

export interface TextureSource {
	getDependency: (type: string, index: number) => Promise<unknown>;
}

const MAX_PARTICLES = 4096;
const GRAVITY = 9.81;
const TAU = Math.PI * 2;
const DEG2RAD = Math.PI / 180;
const NEVER = 1e12;

// ─── Spec reading ────────────────────────────────────────────────────────────

const num = (v: unknown, fallback: number): number =>
	typeof v === "number" && Number.isFinite(v) ? v : fallback;

interface Range {
	min: number;
	max: number;
}

function range(v: ParticleRange | undefined, fallback: number): Range {
	if (typeof v === "number") return { min: num(v, fallback), max: num(v, fallback) };
	const max = num(v?.max, num(v?.min, fallback));
	return { min: num(v?.min, max), max };
}

const pick = (r: Range, random: number): number => r.min + (r.max - r.min) * random;

/** Piecewise-linear curve over 0..1, flattened to [t, ...values] per stop. */
interface Curve {
	data: Float32Array;
	stride: number;
}

function curve(rows: number[][] | undefined): Curve | null {
	if (!rows?.length) return null;
	const sorted = [...rows].sort((a, b) => a[0] - b[0]);
	return { data: Float32Array.from(sorted.flat()), stride: sorted[0].length };
}

const scalarCurve = (stops?: ParticleCurveStop[]) =>
	curve(stops?.map((s) => [num(s.t, 0), num(s.v, 1)]));
const colorCurve = (stops?: ParticleColorStop[]) =>
	curve(stops?.map((s) => [num(s.t, 0), num(s.r, 1), num(s.g, 1), num(s.b, 1), num(s.a, 1)]));

/** Value of channel `c` of a curve at `t`. */
function sample({ data, stride }: Curve, t: number, c = 0): number {
	let o = 0;
	while (o < data.length && data[o] <= t) o += stride;
	if (o === 0) return data[1 + c];
	if (o >= data.length) return data[o - stride + 1 + c];
	const from = data[o - stride + 1 + c];
	const span = data[o] - data[o - stride];
	return from + ((data[o + 1 + c] - from) * (t - data[o - stride])) / span;
}

const toLinear = (c: number): number =>
	c < 0.04045 ? c * 0.0773993808 : Math.pow(c * 0.9478672986 + 0.0521327014, 2.4);

/** Uniform 0..1 from integers alone. */
function random(seed: number, slot: number, generation: number, channel: number): number {
	let h =
		seed ^
		Math.imul(slot + 1, 0x9e3779b1) ^
		Math.imul(generation + 1, 0x85ebca6b) ^
		Math.imul(channel + 1, 0xc2b2ae35);
	h = Math.imul(h ^ (h >>> 16), 0x21f0aaad);
	h = Math.imul(h ^ (h >>> 15), 0x735a2d97);
	return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

// One channel per random draw, so no two properties of a particle are correlated.
const R_LIFE = 0;
const R_SPEED = 1;
const R_SIZE = 2;
const R_ROTATION = 3;
const R_SPIN = 4;
const R_COLOR = 5;
const R_GRAVITY = 6;
const R_START_FRAME = 7;
const R_FRAME = 8;
const R_ROW = 9;
const R_COUNT = 10;
const R_SHAPE = 11; // 3
const R_SCATTER = 14; // 3
const R_VELOCITY = 17; // 3
const R_FORCE = 20; // 3

// ─── Emission schedule ───────────────────────────────────────────────────────

/**
 * A place for one particle at a time, reborn at `first + k * period`. Like a full Unity emitter,
 * a capped one refills a slot as soon as its particle has died.
 */
interface Slot {
	first: number;
	period: number;
	/** No births at or after this time. */
	until: number;
	life: number;
}

function buildSlots(spec: StageParticleSpec, seed: number): Slot[] {
	const cap = Math.max(1, Math.min(MAX_PARTICLES, Math.floor(num(spec.maxParticles, 512))));
	const duration = Math.max(0.01, num(spec.duration, 5));
	const looping = spec.looping ?? true;
	const lifetime = range(spec.startLifetime, 5);
	const maxLife = Math.max(0.001, lifetime.min, lifetime.max);
	const slots: Slot[] = [];

	const rate = Math.max(0, num(spec.emission?.rateOverTime, 0));
	if (rate > 0) {
		const count = Math.min(cap, Math.max(1, Math.ceil(rate * maxLife - 1e-6)));
		const until = looping ? Infinity : duration;
		for (let i = 0; i < count && i / rate < until; i++) {
			slots.push({ first: i / rate, period: count / rate, until, life: 0 });
		}
	}

	(spec.emission?.bursts ?? []).forEach((burst, b) => {
		const time = Math.max(0, num(burst.time, 0));
		const interval = Math.max(0.01, num(burst.interval, 0.01));
		const cycles = num(burst.cycles, 1) || Infinity;
		const size = range(burst.count, 1);
		if (!(Math.max(size.min, size.max) >= 0.5)) return;
		// Particles can outlive a cycle, so each of the overlapping cycles needs its own slots.
		const lanes = looping ? Math.max(1, Math.ceil(maxLife / duration - 1e-6)) : 1;
		const end = slots.length + cap;
		for (let lane = 0; lane < lanes && slots.length < end; lane++) {
			for (let c = 0; c < cycles && slots.length < end; c++) {
				const at = time + c * interval;
				if (at >= duration) break;
				const count = Math.round(pick(size, random(seed, lane, c, R_COUNT + 100 * (b + 1))));
				for (let j = 0; j < count && slots.length < end; j++) {
					slots.push({
						first: lane * duration + at,
						period: looping ? lanes * duration : NEVER,
						until: Infinity,
						life: 0,
					});
				}
			}
		}
	});

	// Over the cap, whoever would have been born first gets the slot.
	slots.sort((a, b) => a.first - b.first);
	slots.length = Math.min(slots.length, cap);
	slots.forEach((slot, i) => {
		slot.life = Math.max(0.001, pick(lifetime, random(seed, i, 0, R_LIFE)));
		slot.period = Math.max(slot.period, slot.life);
	});
	return slots;
}

// ─── Shaders ─────────────────────────────────────────────────────────────────

const VERTEX = /* glsl */ `
attribute vec4 iPosRot; // world position, clockwise angle
attribute vec4 iSizeTile; // width, height, flipbook column and row
attribute vec3 iVelocity;
attribute vec4 iColor;
uniform vec2 tiles;
uniform vec2 stretch; // length scale, velocity scale
uniform vec3 stageX;
uniform vec3 stageZ;
varying vec2 vUv;
varying vec2 vCorner;
varying vec4 vTint;
#include <common>
#include <fog_pars_vertex>

void main() {
	vCorner = position.xy;
	vTint = iColor;
	vUv = (iSizeTile.zw + vec2(position.x + 0.5, 0.5 - position.y)) / tiles;
	float c = cos(iPosRot.w);
	float s = sin(iPosRot.w);
	vec2 corner = mat2(c, -s, s, c) * (position.xy * iSizeTile.xy);
#if defined(STRETCHED)
	vec4 mvPosition = viewMatrix * vec4(iPosRot.xyz, 1.0);
	vec3 v = mat3(viewMatrix) * iVelocity;
	float speed = length(v);
	vec3 along = speed > 1e-5 ? v / speed : vec3(0.0, 1.0, 0.0);
	vec3 side = cross(along, isOrthographic ? vec3(0.0, 0.0, -1.0) : normalize(mvPosition.xyz));
	float facing = length(side);
	side = facing > 1e-4 ? side / facing : vec3(1.0, 0.0, 0.0);
	float len = iSizeTile.y * stretch.x + speed * stretch.y;
	mvPosition.xyz += along * position.x * len + side * position.y * iSizeTile.x;
#elif defined(HORIZONTAL)
	// Unity's floor quad seen from above, mirrored in X like the rest of the stage.
	vec4 mvPosition = viewMatrix * vec4(iPosRot.xyz - stageX * corner.x + stageZ * corner.y, 1.0);
#elif defined(VERTICAL)
	vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]) + vec3(1e-6, 0.0, 0.0));
	vec4 mvPosition = viewMatrix * vec4(iPosRot.xyz + right * corner.x + vec3(0.0, corner.y, 0.0), 1.0);
#else
	vec4 mvPosition = viewMatrix * vec4(iPosRot.xyz, 1.0);
	mvPosition.xy += corner;
#endif
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}
`;

const FRAGMENT = /* glsl */ `
uniform vec4 tint;
#ifdef HAS_MAP
uniform sampler2D map;
#endif
varying vec2 vUv;
varying vec2 vCorner;
varying vec4 vTint;
#include <common>
#include <fog_pars_fragment>

void main() {
	gl_FragColor = vTint * tint;
#ifdef HAS_MAP
	gl_FragColor *= texture2D(map, vUv);
#else
	float glow = max(0.0, 1.0 - 2.0 * length(vCorner));
	gl_FragColor.a *= glow * glow;
#endif
	gl_FragColor.a = min(gl_FragColor.a, 1.0);
	if (gl_FragColor.a < 0.002) discard;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
#if defined(ADDITIVE) && defined(USE_FOG)
	// Fog swallows light; mixing in its colour would add fog on top of fog.
	#ifdef FOG_EXP2
		gl_FragColor.a *= exp(-fogDensity * fogDensity * vFogDepth * vFogDepth);
	#else
		gl_FragColor.a *= 1.0 - smoothstep(fogNear, fogFar, vFogDepth);
	#endif
#else
	#include <fog_fragment>
#endif
}
`;

const MODE_DEFINES: Partial<Record<ParticleRenderMode, string>> = {
	stretchedBillboard: "STRETCHED",
	horizontalBillboard: "HORIZONTAL",
	verticalBillboard: "VERTICAL",
};

const QUAD = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);

// ─── Emitter ─────────────────────────────────────────────────────────────────

// Layout of one particle's birth values. They depend only on its slot and generation.
const B_POS = 0;
const B_VEL = 3; // emitter space
const B_ACC = 6; // emitter space
const B_STAGE_VEL = 9;
const B_STAGE_ACC = 12;
const B_SIZE = 15; // width, height
const B_ROT = 17; // angle, spin
const B_COLOR = 19; // sRGB
const B_FRAME = 23; // start, fixed playhead
const B_ROW = 25;
const B_NOISE = 26; // sin and cos of the phase on x, y, z
const BIRTH_STRIDE = 32;

const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _shapeBasis = new Float64Array(9);
const _moveBasis = new Float64Array(9);

const columnLength = (e: ArrayLike<number>, c: number): number =>
	Math.hypot(e[c * 4], e[c * 4 + 1], e[c * 4 + 2]);

/** Component `row` of a column-major 3x3 (or the 3x3 part of a 4x4) times (x, y, z). */
const mul = (m: ArrayLike<number>, stride: number, row: number, x: number, y: number, z: number): number =>
	m[row] * x + m[stride + row] * y + m[2 * stride + row] * z;

class StageParticleEmitter {
	readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;

	private readonly seed: number;
	private readonly slots: Slot[];
	private readonly births: Float32Array;
	private readonly generations: Int32Array;

	private readonly posRot: THREE.InstancedBufferAttribute;
	private readonly sizeTile: THREE.InstancedBufferAttribute;
	private readonly velocity: THREE.InstancedBufferAttribute;
	private readonly color: THREE.InstancedBufferAttribute;

	private readonly duration: number;
	private readonly timeScale: number;
	private readonly timeShift: number;
	private readonly speed: Range;
	private readonly gravity: Range;
	private readonly size: Range;
	private readonly sizeY: Range | null;
	private readonly rotation: Range;
	private readonly spin: Range;
	private readonly startGradient: Curve | null;
	private readonly colorCurve: Curve | null;
	private readonly sizeCurve: Curve | null;
	private readonly sizeCurveY: Curve | null;
	private readonly frameCurve: Curve | null;
	private readonly noiseAmp: Triple | null;
	private readonly noiseFreq: number;
	private readonly noiseOmega: number;

	constructor(
		readonly node: THREE.Object3D,
		readonly spec: StageParticleSpec,
		index: number,
		map: THREE.Texture | null,
	) {
		this.seed = (num(spec.seed, 0) ^ Math.imul(index + 1, 0x6c8e9cf5)) | 0;
		this.slots = buildSlots(spec, this.seed);
		const capacity = this.slots.length;
		this.births = new Float32Array(capacity * BIRTH_STRIDE);
		this.generations = new Int32Array(capacity).fill(-1);

		this.duration = Math.max(0.01, num(spec.duration, 5));
		this.timeScale = Math.max(0, num(spec.simulationSpeed, 1));
		const prewarmed = spec.prewarm && (spec.looping ?? true);
		this.timeShift = prewarmed ? this.duration : -Math.max(0, num(spec.startDelay, 0));
		this.speed = range(spec.startSpeed, 0);
		this.gravity = range(spec.gravityModifier, 0);
		this.size = range(spec.startSize, 1);
		this.sizeY = spec.startSizeY === undefined ? null : range(spec.startSizeY, 1);
		this.rotation = range(spec.startRotation, 0);
		this.spin = range(spec.rotationOverLifetime, 0);
		this.startGradient = colorCurve(spec.startColor?.gradient);
		this.colorCurve = colorCurve(spec.colorOverLifetime);
		this.sizeCurve = scalarCurve(spec.sizeOverLifetime);
		this.sizeCurveY = scalarCurve(spec.sizeOverLifetimeY) ?? this.sizeCurve;
		this.frameCurve = scalarCurve(spec.textureSheet?.frameOverTime);

		const strength = spec.noise?.strength ?? 0;
		const amp = (Array.isArray(strength) ? strength : [strength, strength, strength]).map((v) => num(v, 0));
		const fastest = Math.max(...amp.map(Math.abs));
		this.noiseFreq = Math.max(0, num(spec.noise?.frequency, 0.5));
		// Half of a sum of two waves. Damping keeps fine noise from throwing particles further.
		const gain = 0.5 / (spec.noise?.damping ? Math.max(1, this.noiseFreq) : 1);
		this.noiseAmp = fastest > 0 ? (amp.map((v) => v * gain) as Triple) : null;
		// A particle crossing the field sees it change faster the quicker it flies.
		const flight = Math.max(Math.abs(this.speed.min + this.speed.max) / 2, fastest);
		const scroll = Math.abs(num(spec.noise?.scrollSpeed, 0));
		this.noiseOmega = Math.max(0.25, TAU * (0.5 * this.noiseFreq * flight + scroll));

		const geometry = new THREE.InstancedBufferGeometry();
		geometry.setAttribute("position", new THREE.BufferAttribute(QUAD, 3));
		geometry.setIndex([0, 1, 2, 0, 2, 3]);
		const attribute = (name: string, itemSize: number) => {
			const attr = new THREE.InstancedBufferAttribute(new Float32Array(capacity * itemSize), itemSize);
			attr.setUsage(THREE.DynamicDrawUsage);
			geometry.setAttribute(name, attr);
			return attr;
		};
		this.posRot = attribute("iPosRot", 4);
		this.sizeTile = attribute("iSizeTile", 4);
		this.velocity = attribute("iVelocity", 3);
		this.color = attribute("iColor", 4);
		geometry.instanceCount = 0;
		geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1);

		const additive = spec.blendMode === "additive";
		const mode = MODE_DEFINES[spec.renderMode ?? "billboard"];
		const sheet = spec.textureSheet;
		const material = new THREE.ShaderMaterial({
			name: "StageParticles",
			vertexShader: VERTEX,
			fragmentShader: FRAGMENT,
			defines: {
				...(mode && { [mode]: "" }),
				...(additive && { ADDITIVE: "" }),
				...(map && { HAS_MAP: "" }),
			},
			uniforms: {
				...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
				map: { value: map },
				tint: { value: new THREE.Vector4().fromArray(spec.tint ?? [1, 1, 1, 1]) },
				tiles: { value: new THREE.Vector2(tileCount(sheet?.tilesX), tileCount(sheet?.tilesY)) },
				stretch: {
					value: new THREE.Vector2(Math.abs(num(spec.lengthScale, 1)), Math.abs(num(spec.velocityScale, 0))),
				},
				stageX: { value: new THREE.Vector3(1, 0, 0) },
				stageZ: { value: new THREE.Vector3(0, 0, 1) },
			},
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
			fog: true,
		});

		this.mesh = new THREE.Mesh(geometry, material);
		this.mesh.name = `${spec.name || node.name || "Emitter"} particles`;
		this.mesh.userData.ignoreGround = true;
		this.mesh.raycast = () => {};
		// Instances are in world space. The matrix only tells the renderer how far away they are.
		this.mesh.matrixAutoUpdate = false;
		this.mesh.matrixWorldAutoUpdate = false;
		this.mesh.frustumCulled = false;
		this.mesh.visible = false;
	}

	update(timeSec: number, root: THREE.Object3D): void {
		const { node, mesh, spec } = this;
		mesh.visible = false;
		mesh.geometry.instanceCount = 0;
		for (let n: THREE.Object3D | null = node; n; n = n.parent) if (!n.visible) return;

		node.updateWorldMatrix(true, false);
		const e = node.matrixWorld.elements;
		const stage = root.matrixWorld.elements;
		const lengths = [columnLength(e, 0), columnLength(e, 1), columnLength(e, 2)];
		// Animated stages hide things by scaling them to nothing.
		if (!(Math.max(...lengths) > 1e-6)) return;

		const stageScale = columnLength(stage, 0);
		const mode = spec.scalingMode ?? "hierarchy";
		let sizeScale = 0;
		for (let c = 0; c < 3; c++) {
			const own = Math.abs(node.scale.getComponent(c)) * stageScale;
			const shapeScale = mode === "local" ? own : lengths[c];
			const moveScale = mode === "local" ? own : mode === "shape" ? stageScale : lengths[c];
			sizeScale += moveScale / 3;
			for (let r = 0; r < 3; r++) {
				const axis = lengths[c] > 0 ? e[c * 4 + r] / lengths[c] : 0;
				_shapeBasis[c * 3 + r] = axis * shapeScale;
				_moveBasis[c * 3 + r] = axis * moveScale;
			}
		}
		const uniforms = mesh.material.uniforms;
		uniforms.stageX.value.setFromMatrixColumn(root.matrixWorld, 0).normalize();
		uniforms.stageZ.value.setFromMatrixColumn(root.matrixWorld, 2).normalize();
		mesh.matrixWorld.makeTranslation(e[12], e[13], e[14]);

		const time = timeSec * this.timeScale + this.timeShift;
		let alive = 0;
		for (let i = 0; i < this.slots.length; i++) {
			const { first, period, until, life } = this.slots[i];
			const since = time - first;
			if (!(since >= 0)) continue;
			let generation = Math.floor(since / period);
			if (until < Infinity) {
				generation = Math.min(generation, Math.max(0, Math.ceil((until - first) / period - 1e-9) - 1));
			}
			const age = since - generation * period;
			if (age >= life) continue;
			if (this.generations[i] !== generation) this.bear(i, generation, first + generation * period);
			this.write(alive++, i * BIRTH_STRIDE, age, age / life, sizeScale, e, stage);
		}
		if (alive === 0) return;

		mesh.visible = true;
		mesh.geometry.instanceCount = alive;
		for (const attr of [this.posRot, this.sizeTile, this.velocity, this.color]) {
			attr.clearUpdateRanges();
			attr.addUpdateRange(0, alive * attr.itemSize);
			attr.needsUpdate = true;
		}
	}

	dispose(): void {
		this.mesh.removeFromParent();
		this.mesh.geometry.dispose();
		this.mesh.material.dispose();
	}

	/** Write one living particle to instance `at`. */
	private write(
		at: number,
		o: number,
		age: number,
		t: number,
		sizeScale: number,
		e: ArrayLike<number>,
		stage: ArrayLike<number>,
	): void {
		const b = this.births;
		const half = 0.5 * age * age;
		// Emitter-space displacement and velocity
		let dx = b[o + B_VEL] * age + b[o + B_ACC] * half;
		let dy = b[o + B_VEL + 1] * age + b[o + B_ACC + 1] * half;
		let dz = b[o + B_VEL + 2] * age + b[o + B_ACC + 2] * half;
		let vx = b[o + B_VEL] + b[o + B_ACC] * age;
		let vy = b[o + B_VEL + 1] + b[o + B_ACC + 1] * age;
		let vz = b[o + B_VEL + 2] + b[o + B_ACC + 2] * age;
		if (this.noiseAmp) {
			// Each axis is pushed by waves running along the other two, so the flow swirls without
			// bunching particles up. The waves have an exact integral, so no stepping is needed.
			const [ax, ay, az] = this.noiseAmp;
			const w = this.noiseOmega;
			const s = Math.sin(w * age);
			const c = Math.cos(w * age);
			const n = o + B_NOISE;
			const sx = b[n] * c + b[n + 1] * s;
			const cx = b[n + 1] * c - b[n] * s;
			const sy = b[n + 2] * c + b[n + 3] * s;
			const cy = b[n + 3] * c - b[n + 2] * s;
			const sz = b[n + 4] * c + b[n + 5] * s;
			const cz = b[n + 5] * c - b[n + 4] * s;
			dx += (ax * (b[n + 5] - cz + sy - b[n + 2])) / w;
			dy += (ay * (b[n + 1] - cx + sz - b[n + 4])) / w;
			dz += (az * (b[n + 3] - cy + sx - b[n])) / w;
			vx += ax * (sz + cy);
			vy += ay * (sx + cz);
			vz += az * (sy + cx);
		}
		const gx = b[o + B_STAGE_VEL] * age + b[o + B_STAGE_ACC] * half;
		const gy = b[o + B_STAGE_VEL + 1] * age + b[o + B_STAGE_ACC + 1] * half;
		const gz = b[o + B_STAGE_VEL + 2] * age + b[o + B_STAGE_ACC + 2] * half;
		const wx = b[o + B_STAGE_VEL] + b[o + B_STAGE_ACC] * age;
		const wy = b[o + B_STAGE_VEL + 1] + b[o + B_STAGE_ACC + 1] * age;
		const wz = b[o + B_STAGE_VEL + 2] + b[o + B_STAGE_ACC + 2] * age;

		const posRot = this.posRot.array;
		const velocity = this.velocity.array;
		for (let r = 0; r < 3; r++) {
			posRot[at * 4 + r] =
				e[12 + r] +
				mul(_shapeBasis, 3, r, b[o], b[o + 1], b[o + 2]) +
				mul(_moveBasis, 3, r, dx, dy, dz) +
				mul(stage, 4, r, gx, gy, gz);
			velocity[at * 3 + r] = mul(_moveBasis, 3, r, vx, vy, vz) + mul(stage, 4, r, wx, wy, wz);
		}
		posRot[at * 4 + 3] = b[o + B_ROT] + b[o + B_ROT + 1] * age;

		const sizeTile = this.sizeTile.array;
		sizeTile[at * 4] = b[o + B_SIZE] * sizeScale * (this.sizeCurve ? sample(this.sizeCurve, t) : 1);
		sizeTile[at * 4 + 1] = b[o + B_SIZE + 1] * sizeScale * (this.sizeCurveY ? sample(this.sizeCurveY, t) : 1);
		this.writeTile(at, o, age, t);

		const color = this.color.array;
		for (let c = 0; c < 4; c++) {
			const v = b[o + B_COLOR + c] * (this.colorCurve ? sample(this.colorCurve, t, c) : 1);
			color[at * 4 + c] = c < 3 ? toLinear(v) : v;
		}
	}

	private writeTile(at: number, o: number, age: number, t: number): void {
		const sheet = this.spec.textureSheet;
		if (!sheet) return;
		const b = this.births;
		const columns = tileCount(sheet.tilesX);
		const rows = tileCount(sheet.tilesY);
		const oneRow = sheet.animationType === "singleRow";
		const frames = oneRow ? columns : columns * rows;
		let played: number;
		if (sheet.fps) {
			played = age * sheet.fps;
		} else {
			const head =
				sheet.frameRange !== undefined
					? b[o + B_FRAME + 1]
					: this.frameCurve
						? sample(this.frameCurve, t)
						: t;
			played = Math.min(head, 0.9999) * num(sheet.cycles, 1) * frames;
		}
		// The epsilon keeps a playhead meant to sit on a frame boundary from rounding below it.
		const frame = THREE.MathUtils.euclideanModulo(
			Math.floor(b[o + B_FRAME] * frames + played + 1e-4),
			frames,
		);
		const row = oneRow
			? sheet.randomRow
				? b[o + B_ROW]
				: Math.min(rows - 1, Math.max(0, Math.floor(num(sheet.rowIndex, 0))))
			: Math.floor(frame / columns);
		this.sizeTile.array[at * 4 + 2] = frame % columns;
		this.sizeTile.array[at * 4 + 3] = row;
	}

	/** Roll the values a particle is born with. */
	private bear(slot: number, generation: number, birthTime: number): void {
		const { spec, births: b } = this;
		const o = slot * BIRTH_STRIDE;
		const roll = (channel: number) => random(this.seed, slot, generation, channel);
		this.generations[slot] = generation;

		this.sampleShape(roll);
		_p.toArray(b, o + B_POS);
		_d.multiplyScalar(pick(this.speed, roll(R_SPEED))).toArray(b, o + B_VEL);
		b.fill(0, o + B_ACC, o + B_SIZE);
		const add = (v: ParticleVectorRange | undefined, channel: number, local: number, stage: number) => {
			if (!v) return;
			const to = o + (v.space === "world" ? stage : local);
			for (let c = 0; c < 3; c++) {
				b[to + c] += pick(range({ min: v.min?.[c], max: v.max?.[c] }, 0), roll(channel + c));
			}
		};
		add(spec.velocityOverLifetime, R_VELOCITY, B_VEL, B_STAGE_VEL);
		add(spec.forceOverLifetime, R_FORCE, B_ACC, B_STAGE_ACC);
		b[o + B_STAGE_ACC + 1] -= GRAVITY * pick(this.gravity, roll(R_GRAVITY));

		const sizeRoll = roll(R_SIZE);
		b[o + B_SIZE] = pick(this.size, sizeRoll);
		b[o + B_SIZE + 1] = this.sizeY ? pick(this.sizeY, sizeRoll) : b[o + B_SIZE];
		b[o + B_ROT] = pick(this.rotation, roll(R_ROTATION));
		b[o + B_ROT + 1] = pick(this.spin, roll(R_SPIN));

		const colorRoll = roll(R_COLOR);
		const start = spec.startColor;
		const max = start?.max ?? start?.min ?? [1, 1, 1, 1];
		const min = start?.min ?? max;
		const at = start?.mode === "random" ? colorRoll : (birthTime % this.duration) / this.duration;
		for (let c = 0; c < 4; c++) {
			b[o + B_COLOR + c] = this.startGradient
				? sample(this.startGradient, at, c)
				: min[c] + (max[c] - min[c]) * colorRoll;
		}

		const sheet = spec.textureSheet;
		b[o + B_FRAME] = pick(range(sheet?.startFrame, 0), roll(R_START_FRAME));
		b[o + B_FRAME + 1] = pick(range(sheet?.frameRange, 0), roll(R_FRAME));
		b[o + B_ROW] = Math.floor(roll(R_ROW) * tileCount(sheet?.tilesY));

		if (this.noiseAmp) {
			// Neighbours share a phase and so move together; read the field mid-flight so that
			// particles leaving one point in different directions still part ways.
			const reach = this.slots[slot].life / 2;
			for (let c = 0; c < 3; c++) {
				const place = b[o + B_POS + c] + b[o + B_VEL + c] * reach;
				const phase =
					TAU * (this.noiseFreq * place + random(this.seed, c, 0, 99)) + this.noiseOmega * birthTime;
				b[o + B_NOISE + c * 2] = Math.sin(phase);
				b[o + B_NOISE + c * 2 + 1] = Math.cos(phase);
			}
		}
	}

	/** Set `_p` and `_d` to a starting point and unit direction in emitter space. */
	private sampleShape(roll: (channel: number) => number): void {
		const shape = this.spec.shape;
		const u = roll(R_SHAPE);
		const v = roll(R_SHAPE + 1);
		const w = roll(R_SHAPE + 2);
		_p.set(0, 0, 0);
		_d.set(0, 0, 1);
		if (!shape) return;

		const radius = Math.max(0, num(shape.radius, 1));
		const hollow = 1 - THREE.MathUtils.clamp(num(shape.radiusThickness, 1), 0, 1);
		const turn = u * num(shape.arc, 360) * DEG2RAD;
		const disc = Math.sqrt(hollow ** 2 + (1 - hollow ** 2) * v);
		switch (shape.type) {
			case "sphere":
			case "hemisphere": {
				onSphere(_d, u, v);
				if (shape.type === "hemisphere") _d.z = Math.abs(_d.z);
				_p.copy(_d).multiplyScalar(radius * Math.cbrt(hollow ** 3 + (1 - hollow ** 3) * w));
				break;
			}
			case "cone": {
				// Particles lean out by the full angle at the rim and fly straight at the centre
				const lean = disc * THREE.MathUtils.clamp(num(shape.angle, 25), 0, 89.9) * DEG2RAD;
				_d.set(Math.cos(turn) * Math.sin(lean), Math.sin(turn) * Math.sin(lean), Math.cos(lean));
				_p.set(Math.cos(turn) * disc * radius, Math.sin(turn) * disc * radius, 0);
				_p.addScaledVector(_d, (w * Math.max(0, num(shape.length, 0))) / Math.cos(lean));
				break;
			}
			case "box":
				_p.set(u - 0.5, v - 0.5, w - 0.5);
				break;
			case "circle":
				_d.set(Math.cos(turn), Math.sin(turn), 0);
				_p.copy(_d).multiplyScalar(radius * disc);
				break;
			case "edge":
				_d.set(0, 1, 0);
				_p.set((2 * u - 1) * radius, 0, 0);
				break;
		}
		const scatter = THREE.MathUtils.clamp(num(shape.randomDirection, 0), 0, 1);
		if (scatter > 0) {
			const [x, y, z] = _d;
			onSphere(_d, roll(R_SCATTER), roll(R_SCATTER + 1));
			_d.multiplyScalar(scatter);
			_d.x += x * (1 - scatter);
			_d.y += y * (1 - scatter);
			_d.z += z * (1 - scatter);
			_d.normalize();
		}

		// The shapes above are Unity's; only the arc's direction notices the mirrored X axis.
		_p.x = -_p.x;
		_d.x = -_d.x;
		const [sx, sy, sz] = shape.scale ?? [1, 1, 1];
		_p.set(_p.x * sx, _p.y * sy, _p.z * sz);
		if (shape.rotation) {
			_q.fromArray(shape.rotation).normalize();
			_p.applyQuaternion(_q);
			_d.applyQuaternion(_q);
		}
		const [px, py, pz] = shape.position ?? [0, 0, 0];
		_p.set(_p.x + px, _p.y + py, _p.z + pz);
	}
}

const tileCount = (v: number | undefined): number => Math.max(1, Math.floor(num(v, 1)));

function onSphere(out: THREE.Vector3, u: number, v: number): void {
	const z = 2 * v - 1;
	const r = Math.sqrt(1 - z * z);
	out.set(r * Math.cos(TAU * u), r * Math.sin(TAU * u), z);
}

// ─── System ──────────────────────────────────────────────────────────────────

export class StageParticleSystem {
	/** Holds one mesh per emitter. Add it anywhere; its own transform is not used. */
	readonly group = new THREE.Group();

	private constructor(
		private readonly root: THREE.Object3D,
		private readonly emitters: StageParticleEmitter[],
		private readonly textures: THREE.Texture[],
	) {
		this.group.name = "StageParticles";
		this.group.userData.isStageParticles = true;
		for (const { mesh } of emitters) this.group.add(mesh);
	}

	get meshes(): THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>[] {
		return this.emitters.map((emitter) => emitter.mesh);
	}

	/** Builds every emitter described under `root`, or returns null when there are none. */
	static async fromScene(
		root: THREE.Object3D,
		parser?: TextureSource | null,
	): Promise<StageParticleSystem | null> {
		const found: { node: THREE.Object3D; spec: StageParticleSpec }[] = [];
		root.traverse((node) => {
			const value = node.userData.stageParticles as unknown;
			if (!value) return;
			// Texture indices are only valid in this file. Hidden from JSON, they can't be
			// written into a GLB exported from the loaded stage.
			Object.defineProperty(node.userData, "stageParticles", { value, enumerable: false });
			for (const spec of Array.isArray(value) ? value : [value]) {
				if (spec && typeof spec === "object") found.push({ node, spec });
			}
		});
		if (!found.length) return null;

		const textures = new Map<number, THREE.Texture | null>();
		const indices = new Set(found.map(({ spec }) => spec.textureIndex));
		await Promise.all(
			Array.from(indices, async (index) => {
				if (!parser || !Number.isInteger(index)) return;
				const source = await parser.getDependency("texture", index!).catch(() => null);
				if (!(source instanceof THREE.Texture)) return;
				// The stage's materials may share the source and set it up differently.
				const texture = source.clone();
				texture.colorSpace = THREE.SRGBColorSpace;
				texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
				texture.needsUpdate = true;
				textures.set(index!, texture);
			}),
		);
		return new StageParticleSystem(
			root,
			found.map(({ node, spec }, i) =>
				new StageParticleEmitter(node, spec, i, textures.get(spec.textureIndex ?? -1) ?? null)),
			Array.from(textures.values()).filter((texture) => texture !== null),
		);
	}

	/** Pose every particle for an absolute stage time. */
	update(timeSec: number, _camera?: THREE.Camera): void {
		this.root.updateWorldMatrix(true, false);
		for (const emitter of this.emitters) emitter.update(timeSec, this.root);
	}

	/** Frees everything, including decoded images, so call it together with the stage's own. */
	dispose(): void {
		this.group.removeFromParent();
		for (const emitter of this.emitters) emitter.dispose();
		for (const texture of this.textures) {
			(texture.image as { close?: () => void } | null)?.close?.();
			texture.dispose();
		}
		this.emitters.length = 0;
		this.textures.length = 0;
	}
}
