import { unzipSync } from "fflate";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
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
	ShadingMode,
	Stage3DPackMeta,
	Stage3DSettings,
	StageElementInfo,
	StageElementOverride,
	StageSceneInfo,
	Vec3,
} from "../types/studio";
import { FloorIndex, isWalkableMaterial, isWalkableMesh } from "./FloorIndex";
import { lightStageObject, STAGE_LIGHT_GLSL, stageLightUniforms } from "./StageLighting";
import { StageParticleSystem, type TextureSource } from "./StageParticleSystem";

const MAX_STAGE_BYTES = 250 * 1024 * 1024;
const DEG2RAD = Math.PI / 180;
/** Floors deeper than this below the origin are ignored by `groundAt`. */
const LOWEST_FLOOR_Y = -5.95;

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
	mainDeck.name = "mainDeck";
	root.add(mainDeck);

	// Glowing perimeter ring at y = 0.005
	const rimRing = new THREE.Mesh(new THREE.TorusGeometry(5.55, 0.045, 10, 64), trimGold);
	rimRing.rotation.x = Math.PI / 2;
	rimRing.position.set(0, 0.01, 0);
	rimRing.name = "rimRing";
	root.add(rimRing);

	// Rear raised riser step (y = 0.32 walkable!)
	const riser = new THREE.Mesh(new THREE.BoxGeometry(6.8, 0.32, 2.2), deckMat);
	riser.position.set(0, 0.16, -3.5);
	riser.receiveShadow = true;
	riser.castShadow = true;
	riser.userData.walkable = true;
	riser.name = "riser";
	root.add(riser);

	const riserStrip = new THREE.Mesh(new THREE.BoxGeometry(6.82, 0.05, 0.06), trimCyan);
	riserStrip.position.set(0, 0.31, -2.4);
	riserStrip.name = "riserStrip";
	root.add(riserStrip);

	// Overhead curved concert truss arch
	const arch = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.14, 10, 40, Math.PI), darkMetal);
	arch.position.set(0, 0, -2.2);
	arch.name = "arch";
	root.add(arch);

	const archGlow = new THREE.Mesh(new THREE.TorusGeometry(5.22, 0.035, 8, 40, Math.PI), trimCyan);
	archGlow.position.set(0, 0, -2.16);
	archGlow.name = "archGlow";
	root.add(archGlow);

	// 4 side truss pillars & speaker stacks
	for (const side of [-1, 1]) {
		const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.32, 5.2, 0.32), darkMetal);
		pillar.position.set(side * 5.2, 2.6, -2.2);
		pillar.name = "pillar";
		root.add(pillar);

		const speaker = new THREE.Mesh(new THREE.BoxGeometry(1.1, 2.2, 0.9), darkMetal);
		speaker.position.set(side * 4.2, 1.1, -3.4);
		speaker.name = "speaker";
		root.add(speaker);

		const wooferRing = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.03, 8, 24), trimGold);
		wooferRing.position.set(side * 4.2, 1.5, -2.93);
		wooferRing.name = "wooferRing";
		root.add(wooferRing);

		const wooferRing2 = wooferRing.clone();
		wooferRing2.position.y = 0.65;
		wooferRing2.name = "Woofer Ring";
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
	arenaFloor.name = "arenaFloor";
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
	pad.name = "pad";
	root.add(pad);

	// Inner tactical ring markings
	const innerRing = new THREE.Mesh(new THREE.RingGeometry(2.3, 2.42, 48), goldMat);
	innerRing.rotation.x = -Math.PI / 2;
	innerRing.position.y = 0.004;
	innerRing.name = "innerRing";
	root.add(innerRing);

	// 6 perimeter command pylons + holographic barrier rails
	for (let i = 0; i < 8; i++) {
		const ang = (i * Math.PI) / 4 + Math.PI / 8;
		const px = Math.cos(ang) * 6.35;
		const pz = Math.sin(ang) * 6.35;
		const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.45, 0.42), slateMat);
		pylon.position.set(px, 0.725, pz);
		pylon.rotation.y = -ang;
		pylon.name = "pylon";
		root.add(pylon);

		const cap = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.08, 0.46), goldMat);
		cap.position.set(px, 1.48, pz);
		cap.rotation.y = -ang;
		cap.name = "cap";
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
			rail.name = "rail";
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
		b.name = "Tower";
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
	slab.name = "slab";
	root.add(slab);

	// Helipad circle + H marking
	const padCircle = new THREE.Mesh(new THREE.RingGeometry(2.55, 2.72, 48), neonPink);
	padCircle.rotation.x = -Math.PI / 2;
	padCircle.position.y = 0.005;
	padCircle.name = "padCircle";
	root.add(padCircle);

	// Low concrete parapet walls around back & sides
	const backWall = new THREE.Mesh(new THREE.BoxGeometry(12, 0.85, 0.45), wallMat);
	backWall.position.set(0, 0.425, -5.78);
	backWall.name = "backWall";
	root.add(backWall);

	const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.85, 11.6), wallMat);
	leftWall.position.set(-5.78, 0.425, 0);
	leftWall.name = "leftWall";
	root.add(leftWall);

	const rightWall = leftWall.clone();
	rightWall.position.x = 5.78;
	rightWall.name = "rightWall";
	root.add(rightWall);

	// Glowing rooftop neon strip along back parapet
	const backNeon = new THREE.Mesh(new THREE.BoxGeometry(11.4, 0.06, 0.06), neonCyan);
	backNeon.position.set(0, 0.86, -5.54);
	backNeon.name = "backNeon";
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
		tower.name = "tower";
		root.add(tower);

		const beacon = new THREE.Mesh(
			new THREE.BoxGeometry(w * 0.72, 0.22, w * 0.72),
			i % 2 === 0 ? neonPink : neonCyan,
		);
		beacon.position.set(Math.cos(a) * dist, h - 12 + 0.14, Math.sin(a) * dist);
		beacon.name = "beacon";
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
	disc.name = "disc";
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
		ring.name = "ring";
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
		mono.name = "Monolith";
		root.add(mono);

		const bar = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.28), i % 2 === 0 ? tealGlow : goldGlow);
		bar.position.copy(mono.position);
		bar.position.y += 1.6;
		bar.rotation.copy(mono.rotation);
		bar.name = "Glow Bar";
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

interface RestTransform {
	position: THREE.Vector3;
	quaternion: THREE.Quaternion;
	scale: THREE.Vector3;
}

export interface ExtractedStageElement {
	root: THREE.Group;
	name: string;
	fileName: string;
	worldPosition: Vec3;
	isHumanoid: boolean;
	dispose: () => void;
}

interface StageElement {
	info: StageElementInfo;
	sourceNode: THREE.Object3D;
	offset: THREE.Group;
	mixer: THREE.AnimationMixer | null;
	clips: THREE.AnimationClip[];
	override?: StageElementOverride;
	restPose: Map<THREE.Object3D, RestTransform>;
	// The floor index examines meshes individually, even under hidden groups.
	groundMeshes: THREE.Mesh[];
}

interface StageScene {
	info: StageSceneInfo;
	group: THREE.Object3D;
}

function isTimelineHub(node: THREE.Object3D | null): boolean {
	return Boolean(node && /^timeline(?:[_ -](?:interaction|cinematic))?$/i.test(node.name));
}

function sceneLabel(rawName: string): string {
	const stripped = rawName
		.replace(/^.*?\btimeline[_ -]+/i, "")
		.replace(/^anim[_ -]+/i, "")
		.replace(/(?:[_ -]var)+$/i, "");
	const formatted = (stripped || rawName)
		.replace(/[_-]+/g, " ")
		.replace(/([a-z])([A-Z])/g, "$1 $2")
		.replace(/([a-zA-Z])(\d+)/g, "$1 $2")
		.replace(/\s+/g, " ")
		.trim()
		.replace(/\b[a-z]/g, (c) => c.toUpperCase());
	return formatted || "Scene";
}

function findSceneGroupAncestor(node: THREE.Object3D, root: THREE.Object3D): THREE.Object3D | null {
	let found: THREE.Object3D | null = null;
	for (let cur = node.parent; cur && cur !== root; cur = cur.parent) {
		if (isTimelineHub(cur.parent)) {
			return cur;
		}
		if (!found && /(?:^|[_ -])timeline[_ -]/i.test(cur.name)) {
			found = cur;
		}
	}
	return found;
}

function extractActorTokens(node: THREE.Object3D): string[] {
	const tokens = new Set<string>();
	node.traverse((obj) => {
		if (!(obj instanceof THREE.SkinnedMesh)) return;
		const nm = String(obj.userData?.name || obj.name || "");
		const m = nm.match(/\b(c\d{3,4}|field[_ -]npc[_ -][a-z]+[_ -]\d+)\b/i);
		if (m) {
			tokens.add(m[1].toLowerCase().replace(/[\s-]+/g, "_"));
		} else {
			const base = nm
				.toLowerCase()
				.replace(/(?:[_ -](?:skin|var|new|\d+))+$/g, "")
				.trim();
			if (base) tokens.add(`mesh:${base}`);
		}
	});
	return Array.from(tokens);
}

const MAX_STATIC_ELEMENTS = 80;

function isStageContainer(node: THREE.Object3D): boolean {
	return /^(?:animation[s]?|timeline[_ -]?interaction|scene|root|world|stage|props|objects|characters|environment|map)(?:[_ .-].*|\d*)$/i.test(node.name);
}

function elementLabel(name: string): string {
	return name.replace(/(?:[_. -](?:var|baked|\d+))+$/i, "")
		.replace(/[_-]+/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").trim()
		.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

function insertGroup(nodes: THREE.Object3D[]): THREE.Group {
	const parent = nodes[0].parent!;
	const index = parent.children.indexOf(nodes[0]);
	const group = new THREE.Group();
	group.add(...nodes);
	parent.add(group);
	parent.children.pop();
	parent.children.splice(index, 0, group);
	return group;
}

/** GLTF can export a skeleton alongside its meshes, even at scene level. Keep
 * only their related branches together, without taking over the whole stage. */
function groupStageSkins(root: THREE.Object3D): Map<THREE.Object3D, string> {
	// A character can use several meshes and several overlapping bone palettes.
	// Merge those palettes before inserting groups to avoid chains of nested rigs.
	const palettes = new Map<THREE.Bone, Set<THREE.Object3D>>();
	root.traverse((node) => {
		if (!(node instanceof THREE.SkinnedMesh) || !node.skeleton?.bones.length) return;
		const parts = new Set<THREE.Object3D>([node, ...node.skeleton.bones]);
		const shared = new Set(node.skeleton.bones.map((bone) => palettes.get(bone)));
		for (const other of shared) other?.forEach((part) => parts.add(part));
		for (const part of parts) if (part instanceof THREE.Bone) palettes.set(part, parts);
	});
	const rigs = new Map<THREE.Object3D, string>();
	for (const nodes of new Set(palettes.values())) {
		const mesh = nodes.values().next().value!;
		// Descend to the lowest common ancestor, retaining the branches below it.
		let parent = root;
		const branches = new Set<THREE.Object3D>();
		while (true) {
			branches.clear();
			for (let node of nodes) {
				while (node.parent && node.parent !== parent) node = node.parent;
				if (node.parent === parent) branches.add(node);
			}
			if (branches.size !== 1 || nodes.has(parent)) break;
			parent = branches.values().next().value!;
		}
		if (!branches.size) continue;
		if (!nodes.has(parent) && (parent === root || isStageContainer(parent) || parent.children.length > branches.size)) {
			const parts = parent.children.filter((node) => branches.has(node));
			const group = insertGroup(parts);
			rigs.set(group, mesh.name || "Character");
		} else {
			rigs.set(parent, parent.name || mesh.name || "Character");
		}
	}
	return rigs;
}

function playClips(mixer: THREE.AnimationMixer, clips: THREE.AnimationClip[], name: string | null): void {
	mixer.stopAllAction();
	if (name === "__rest__") return;
	for (const clip of clips) {
		if (name !== null && clip.name !== name) continue;
		const action = mixer.clipAction(clip).setLoop(THREE.LoopRepeat, Infinity);
		// A single key at time zero is a fixed pose. Never divide by zero when looping.
		action.paused = clip.duration === 0;
		action.play();
	}
	mixer.setTime(0);
}

export class StageManager {
	private readonly elements = new Map<string, StageElement>();
	private readonly elementIds = new Map<THREE.Object3D, string>();
	private readonly scenes = new Map<string, StageScene>();
	private appliedSceneId: string | null = null;
	private animPlaying = true;
	private animSpeed = 1;
	private onStatus?: (patch: Partial<Stage3DSettings>) => void;
	readonly group = new THREE.Group();
	private readonly stagePivot = new THREE.Group();
	private stageRoot: THREE.Object3D | null = null;
	private stageMixer: THREE.AnimationMixer | null = null;
	private stageParticles: StageParticleSystem | null = null;
	private readonly stageColors = new Map<THREE.Color, THREE.Color>();
	private skyMesh: THREE.Mesh | null = null;
	private skyTexture: THREE.Texture | null = null;
	private activeId: string | null = null;
	private activePackMeta: Stage3DPackMeta | null = null;
	private activeLibraryEntry: LibraryStageEntry | null = null;
	private usesBakedStageShader = false;
	private activeShadingMode: ShadingMode = "unlit";
	private appliedShadingRoot: THREE.Object3D | null = null;
	private appliedShadingMode: ShadingMode | null = null;
	private lastFloorSig: string | null = null;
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

	// Spatial index of walkable floors behind groundAt(x, z, maxY)
	private readonly floorIndex = new FloorIndex();

	// Floor probing while normalizing an imported stage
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
		this.clearStage(scene);
		const token = this.loadToken;
		this.activeId = stageId;
		this.onStatus = onStatus;

		if (!stageId) {
			onStatus?.({
				status: "idle",
				discoveredElements: [],
				discoveredScenes: [],
				error: undefined,
				activeName: undefined,
				loadedBytes: undefined,
				totalBytes: undefined,
			});
			return null;
		}

		onStatus?.({
			status: "loading",
			discoveredElements: [],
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
				this.discoverStageElements(built, []);
				this.attachStage(built);
				this.applySettings(settings, scene);
				onStatus?.({
					status: "ready",
					discoveredElements: this.discoveredElements,
			discoveredScenes: this.discoveredScenes,
			...(this.recommendedSceneId(settings) ? { activeSceneId: this.recommendedSceneId(settings) } : {}),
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
				const particles = await StageParticleSystem.fromScene(loadedObj, gltf.parser);
				if (token !== this.loadToken) {
					particles?.dispose();
					this.disposeObject(loadedObj);
					return null;
				}

				this.mountImportedStage(loadedObj, gltf.animations, particles);
				this.applySettings(settings, scene);
				onStatus?.({
					status: "ready",
					discoveredElements: this.discoveredElements,
			discoveredScenes: this.discoveredScenes,
			...(this.recommendedSceneId(settings) ? { activeSceneId: this.recommendedSceneId(settings) } : {}),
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
			let animations: THREE.AnimationClip[] = [];
			let parser: TextureSource | null = null;
			if (rec.meta.format === "glb" || rec.meta.format === "pack") {
				const gltf = await this.gltfLoader.parseAsync(rec.buffer.slice(0), "");
				loadedObj = gltf.scene;
				animations = gltf.animations;
				parser = gltf.parser;
			} else if (rec.meta.format === "fbx") {
				loadedObj = this.fbxLoader.parse(rec.buffer.slice(0), "");
				animations = loadedObj.animations;
			} else {
				const text = new TextDecoder("utf-8").decode(rec.buffer);
				loadedObj = this.objLoader.parse(text);
			}

			if (token !== this.loadToken) {
				this.disposeObject(loadedObj);
				return null;
			}

			this.activePackMeta = rec.packMeta ?? null;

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
				if (token !== this.loadToken) {
					this.disposeObject(loadedObj);
					return null;
				}
			}

			const particles = await StageParticleSystem.fromScene(loadedObj, parser);
			if (token !== this.loadToken) {
				particles?.dispose();
				this.disposeObject(loadedObj);
				return null;
			}

			this.mountImportedStage(loadedObj, animations, particles);
			this.applySettings(settings, scene);
			const recScene = this.recommendedSceneId(settings);
		if (recScene) {
			this.applyElementOverrides({ ...settings, activeSceneId: recScene });
		}
		onStatus?.({
			status: "ready",
			error: undefined,
			discoveredElements: this.discoveredElements,
			discoveredScenes: this.discoveredScenes,
			...(recScene ? { activeSceneId: recScene } : {}),
		});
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
		const meshes: THREE.Mesh[] = [];
		root.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh)) return;
			// The baked vertex shader has no skinning or morph-target support. Keep
			// native glTF shaders on deforming meshes and ordinary overlays in mixed stages.
			if (obj instanceof THREE.SkinnedMesh || obj.morphTargetInfluences?.length) return;
			const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
			if (mats.some((m) => (m.transparent || m.alphaTest > 0) && m.userData.ds?.blend == null)) return;
			if (obj.geometry.getAttribute("_rad") || mats.some((m) => m.userData.ds)) {
				meshes.push(obj);
			}
		});
		if (!meshes.length) return false;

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

	private discoverStageElements(root: THREE.Object3D, animations: THREE.AnimationClip[]): void {
		const rigs = groupStageSkins(root);
		const rigAncestors = new Set<THREE.Object3D>();
		for (const rigNode of rigs.keys()) {
			for (let p = rigNode.parent; p && p !== root; p = p.parent) {
				if (!rigs.has(p)) rigAncestors.add(p);
			}
		}
		const targets = new Map<THREE.KeyframeTrack, THREE.Object3D>();
		const animated = new Set<THREE.Object3D>();
		const targeted = new Set<THREE.Object3D>();
		const sky = new Set<THREE.Object3D>();
		const names = new Map<string, THREE.Object3D>();
		root.traverse((node) => {
			if (node.name && !names.has(node.name)) names.set(node.name, node);
			names.set(node.uuid, node);
			if (node.userData.isSky || /sky[_ -]?(box|dome)/i.test(node.name)) {
				for (let n: THREE.Object3D | null = node; n; n = n.parent) sky.add(n);
			}
		});
		for (const clip of animations) {
			for (const track of clip.tracks) {
				const { nodeName } = THREE.PropertyBinding.parseTrackName(track.name);
				const target = nodeName ? names.get(nodeName) : root;
				if (!target) continue;
				targets.set(track, target);
				targeted.add(target);
				for (let n: THREE.Object3D | null = target; n && !animated.has(n); n = n.parent) animated.add(n);
			}
		}

		// Choose a disjoint cut through the scene tree before changing any parents.
		const candidates: THREE.Object3D[] = [];
		const collect = (node: THREE.Object3D) => {
			if (node.userData.isSky || /sky[_ -]?(box|dome)/i.test(node.name)) return;
			const container = !rigs.has(node) && !(node instanceof THREE.Mesh) && (
				rigAncestors.has(node) || isStageContainer(node) || (!targeted.has(node) && (
					!node.name || node.children.length > 32 || node.children.some(isStageContainer) ||
					(node.parent === root && root.children.length === 1 && node.children.length > 1 &&
						node.children.some((child) => animated.has(child)))
				))
			);
			if (container || sky.has(node)) node.children.forEach(collect);
			else candidates.push(node);
		};
		root.children.forEach(collect);
		const owners = new Map<THREE.Object3D, StageElement>();
		const labels = new Map<string, StageElementInfo[]>();
		const sceneGroups = new Map<THREE.Object3D, { elements: StageElement[]; tokens: Set<string> }>();
		let staticCount = 0;
		for (const node of candidates) {
			if (!animated.has(node) && staticCount >= MAX_STATIC_ELEMENTS) continue;
			const meshes: THREE.Mesh[] = [];
			node.traverse((child) => {
				if (child instanceof THREE.Mesh) meshes.push(child);
			});
			if (!meshes.length) continue;
			const sceneGroup = findSceneGroupAncestor(node, root);
			const rawName = rigs.get(node) || node.name || meshes[0].name || meshes[0].geometry.type.replace(/Geometry$/, "");
			const name = elementLabel(rawName) || "Object";
			const slug = name.toLowerCase().replace(/\s+/g, "-");
			const siblings = labels.get(slug) ?? [];
			const id = `element-${slug}-${siblings.length + 1}`;
			const skinned = meshes.some((mesh) => mesh instanceof THREE.SkinnedMesh);
			let humanoid = false;
			if (skinned) {
				node.traverse((child) => {
					if (
						!humanoid &&
						(child as THREE.Bone).isBone &&
						/^(?:bip0*(?:1|2)(?:[\s_-]|$)|.*(?:pelvis|hips))/i.test(
							String(child.userData?.name || child.name || ""),
						)
					) {
						humanoid = true;
					}
				});
			}
			const info: StageElementInfo = {
				id, name, animated: animated.has(node),
				kind: animated.has(node) ? "animated" : node instanceof THREE.Mesh ? "prop" : "group",
				clipNames: [], duration: 0, meshCount: meshes.length,
				skinned,
				humanoid,
			};
			if (!info.animated) staticCount++;
			siblings.push(info);
			labels.set(slug, siblings);
			const restPose = new Map<THREE.Object3D, RestTransform>();
			node.traverse((child) => {
				restPose.set(child, {
					position: child.position.clone(),
					quaternion: child.quaternion.clone(),
					scale: child.scale.clone(),
				});
			});
			const offset = insertGroup([node]);
			const element: StageElement = {
				info, sourceNode: node, offset, clips: [], mixer: null, restPose,
				groundMeshes: meshes.filter((mesh) => !mesh.userData.ignoreGround),
			};
			this.elements.set(id, element);
			this.elementIds.set(offset, id);
			if (info.animated) node.traverse((child) => owners.set(child, element));
			if (sceneGroup) {
				let rec = sceneGroups.get(sceneGroup);
				if (!rec) {
					rec = { elements: [], tokens: new Set<string>() };
					sceneGroups.set(sceneGroup, rec);
				}
				rec.elements.push(element);
				for (const tok of extractActorTokens(node)) rec.tokens.add(tok);
			}
		}
		for (const siblings of labels.values()) {
			if (siblings.length > 1) siblings.forEach((info, i) => { info.name += ` #${i + 1}`; });
		}

		// Register multi-scene / story-vignette groups when a stage has 2+ non-empty timeline scenes
		if (sceneGroups.size >= 2) {
			const tokenSceneCounts = new Map<string, number>();
			for (const { tokens } of sceneGroups.values()) {
				for (const tok of tokens) {
					tokenSceneCounts.set(tok, (tokenSceneCounts.get(tok) ?? 0) + 1);
				}
			}
			const sceneSlugs = new Map<string, StageSceneInfo[]>();
			const pending: { group: THREE.Object3D; info: StageSceneInfo; tokens: Set<string>; order: number }[] = [];
			let order = 0;
			for (const [group, { elements: sceneEls, tokens }] of sceneGroups) {
				const name = sceneLabel(group.name || `Scene ${order + 1}`);
				const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "scene";
				const dup = sceneSlugs.get(slug) ?? [];
				const id = `scene-${slug}-${dup.length + 1}`;
				const hasOverlap = Array.from(tokens).some((tok) => (tokenSceneCounts.get(tok) ?? 0) > 1);
				const info: StageSceneInfo = {
					id,
					name,
					elementIds: sceneEls.map((e) => e.info.id),
					actorCount: sceneEls.filter((e) => e.info.skinned).length,
					hasOverlap,
					defaultInDedup: false,
				};
				for (const el of sceneEls) el.info.sceneId = id;
				dup.push(info);
				sceneSlugs.set(slug, dup);
				pending.push({ group, info, tokens, order: order++ });
			}
			for (const dup of sceneSlugs.values()) {
				if (dup.length > 1) dup.forEach((info, i) => { info.name += ` #${i + 1}`; });
			}
			// Greedily pick non-overlapping scenes for the default "No Dupes" view, preferring
			// headline shows (cinematic, bunnygirl, concert, cooking, party) and richer casts.
			const priority = (s: { info: StageSceneInfo; order: number }): number => {
				const hero = /\b(cinematic|bunnygirl|concert|cooking|party|dance)\b/i.test(s.info.name) ? 100 : 0;
				return hero + s.info.actorCount * 2;
			};
			const claimed = new Set<string>();
			for (const item of [...pending].sort((a, b) => priority(b) - priority(a) || a.order - b.order)) {
				const conflicts = Array.from(item.tokens).some((tok) => claimed.has(tok));
				if (!conflicts) {
					item.info.defaultInDedup = true;
					for (const tok of item.tokens) claimed.add(tok);
				}
			}
			for (const item of pending) {
				this.scenes.set(item.info.id, { info: item.info, group: item.group });
			}
		}

		// A single exported timeline can contain several unrelated actors. Share
		// immutable tracks, preserving the original duration and interpolation.
		const fallback: THREE.AnimationClip[] = [];
		const usedNames = new Set<string>(["__rest__"]);
		animations.forEach((clip, index) => {
			const base = clip.name || `Clip ${index + 1}`;
			let name = base;
			for (let n = 2; usedNames.has(name); n++) name = `${base} #${n}`;
			usedNames.add(name);
			const parts = new Map<StageElement | undefined, THREE.KeyframeTrack[]>();
			for (const track of clip.tracks) {
				const owner = owners.get(targets.get(track) ?? root);
				const tracks = parts.get(owner) ?? [];
				tracks.push(track);
				parts.set(owner, tracks);
			}
			for (const [owner, tracks] of parts) {
				const part = new THREE.AnimationClip(name, clip.duration, tracks, clip.blendMode);
				if (!owner) fallback.push(part);
				else {
					owner.clips.push(part);
					owner.info.clipNames.push(name);
					owner.info.duration = Math.max(owner.info.duration, clip.duration);
				}
			}
		});
		if (fallback.length) {
			this.stageMixer = new THREE.AnimationMixer(root);
			playClips(this.stageMixer, fallback, null);
		}
		for (const el of this.elements.values()) {
			if (!el.clips.length) continue;
			el.mixer = new THREE.AnimationMixer(el.offset);
			playClips(el.mixer, el.clips, null);
		}

		// Place the gizmo at the first pose's center. Equal and opposite translations
		// leave the authored transforms (including animated translations) untouched.
		root.updateMatrixWorld(true);
		for (const { offset } of this.elements.values()) {
			const box = new THREE.Box3().setFromObject(offset);
			if (box.isEmpty()) continue;
			const center = offset.worldToLocal(box.getCenter(new THREE.Vector3()));
			if (!center.lengthSq()) continue;
			insertGroup([offset]).position.copy(center);
			insertGroup([...offset.children]).position.copy(center).negate();
		}
	}

	private get discoveredElements(): StageElementInfo[] {
		return Array.from(this.elements.values(), (el) => el.info);
	}

	private get discoveredScenes(): StageSceneInfo[] {
		return Array.from(this.scenes.values(), (sc) => sc.info);
	}

	private recommendedSceneId(settings: Stage3DSettings): string | null {
		if (settings.activeSceneId) return null;
		if (this.scenes.size < 2) return null;
		const hasAnyOverlap = Array.from(this.scenes.values()).some((s) => s.info.hasOverlap);
		return hasAnyOverlap ? "__dedup__" : "__all__";
	}

	getSceneWorldBounds(sceneId: string): THREE.Box3 | null {
		const sc = this.scenes.get(sceneId);
		if (!sc) return null;
		const prevVis = sc.group.visible;
		sc.group.visible = true;
		sc.group.updateWorldMatrix(true, true);
		const box = new THREE.Box3().setFromObject(sc.group, true);
		sc.group.visible = prevVis;
		return box.isEmpty() ? null : box;
	}

	getElementObject(elementId: string): THREE.Object3D | null {
		return this.elements.get(elementId)?.offset ?? null;
	}

	getElementWorldBounds(elementId: string): THREE.Box3 | null {
		const obj = this.getElementObject(elementId);
		if (!obj) return null;
		obj.updateWorldMatrix(true, false);
		obj.updateMatrixWorld(true); // refresh SkinnedMesh.bindMatrixInverse too
		const box = new THREE.Box3().setFromObject(obj, true);
		return box.isEmpty() ? null : box;
	}

	findElementIdForObject(obj: THREE.Object3D | null): string | null {
		for (let node = obj; node; node = node.parent) {
			const id = this.elementIds.get(node);
			if (id) return id;
		}
		return null;
	}

	/**
	 * Clones a single discovered stage element into a standalone, origin-centered scene
	 * ready for GLB download or loading into a playable dancer slot.
	 * Skinned characters are restored to their true symmetric bind pose from `boneInverses`
	 * with baked stage ground-shadow discs stripped so dance retargeting works cleanly.
	 */
	extractElementForExport(elementId: string): ExtractedStageElement | null {
		const el = this.elements.get(elementId);
		if (!el) return null;

		const bounds = this.getElementWorldBounds(elementId);
		const worldPosition: Vec3 = bounds
			? [
					(bounds.min.x + bounds.max.x) * 0.5,
					bounds.min.y,
					(bounds.min.z + bounds.max.z) * 0.5,
				]
			: [0, 0, 0];

		const cloned = SkeletonUtils.clone(el.sourceNode);
		cloned.visible = true;

		// Restore initial authored local transforms by walking original & clone in lockstep
		const applyRestLockstep = (src: THREE.Object3D, dst: THREE.Object3D): void => {
			const rest = el.restPose.get(src);
			if (rest) {
				dst.position.copy(rest.position);
				dst.quaternion.copy(rest.quaternion);
				dst.scale.copy(rest.scale);
			}
			const count = Math.min(src.children.length, dst.children.length);
			for (let i = 0; i < count; i++) {
				applyRestLockstep(src.children[i], dst.children[i]);
			}
		};
		applyRestLockstep(el.sourceNode, cloned);

		// Clone materials and normalize quantized int16 baked UVs (/ 1024) for standard glTF export
		const tempMaterials: THREE.Material[] = [];
		const tempGeometries: THREE.BufferGeometry[] = [];
		const cloneMat = (mat: THREE.Material): THREE.Material => {
			const copy = mat.clone();
			if ("color" in mat && (mat as THREE.MeshStandardMaterial).color instanceof THREE.Color) {
				const base = this.stageColors.get((mat as THREE.MeshStandardMaterial).color);
				if (base && "color" in copy) {
					(copy as THREE.MeshStandardMaterial).color.copy(base);
				}
			}
			if ("wireframe" in copy) {
				(copy as THREE.MeshStandardMaterial).wireframe = false;
			}
			tempMaterials.push(copy);
			return copy;
		};
		cloned.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh)) return;
			obj.material = Array.isArray(obj.material)
				? obj.material.map(cloneMat)
				: cloneMat(obj.material);
			const geom = obj.geometry;
			if (geom) {
				const uvAttr = geom.getAttribute("uv");
				const uv1Attr = geom.getAttribute("uv1");
				const needsUvFix = (a: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined) =>
					Boolean(a && (a.array instanceof Int16Array || (a.array instanceof Uint16Array && !a.normalized)));
				if (needsUvFix(uvAttr) || needsUvFix(uv1Attr)) {
					const clonedGeom = geom.clone();
					for (const attrName of ["uv", "uv1"] as const) {
						const a = clonedGeom.getAttribute(attrName);
						if (!needsUvFix(a) || !a) continue;
						const out = new Float32Array(a.count * a.itemSize);
						for (let i = 0; i < a.count; i++) {
							for (let k = 0; k < a.itemSize; k++) {
								const v = k === 0 ? a.getX(i) : k === 1 ? a.getY(i) : a.getZ(i);
								out[i * a.itemSize + k] = v / 1024;
							}
						}
						clonedGeom.setAttribute(attrName, new THREE.BufferAttribute(out, a.itemSize));
					}
					obj.geometry = clonedGeom;
					tempGeometries.push(clonedGeom);
				}
			}
		});

		// Preserve ancestor rotation & scale up to stageRoot (skipping user gizmo offsetGroup)
		// and preserve el.sourceNode's own rest rotation & scale, stripping only translation.
		const ancChain: THREE.Object3D[] = [];
		for (let cur = el.sourceNode.parent; cur && cur !== this.stageRoot; cur = cur.parent) {
			if (cur === el.offset) continue;
			ancChain.push(cur);
		}
		const ancMat = new THREE.Matrix4();
		const stepMat = new THREE.Matrix4();
		for (let i = ancChain.length - 1; i >= 0; i--) {
			const node = ancChain[i];
			stepMat.compose(node.position, node.quaternion, node.scale);
			ancMat.multiply(stepMat);
		}
		const ancPos = new THREE.Vector3();
		const ancQuat = new THREE.Quaternion();
		const ancScale = new THREE.Vector3(1, 1, 1);
		ancMat.decompose(ancPos, ancQuat, ancScale);

		cloned.position.set(0, 0, 0);
		const orientGroup = new THREE.Group();
		orientGroup.quaternion.copy(ancQuat);
		orientGroup.scale.copy(ancScale);
		orientGroup.add(cloned);

		const exportRoot = new THREE.Group();
		exportRoot.name = el.info.name;
		exportRoot.add(orientGroup);
		exportRoot.updateMatrixWorld(true);

		const nodeName = (n: THREE.Object3D): string =>
			typeof n.userData?.name === "string" && n.userData.name.length > 0 ? n.userData.name : n.name;

		// Restore original un-suffixed glTF node names (e.g. "Bip001 Pelvis" instead of "Bip001_Pelvis_4")
		cloned.traverse((obj) => {
			const clean = nodeName(obj);
			if (clean) obj.name = clean;
		});

		const skinnedMeshes: THREE.SkinnedMesh[] = [];
		let isHumanoid = false;
		cloned.traverse((obj) => {
			if (obj instanceof THREE.SkinnedMesh && obj.skeleton?.bones.length) {
				skinnedMeshes.push(obj);
			}
			if (
				(obj as THREE.Bone).isBone &&
				/^(?:bip0*(?:1|2)(?:[\s_-]|$)|.*(?:pelvis|hips))/i.test(nodeName(obj))
			) {
				isHumanoid = true;
			}
		});

		if (skinnedMeshes.length > 0) {
			// Strip baked ground-shadow discs (e.g. ground_var) from extracted characters
			const hasSkinnedOrBone = (n: THREE.Object3D): boolean => {
				if (n instanceof THREE.SkinnedMesh || (n as THREE.Bone).isBone) return true;
				return n.children.some(hasSkinnedOrBone);
			};
			const toRemove: THREE.Object3D[] = [];
			cloned.traverse((obj) => {
				if (obj === cloned) return;
				if (/^(?:ground(?:_var)?|.*shadow.*)$/i.test(nodeName(obj)) && !hasSkinnedOrBone(obj)) {
					toRemove.push(obj);
				}
			});
			for (const rem of toRemove) rem.parent?.remove(rem);

			// Restore exact symmetric bind pose from SkinnedMesh inverseBindMatrices & bindMatrix
			// so characters captured mid-performance (glTF or FBX) retarget cleanly onto dances.
			// Formula: boneWorld = sm.matrixWorld * inv(sm.bindMatrix) * inv(boneInverses[i]).
			const bindWorld = new Map<THREE.Object3D, THREE.Matrix4>();
			const tmpInv = new THREE.Matrix4();
			const smBindInv = new THREE.Matrix4();
			const smMeshToBind = new THREE.Matrix4();
			for (const sm of skinnedMeshes) {
				smBindInv.copy(sm.bindMatrix).invert();
				smMeshToBind.multiplyMatrices(sm.matrixWorld, smBindInv);
				const { bones, boneInverses } = sm.skeleton;
				for (let i = 0; i < bones.length; i++) {
					const bone = bones[i];
					const inv = boneInverses[i];
					if (!bone || !inv || bindWorld.has(bone)) continue;
					tmpInv.copy(inv).invert();
					bindWorld.set(bone, new THREE.Matrix4().multiplyMatrices(smMeshToBind, tmpInv));
				}
			}

			// Place any unskinned Bip001 root upright at its Pelvis child's bind position
			const parentQ = new THREE.Quaternion();
			const parentPos = new THREE.Vector3();
			const unitScale = new THREE.Vector3(1, 1, 1);
			cloned.traverse((obj) => {
				if (bindWorld.has(obj) || !/^bip0*(?:1|2)$/i.test(nodeName(obj))) return;
				const pelvis = obj.children.find((c) => /pelvis/i.test(nodeName(c)) && bindWorld.has(c));
				if (!pelvis || !obj.parent) return;
				parentPos.setFromMatrixPosition(bindWorld.get(pelvis)!);
				obj.parent.getWorldQuaternion(parentQ);
				bindWorld.set(obj, new THREE.Matrix4().compose(parentPos, parentQ, unitScale));
			});

			// Apply bind-pose local TRS top-down so child transforms chain cleanly
			const parentInv = new THREE.Matrix4();
			const localMat = new THREE.Matrix4();
			const applyBindTopDown = (node: THREE.Object3D): void => {
				const targetWorld = bindWorld.get(node);
				if (targetWorld && node.parent) {
					parentInv.copy(node.parent.matrixWorld).invert();
					localMat.multiplyMatrices(parentInv, targetWorld);
					localMat.decompose(node.position, node.quaternion, node.scale);
					node.quaternion.normalize();
				}
				node.updateMatrix();
				if (node.parent) {
					node.matrixWorld.multiplyMatrices(node.parent.matrixWorld, node.matrix);
				} else {
					node.matrixWorld.copy(node.matrix);
				}
				for (const child of node.children) applyBindTopDown(child);
			};
			applyBindTopDown(exportRoot);

			// Center horizontally / ground vertically only if significantly offset from origin
			let pelvisBindPos: THREE.Vector3 | null = null;
			for (const [bone, mat] of bindWorld) {
				if (/pelvis|hips/i.test(bone.name)) {
					pelvisBindPos = new THREE.Vector3().setFromMatrixPosition(mat);
					break;
				}
			}
			const bindBox = new THREE.Box3().setFromObject(orientGroup, true);
			const shiftX = pelvisBindPos && Math.abs(pelvisBindPos.x) > 0.35 ? -pelvisBindPos.x : 0;
			const shiftZ = pelvisBindPos && Math.abs(pelvisBindPos.z) > 0.35 ? -pelvisBindPos.z : 0;
			const shiftY = !bindBox.isEmpty() && Math.abs(bindBox.min.y) > 0.12 ? -bindBox.min.y : 0;
			if (shiftX || shiftY || shiftZ) {
				orientGroup.position.set(shiftX, shiftY, shiftZ);
				exportRoot.updateMatrixWorld(true);
			}
		} else {
			// Non-skinned prop: center bottom-center neatly at origin while keeping orientation/scale
			const box = new THREE.Box3().setFromObject(orientGroup);
			if (!box.isEmpty()) {
				const center = box.getCenter(new THREE.Vector3());
				orientGroup.position.set(-center.x, -box.min.y, -center.z);
				exportRoot.updateMatrixWorld(true);
			}
		}

		const slug =
			el.info.name
				.toLowerCase()
				.replace(/[^a-z0-9]+/g, "-")
				.replace(/^-+|-+$/g, "") || "stage-element";

		return {
			root: exportRoot,
			name: el.info.name,
			fileName: `${slug}.glb`,
			worldPosition,
			isHumanoid,
			dispose: () => {
				for (const mat of tempMaterials) mat.dispose();
				for (const geom of tempGeometries) geom.dispose();
			},
		};
	}

	applyElementOverrides(settings: Stage3DSettings): void {
		this.animPlaying = settings.animPlaying ?? true;
		this.animSpeed = settings.animSpeed ?? 1;
		let changed = false;

		// Apply active stage scene / phase visibility
		const effectiveSceneId =
			settings.activeSceneId ??
			(this.scenes.size >= 2 && Array.from(this.scenes.values()).some((s) => s.info.hasOverlap)
				? "__dedup__"
				: "__all__");
		const sceneModeChanged = effectiveSceneId !== this.appliedSceneId;
		if (this.scenes.size > 0 && sceneModeChanged) {
			this.appliedSceneId = effectiveSceneId;
			for (const [sid, sc] of this.scenes) {
				const shouldShow =
					effectiveSceneId === "__all__"
						? true
						: effectiveSceneId === "__none__"
							? false
							: effectiveSceneId === "__dedup__"
								? sc.info.defaultInDedup
								: sid === effectiveSceneId;
				if (sc.group.visible !== shouldShow) {
					sc.group.visible = shouldShow;
					changed = true;
				}
			}
		}

		for (const [id, el] of this.elements) {
			const next = settings.elements?.[id];
			const prev = el.override;
			const sceneVisible = el.info.sceneId ? (this.scenes.get(el.info.sceneId)?.group.visible ?? true) : true;
			if (next === prev && !sceneModeChanged) continue;
			el.override = next;
			if (el.mixer && (prev?.clipName ?? null) !== (next?.clipName ?? null)) {
				playClips(el.mixer, el.clips, next?.clipName ?? null);
			}
			const visible = next?.visible ?? true;
			const effectiveVisible = sceneVisible && visible;
			if (visible !== el.offset.visible) {
				el.offset.visible = visible;
				changed = true;
			}
			for (const mesh of el.groundMeshes) {
				if (mesh.userData.ignoreGround !== !effectiveVisible) {
					mesh.userData.ignoreGround = !effectiveVisible;
					changed = true;
				}
			}
			// Compare with the last settings, since TransformControls may have already
			// applied the new values directly to the object before writing to the store.
			const pos = next?.position ?? [0, 0, 0];
			const rot = next?.rotation ?? [0, 0, 0];
			const scale = next?.scale ?? [1, 1, 1];
			if (pos.some((v, i) => v !== (prev?.position[i] ?? 0)) ||
				rot.some((v, i) => v !== (prev?.rotation[i] ?? 0)) ||
				scale.some((v, i) => v !== (prev?.scale[i] ?? 1))) {
				el.offset.position.fromArray(pos);
				el.offset.rotation.set(rot[0] * DEG2RAD, rot[1] * DEG2RAD, rot[2] * DEG2RAD);
				el.offset.scale.fromArray(scale);
				changed = true;
			}
		}
		if (changed && this.stageRoot) {
			this.group.updateWorldMatrix(true, true);
			this.floorIndex.update(this.stageRoot);
		}
	}

	private mountImportedStage(
		root: THREE.Object3D, animations: THREE.AnimationClip[], particles: StageParticleSystem | null = null,
	): void {
		this.stageRoot = root;
		// Beside the stage rather than inside it, so bounds, floors and shading never see particles.
		this.stageParticles = particles;
		if (particles) this.group.add(particles.group);
		this.prepareImportedStage(root, this.activePackMeta, animations);
		this.attachStage(root);
	}

	private attachStage(root: THREE.Object3D): void {
		// Preserve the original linear RGB once, even for materials shared by several meshes.
		root.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh) || obj.userData.isSky) return;
			for (const mat of Array.isArray(obj.material) ? obj.material : [obj.material]) {
				if (mat.color instanceof THREE.Color && !this.stageColors.has(mat.color)) {
					this.stageColors.set(mat.color, mat.color.clone());
				}
			}
		});
		lightStageObject(root);
		this.stagePivot.add(root);
	}

	private prepareImportedStage(
		root: THREE.Object3D, packMeta: Stage3DPackMeta | null, animations: THREE.AnimationClip[],
	): void {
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
				if (
					m.transparent &&
					(m instanceof THREE.MeshStandardMaterial || m instanceof THREE.MeshBasicMaterial)
				) {
					m.depthWrite = false;
				}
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
			obj.receiveShadow = !obj.userData.isSky && mats.some((m) => !m.transparent);
			if (animations.length && obj instanceof THREE.SkinnedMesh) {
				// Bind-pose bounds can miss a mesh moved by its bones.
				obj.frustumCulled = false;
			}
			// Ensure lighting works cleanly even if an imported OBJ/FBX lacked normals
			if (obj.geometry && !obj.geometry.getAttribute("normal")) {
				obj.geometry.computeVertexNormals();
			}
		});

		this.discoverStageElements(root, animations);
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
			if (obj instanceof THREE.Mesh && isWalkableMesh(obj)) {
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
				const material = (h.object as THREE.Mesh).material;
				if (Array.isArray(material) && !isWalkableMaterial(material[h.face.materialIndex])) continue;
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

	applyShadingMode(mode: ShadingMode): void {
		this.activeShadingMode = mode;
		if (!this.stageRoot) return;
		if (this.appliedShadingRoot === this.stageRoot && this.appliedShadingMode === mode) {
			return;
		}
		this.appliedShadingRoot = this.stageRoot;
		this.appliedShadingMode = mode;
		const wantWire = mode === "wireframe";
		this.stageRoot.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh) || obj.userData.isSky) return;
			const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
			for (const mat of mats) {
				if (mat && "wireframe" in mat) {
					(mat as THREE.MeshStandardMaterial).wireframe = wantWire;
				}
			}
		});
	}

	applySettings(settings: Stage3DSettings, scene: THREE.Scene): void {
		if (!this.stageRoot) {
			scene.fog = null;
			this.floorIndex.clear();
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
		this.applyElementOverrides(settings);
		this.group.updateWorldMatrix(true, true);

		// Only adjust RGB. Native glTF materials can coexist with baked scenery.
		const exp = Math.max(0.25, Math.min(2.5, settings.exposure || 1));
		for (const [color, base] of this.stageColors) color.copy(base).multiplyScalar(exp);

		if (this.usesBakedStageShader && this.activeLibraryEntry) {
			this.applyLibraryLook(this.activeLibraryEntry, settings);
			scene.fog = null;
		} else if (settings.fogEnabled) {
			const densityNorm = Math.max(0, Math.min(100, settings.fogDensity ?? 35)) / 100;
			const fogColor = new THREE.Color(settings.fogColor || "#0e121c");
			scene.fog = new THREE.FogExp2(fogColor.getHex(), 0.002 + densityNorm * 0.032);
		} else {
			scene.fog = null;
		}

		// Director keyframes re-apply settings every frame; skip floor rebuild on look-only changes
		this.applyShadingMode(this.activeShadingMode);
		const floorSig = `${this.activeId ?? ""}|${totalScale}|${spawnX}|${spawnY}|${spawnZ}|${spawnYawDeg}|${settings.floorOffset || 0}|${settings.rotationY || 0}`;
		if (floorSig !== this.lastFloorSig) {
			this.lastFloorSig = floorSig;
			this.floorIndex.update(this.stageRoot);
		}
	}

	/**
	 * Height of the solid 3D stage floor/platform under a point, with ceiling guard (`maxY`)
	 * so chibis, waypoints, and props walk smoothly up ramps/steps without snapping onto roofs.
	 */
	groundAt(x: number, z: number, maxY = 3.5): number {
		return this.floorIndex.query(x, z, LOWEST_FLOOR_Y, maxY + 0.02) ?? 0;
	}

	update(timeSec: number, beatPulse: number, camera?: THREE.Camera): void {
		// Playback, scrubbing and export all sample absolute timeline time. The renderer
		// updates world matrices and skeletons after this pose has been applied.
		const time = this.animPlaying ? timeSec * this.animSpeed : 0;
		this.stageMixer?.setTime(time);
		for (const { mixer, override } of this.elements.values()) {
			if (!mixer || override?.clipName === "__rest__") continue;
			// LoopRepeat wraps negative times per action, including clips of unequal length.
			const t = override?.paused ? 0 : time * (override?.speed ?? 1);
			mixer.setTime(t + (override?.timeOffset ?? 0));
		}
		this.stageParticles?.update(time, camera);
		if (this.skyMesh && camera) {
			this.skyMesh.position.copy(camera.position);
		}
		if (this.animatedEmissives.length === 0) return;
		const pulse = 0.85 + 0.45 * beatPulse + 0.12 * Math.sin(time * 2.2);
		for (let i = 0; i < this.animatedEmissives.length; i++) {
			this.animatedEmissives[i].emissiveIntensity = pulse;
		}
	}

	private disposeObject(root: THREE.Object3D): void {
		const textures = new Set<THREE.Texture>();
		root.traverse((obj) => {
			if (obj instanceof THREE.Mesh) {
				if (obj instanceof THREE.SkinnedMesh) obj.skeleton?.dispose();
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
		this.loadToken++;
		this.activeAbort?.abort();
		this.activeAbort = null;
		// First, so the index never outlives the stage: it holds references to the stage's meshes
		this.floorIndex.clear();
		this.stageColors.clear();
		for (const { mixer } of this.elements.values()) {
			mixer?.stopAllAction();
			mixer?.uncacheRoot(mixer.getRoot());
		}
		this.elements.clear();
		this.elementIds.clear();
		this.scenes.clear();
		this.appliedSceneId = null;
		this.appliedShadingRoot = null;
		this.appliedShadingMode = null;
		this.lastFloorSig = null;
		this.stageParticles?.dispose();
		this.stageParticles = null;
		if (this.stageRoot) {
			if (this.stageMixer) {
				this.stageMixer.stopAllAction();
				this.stageMixer.uncacheRoot(this.stageRoot);
				this.stageMixer = null;
			}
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
		this.activePackMeta = null;
		this.activeLibraryEntry = null;
		this.usesBakedStageShader = false;
		this.activeId = null;
		if (scene) scene.fog = null;
		const notify = this.onStatus;
		this.onStatus = undefined;
		notify?.({ discoveredElements: [], discoveredScenes: [] });
	}

	dispose(scene?: THREE.Scene): void {
		this.clearStage(scene);
		this.dracoLoader.dispose();
	}
}
