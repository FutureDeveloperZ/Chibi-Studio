import * as THREE from "three";
import type { StageFxSettings, StageParticleMode } from "../types/studio";

const EQ_BARS = 36;
const PARTICLE_COUNT = 150;
const DISCO_SPECKS = 64;

function makeParticleSpriteTexture(mode: StageParticleMode): THREE.CanvasTexture {
	const canvas = document.createElement("canvas");
	canvas.width = 64;
	canvas.height = 64;
	const ctx = canvas.getContext("2d");
	if (ctx) {
		ctx.clearRect(0, 0, 64, 64);
		ctx.translate(32, 32);

		if (mode === "hearts") {
			ctx.fillStyle = "#ffffff";
			ctx.beginPath();
			ctx.moveTo(0, 18);
			ctx.bezierCurveTo(-24, 2, -26, -18, -11, -18);
			ctx.bezierCurveTo(-3, -18, 0, -10, 0, -7);
			ctx.bezierCurveTo(0, -10, 3, -18, 11, -18);
			ctx.bezierCurveTo(26, -18, 24, 2, 0, 18);
			ctx.fill();
		} else if (mode === "confetti") {
			ctx.fillStyle = "#ffffff";
			ctx.fillRect(-10, -18, 20, 36);
		} else if (mode === "snow") {
			const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 26);
			g.addColorStop(0, "rgba(255,255,255,1)");
			g.addColorStop(0.55, "rgba(230,245,255,0.85)");
			g.addColorStop(1, "rgba(255,255,255,0)");
			ctx.fillStyle = g;
			ctx.beginPath();
			ctx.arc(0, 0, 26, 0, Math.PI * 2);
			ctx.fill();
		} else {
			// sparkles (4-point anime star + soft core)
			const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 28);
			g.addColorStop(0, "rgba(255,255,255,1)");
			g.addColorStop(0.35, "rgba(255,244,200,0.65)");
			g.addColorStop(1, "rgba(255,255,255,0)");
			ctx.fillStyle = g;
			ctx.beginPath();
			ctx.arc(0, 0, 28, 0, Math.PI * 2);
			ctx.fill();

			ctx.fillStyle = "#ffffff";
			ctx.beginPath();
			for (let i = 0; i < 8; i++) {
				const r = i % 2 === 0 ? 26 : 5;
				const a = (i * Math.PI) / 4;
				if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
				else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
			}
			ctx.closePath();
			ctx.fill();
		}
	}
	const tex = new THREE.CanvasTexture(canvas);
	tex.colorSpace = THREE.SRGBColorSpace;
	tex.needsUpdate = true;
	return tex;
}

/**
 * Lightweight, 100% deterministic 3D beat-reactive Stage FX suite:
 * - Sweeping volumetric Fresnel spotlights + floor pools
 * - Dual concert laser fan beams
 * - 36-bar instanced LED equalizer wall
 * - Beat-pulsing expanding floor rings
 * - Animated LED dancefloor tile grid
 * - Rotating Disco Ball + sweeping instanced floor/air specks
 * - Instanced billboard particles (sparkles / snow / confetti / hearts)
 */
export class StageFxManager {
	readonly group = new THREE.Group();

	// 1. Spotlights
	private readonly spotGroup = new THREE.Group();
	private readonly spotPivots: THREE.Group[] = [];
	private readonly spotMaterials: THREE.ShaderMaterial[] = [];
	private readonly spotPools: THREE.Mesh[] = [];

	// 2. Lasers
	private readonly laserGroup = new THREE.Group();
	private readonly laserBeams: { mesh: THREE.Mesh; side: number; idx: number }[] = [];
	private readonly laserMat: THREE.MeshBasicMaterial;

	// 3. Equalizer wall
	private readonly eqMesh: THREE.InstancedMesh;
	private readonly eqDummy = new THREE.Object3D();
	private readonly eqColor = new THREE.Color();

	// 4. Beat rings
	private readonly ringGroup = new THREE.Group();
	private readonly rings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; phaseOffset: number }[] = [];

	// 5. LED dancefloor
	private readonly ledFloor: THREE.Mesh;
	private readonly ledMat: THREE.ShaderMaterial;

	// 6. Disco ball + specks
	private readonly discoGroup = new THREE.Group();
	private readonly discoSphere: THREE.Mesh;
	private readonly discoSpecks: THREE.InstancedMesh;
	private readonly speckSeeds: { theta: number; radius: number; height: number; speed: number }[] = [];

	// 7. Particles
	private readonly particleMesh: THREE.InstancedMesh;
	private readonly particleMat: THREE.MeshBasicMaterial;
	private particleMode: StageParticleMode = "off";
	private particleTex: THREE.CanvasTexture | null = null;
	private readonly particleSeeds: {
		x: number;
		y: number;
		z: number;
		speed: number;
		phase: number;
		scale: number;
		colorHex: number;
	}[] = [];

	private readonly tmpDummy = new THREE.Object3D();
	private readonly tmpColor = new THREE.Color();

	constructor() {
		this.group.name = "EnikkStageFX";

		// ── 1. Volumetric Spotlights ─────────────────────────────────────────
		const spotColors = [0xefcf62, 0x22b3fa, 0xff5ca8, 0x45e8c8];
		const coneGeo = new THREE.ConeGeometry(1.15, 5.4, 24, 1, true);
		coneGeo.translate(0, -2.7, 0);
		const poolGeo = new THREE.CircleGeometry(1.05, 24);
		poolGeo.rotateX(-Math.PI / 2);

		for (let i = 0; i < 4; i++) {
			const pivot = new THREE.Group();
			const angle = ((i - 1.5) / 3) * Math.PI * 0.7;
			pivot.position.set(Math.sin(angle) * 3.4, 4.6, -Math.cos(angle) * 2.4 - 0.5);

			const mat = new THREE.ShaderMaterial({
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				blending: THREE.AdditiveBlending,
				uniforms: {
					uColor: { value: new THREE.Color(spotColors[i]) },
					uOpacity: { value: 0.24 },
				},
				vertexShader: `
					varying vec2 vUv;
					varying vec3 vNormal;
					varying vec3 vViewPos;
					void main() {
						vUv = uv;
						vNormal = normalize(normalMatrix * normal);
						vec4 mv = modelViewMatrix * vec4(position, 1.0);
						vViewPos = -mv.xyz;
						gl_Position = projectionMatrix * mv;
					}
				`,
				fragmentShader: `
					uniform vec3 uColor;
					uniform float uOpacity;
					varying vec2 vUv;
					varying vec3 vNormal;
					varying vec3 vViewPos;
					void main() {
						float fresnel = pow(abs(dot(normalize(vNormal), normalize(vViewPos))), 1.5);
						float verticalFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.2, vUv.y);
						float a = fresnel * verticalFade * uOpacity;
						gl_FragColor = vec4(uColor, a);
					}
				`,
			});

			const cone = new THREE.Mesh(coneGeo, mat);
			pivot.add(cone);
			this.spotGroup.add(pivot);
			this.spotPivots.push(pivot);
			this.spotMaterials.push(mat);

			const poolMat = new THREE.MeshBasicMaterial({
				color: spotColors[i],
				transparent: true,
				opacity: 0.16,
				blending: THREE.AdditiveBlending,
				depthWrite: false,
			});
			const pool = new THREE.Mesh(poolGeo, poolMat);
			pool.position.y = 0.015;
			this.spotGroup.add(pool);
			this.spotPools.push(pool);
		}
		this.spotGroup.visible = false;
		this.group.add(this.spotGroup);

		// ── 2. Dual Concert Laser Fans ───────────────────────────────────────
		this.laserMat = new THREE.MeshBasicMaterial({
			color: 0x22b3fa,
			transparent: true,
			opacity: 0.55,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
			side: THREE.DoubleSide,
		});
		const beamGeo = new THREE.PlaneGeometry(0.045, 9.5);
		beamGeo.translate(0, 4.75, 0);
		for (const side of [-1, 1]) {
			for (let idx = 0; idx < 5; idx++) {
				const mesh = new THREE.Mesh(beamGeo, this.laserMat);
				mesh.position.set(side * 3.1, 0.25, -3.1);
				this.laserGroup.add(mesh);
				this.laserBeams.push({ mesh, side, idx });
			}
		}
		this.laserGroup.visible = false;
		this.group.add(this.laserGroup);

		// ── 3. 36-Bar Instanced LED Equalizer Wall ───────────────────────────
		const eqGeo = new THREE.BoxGeometry(0.16, 1.0, 0.08);
		eqGeo.translate(0, 0.5, 0);
		const eqMat = new THREE.MeshBasicMaterial({
			color: 0xffffff,
			transparent: true,
			opacity: 0.88,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
		});
		this.eqMesh = new THREE.InstancedMesh(eqGeo, eqMat, EQ_BARS);
		this.eqMesh.frustumCulled = false;
		this.eqMesh.visible = false;
		this.group.add(this.eqMesh);

		// ── 4. Beat Rings ────────────────────────────────────────────────────
		const ringGeo = new THREE.RingGeometry(0.88, 1.0, 64);
		ringGeo.rotateX(-Math.PI / 2);
		const ringColors = [0xefcf62, 0x22b3fa, 0xff5ca8];
		for (let i = 0; i < 3; i++) {
			const mat = new THREE.MeshBasicMaterial({
				color: ringColors[i],
				transparent: true,
				opacity: 0.5,
				blending: THREE.AdditiveBlending,
				depthWrite: false,
				side: THREE.DoubleSide,
			});
			const mesh = new THREE.Mesh(ringGeo, mat);
			mesh.position.y = 0.012 + i * 0.002;
			this.ringGroup.add(mesh);
			this.rings.push({ mesh, mat, phaseOffset: i / 3 });
		}
		this.ringGroup.visible = false;
		this.group.add(this.ringGroup);

		// ── 5. LED Dancefloor ────────────────────────────────────────────────
		this.ledMat = new THREE.ShaderMaterial({
			transparent: true,
			depthWrite: false,
			blending: THREE.AdditiveBlending,
			uniforms: {
				uTime: { value: 0 },
				uBeat: { value: 0 },
				uIntensity: { value: 0.75 },
			},
			vertexShader: `
				varying vec2 vUv;
				void main() {
					vUv = uv;
					gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
				}
			`,
			fragmentShader: `
				uniform float uTime;
				uniform float uBeat;
				uniform float uIntensity;
				varying vec2 vUv;
				void main() {
					vec2 p = (vUv - 0.5) * 10.0;
					vec2 cell = floor(p);
					vec2 f = fract(p);
					float border = step(0.08, f.x) * step(f.x, 0.92) * step(0.08, f.y) * step(f.y, 0.92);
					float dist = length(cell + 0.5);
					float radialMask = smoothstep(5.2, 1.8, dist);
					float wave = 0.5 + 0.5 * sin(dist * 1.15 - uTime * 3.4);
					float checker = mod(cell.x + cell.y, 2.0);
					vec3 cGold = vec3(0.94, 0.81, 0.38);
					vec3 cCyan = vec3(0.13, 0.70, 0.98);
					vec3 cPink = vec3(1.0, 0.36, 0.66);
					vec3 col = mix(cCyan, mix(cGold, cPink, checker * 0.5), wave);
					float a = border * radialMask * (0.14 + 0.24 * wave + 0.22 * uBeat) * uIntensity;
					gl_FragColor = vec4(col, a);
				}
			`,
		});
		this.ledFloor = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 7.2), this.ledMat);
		this.ledFloor.rotation.x = -Math.PI / 2;
		this.ledFloor.position.y = 0.008;
		this.ledFloor.visible = false;
		this.group.add(this.ledFloor);

		// ── 6. Disco Ball + Instanced Light Specks ───────────────────────────
		const ballGeo = new THREE.IcosahedronGeometry(0.32, 2);
		const ballMat = new THREE.MeshStandardMaterial({
			color: 0xe8f4ff,
			emissive: new THREE.Color(0x557799),
			emissiveIntensity: 0.45,
			roughness: 0.12,
			metalness: 0.95,
			flatShading: true,
		});
		this.discoSphere = new THREE.Mesh(ballGeo, ballMat);
		this.discoSphere.position.set(0, 3.15, 0);
		this.discoGroup.add(this.discoSphere);

		const rod = new THREE.Mesh(
			new THREE.CylinderGeometry(0.014, 0.014, 1.5, 8),
			new THREE.MeshBasicMaterial({ color: 0x99aabb }),
		);
		rod.position.set(0, 3.9, 0);
		this.discoGroup.add(rod);

		const speckGeo = new THREE.CircleGeometry(0.09, 8);
		speckGeo.rotateX(-Math.PI / 2);
		const speckMat = new THREE.MeshBasicMaterial({
			color: 0xffffff,
			transparent: true,
			opacity: 0.75,
			blending: THREE.AdditiveBlending,
			depthWrite: false,
			side: THREE.DoubleSide,
		});
		this.discoSpecks = new THREE.InstancedMesh(speckGeo, speckMat, DISCO_SPECKS);
		this.discoSpecks.frustumCulled = false;
		for (let i = 0; i < DISCO_SPECKS; i++) {
			const h = Math.sin(i * 12.9898) * 43758.5453;
			const r1 = h - Math.floor(h);
			const h2 = Math.sin(i * 78.233) * 43758.5453;
			const r2 = h2 - Math.floor(h2);
			this.speckSeeds.push({
				theta: r1 * Math.PI * 2,
				radius: 0.8 + r2 * 4.4,
				height: i % 3 === 0 ? 0.02 : 0.25 + r1 * 2.2,
				speed: 0.55 + (i % 4) * 0.14,
			});
			this.tmpColor.setHSL((i / DISCO_SPECKS + 0.12) % 1, 0.85, 0.72);
			this.discoSpecks.setColorAt(i, this.tmpColor);
		}
		if (this.discoSpecks.instanceColor) this.discoSpecks.instanceColor.needsUpdate = true;
		this.discoGroup.add(this.discoSpecks);
		this.discoGroup.visible = false;
		this.group.add(this.discoGroup);

		// ── 7. Instanced Particles ───────────────────────────────────────────
		const pGeo = new THREE.PlaneGeometry(0.14, 0.14);
		this.particleMat = new THREE.MeshBasicMaterial({
			color: 0xffffff,
			transparent: true,
			opacity: 0.9,
			depthWrite: false,
			side: THREE.DoubleSide,
			blending: THREE.AdditiveBlending,
		});
		this.particleMesh = new THREE.InstancedMesh(pGeo, this.particleMat, PARTICLE_COUNT);
		this.particleMesh.frustumCulled = false;
		this.particleMesh.visible = false;
		const palette = [0xefcf62, 0x22b3fa, 0xff6bb5, 0xffffff, 0x6ef3d6];
		for (let i = 0; i < PARTICLE_COUNT; i++) {
			const rnd = (seed: number) => {
				const s = Math.sin((i + 1) * seed) * 43758.5453;
				return s - Math.floor(s);
			};
			this.particleSeeds.push({
				x: (rnd(12.989) - 0.5) * 7.4,
				y: rnd(78.233) * 4.2,
				z: (rnd(45.164) - 0.5) * 7.4,
				speed: 0.35 + rnd(93.719) * 0.65,
				phase: rnd(24.517) * Math.PI * 2,
				scale: 0.55 + rnd(61.331) * 0.95,
				colorHex: palette[i % palette.length],
			});
		}
		this.group.add(this.particleMesh);
	}

	private ensureParticleMode(mode: StageParticleMode): void {
		if (this.particleMode === mode) return;
		this.particleMode = mode;
		if (this.particleTex) {
			this.particleTex.dispose();
			this.particleTex = null;
		}
		if (mode === "off") {
			this.particleMesh.visible = false;
			return;
		}
		this.particleTex = makeParticleSpriteTexture(mode);
		this.particleMat.map = this.particleTex;
		this.particleMat.blending =
			mode === "confetti" || mode === "hearts"
				? THREE.NormalBlending
				: THREE.AdditiveBlending;
		this.particleMat.needsUpdate = true;

		for (let i = 0; i < PARTICLE_COUNT; i++) {
			if (mode === "snow") {
				this.tmpColor.setHex(0xe8f6ff);
			} else if (mode === "hearts") {
				this.tmpColor.setHex(i % 2 === 0 ? 0xff5ea8 : 0xff9ec7);
			} else {
				this.tmpColor.setHex(this.particleSeeds[i].colorHex);
			}
			this.particleMesh.setColorAt(i, this.tmpColor);
		}
		if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
	}

	update(
		timeSec: number,
		beatPulse: number,
		settings: StageFxSettings,
		camera: THREE.Camera,
		hideForTransparentExport = false,
	): void {
		if (hideForTransparentExport) {
			this.group.visible = false;
			return;
		}
		this.group.visible = true;

		const intensity = Math.max(0, Math.min(1, (settings.intensity ?? 75) / 100));
		const pulse = settings.beatReactive ? beatPulse : 0.35 + 0.25 * Math.sin(timeSec * 3.0);

		// 1. Spotlights
		this.spotGroup.visible = settings.spotlights && intensity > 0.01;
		if (this.spotGroup.visible) {
			for (let i = 0; i < this.spotPivots.length; i++) {
				const pivot = this.spotPivots[i];
				const ph = timeSec * (0.75 + i * 0.14) + i * 1.57;
				const tx = Math.sin(ph) * 1.65;
				const tz = Math.cos(ph * 0.7) * 1.25;
				const dx = tx - pivot.position.x;
				const dy = -pivot.position.y;
				const dz = tz - pivot.position.z;
				const horiz = Math.hypot(dx, dz);
				pivot.rotation.set(
					Math.atan2(dz, -dy) * 0.8,
					0,
					-Math.atan2(dx, -dy) * 0.8,
				);
				void horiz;

				this.spotMaterials[i].uniforms.uOpacity.value = (0.16 + 0.18 * pulse) * intensity;
				this.spotPools[i].position.set(tx, 0.015, tz);
				(this.spotPools[i].material as THREE.MeshBasicMaterial).opacity =
					(0.12 + 0.16 * pulse) * intensity;
			}
		}

		// 2. Lasers
		this.laserGroup.visible = settings.lasers && intensity > 0.01;
		if (this.laserGroup.visible) {
			this.laserMat.opacity = (0.35 + 0.45 * pulse) * intensity;
			const spread = 0.22 + 0.16 * pulse;
			for (const b of this.laserBeams) {
				const sweep = Math.sin(timeSec * 1.4 + b.side * 0.8) * 0.45;
				const fanAngle = (b.idx - 2) * spread + sweep;
				b.mesh.rotation.set(
					0.35 + 0.22 * Math.cos(timeSec * 1.1 + b.idx),
					0,
					-b.side * 0.42 + fanAngle,
				);
			}
		}

		// 3. Equalizer wall
		this.eqMesh.visible = settings.equalizer && intensity > 0.01;
		if (this.eqMesh.visible) {
			const span = 6.8;
			for (let i = 0; i < EQ_BARS; i++) {
				const u = i / (EQ_BARS - 1);
				const x = (u - 0.5) * span;
				const centerBias = 1 - Math.abs(u - 0.5) * 1.1;
				const harmonic =
					0.5 +
					0.35 * Math.sin(timeSec * 5.2 + i * 0.55) +
					0.25 * Math.cos(timeSec * 8.4 - i * 0.9);
				const h = Math.max(
					0.15,
					(0.45 + harmonic * 1.45 + pulse * 1.45) * (0.45 + 0.55 * centerBias) * intensity,
				);
				this.eqDummy.position.set(x, 0.02, -3.55);
				this.eqDummy.scale.set(1, h, 1);
				this.eqDummy.rotation.set(0, 0, 0);
				this.eqDummy.updateMatrix();
				this.eqMesh.setMatrixAt(i, this.eqDummy.matrix);

				// Gold -> Cyan -> Magenta spectrum gradient
				this.eqColor.setHSL(0.12 + u * 0.48, 0.9, 0.52 + 0.18 * pulse);
				this.eqMesh.setColorAt(i, this.eqColor);
			}
			this.eqMesh.instanceMatrix.needsUpdate = true;
			if (this.eqMesh.instanceColor) this.eqMesh.instanceColor.needsUpdate = true;
		}

		// 4. Beat rings
		this.ringGroup.visible = settings.beatRings && intensity > 0.01;
		if (this.ringGroup.visible) {
			for (const r of this.rings) {
				const prog = (timeSec * 0.7 + r.phaseOffset) % 1;
				const radius = 0.55 + prog * 3.8;
				r.mesh.scale.setScalar(radius);
				r.mat.opacity = (1 - prog) * (1 - prog) * (0.45 + 0.45 * pulse) * intensity;
			}
		}

		// 5. LED dancefloor
		this.ledFloor.visible = settings.ledFloor && intensity > 0.01;
		if (this.ledFloor.visible) {
			this.ledMat.uniforms.uTime.value = timeSec;
			this.ledMat.uniforms.uBeat.value = pulse;
			this.ledMat.uniforms.uIntensity.value = intensity;
		}

		// 6. Disco ball
		this.discoGroup.visible = settings.discoBall && intensity > 0.01;
		if (this.discoGroup.visible) {
			this.discoSphere.rotation.y = timeSec * 0.85;
			for (let i = 0; i < DISCO_SPECKS; i++) {
				const s = this.speckSeeds[i];
				const ang = s.theta + timeSec * s.speed;
				this.tmpDummy.position.set(
					Math.cos(ang) * s.radius,
					s.height,
					Math.sin(ang) * s.radius,
				);
				const sc = (0.7 + 0.55 * pulse) * intensity;
				this.tmpDummy.scale.setScalar(sc);
				this.tmpDummy.rotation.set(0, -ang, 0);
				this.tmpDummy.updateMatrix();
				this.discoSpecks.setMatrixAt(i, this.tmpDummy.matrix);
			}
			this.discoSpecks.instanceMatrix.needsUpdate = true;
		}

		// 7. Particles
		this.ensureParticleMode(settings.particles);
		if (settings.particles !== "off" && intensity > 0.01) {
			this.particleMesh.visible = true;
			this.particleMat.opacity = Math.min(1, 0.9 * intensity);
			const rise = settings.particles === "sparkles" || settings.particles === "hearts";
			for (let i = 0; i < PARTICLE_COUNT; i++) {
				const s = this.particleSeeds[i];
				const spanY = 4.2;
				const rawY = rise
					? (s.y + timeSec * s.speed * 0.75) % spanY
					: ((s.y - timeSec * s.speed * 0.85) % spanY + spanY) % spanY;
				const driftX = Math.sin(timeSec * 1.1 + s.phase) * 0.35;
				const driftZ = Math.cos(timeSec * 0.9 + s.phase) * 0.35;

				this.tmpDummy.position.set(s.x + driftX, rawY + 0.08, s.z + driftZ);
				if (settings.particles === "confetti") {
					this.tmpDummy.rotation.set(
						timeSec * 3.2 + s.phase,
						timeSec * 2.5 + s.phase,
						timeSec * 1.8,
					);
				} else {
					this.tmpDummy.quaternion.copy(camera.quaternion);
				}
				const twinkle =
					settings.particles === "sparkles"
						? 0.65 + 0.45 * Math.sin(timeSec * 5.0 + s.phase) + 0.25 * pulse
						: 1.0;
				this.tmpDummy.scale.setScalar(s.scale * twinkle);
				this.tmpDummy.updateMatrix();
				this.particleMesh.setMatrixAt(i, this.tmpDummy.matrix);
			}
			this.particleMesh.instanceMatrix.needsUpdate = true;
		} else {
			this.particleMesh.visible = false;
		}
	}

	dispose(): void {
		if (this.particleTex) {
			this.particleTex.dispose();
			this.particleTex = null;
		}
		this.group.traverse((obj) => {
			if (obj instanceof THREE.Mesh) {
				obj.geometry?.dispose();
				const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
				for (const m of mats) m?.dispose();
			}
		});
	}
}
