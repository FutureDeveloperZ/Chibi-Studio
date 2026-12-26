import { unzipSync } from "fflate";
import * as THREE from "three";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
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
	private animatedEmissives: THREE.MeshStandardMaterial[] = [];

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
		this.clearStage(scene);
		this.activeId = stageId;

		if (!stageId) {
			onStatus?.({ status: "idle", error: undefined });
			return null;
		}

		onStatus?.({ status: "loading", error: undefined });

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
				this.stagePivot.add(built);
				this.applySettings(settings, scene);
				onStatus?.({ status: "ready", error: undefined });
				return null;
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
				await this.mountEquirectSkybox(rec.skyboxBuffer, rec.skyboxMime ?? "image/webp");
			}

			this.stageRoot = loadedObj;
			this.stagePivot.add(loadedObj);
			this.applySettings(settings, scene);
			onStatus?.({ status: "ready", error: undefined });
			return this.activePackMeta;
		} catch (err) {
			if (token !== this.loadToken) return null;
			const message = err instanceof Error ? err.message : String(err);
			console.error("[StageManager] Failed loading 3D stage:", err);
			onStatus?.({ status: "error", error: message });
			return null;
		}
	}

	private async mountEquirectSkybox(buf: ArrayBuffer, mime: string): Promise<void> {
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
			tex.colorSpace = THREE.SRGBColorSpace;
			tex.mapping = THREE.EquirectangularReflectionMapping;
			tex.needsUpdate = true;
			this.skyTexture = tex;

			const sky = new THREE.Mesh(
				new THREE.SphereGeometry(140, 32, 20),
				new THREE.MeshBasicMaterial({
					map: tex,
					side: THREE.BackSide,
					depthWrite: false,
					fog: false,
				}),
			);
			sky.userData.isSky = true;
			sky.renderOrder = -950;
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

		root.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh)) return;
			const lower = obj.name.toLowerCase();
			if ((skyNodeName && lower.includes(skyNodeName)) || /skydome|skybox/.test(lower)) {
				obj.userData.isSky = true;
				obj.renderOrder = -900;
				obj.frustumCulled = false;
			}
			if (ignoreNames.some((tok) => lower.includes(tok))) {
				obj.userData.ignoreGround = true;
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

		// Stage exposure modulation on stage materials only (keeps chibi skin shading untouched)
		const exp = Math.max(0.25, Math.min(2.5, settings.exposure || 1));
		this.stageRoot.traverse((obj) => {
			if (!(obj instanceof THREE.Mesh) || obj.userData.isSky) return;
			const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
			for (const mat of mats) {
				if (!mat || !("color" in mat)) continue;
				const m = mat as THREE.MeshStandardMaterial;
				if (!m.userData.baseColorHex) {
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
			if (mat && (mat.transparent || (mat as THREE.MeshStandardMaterial).alphaTest > 0.05)) {
				return;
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

	update(timeSec: number, beatPulse: number): void {
		if (this.animatedEmissives.length === 0) return;
		const pulse = 0.85 + 0.45 * beatPulse + 0.12 * Math.sin(timeSec * 2.2);
		for (let i = 0; i < this.animatedEmissives.length; i++) {
			this.animatedEmissives[i].emissiveIntensity = pulse;
		}
	}

	private disposeObject(root: THREE.Object3D): void {
		root.traverse((obj) => {
			if (obj instanceof THREE.Mesh) {
				obj.geometry?.dispose();
				const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
				for (const mat of mats) {
					if (!mat) continue;
					for (const val of Object.values(mat)) {
						if (val instanceof THREE.Texture) {
							const img = val.image as { close?: () => void } | undefined;
							if (typeof img?.close === "function") img.close();
							val.dispose();
						}
					}
					mat.dispose();
				}
			}
		});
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
		this.activeId = null;
		if (scene) scene.fog = null;
	}

	dispose(scene?: THREE.Scene): void {
		this.loadToken++;
		this.clearStage(scene);
		this.dracoLoader.dispose();
	}
}
