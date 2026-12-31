import { unzipSync } from "fflate";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import {
	fetchLibraryStage,
	isLibraryStageId,
	libraryStagePackMeta,
	type LibraryStageEntry,
} from "../services/chibiLibrary";
import {
	getUserStageRecord,
	saveUserStage,
	sha12Hex,
} from "../services/customAssetStore";
import type {
	BuiltInStage3DId,
	CustomStage3DEntry,
	Stage3DPackMeta,
	Stage3DSettings,
	Vec3,
} from "../types/studio";
import { lightStageObject, STAGE_LIGHT_GLSL, stageLightUniforms } from "./StageLighting";

const MAX_STAGE_BYTES = 250 * 1024 * 1024;
const DEG2RAD = Math.PI / 180;

export interface BuiltInStage3DInfo {
	id: BuiltInStage3DId;
	name: string;
	subtitle: string;
	accentColor: string;
	defaultFogColor: string;
	night: boolean;
	defaultCameraPos: Vec3;
	defaultCameraTarget: Vec3;
}

export const BUILT_IN_STAGES_3D: BuiltInStage3DInfo[] = [
	{
		id: "ark-concert",
		name: "Ark Concert Arena",
		subtitle: "Elevated concert stage, truss arch & speaker stacks",
		accentColor: "#efcf62",
		defaultFogColor: "#0c101b",
		night: true,
		defaultCameraPos: [1.8, 1.65, 5.2],
		defaultCameraTarget: [0, 1.0, 0],
	},
	{
		id: "outpost-deck",
		name: "Outpost Command Deck",
		subtitle: "Tactical NIKKE hex deck, holo rails & command pylons",
		accentColor: "#22b3fa",
		defaultFogColor: "#141d2a",
		night: false,
		defaultCameraPos: [2.1, 1.75, 4.9],
		defaultCameraTarget: [0, 0.95, 0],
	},
	{
		id: "starlight-rooftop",
		name: "Starlight Rooftop",
		subtitle: "Twilight helipad, parapet walls & glowing skyline",
		accentColor: "#ff72b6",
		defaultFogColor: "#121329",
		night: true,
		defaultCameraPos: [2.0, 1.6, 5.0],
		defaultCameraTarget: [0, 0.95, 0],
	},
	{
		id: "cyber-dome",
		name: "Cyber Grid Dome",
		subtitle: "Tactical holo-vault, horizon rings & monoliths",
		accentColor: "#3ee8c8",
		defaultFogColor: "#090d14",
		night: true,
		defaultCameraPos: [1.9, 1.55, 4.8],
		defaultCameraTarget: [0, 0.95, 0],
	},
];

export function isBuiltInStage3DId(id: string | null | undefined): id is BuiltInStage3DId {
	return BUILT_IN_STAGES_3D.some((s) => s.id === id);
}

interface WalkableSurface {
	mesh: THREE.Mesh;
	box: THREE.Box3;
	normalMatrix: THREE.Matrix3;
}

// Forward baked-light shader for community 3D stages (S16 quantized UVs / 1024,
// square-root `_rad` vertex radiance, dual diffuse blend, lightmap atlas, fog,
// atmospheric scattering, and post tone-correction).
const DS_STAGE_VERT = `
precision highp float;
uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
attribute vec3 position;
attribute vec2 uv, uv1, uv2;
attribute vec4 color;
attribute vec4 _rad;
varying vec2 vUv0, vUv1, vUv2;
varying vec4 vCol;
varying vec3 vRad, vWorld;
void main() {
	vUv0 = uv / 1024.0;
	vUv1 = uv1 / 1024.0;
#ifdef LM_ATLAS
	vUv2 = uv2;
#else
	vUv2 = uv2 / 1024.0;
#endif
	vRad = _rad.rgb * _rad.rgb;
#ifdef PACKED
	vCol = vec4(1.0, 1.0, 1.0, _rad.a);
#else
	vCol = color;
#endif
	vec4 world = modelMatrix * vec4(position, 1.0);
	vWorld = world.xyz;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const DS_STAGE_FRAG = `
precision highp float;
uniform vec3 cameraPosition;
uniform sampler2D map, map2, lightMap;
uniform vec3 dmc;
uniform float radScale, exposure, shoulder, dim, opacity, skyDistance;
uniform vec4 fogParams;
uniform vec3 fogColor;
uniform vec4 lsParams;
uniform vec3 sunDir, sunColor, reflectance;
uniform float lsBlend;
uniform mat4 toneCorrect;
varying vec2 vUv0, vUv1, vUv2;
varying vec4 vCol;
varying vec3 vRad, vWorld;
${STAGE_LIGHT_GLSL}
void main() {
	vec4 d = vec4(1.0);
#ifdef HAS_MAP
	d = texture2D(map, vUv0);
#endif
#ifdef HAS_MAP2
	d = mix(d, texture2D(map2, vUv1), vCol.a);
#endif
	d.rgb *= dmc;
	vec4 c = d;
#if defined(UNLIT) && defined(PACKED)
	c.rgb *= vRad * radScale;
#endif
#ifndef UNLIT
	vec3 incoming = vRad * radScale;
#ifdef HAS_LIGHTMAP
	incoming += texture2D(lightMap, vUv2).rgb;
#endif
	c.rgb = d.rgb * incoming;
#endif
	c *= vCol;
#ifdef ALPHA_TEST
	if (c.a < 0.5) discard;
#endif
	if (skyDistance == 0.0) c.rgb = stLitStage(c.rgb, d.rgb * 0.75 + 0.06, vec3(0.0), vWorld);
	vec3 toEye = cameraPosition - vWorld;
	float dist = skyDistance > 0.0 ? skyDistance : length(toEye);
	float f = clamp((dist - fogParams.x) / max(fogParams.y - fogParams.x, 1e-3), 0.0, 1.0);
	f = min(f, fogParams.z);
	f *= f;
	c.rgb = mix(c.rgb, fogColor, f);
	vec3 betaRayMie = vec3(0.00000695264823003256, 0.000011757209601555067, 0.000024379749829784592) * lsParams.x
					+ vec3(0.0057405970869032425, 0.007399685656442677, 0.010514310340700878) * lsParams.y;
	vec3 betaDashRay = vec3(4.149556250207996e-7, 7.017067593956183e-7, 0.0000014550591362827545) * lsParams.x;
	vec3 betaDashMie = vec3(0.0013337874491672784, 0.0017344573631061092, 0.0024976186028727978) * lsParams.y;
	float sd = dist * lsParams.w;
	vec3 extinction = exp(-betaRayMie * sd * 1.4426950408889634);
	float VoL = dot(normalize(toEye), sunDir);
	float viewRay = 1.0 + VoL * VoL;
	float g = lsParams.z;
	float viewMie = (1.0 - g * g) / pow(max((-2.0 * g) * VoL + g + 1.0, 1e-4), 1.5);
	vec3 inscatter = ((betaDashRay * viewRay + betaDashMie * viewMie) * sunColor * (vec3(1.0) - extinction)) / max(betaRayMie, vec3(1e-7));
	c.rgb = mix(c.rgb, c.rgb * reflectance * extinction + inscatter, lsBlend);
	c.rgb = (toneCorrect * vec4(c.rgb * exposure, 1.0)).rgb;
	float peak = max(c.r, max(c.g, c.b));
	if (shoulder > 0.0 && peak > shoulder)
		c.rgb *= (shoulder + (1.0 - shoulder) * (1.0 - exp((shoulder - peak) / (1.0 - shoulder)))) / peak;
	c.rgb = clamp(c.rgb * dim, 0.0, 1.0);
#ifdef TRANSLUCENT
	gl_FragColor = vec4(c.rgb, c.a * opacity);
#else
	gl_FragColor = vec4(c.rgb, opacity);
#endif
}`;

const EQUIRECT_SKY_VERT = `
precision highp float;
uniform mat4 modelViewMatrix, projectionMatrix;
attribute vec3 position;
varying vec3 vDir;
void main() {
	vDir = position;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const EQUIRECT_SKY_FRAG = `
precision highp float;
uniform sampler2D skyMap;
uniform vec4 fogParams;
uniform vec3 fogColor;
uniform float skyHaze, dim, opacity;
varying vec3 vDir;
void main() {
	vec3 d = normalize(vDir);
	vec2 uv = vec2(0.5 + atan(d.z, d.x) / 6.283185307179586, 0.5 + asin(clamp(d.y, -1.0, 1.0)) / 3.141592653589793);
	vec3 c = texture2D(skyMap, uv).rgb;
	float h = 1.0 - smoothstep(-0.02, skyHaze, d.y);
	c = mix(c, fogColor, h * fogParams.z);
	c = clamp(c * dim, 0.0, 1.0);
	gl_FragColor = vec4(c, opacity);
}`;

interface DsMaterialExtras {
	blend?: number;
	unlit?: boolean;
	dmc?: number[];
	sky?: boolean;
	packed?: boolean;
	diffuse2?: number;
	lightmap?: number;
	lmAtlas?: boolean;
}

function makeSkyDome(
	topHex: number,
	horizonHex: number,
	bottomHex: number,
	stars = false,
): THREE.Mesh {
	const geo = new THREE.SphereGeometry(95, 32, 20);
	const mat = new THREE.ShaderMaterial({
		side: THREE.BackSide,
		depthWrite: false,
		fog: false,
		uniforms: {
			uTop: { value: new THREE.Color(topHex) },
			uHorizon: { value: new THREE.Color(horizonHex) },
			uBottom: { value: new THREE.Color(bottomHex) },
			uStars: { value: stars ? 1.0 : 0.0 },
		},
		vertexShader: `
			varying vec3 vDir;
			void main() {
				vDir = normalize(position);
				gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
			}
		`,
		fragmentShader: `
			uniform vec3 uTop;
			uniform vec3 uHorizon;
			uniform vec3 uBottom;
			uniform float uStars;
			varying vec3 vDir;
			float hash(vec2 p) {
				return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
			}
			void main() {
				float y = vDir.y;
				vec3 col = y >= 0.0
					? mix(uHorizon, uTop, pow(clamp(y, 0.0, 1.0), 0.55))
					: mix(uHorizon, uBottom, clamp(-y * 2.5, 0.0, 1.0));
				if (uStars > 0.5 && y > 0.06) {
					vec2 uv = vec2(atan(vDir.z, vDir.x) * 34.0, asin(clamp(y, -1.0, 1.0)) * 55.0);
					vec2 cell = floor(uv);
					float r = hash(cell);
					if (r > 0.968) {
						vec2 f = fract(uv) - 0.5;
						float glow = smoothstep(0.28, 0.0, length(f)) * smoothstep(0.06, 0.25, y);
						col += vec3(0.88, 0.93, 1.0) * glow * (0.55 + 0.45 * fract(r * 19.7));
					}
				}
				gl_FragColor = vec4(col, 1.0);
			}
		`,
	});
	const mesh = new THREE.Mesh(geo, mat);
	mesh.name = "enikk_skydome";
	mesh.userData.isSky = true;
	mesh.renderOrder = -900;
	mesh.frustumCulled = false;
	return mesh;
}

function buildArkConcertStage(animatedEmissives: THREE.MeshStandardMaterial[]): THREE.Group {
	const root = new THREE.Group();
	root.name = "stage_ark_concert";
	root.add(makeSkyDome(0x060814, 0x161c36, 0x05060b, true));

	const deckMat = new THREE.MeshStandardMaterial({
		color: 0x181c28,
		roughness: 0.35,
		metalness: 0.65,
	});
	const trimGold = new THREE.MeshStandardMaterial({
		color: 0xefcf62,
		emissive: new THREE.Color(0xefcf62),
		emissiveIntensity: 1.1,
		roughness: 0.25,
	});
	const trimCyan = new THREE.MeshStandardMaterial({
		color: 0x22b3fa,
		emissive: new THREE.Color(0x22b3fa),
		emissiveIntensity: 1.2,
		roughness: 0.25,
	});
	animatedEmissives.push(trimGold, trimCyan);

	const darkMetal = new THREE.MeshStandardMaterial({
		color: 0x11131b,
		roughness: 0.5,
		metalness: 0.8,
	});

	// Main stage deck (top surface cleanly at y = 0)
	const mainDeck = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.1, 0.48, 32), deckMat);
	mainDeck.position.set(0, -0.24, 0);
	mainDeck.receiveShadow = true;
	mainDeck.userData.walkable = true;
	root.add(mainDeck);

	// Glowing perimeter ring at y = 0.005
	const rimRing = new THREE.Mesh(new THREE.TorusGeometry(5.55, 0.045, 10, 64), trimGold);
	rimRing.rotation.x = Math.PI / 2;
	rimRing.position.set(0, 0.01, 0);
	root.add(rimRing);

	// Rear raised riser step (y = 0.32 walkable!)
	const riser = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.32, 2.2), deckMat);
	riser.position.set(0, 0.16, -3.5);
	riser.receiveShadow = true;
	riser.castShadow = true;
	riser.userData.walkable = true;
	root.add(riser);

	const riserStrip = new THREE.Mesh(new THREE.BoxGeometry(6.82, 0.05, 0.06), trimCyan);
	riserStrip.position.set(0, 0.31, -2.4);
	root.add(riserStrip);

	// Overhead curved concert truss arch
	const arch = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.14, 10, 40, Math.PI), darkMetal);
	arch.position.set(0, 0, -2.2);
	root.add(arch);

	const archGlow = new THREE.Mesh(new THREE.TorusGeometry(5.22, 0.035, 8, 40, Math.PI), trimCyan);
	archGlow.position.set(0, 0, -2.16);
	root.add(archGlow);

	// 4 side truss pillars & speaker stacks
	for (const side of [-1, 1]) {
		const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.2, 0.32), darkMetal);
		pillar.position.set(side * 5.2, 2.6, -2.2);
		root.add(pillar);

		const speaker = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 0.9), darkMetal);
		speaker.position.set(side * 4.2, 1.1, -3.4);
		root.add(speaker);

		const wooferRing = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.03, 8, 24), trimGold);
		wooferRing.position.set(side * 4.2, 1.5, -2.93);
		root.add(wooferRing);

		const wooferRing2 = wooferRing.clone();
		wooferRing2.position.y = 0.65;
		root.add(wooferRing2);
	}

	// Lower surrounding arena floor
	const arenaFloor = new THREE.Mesh(
		new THREE.PlaneGeometry(70, 70),
		new THREE.MeshStandardMaterial({ color: 0x090b12, roughness: 0.85, metalness: 0.2 }),
	);
	arenaFloor.rotation.x = -Math.PI / 2;
	arenaFloor.position.y = -0.49;
	arenaFloor.receiveShadow = true;
	root.add(arenaFloor);

	return root;
}

function buildOutpostDeckStage(animatedEmissives: THREE.MeshStandardMaterial[]): THREE.Group {
	const root = new THREE.Group();
	root.name = "stage_outpost_deck";
	root.add(makeSkyDome(0x16243b, 0x3b4d66, 0x10151f, false));

	const deckMat = new THREE.MeshStandardMaterial({
		color: 0x262c38,
		roughness: 0.52,
		metalness: 0.42,
	});
	const slateMat = new THREE.MeshStandardMaterial({
		color: 0x191d26,
		roughness: 0.65,
		metalness: 0.55,
	});
	const goldMat = new THREE.MeshStandardMaterial({
		color: 0xefcf62,
		emissive: new THREE.Color(0xefcf62),
		emissiveIntensity: 0.9,
		roughness: 0.3,
	});
	const cyanHolo = new THREE.MeshStandardMaterial({
		color: 0x22b3fa,
		emissive: new THREE.Color(0x22b3fa),
		emissiveIntensity: 0.75,
		transparent: true,
		opacity: 0.28,
		side: THREE.DoubleSide,
		depthWrite: false,
	});
	animatedEmissives.push(goldMat);

	// Octagonal NIKKE command pad (top at y = 0)
	const pad = new THREE.Mesh(new THREE.CylinderGeometry(6.8, 7.2, 0.4, 8), deckMat);
	pad.position.set(0, -0.2, 0);
	pad.receiveShadow = true;
	pad.userData.walkable = true;
	root.add(pad);

	// Inner tactical ring markings
	const innerRing = new THREE.Mesh(new THREE.RingGeometry(2.3, 2.42, 48), goldMat);
	innerRing.rotation.x = -Math.PI / 2;
	innerRing.position.y = 0.004;
	root.add(innerRing);

	// 6 perimeter command pylons + holographic barrier rails
	for (let i = 0; i < 8; i++) {
		const ang = (i * Math.PI) / 4 + Math.PI / 8;
		const px = Math.cos(ang) * 6.35;
		const pz = Math.sin(ang) * 6.35;
		const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.45, 0.42), slateMat);
		pylon.position.set(px, 0.725, pz);
		pylon.rotation.y = -ang;
		root.add(pylon);

		const cap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.46), goldMat);
		cap.position.set(px, 1.48, pz);
		cap.rotation.y = -ang;
		root.add(cap);

		// Holo rail connecting to next pylon
		const nextAng = ang + Math.PI / 4;
		const midAng = ang + Math.PI / 8;
		const railDist = Math.cos(Math.PI / 8) * 6.35;
		const railLen = 2 * Math.sin(Math.PI / 8) * 6.35 - 0.5;
		if (i !== 1 && i !== 2) {
			const rail = new THREE.Mesh(new THREE.PlaneGeometry(railLen, 0.72), cyanHolo);
			rail.position.set(Math.cos(midAng) * railDist, 0.65, Math.sin(midAng) * railDist);
			rail.rotation.y = -midAng + Math.PI / 2;
			root.add(rail);
		}
		void nextAng;
	}

	// Distant outpost architecture silhouettes
	const towerMat = new THREE.MeshStandardMaterial({ color: 0x161c28, roughness: 0.85 });
	for (let i = 0; i < 14; i++) {
		const a = (i / 14) * Math.PI * 2;
		const dist = 24 + (i % 3) * 7;
		const h = 8 + ((i * 7) % 14);
		const w = 3.5 + (i % 4) * 1.4;
		const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), towerMat);
		b.position.set(Math.cos(a) * dist, h * 0.5 - 4, Math.sin(a) * dist);
		root.add(b);
	}

	return root;
}

function buildStarlightRooftopStage(animatedEmissives: THREE.MeshStandardMaterial[]): THREE.Group {
	const root = new THREE.Group();
	root.name = "stage_starlight_rooftop";
	root.add(makeSkyDome(0x090b22, 0x2b2048, 0x0a0914, true));

	const roofMat = new THREE.MeshStandardMaterial({
		color: 0x20222f,
		roughness: 0.75,
		metalness: 0.18,
	});
	const wallMat = new THREE.MeshStandardMaterial({
		color: 0x2a2d3d,
		roughness: 0.7,
		metalness: 0.25,
	});
	const neonPink = new THREE.MeshStandardMaterial({
		color: 0xff6bb5,
		emissive: new THREE.Color(0xff5aa8),
		emissiveIntensity: 1.25,
		roughness: 0.3,
	});
	const neonCyan = new THREE.MeshStandardMaterial({
		color: 0x45d3ff,
		emissive: new THREE.Color(0x36c8ff),
		emissiveIntensity: 1.15,
		roughness: 0.3,
	});
	animatedEmissives.push(neonPink, neonCyan);

	// Rooftop concrete slab (y = 0 top)
	const slab = new THREE.Mesh(new THREE.BoxGeometry(12, 0.6, 12), roofMat);
	slab.position.set(0, -0.3, 0);
	slab.receiveShadow = true;
	slab.userData.walkable = true;
	root.add(slab);

	// Helipad circle + H marking
	const padCircle = new THREE.Mesh(new THREE.RingGeometry(2.55, 2.72, 48), neonPink);
	padCircle.rotation.x = -Math.PI / 2;
	padCircle.position.y = 0.005;
	root.add(padCircle);

	// Low concrete parapet walls around back & sides
	const backWall = new THREE.Mesh(new THREE.BoxGeometry(12, 0.85, 0.45), wallMat);
	backWall.position.set(0, 0.425, -5.78);
	root.add(backWall);

	const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.85, 11.6), wallMat);
	leftWall.position.set(-5.78, 0.425, 0);
	root.add(leftWall);

	const rightWall = leftWall.clone();
	rightWall.position.x = 5.78;
	root.add(rightWall);

	// Glowing rooftop neon strip along back parapet
	const backNeon = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.06, 0.06), neonCyan);
	backNeon.position.set(0, 0.86, -5.54);
	root.add(backNeon);

	// Surrounding twilight skyline towers
	const cityMat = new THREE.MeshStandardMaterial({ color: 0x111322, roughness: 0.9 });
	for (let i = 0; i < 28; i++) {
		const a = (i / 28) * Math.PI * 2;
		const dist = 22 + (i % 5) * 6;
		const h = 10 + ((i * 11) % 24);
		const w = 3.2 + (i % 3) * 1.5;
		const tower = new THREE.Mesh(new THREE.BoxGeometry(w, h, w), cityMat);
		tower.position.set(Math.cos(a) * dist, h * 0.5 - 12, Math.sin(a) * dist);
		root.add(tower);

		const beacon = new THREE.Mesh(
			new THREE.BoxGeometry(w * 0.72, 0.22, w * 0.72),
			i % 2 === 0 ? neonPink : neonCyan,
		);
		beacon.position.set(Math.cos(a) * dist, h - 12 + 0.14, Math.sin(a) * dist);
		root.add(beacon);
	}

	return root;
}

function buildCyberDomeStage(animatedEmissives: THREE.MeshStandardMaterial[]): THREE.Group {
	const root = new THREE.Group();
	root.name = "stage_cyber_dome";
	root.add(makeSkyDome(0x04070d, 0x0c1b29, 0x04060a, true));

	const floorMat = new THREE.MeshStandardMaterial({
		color: 0x0b1019,
		roughness: 0.25,
		metalness: 0.75,
	});
	const tealGlow = new THREE.MeshStandardMaterial({
		color: 0x3ee8c8,
		emissive: new THREE.Color(0x3ee8c8),
		emissiveIntensity: 1.25,
		roughness: 0.2,
	});
	const goldGlow = new THREE.MeshStandardMaterial({
		color: 0xefcf62,
		emissive: new THREE.Color(0xefcf62),
		emissiveIntensity: 1.0,
		roughness: 0.2,
	});
	animatedEmissives.push(tealGlow, goldGlow);

	const disc = new THREE.Mesh(new THREE.CylinderGeometry(8.5, 8.8, 0.2, 48), floorMat);
	disc.position.y = -0.1;
	disc.receiveShadow = true;
	disc.userData.walkable = true;
	root.add(disc);

	// Wireframe geodesic dome vault
	const vault = new THREE.Mesh(
		new THREE.IcosahedronGeometry(26, 2),
		new THREE.MeshBasicMaterial({
			color: 0x22b3fa,
			wireframe: true,
			transparent: true,
			opacity: 0.16,
		}),
	);
	vault.userData.isSky = true;
	root.add(vault);

	// Concentric glowing data rings
	for (let r = 0; r < 3; r++) {
		const ring = new THREE.Mesh(
			new THREE.TorusGeometry(3.2 + r * 2.4, 0.025, 8, 64),
			r === 1 ? goldGlow : tealGlow,
		);
		ring.rotation.x = Math.PI / 2;
		ring.position.y = 0.008;
		root.add(ring);
	}

	// Floating perimeter holo monoliths
	const monoMat = new THREE.MeshStandardMaterial({
		color: 0x101826,
		roughness: 0.35,
		metalness: 0.85,
	});
	for (let i = 0; i < 8; i++) {
		const a = (i / 8) * Math.PI * 2;
		const mono = new THREE.Mesh(new THREE.BoxGeometry(0.6, 3.8, 0.25), monoMat);
		mono.position.set(Math.cos(a) * 9.6, 2.2 + (i % 2) * 0.5, Math.sin(a) * 9.6);
		mono.lookAt(0, mono.position.y, 0);
		root.add(mono);

		const bar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.28), i % 2 === 0 ? tealGlow : goldGlow);
		bar.position.copy(mono.position);
		bar.position.y += 1.6;
		bar.rotation.copy(mono.rotation);
		root.add(bar);
	}

	return root;
}

/**
 * Imports any 3D stage file (`.glb`, `.gltf`, `.fbx`, `.obj`) OR a zipped Stage Pack
 * (`.zip` / `.chibistage` containing `stage.json` + `stage.glb` + optional `sky.webp`)
 * into client-side IndexedDB storage.
 */
export async function importStage3DFile(file: File): Promise<{
	meta: CustomStage3DEntry;
	packMeta?: Stage3DPackMeta;
}> {
	if (file.size > MAX_STAGE_BYTES) {
		throw new Error("3D Stage file exceeds 250 MB browser limit.");
	}

	const rawBuf = await file.arrayBuffer();
	const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
	const hash = await sha12Hex(rawBuf);
	const id = `stage3d:user:${hash}`;
	const baseName = file.name.replace(/\.(glb|gltf|fbx|obj|zip|chibistage)$/i, "").trim() || "Custom Stage";

	if (ext === "zip" || ext === "chibistage") {
		const entries = unzipSync(new Uint8Array(rawBuf));
		const names = Object.keys(entries);
		const jsonKey = names.find((k) => /(?:^|\/)stage\.json$/i.test(k));
		let packMeta: Stage3DPackMeta | undefined;
		if (jsonKey) {
			packMeta = JSON.parse(new TextDecoder().decode(entries[jsonKey])) as Stage3DPackMeta;
		}
		const glbTarget = packMeta?.glb ?? "";
		const glbKey =
			(glbTarget ? names.find((k) => k.endsWith(glbTarget)) : undefined) ??
			names.find((k) => /\.glb$/i.test(k));
		if (!glbKey) {
			throw new Error("Stage Pack archive does not contain a .glb file.");
		}
		const glbBytes = entries[glbKey];
		const glbBuf = glbBytes.buffer.slice(
			glbBytes.byteOffset,
			glbBytes.byteOffset + glbBytes.byteLength,
		) as ArrayBuffer;

		let skyboxBuffer: ArrayBuffer | undefined;
		let skyboxMime: string | undefined;
		const skyTarget = packMeta?.skybox?.file;
		const skyKey = skyTarget ? names.find((k) => k.endsWith(skyTarget)) : undefined;
		if (skyKey) {
			const sb = entries[skyKey];
			skyboxBuffer = sb.buffer.slice(sb.byteOffset, sb.byteOffset + sb.byteLength) as ArrayBuffer;
			skyboxMime = /\.png$/i.test(skyKey)
				? "image/png"
				: /\.jpe?g$/i.test(skyKey)
					? "image/jpeg"
					: "image/webp";
		}

		const meta: CustomStage3DEntry = {
			id,
			name: packMeta?.name || baseName,
			game: packMeta?.game || "Stage Pack",
			format: "pack",
			bytes: glbBuf.byteLength,
			createdAt: Date.now(),
			meta: packMeta,
		};

		await saveUserStage({
			meta,
			buffer: glbBuf,
			fileName: glbKey,
			packMeta,
			skyboxBuffer,
			skyboxMime,
		});
		return { meta, packMeta };
	}

	let format: "glb" | "fbx" | "obj";
	if (ext === "glb" || ext === "gltf") format = "glb";
	else if (ext === "fbx") format = "fbx";
	else if (ext === "obj") format = "obj";
	else {
		throw new Error(
			`Unsupported 3D stage format ".${ext}". Use .glb, .gltf, .fbx, .obj, .zip, or .chibistage.`,
		);
	}

	const meta: CustomStage3DEntry = {
		id,
		name: baseName,
		game: "Custom 3D",
		format,
		bytes: rawBuf.byteLength,
		createdAt: Date.now(),
	};

	await saveUserStage({ meta, buffer: rawBuf, fileName: file.name });
	return { meta };
}

export class StageManager {
	readonly group = new THREE.Group();
	private readonly stagePivot = new THREE.Group();
	private stageRoot: THREE.Object3D | null = null;
	private skyMesh: THREE.Mesh | null = null;
	private skyTexture: THREE.Texture | null = null;
	private activeId: string | null = null;
	private activePackMeta: Stage3DPackMeta | null = null;
	private activeLibraryEntry: LibraryStageEntry | null = null;
	private usesBakedStageShader = false;
	private animatedEmissives: THREE.MeshStandardMaterial[] = [];

	// Shared uniforms for community baked-light 3D stages + equirect skybox
	private readonly dsUniforms = {
		...stageLightUniforms,
		radScale: { value: 4 },
		exposure: { value: 1 },
		shoulder: { value: 0 },
		dim: { value: 1 },
		opacity: { value: 1 },
		fogParams: { value: new THREE.Vector4(25, 85, 1, 0) },
		fogColor: { value: new THREE.Color(0x0e121c) },
		lsParams: { value: new THREE.Vector4(1, 1, 0, 0) },
		sunDir: { value: new THREE.Vector3(0.35, 0.85, 0.4).normalize() },
		sunColor: { value: new THREE.Color(0, 0, 0) },
		reflectance: { value: new THREE.Color(1, 1, 1) },
		lsBlend: { value: 0 },
		toneCorrect: { value: new THREE.Matrix4() },
		skyHaze: { value: 0.1 },
	};

	// Auto-normalized base transform for arbitrary third-party game stages
	private baseScale = 1;
	private readonly baseOffset = new THREE.Vector3();

	// Walkable surface cache for fast groundAt(x, z, maxY) raycasting
	private walkableSurfaces: WalkableSurface[] = [];
	private readonly raycaster = new THREE.Raycaster();
	private readonly rayOrigin = new THREE.Vector3();
	private readonly rayDir = new THREE.Vector3(0, -1, 0);
	private readonly tmpNormal = new THREE.Vector3();

	// Shared loaders with Draco + Meshopt support
	private readonly gltfLoader: GLTFLoader;
	private readonly dracoLoader: DRACOLoader;
	private readonly fbxLoader = new FBXLoader();
	private readonly objLoader = new OBJLoader();
	private loadToken = 0;
	private activeAbort: AbortController | null = null;

	constructor() {
		this.group.name = "EnikkStage3DHost";
		this.stagePivot.name = "EnikkStage3DPivot";
		this.group.add(this.stagePivot);

		this.dracoLoader = new DRACOLoader();
		this.dracoLoader.setDecoderPath("https://www.gstatic.com/draco/versioned/decoders/1.5.7/");
		this.gltfLoader = new GLTFLoader();
		this.gltfLoader.setDRACOLoader(this.dracoLoader);
		this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
	}

	getActiveStageId(): string | null {
		return this.activeId;
	}

	getActivePackMeta(): Stage3DPackMeta | null {
		return this.activePackMeta;
	}

	async loadStage(
		stageId: string | null,
		settings: Stage3DSettings,
		scene: THREE.Scene,
		onStatus?: (patch: Partial<Stage3DSettings>) => void,
	): Promise<Stage3DPackMeta | null> {
		const token = ++this.loadToken;
		this.activeAbort?.abort();
		this.activeAbort = null;
		this.clearStage(scene);
		this.activeId = stageId;

		if (!stageId) {
			onStatus?.({
				status: "idle",
				error: undefined,
				activeName: undefined,
				loadedBytes: undefined,
				totalBytes: undefined,
			});
			return null;
		}

		onStatus?.({
			status: "loading",
			error: undefined,
			loadedBytes: 0,
			totalBytes: 0,
		});

		try {
			if (isBuiltInStage3DId(stageId)) {
				let built: THREE.Group;
				if (stageId === "ark-concert") built = buildArkConcertStage(this.animatedEmissives);
				else if (stageId === "outpost-deck") built = buildOutpostDeckStage(this.animatedEmissives);
				else if (stageId === "starlight-rooftop") built = buildStarlightRooftopStage(this.animatedEmissives);
				else built = buildCyberDomeStage(this.animatedEmissives);

				this.stageRoot = built;
				this.baseScale = 1;
				this.baseOffset.set(0, 0, 0);
				lightStageObject(built);
				this.stagePivot.add(built);
				this.applySettings(settings, scene);
				onStatus?.({
					status: "ready",
					error: undefined,
					activeName: BUILT_IN_STAGES_3D.find((s) => s.id === stageId)?.name,
					loadedBytes: undefined,
					totalBytes: undefined,
				});
				return null;
			}

			// Community library 3D stage (streamed from the /asset-library/ proxy, never stored)
			if (isLibraryStageId(stageId)) {
				const abort = new AbortController();
				this.activeAbort = abort;
				const runtime = await fetchLibraryStage(stageId, {
					signal: abort.signal,
					onProgress: (loaded, total, name) => {
						if (token !== this.loadToken) return;
						onStatus?.({
							status: "loading",
							activeName: name,
							loadedBytes: loaded,
							totalBytes: total,
						});
					},
				});
				if (token !== this.loadToken) return null;
				if (!runtime) {
					throw new Error("Stage not found in the community library.");
				}
				const gltf = await this.gltfLoader.parseAsync(runtime.glb, "");
				const loadedObj = gltf.scene;
				if (token !== this.loadToken) {
					this.disposeObject(loadedObj);
					return null;
				}
				const packMeta = libraryStagePackMeta(runtime.entry);
				packMeta.skybox = {
					...(packMeta.skybox ?? {}),
					radius:
						runtime.entry.skyRadius && runtime.entry.skyRadius > 0
							? runtime.entry.skyRadius
							: undefined,
				};
				this.activePackMeta = packMeta;
				this.activeLibraryEntry = runtime.entry;

				// Upgrade quantized S16 UV + `_rad` baked-light meshes to the native stage shader
				const converted = await this.applyBakedStageShaders(loadedObj, gltf.parser);
				if (token !== this.loadToken) {
					this.disposeObject(loadedObj);
					return null;
				}
				this.usesBakedStageShader = converted;

				this.prepareImportedStage(loadedObj, packMeta);

				if (runtime.skybox && token === this.loadToken) {
					const skyRadius =
						runtime.entry.skyRadius && runtime.entry.skyRadius > 0
							? runtime.entry.skyRadius
							: 600;
					await this.mountEquirectSkybox(
						runtime.skybox.buffer,
						runtime.skybox.mime,
						skyRadius,
						converted,
					);
				}
				if (token !== this.loadToken) {
					this.disposeObject(loadedObj);
					return null;
				}

				this.stageRoot = loadedObj;
				lightStageObject(loadedObj);
				this.stagePivot.add(loadedObj);
				this.applySettings(settings, scene);
				onStatus?.({
					status: "ready",
					error: undefined,
					activeName: runtime.entry.name,
					loadedBytes: undefined,
					totalBytes: undefined,
				});
				return this.activePackMeta;
			}

			// User-imported 3D stage or Stage Pack from IndexedDB
			const rec = await getUserStageRecord(stageId);
			if (token !== this.loadToken) return null;
			if (!rec) {
				throw new Error("Stage file not found in local browser storage.");
			}

			let loadedObj: THREE.Object3D;
			if (rec.meta.format === "glb" || rec.meta.format === "pack") {
				const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) =>
					this.gltfLoader.parse(rec.buffer.slice(0), "", resolve, reject),
				);
				loadedObj = gltf.scene;
			} else if (rec.meta.format === "fbx") {
				loadedObj = this.fbxLoader.parse(rec.buffer.slice(0), "");
			} else {
				const text = new TextDecoder("utf-8").decode(rec.buffer);
				loadedObj = this.objLoader.parse(text);
			}

			if (token !== this.loadToken) {
				this.disposeObject(loadedObj);
				return null;
			}

			this.activePackMeta = rec.packMeta ?? null;
			this.prepareImportedStage(loadedObj, this.activePackMeta);

			if (rec.skyboxBuffer) {
				const skyRadius =
					this.activePackMeta?.skybox?.radius && this.activePackMeta.skybox.radius > 0
						? this.activePackMeta.skybox.radius
						: 140;
				await this.mountEquirectSkybox(
					rec.skyboxBuffer,
					rec.skyboxMime ?? "image/webp",
					skyRadius,
				);
			}

			this.stageRoot = loadedObj;
			lightStageObject(loadedObj);
			this.stagePivot.add(loadedObj);
			this.applySettings(settings, scene);
			onStatus?.({ status: "ready", error: undefined });
			return this.activePackMeta;
		} catch (err) {
			if (token !== this.loadToken) return null;
			if (err instanceof DOMException && err.name === "AbortError") return null;
			const message = err instanceof Error ? err.message : String(err);
			console.error("[StageManager] Failed loading 3D stage:", err);
			onStatus?.({
				status: "error",
				error: message,
				loadedBytes: undefined,
				totalBytes: undefined,
			});
			return null;
		}
	}

	/**
	 * Converts community library stage meshes (which carry quantized S16 `uv / 1024`,
	 * square-root `_rad` vertex lighting, and `extras.ds` shader hints) into
	 * `RawShaderMaterial` instances matching the original baked-light rendering pipeline.
	 */
	private async applyBakedStageShaders(
		root: THREE.Object3D,
		parser: { getDependency: (type: string, index: number) => Promise<unknown> },
	): Promise<boolean> {
		let hasBaked = false;
		const meshes: THREE.Mesh[] = [];
		root.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh)) return;
			const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
			const ds = (mat?.userData as { ds?: DsMaterialExtras } | undefined)?.ds;
			if (ds || obj.geometry?.getAttribute("_rad")) {
				hasBaked = true;
			}
			meshes.push(obj);
		});
		if (!hasBaked) return false;

		const texCache = new Map<number, Promise<THREE.Texture | null>>();
		const getRawTex = (idx: number | undefined): Promise<THREE.Texture | null> => {
			if (idx === undefined) return Promise.resolve(null);
			let p = texCache.get(idx);
			if (!p) {
				p = parser
					.getDependency("texture", idx)
					.then((res) => {
						const t = res as THREE.Texture | null;
						if (!t) return null;
						t.colorSpace = THREE.NoColorSpace;
						t.wrapS = THREE.RepeatWrapping;
						t.wrapT = THREE.RepeatWrapping;
						t.anisotropy = 4;
						t.needsUpdate = true;
						return t;
					})
					.catch(() => null);
				texCache.set(idx, p);
			}
			return p;
		};

		const buildMat = async (src: THREE.Material): Promise<THREE.RawShaderMaterial> => {
			const ds = (src.userData as { ds?: DsMaterialExtras } | undefined)?.ds ?? {};
			const std = src as THREE.MeshStandardMaterial;
			const map = std.map ?? null;
			if (map) {
				map.colorSpace = THREE.NoColorSpace;
				map.wrapS = THREE.RepeatWrapping;
				map.wrapT = THREE.RepeatWrapping;
				map.anisotropy = 4;
				map.needsUpdate = true;
			}
			const [map2, lightMap] = await Promise.all([
				getRawTex(ds.diffuse2),
				getRawTex(ds.lightmap),
			]);

			const defines: Record<string, string> = {};
			if (map) defines.HAS_MAP = "";
			if (map2) defines.HAS_MAP2 = "";
			if (lightMap) defines.HAS_LIGHTMAP = "";
			if (ds.lmAtlas) defines.LM_ATLAS = "";
			if (ds.packed) defines.PACKED = "";
			if (ds.unlit) defines.UNLIT = "";
			if (ds.blend === 1) defines.ALPHA_TEST = "";
			if ((ds.blend ?? 0) >= 2) defines.TRANSLUCENT = "";

			const dmc = ds.dmc && ds.dmc.length >= 3 ? ds.dmc : [1, 1, 1];
			const mat = new THREE.RawShaderMaterial({
				vertexShader: DS_STAGE_VERT,
				fragmentShader: DS_STAGE_FRAG,
				defines,
				uniforms: {
					...this.dsUniforms,
					map: { value: map },
					map2: { value: map2 },
					lightMap: { value: lightMap },
					dmc: { value: new THREE.Vector3(dmc[0], dmc[1], dmc[2]) },
					skyDistance: { value: ds.sky ? 1400 : 0 },
				},
				side: src.side,
				fog: false,
			});

			if (ds.blend === 2) {
				mat.transparent = true;
				mat.depthWrite = false;
			} else if (ds.blend === 4) {
				mat.transparent = true;
				mat.depthWrite = false;
				mat.blending = THREE.AdditiveBlending;
			} else if (ds.blend === 5) {
				mat.transparent = true;
				mat.depthWrite = false;
				mat.blending = THREE.SubtractiveBlending;
			}
			if (ds.sky) {
				mat.depthWrite = false;
			}
			mat.userData.ds = ds;
			mat.userData.solid = !mat.transparent && ds.blend !== 1;
			return mat;
		};

		await Promise.all(
			meshes.map(async (mesh) => {
				const oldMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
				const newMats = await Promise.all(oldMats.map((m) => buildMat(m)));
				for (const old of oldMats) {
					old.dispose();
				}
				mesh.material = Array.isArray(mesh.material) ? newMats : newMats[0];
				if (mesh.parent?.name.toLowerCase() === "skydome") {
					mesh.userData.isSky = true;
					mesh.renderOrder = -900;
					mesh.frustumCulled = false;
				}
			}),
		);

		return true;
	}

	private applyLibraryLook(entry: LibraryStageEntry, settings: Stage3DSettings): void {
		const L = entry.look;
		const u = this.dsUniforms;
		u.radScale.value = typeof L?.radScale === "number" ? L.radScale : 4;
		u.exposure.value = Math.max(0.25, Math.min(2.5, settings.exposure || 1));
		u.shoulder.value = typeof L?.shoulder === "number" ? L.shoulder : 0;
		u.dim.value = 1;
		u.opacity.value = 1;

		const rawFog = L?.fog;
		const baseNear = typeof rawFog?.near === "number" ? rawFog.near : 25;
		const baseFar = typeof rawFog?.far === "number" ? rawFog.far : 85;
		const baseMax = typeof rawFog?.max === "number" ? rawFog.max : 1;

		if (settings.fogEnabled) {
			const densityNorm = Math.max(0.05, Math.min(1, (settings.fogDensity ?? 35) / 100));
			const distMul = 0.35 / densityNorm;
			const near = baseNear * distMul;
			const far = Math.max(near + 1, baseFar * distMul);
			const fogMax = Math.max(baseMax, 0.01);
			u.fogParams.value.set(near, far, fogMax, 0);
			// RawShaderMaterial operates in gamma space: read sRGB bytes directly
			const c = new THREE.Color(settings.fogColor || "#0e121c").convertLinearToSRGB();
			u.fogColor.value.setRGB(c.r, c.g, c.b);
			u.skyHaze.value = Math.min(0.9, Math.max(0.03, (0.08 * 85) / far));
		} else {
			u.fogParams.value.set(baseNear, baseFar, 0, 0);
			const c = new THREE.Color(settings.fogColor || "#0e121c").convertLinearToSRGB();
			u.fogColor.value.setRGB(c.r, c.g, c.b);
			u.skyHaze.value = 0.03;
		}

		const S = L?.scatter;
		if (S) {
			u.lsParams.value.set(
				S.betaRay ?? 1,
				S.betaMie ?? 1,
				S.hgg ?? 0,
				S.distanceMul ?? 0,
			);
			if (S.sunDir && S.sunDir.length >= 3) {
				u.sunDir.value.set(S.sunDir[0], S.sunDir[1], S.sunDir[2]).normalize();
			}
			if (S.sunColor && S.sunColor.length >= 3) {
				u.sunColor.value.setRGB(S.sunColor[0], S.sunColor[1], S.sunColor[2]);
			}
			if (S.reflectance && S.reflectance.length >= 3) {
				u.reflectance.value.setRGB(S.reflectance[0], S.reflectance[1], S.reflectance[2]);
			}
			u.lsBlend.value = S.blend ?? 0;
		} else {
			u.lsBlend.value = 0;
		}

		if (L?.toneCorrect && L.toneCorrect.length === 4) {
			const f = L.toneCorrect.flat();
			if (f.length === 16) {
				u.toneCorrect.value.set(
					f[0], f[1], f[2], f[3],
					f[4], f[5], f[6], f[7],
					f[8], f[9], f[10], f[11],
					f[12], f[13], f[14], f[15],
				);
			} else {
				u.toneCorrect.value.identity();
			}
		} else {
			u.toneCorrect.value.identity();
		}
	}

	private async mountEquirectSkybox(
		buf: ArrayBuffer,
		mime: string,
		radius = 140,
		useHorizonHazeShader = false,
	): Promise<void> {
		const blob = new Blob([buf], { type: mime });
		const url = URL.createObjectURL(blob);
		try {
			const img = await new Promise<HTMLImageElement>((resolve, reject) => {
				const el = new Image();
				el.onload = () => resolve(el);
				el.onerror = reject;
				el.src = url;
			});
			const tex = new THREE.Texture(img);
			tex.colorSpace = useHorizonHazeShader ? THREE.NoColorSpace : THREE.SRGBColorSpace;
			tex.anisotropy = 4;
			tex.mapping = THREE.EquirectangularReflectionMapping;
			tex.needsUpdate = true;
			this.skyTexture = tex;

			const skyMat = useHorizonHazeShader
				? new THREE.RawShaderMaterial({
						vertexShader: EQUIRECT_SKY_VERT,
						fragmentShader: EQUIRECT_SKY_FRAG,
						side: THREE.BackSide,
						depthWrite: false,
						fog: false,
						uniforms: {
							...this.dsUniforms,
							skyMap: { value: tex },
						},
					})
				: new THREE.MeshBasicMaterial({
						map: tex,
						side: THREE.BackSide,
						depthWrite: false,
						fog: false,
					});

			const sky = new THREE.Mesh(
				new THREE.SphereGeometry(Math.max(10, radius), 48, 28),
				skyMat,
			);
			sky.userData.isSky = true;
			sky.renderOrder = -1000;
			sky.frustumCulled = false;
			this.skyMesh = sky;
			this.group.add(sky);
		} finally {
			URL.revokeObjectURL(url);
		}
	}

	private prepareImportedStage(root: THREE.Object3D, packMeta: Stage3DPackMeta | null): void {
		const ignoreNames = (packMeta?.grounding?.ignoreNames ?? ["skydome", "skybox", "fx_"]).map(
			(s) => s.toLowerCase(),
		);
		const skyNodeName = packMeta?.skybox?.node?.toLowerCase();

		const ignoreSkyMaterials = Boolean(
			packMeta?.grounding?.ignoreMaterials?.includes("sky"),
		);

		root.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh)) return;
			const lower = obj.name.toLowerCase();
			const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
			// Umadle stage GLBs store per-material shader hints in `extras.ds`.
			const matDs = mats
				.map(
					(m) =>
						(m?.userData as { ds?: { sky?: boolean; unlit?: boolean } } | undefined)?.ds,
				)
				.find(Boolean);
			const isSkyMaterial = Boolean(matDs?.sky);
			if (
				isSkyMaterial ||
				(skyNodeName && lower.includes(skyNodeName)) ||
				/skydome|skybox/.test(lower)
			) {
				obj.userData.isSky = true;
				obj.renderOrder = -900;
				obj.frustumCulled = false;
			}
			if (
				ignoreNames.some((tok) => lower.includes(tok)) ||
				(isSkyMaterial && ignoreSkyMaterials)
			) {
				obj.userData.ignoreGround = true;
			}
			for (const m of mats) {
				const ds = (m?.userData as { ds?: { unlit?: boolean } } | undefined)?.ds;
				if (ds?.unlit && m instanceof THREE.MeshStandardMaterial) {
					// Approximate unlit/baked materials without replacing the loaded material.
					m.emissive.set(0xffffff);
					m.emissiveMap = m.map;
					m.emissiveIntensity = 1;
					m.metalness = 0;
					m.roughness = 1;
				}
			}
			obj.receiveShadow = !obj.userData.isSky;
			// Ensure lighting works cleanly even if an imported OBJ/FBX lacked normals
			if (obj.geometry && !obj.geometry.getAttribute("normal")) {
				obj.geometry.computeVertexNormals();
			}
		});

		root.updateWorldMatrix(true, true);
		const box = new THREE.Box3();
		root.traverse((obj) => {
			if (obj instanceof THREE.Mesh && !obj.userData.isSky) {
				box.expandByObject(obj);
			}
		});
		if (box.isEmpty()) {
			this.baseScale = 1;
			this.baseOffset.set(0, 0, 0);
			return;
		}

		// If Stage Pack provides explicit scale/spawns, honor it directly!
		if (packMeta) {
			this.baseScale = packMeta.scale ?? 1;
			this.baseOffset.set(0, 0, 0);
			return;
		}

		// Zero-config heuristic normalization for arbitrary game/Sketchfab/Blender GLBs:
		// 1. cm -> m auto-scale if stage height exceeds 60 units
		const size = box.getSize(new THREE.Vector3());
		const scale = size.y > 60 ? 0.01 : size.y < 0.25 && size.y > 1e-4 ? 10 : 1;
		this.baseScale = scale;

		const scaledMin = box.min.clone().multiplyScalar(scale);
		const scaledMax = box.max.clone().multiplyScalar(scale);
		const center = scaledMin.clone().add(scaledMax).multiplyScalar(0.5);

		// 2. Recenter X/Z if world origin (0, 0) lies outside the stage bounds
		const shiftX = scaledMin.x <= 0 && scaledMax.x >= 0 ? 0 : -center.x;
		const shiftZ = scaledMin.z <= 0 && scaledMax.z >= 0 ? 0 : -center.z;

		// 3. Downward raycast around origin to snap walkable floor cleanly to y = 0
		root.scale.setScalar(scale);
		root.position.set(shiftX, 0, shiftZ);
		root.updateWorldMatrix(true, true);

		const solidMeshes: THREE.Mesh[] = [];
		root.traverse((obj) => {
			if (obj instanceof THREE.Mesh && !obj.userData.isSky && !obj.userData.ignoreGround) {
				solidMeshes.push(obj);
			}
		});

		let floorY: number | null = null;
		const probeOffsets: [number, number][] = [
			[0, 0],
			[0.5, 0],
			[-0.5, 0],
			[0, 0.5],
			[0, -0.5],
		];
		const nMat = new THREE.Matrix3();
		for (const [px, pz] of probeOffsets) {
			this.rayOrigin.set(px, scaledMax.y + 1.0, pz);
			this.raycaster.set(this.rayOrigin, this.rayDir);
			this.raycaster.far = Math.max(10, scaledMax.y - scaledMin.y + 4);
			const hits = this.raycaster.intersectObjects(solidMeshes, false);
			for (const h of hits) {
				if (!h.face) continue;
				nMat.getNormalMatrix(h.object.matrixWorld);
				this.tmpNormal.copy(h.face.normal).applyMatrix3(nMat).normalize();
				if (this.tmpNormal.y > 0.5) {
					if (floorY === null || h.point.y < floorY) {
						floorY = h.point.y;
					}
					break;
				}
			}
			if (floorY !== null) break;
		}

		const shiftY = floorY !== null ? -floorY : -scaledMin.y;
		this.baseOffset.set(shiftX, shiftY, shiftZ);
		root.scale.setScalar(1);
		root.position.set(0, 0, 0);
	}

	applySettings(settings: Stage3DSettings, scene: THREE.Scene): void {
		if (!this.stageRoot) {
			scene.fog = null;
			this.walkableSurfaces = [];
			return;
		}

		const userScale = Math.max(0.05, Math.min(20, settings.scale || 1));
		const totalScale = this.baseScale * userScale;
		this.stageRoot.scale.setScalar(totalScale);

		// Apply active spawn point if Stage Pack defines spawns
		let spawnX = 0;
		let spawnY = 0;
		let spawnZ = 0;
		let spawnYawDeg = 0;
		const spawns = this.activePackMeta?.spawns;
		if (spawns && spawns.length > 0) {
			const activeSpawn =
				spawns.find((sp) => sp.id === settings.activeSpawnId) ?? spawns[0];
			spawnX = activeSpawn.pos[0] * userScale;
			spawnY = activeSpawn.pos[1] * userScale;
			spawnZ = activeSpawn.pos[2] * userScale;
			spawnYawDeg = activeSpawn.facingDeg || 0;
		}

		this.stageRoot.position.set(
			this.baseOffset.x * userScale - spawnX,
			this.baseOffset.y * userScale - spawnY,
			this.baseOffset.z * userScale - spawnZ,
		);

		this.stagePivot.position.set(0, settings.floorOffset || 0, 0);
		this.stagePivot.rotation.set(0, ((settings.rotationY || 0) - spawnYawDeg) * DEG2RAD, 0);
		this.group.updateWorldMatrix(true, true);

		if (this.usesBakedStageShader && this.activeLibraryEntry) {
			// Baked-light stages handle exposure, fog, scattering, and tone-correction in their shader
			this.applyLibraryLook(this.activeLibraryEntry, settings);
			scene.fog = null;
		} else {
			// Stage exposure modulation on standard stage materials only (keeps chibi skin shading untouched)
			const exp = Math.max(0.25, Math.min(2.5, settings.exposure || 1));
			this.stageRoot.traverse((obj) => {
				if (!(obj instanceof THREE.Mesh) || obj.userData.isSky) return;
				const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
				for (const mat of mats) {
					if (!mat || !("color" in mat)) continue;
					const m = mat as THREE.MeshStandardMaterial;
					if (m.userData.baseColorHex === undefined) {
						m.userData.baseColorHex = m.color.getHex();
					}
					m.color.setHex(m.userData.baseColorHex).multiplyScalar(exp);
				}
			});

			// Fog
			if (settings.fogEnabled) {
				const densityNorm = Math.max(0, Math.min(100, settings.fogDensity ?? 35)) / 100;
				const fogColor = new THREE.Color(settings.fogColor || "#0e121c");
				scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.002 + densityNorm * 0.032);
			} else {
				scene.fog = null;
			}
		}

		this.rebuildWalkableSurfaces();
	}

	private rebuildWalkableSurfaces(): void {
		this.walkableSurfaces = [];
		if (!this.stageRoot) return;
		this.group.updateWorldMatrix(true, true);

		this.stageRoot.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh)) return;
			if (!obj.visible || obj.userData.isSky || obj.userData.ignoreGround) return;
			const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
			if (mat) {
				if (mat.transparent) return;
				if ((mat as THREE.MeshStandardMaterial).alphaTest > 0.05) return;
				if (mat.userData.solid === false) return;
				const uniforms = (mat as THREE.RawShaderMaterial).uniforms;
				if (uniforms?.skyDistance?.value) return;
			}
			const box = new THREE.Box3().setFromObject(obj);
			if (box.isEmpty()) return;
			const normalMatrix = new THREE.Matrix3().getNormalMatrix(obj.matrixWorld);
			this.walkableSurfaces.push({ mesh: obj, box, normalMatrix });
		});
	}

	/**
	 * Fast downward raycast onto solid 3D stage floors/platforms with ceiling guard (`maxY`)
	 * so chibis, waypoints, and props walk smoothly up ramps/steps without snapping onto roofs.
	 */
	groundAt(x: number, z: number, maxY = 3.5): number {
		if (!this.stageRoot || this.walkableSurfaces.length === 0) return 0;

		this.rayOrigin.set(x, maxY + 0.05, z);
		this.raycaster.set(this.rayOrigin, this.rayDir);
		this.raycaster.far = maxY + 6.0;

		let bestY: number | null = null;
		for (let i = 0; i < this.walkableSurfaces.length; i++) {
			const surf = this.walkableSurfaces[i];
			if (x < surf.box.min.x || x > surf.box.max.x || z < surf.box.min.z || z > surf.box.max.z) {
				continue;
			}
			if (surf.box.min.y > maxY + 0.05) continue;

			const hits = this.raycaster.intersectObject(surf.mesh, false);
			for (let j = 0; j < hits.length; j++) {
				const h = hits[j];
				if (h.point.y > maxY + 0.02 || !h.face) continue;
				this.tmpNormal.copy(h.face.normal).applyMatrix3(surf.normalMatrix).normalize();
				if (this.tmpNormal.y <= 0.7) continue; // reject steep walls (>45 deg)
				if (bestY === null || h.point.y > bestY) {
					bestY = h.point.y;
				}
				break;
			}
		}

		return bestY ?? 0;
	}

	update(timeSec: number, beatPulse: number, camera?: THREE.Camera): void {
		if (this.skyMesh && camera) {
			this.skyMesh.position.copy(camera.position);
		}
		if (this.animatedEmissives.length === 0) return;
		const pulse = 0.85 + 0.45 * beatPulse + 0.12 * Math.sin(timeSec * 2.2);
		for (let i = 0; i < this.animatedEmissives.length; i++) {
			this.animatedEmissives[i].emissiveIntensity = pulse;
		}
	}

	private disposeObject(root: THREE.Object3D): void {
		const textures = new Set<THREE.Texture>();
		root.traverse((obj) => {
			if (obj instanceof THREE.Mesh) {
				obj.geometry?.dispose();
				const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
				for (const mat of mats) {
					if (!mat) continue;
					for (const val of Object.values(mat)) {
						if (val instanceof THREE.Texture) textures.add(val);
					}
					const uniforms = (mat as THREE.RawShaderMaterial).uniforms;
					if (uniforms) {
						for (const key of ["map", "map2", "lightMap", "skyMap"]) {
							const v = uniforms[key]?.value;
							if (v instanceof THREE.Texture) textures.add(v);
						}
					}
					mat.dispose();
				}
			}
		});
		for (const tex of textures) {
			const img = tex.image as { close?: () => void } | undefined;
			if (typeof img?.close === "function") img.close();
			tex.dispose();
		}
	}

	clearStage(scene?: THREE.Scene): void {
		if (this.stageRoot) {
			this.stagePivot.remove(this.stageRoot);
			this.disposeObject(this.stageRoot);
			this.stageRoot = null;
		}
		if (this.skyMesh) {
			this.group.remove(this.skyMesh);
			this.disposeObject(this.skyMesh);
			this.skyMesh = null;
		}
		if (this.skyTexture) {
			this.skyTexture.dispose();
			this.skyTexture = null;
		}
		this.animatedEmissives = [];
		this.walkableSurfaces = [];
		this.activePackMeta = null;
		this.activeLibraryEntry = null;
		this.usesBakedStageShader = false;
		this.activeId = null;
		if (scene) scene.fog = null;
	}

	dispose(scene?: THREE.Scene): void {
		this.loadToken++;
		this.activeAbort?.abort();
		this.activeAbort = null;
		this.clearStage(scene);
		this.dracoLoader.dispose();
	}
}
