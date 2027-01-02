import * as THREE from "three";
import type { ParsedChibiInstance } from "../types/sdp";
import type { ShadingMode, StageSettings } from "../types/studio";
import { addStageLighting, STAGE_LIGHT_GLSL, stageLightUniforms } from "./StageLighting";

interface MeshShadingRecord {
	original: THREE.Material | THREE.Material[];
	unlit: THREE.Material | THREE.Material[];
	softLit?: THREE.Material | THREE.Material[];
	animeCel?: THREE.ShaderMaterial | THREE.ShaderMaterial[];
	wireBase?: THREE.MeshBasicMaterial;
	wireOverlay?: THREE.Mesh;
	wireMat?: THREE.MeshBasicMaterial;
	mode: ShadingMode;
}

const meshRecords = new WeakMap<THREE.Mesh, MeshShadingRecord>();

const ANIME_CEL_VERTEX = /* glsl */ `
#include <common>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vViewDir;

void main() {
	vUv = uv;

	#include <beginnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>

	vec3 transformed = position;
	#include <morphtarget_vertex>
	#include <skinning_vertex>

	vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
	vWorldPos = worldPos.xyz;
	vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
	vViewDir = normalize(cameraPosition - worldPos.xyz);

	gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const ANIME_CEL_FRAGMENT = /* glsl */ `
uniform sampler2D uMap;
uniform float uHasMap;
uniform vec3 uBaseColor;
uniform vec3 uLightDir;
uniform float uShade;
uniform float uShine;
uniform float uRim;
uniform float uExposure;
uniform float uAlphaTest;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying vec3 vViewDir;
${STAGE_LIGHT_GLSL}
// Soft filmic shoulder to prevent bright anime highlights from clipping harshly
vec3 filmicCurve(vec3 x) {
	const float m = 0.22;
	const float l = 0.56;
	float span = (1.0 - m) * l;
	float end = m + span;
	float top = m + span;
	vec3 toe = m * pow(max(x / m, vec3(0.0)), vec3(1.18));
	vec3 mid = x;
	vec3 shoulder = 1.0 - (1.0 - top) * exp(-max(x - end, vec3(0.0)) / (1.0 - top));
	return mix(mix(toe, mid, smoothstep(vec3(0.0), vec3(m), x)), shoulder, step(vec3(end), x));
}

void main() {
	vec4 texel = uHasMap > 0.5 ? texture2D(uMap, vUv) : vec4(1.0);
	if (uAlphaTest > 0.0 && texel.a < uAlphaTest) discard;

	vec3 albedo = texel.rgb * uBaseColor;
	vec3 N = normalize(vWorldNormal) * (gl_FrontFacing ? 1.0 : -1.0);
	vec3 V = normalize(vViewDir);
	vec3 L = normalize(uLightDir);
	vec3 H = normalize(L + V);

	float ndl = dot(N, L);
	float ndv = max(dot(N, V), 0.0);
	float ndh = max(dot(N, H), 0.0);

	// Multi-band anime cel terminator: crisp primary band + soft secondary fill step
	float bandMain = smoothstep(-0.08, 0.14, ndl);
	float bandHigh = smoothstep(0.42, 0.68, ndl);
	float celRamp = bandMain * 0.80 + bandHigh * 0.20;

	// Tinted anime shadow hue (cool slate-violet) and warm sunlit lift
	float lum = dot(albedo, vec3(0.2126, 0.7152, 0.0722));
	vec3 coolShadow = mix(vec3(0.62, 0.60, 0.74), vec3(0.76, 0.75, 0.84), 1.0 - smoothstep(0.02, 0.12, lum));
	vec3 warmKey = vec3(1.04, 1.02, 0.99);
	vec3 celTint = mix(coolShadow, warmKey, celRamp);

	vec3 color = albedo * mix(vec3(1.0), celTint, uShade * 0.92);

	// Crisp stylized anime specular sheen band
	float specBand = smoothstep(0.86, 0.94, ndh) * smoothstep(-0.05, 0.35, ndl);
	float specGlint = smoothstep(0.955, 0.985, ndh) * smoothstep(0.05, 0.45, ndl);
	color += (specBand * 0.22 + specGlint * 0.26) * uShine * mix(vec3(1.0), albedo + vec3(0.35), 0.35);

	// Backlit Fresnel rim light modulated by key light direction
	float fresnel = pow(1.0 - ndv, 3.0);
	float rimMask = smoothstep(0.28, 0.65, fresnel) * smoothstep(-0.35, 0.60, ndl + 0.35);
	vec3 rimColor = mix(vec3(0.94, 0.97, 1.0), vec3(1.0, 0.92, 0.72), 0.35);
	color += rimColor * rimMask * uRim * 0.42 * (0.35 + 0.65 * albedo);

	// Gentle exposure & anime tonal polish
	vec3 exposed = color * uExposure;
	color = mix(exposed, filmicCurve(exposed), 0.42);
	color = stLitCast(color, N, vWorldPos);

	gl_FragColor = vec4(color, texel.a);
	#include <colorspace_fragment>
}
`;

function resolveRoot(target: ParsedChibiInstance | THREE.Object3D): THREE.Object3D {
	return target instanceof THREE.Object3D ? target : target.scene;
}

export function computeAnimeLightDirection(angleDeg: number, out = new THREE.Vector3()): THREE.Vector3 {
	const rad = (angleDeg * Math.PI) / 180;
	const elevation = 0.56;
	return out.set(Math.sin(rad) * 0.85, elevation, Math.cos(rad) * 0.85).normalize();
}

function extractMaterialProps(mat: THREE.Material): {
	map: THREE.Texture | null;
	color: THREE.Color;
	side: THREE.Side;
	transparent: boolean;
	opacity: number;
	alphaTest: number;
} {
	const anyMat = mat as THREE.MeshBasicMaterial;
	return {
		map: anyMat.map ?? null,
		color: anyMat.color ? anyMat.color.clone() : new THREE.Color(0xffffff),
		side: mat.side,
		transparent: mat.transparent,
		opacity: mat.opacity,
		alphaTest: mat.alphaTest,
	};
}

function makeUnlitMaterial(orig: THREE.Material): THREE.Material {
	if (orig instanceof THREE.MeshBasicMaterial) {
		orig.toneMapped = false;
		if (orig.map) orig.map.colorSpace = THREE.SRGBColorSpace;
		return addStageLighting(orig, "cast");
	}
	const props = extractMaterialProps(orig);
	if (props.map) props.map.colorSpace = THREE.SRGBColorSpace;
	const mat = new THREE.MeshBasicMaterial({
		map: props.map,
		color: props.color,
		side: props.side,
		transparent: props.transparent,
		opacity: props.opacity,
		alphaTest: props.alphaTest,
		toneMapped: false,
	});
	return addStageLighting(mat, "cast");
}

function makeSoftLitMaterial(orig: THREE.Material): THREE.MeshStandardMaterial {
	const props = extractMaterialProps(orig);
	if (props.map) props.map.colorSpace = THREE.SRGBColorSpace;
	const mat = new THREE.MeshStandardMaterial({
		map: props.map,
		color: props.color,
		roughness: 0.82,
		metalness: 0.04,
		emissive: new THREE.Color(0x3a3c48),
		emissiveMap: props.map,
		emissiveIntensity: 0.28,
		side: props.side,
		transparent: props.transparent,
		opacity: props.opacity,
		alphaTest: props.alphaTest,
	});
	return addStageLighting(mat, "cast");
}

function makeAnimeCelMaterial(orig: THREE.Material, stage: StageSettings): THREE.ShaderMaterial {
	const props = extractMaterialProps(orig);
	if (props.map) props.map.colorSpace = THREE.SRGBColorSpace;
	return new THREE.ShaderMaterial({
		vertexShader: ANIME_CEL_VERTEX,
		fragmentShader: ANIME_CEL_FRAGMENT,
		side: props.side,
		transparent: props.transparent,
		depthWrite: !props.transparent,
		uniforms: {
			...stageLightUniforms,
			uMap: { value: props.map },
			uHasMap: { value: props.map ? 1.0 : 0.0 },
			uBaseColor: { value: props.color },
			uLightDir: { value: computeAnimeLightDirection(stage.animeAngle) },
			uShade: { value: stage.animeShade / 100 },
			uShine: { value: stage.animeShine / 100 },
			uRim: { value: stage.animeRim / 100 },
			uExposure: { value: stage.animeExposure / 100 },
			uAlphaTest: { value: props.alphaTest },
		},
	});
}

function ensureRecord(mesh: THREE.Mesh): MeshShadingRecord {
	let rec = meshRecords.get(mesh);
	if (rec) return rec;

	const original = mesh.material;
	const unlit = Array.isArray(original)
		? original.map((m) => makeUnlitMaterial(m))
		: makeUnlitMaterial(original);

	rec = {
		original,
		unlit,
		mode: "unlit",
	};
	meshRecords.set(mesh, rec);
	return rec;
}

function ensureWireframeOverlay(mesh: THREE.Mesh, rec: MeshShadingRecord): THREE.Mesh {
	if (rec.wireOverlay) return rec.wireOverlay;

	const role = String(mesh.userData?.role ?? mesh.name ?? "");
	const isWeaponOrAcc = /weapon|acc/i.test(role);
	const wireColor = isWeaponOrAcc ? 0xefcf62 : 0x22b3fa;

	const wireMat = new THREE.MeshBasicMaterial({
		color: wireColor,
		wireframe: true,
		transparent: true,
		opacity: 0.9,
		toneMapped: false,
		polygonOffset: true,
		polygonOffsetFactor: -1,
		polygonOffsetUnits: -1,
	});

	let overlay: THREE.Mesh;
	if (mesh instanceof THREE.SkinnedMesh) {
		const skinned = new THREE.SkinnedMesh(mesh.geometry, wireMat);
		skinned.bindMode = mesh.bindMode;
		skinned.bind(mesh.skeleton, mesh.bindMatrix);
		overlay = skinned;
	} else {
		overlay = new THREE.Mesh(mesh.geometry, wireMat);
	}
	overlay.name = `${mesh.name}__wireframe`;
	overlay.userData.isWireframeOverlay = true;
	overlay.frustumCulled = false;
	overlay.castShadow = false;
	overlay.receiveShadow = false;
	overlay.visible = false;
	mesh.add(overlay);

	rec.wireMat = wireMat;
	rec.wireOverlay = overlay;
	return overlay;
}

function updateAnimeUniformsOnMaterial(mat: THREE.ShaderMaterial, stage: StageSettings): void {
	computeAnimeLightDirection(stage.animeAngle, mat.uniforms.uLightDir.value as THREE.Vector3);
	mat.uniforms.uShade.value = stage.animeShade / 100;
	mat.uniforms.uShine.value = stage.animeShine / 100;
	mat.uniforms.uRim.value = stage.animeRim / 100;
	mat.uniforms.uExposure.value = stage.animeExposure / 100;
}

function getEligibleMeshes(root: THREE.Object3D): THREE.Mesh[] {
	const result: THREE.Mesh[] = [];
	root.traverse((obj) => {
		if (!(obj instanceof THREE.Mesh)) return;
		if (obj.userData?.isOutline || obj.userData?.isWireframeOverlay) return;
		result.push(obj);
	});
	return result;
}

/**
 * Applies the selected shading mode (`unlit | softLit | animeCel | wireframe`)
 * and shadow casting flags across every mesh on a chibi instance or prop group.
 */
export function applyShading(
	target: ParsedChibiInstance | THREE.Object3D,
	stage: StageSettings,
): void {
	const root = resolveRoot(target);
	const meshes = getEligibleMeshes(root);

	for (const mesh of meshes) {
		const rec = ensureRecord(mesh);
		rec.mode = stage.shading;

		if (rec.wireOverlay) {
			rec.wireOverlay.visible = false;
		}

		if (stage.shading === "unlit") {
			mesh.material = rec.unlit;
			mesh.castShadow = stage.shadow;
			mesh.receiveShadow = false;
		} else if (stage.shading === "softLit") {
			if (!rec.softLit) {
				rec.softLit = Array.isArray(rec.original)
					? rec.original.map((m) => makeSoftLitMaterial(m))
					: makeSoftLitMaterial(rec.original);
			}
			mesh.material = rec.softLit;
			mesh.castShadow = stage.shadow;
			mesh.receiveShadow = stage.shadow;
		} else if (stage.shading === "animeCel") {
			if (!rec.animeCel) {
				rec.animeCel = Array.isArray(rec.original)
					? rec.original.map((m) => makeAnimeCelMaterial(m, stage))
					: makeAnimeCelMaterial(rec.original, stage);
			}
			if (Array.isArray(rec.animeCel)) {
				for (const m of rec.animeCel) updateAnimeUniformsOnMaterial(m, stage);
			} else {
				updateAnimeUniformsOnMaterial(rec.animeCel, stage);
			}
			mesh.material = rec.animeCel;
			mesh.castShadow = stage.shadow;
			mesh.receiveShadow = false;
		} else if (stage.shading === "wireframe") {
			if (!rec.wireBase) {
				rec.wireBase = new THREE.MeshBasicMaterial({
					color: 0x10141c,
					polygonOffset: true,
					polygonOffsetFactor: 1,
					polygonOffsetUnits: 1,
					toneMapped: false,
				});
			}
			mesh.material = rec.wireBase;
			const overlay = ensureWireframeOverlay(mesh, rec);
			overlay.visible = true;
			mesh.castShadow = false;
			mesh.receiveShadow = false;
		}
	}
}

/**
 * Fast uniform-only update for `animeCel` sliders (angle, shade, shine, rim, exposure)
 * without rebuilding or swapping materials.
 */
export function updateShadingUniforms(
	target: ParsedChibiInstance | THREE.Object3D,
	stage: StageSettings,
): void {
	const root = resolveRoot(target);
	const meshes = getEligibleMeshes(root);

	for (const mesh of meshes) {
		const rec = meshRecords.get(mesh);
		if (!rec) continue;
		if (stage.shading === "animeCel" && rec.animeCel) {
			if (Array.isArray(rec.animeCel)) {
				for (const m of rec.animeCel) updateAnimeUniformsOnMaterial(m, stage);
			} else {
				updateAnimeUniformsOnMaterial(rec.animeCel, stage);
			}
		}
		mesh.castShadow = stage.shading !== "wireframe" && stage.shadow;
		mesh.receiveShadow = stage.shading === "softLit" && stage.shadow;
	}
}

/**
 * Disposes all pipeline-created materials and wireframe overlays on a target
 * before disposing the underlying model.
 */
export function disposeShading(target: ParsedChibiInstance | THREE.Object3D): void {
	const root = resolveRoot(target);
	const meshes = getEligibleMeshes(root);

	for (const mesh of meshes) {
		const rec = meshRecords.get(mesh);
		if (!rec) continue;

		// Restore original material reference so the instance's own dispose handles it cleanly
		mesh.material = rec.original;

		const disposeMaybe = (m: THREE.Material | THREE.Material[] | undefined, skipRef?: THREE.Material | THREE.Material[]) => {
			if (!m || m === skipRef) return;
			if (Array.isArray(m)) {
				const skipSet = new Set(Array.isArray(skipRef) ? skipRef : skipRef ? [skipRef] : []);
				for (const item of m) {
					if (!skipSet.has(item)) item.dispose();
				}
			} else {
				m.dispose();
			}
		};

		disposeMaybe(rec.unlit, rec.original);
		disposeMaybe(rec.softLit, rec.original);
		disposeMaybe(rec.animeCel, rec.original);
		rec.wireBase?.dispose();
		rec.wireMat?.dispose();
		rec.wireOverlay?.removeFromParent();
		meshRecords.delete(mesh);
	}
}

/**
 * Temporarily swaps shaded/custom ShaderMaterials back to GLTF-exportable standard
 * materials and hides outline/wireframe helper meshes. Call the returned cleanup
 * function in a `finally` block right after `GLTFExporter.parseAsync`.
 */
export function prepareExportMaterials(roots: THREE.Object3D[]): () => void {
	const savedMaterials: Array<{ mesh: THREE.Mesh; material: THREE.Material | THREE.Material[] }> = [];
	const savedWireframes: Array<{ mat: THREE.MeshStandardMaterial; wireframe: boolean }> = [];
	const savedVisibility: Array<{ obj: THREE.Object3D; visible: boolean }> = [];
	const tempMaterials: THREE.Material[] = [];

	const clearWireframe = (mat: THREE.Material) => {
		if ("wireframe" in mat && (mat as THREE.MeshStandardMaterial).wireframe) {
			savedWireframes.push({ mat: mat as THREE.MeshStandardMaterial, wireframe: true });
			(mat as THREE.MeshStandardMaterial).wireframe = false;
		}
	};

	const convertShaderMat = (mat: THREE.Material): THREE.Material => {
		if (!(mat instanceof THREE.ShaderMaterial)) return mat;
		const uniforms = mat.uniforms ?? {};
		const mapCandidate =
			uniforms.uMap?.value ?? uniforms.map?.value ?? uniforms.uTex0?.value ?? uniforms.tDiffuse?.value;
		const map = mapCandidate instanceof THREE.Texture ? mapCandidate : null;
		const colorCandidate = uniforms.uBaseColor?.value ?? uniforms.uColor?.value;
		const color = colorCandidate instanceof THREE.Color ? colorCandidate.clone() : new THREE.Color(0xffffff);
		const fallback = new THREE.MeshStandardMaterial({
			color,
			map,
			roughness: 0.85,
			metalness: 0.0,
			side: mat.side,
			transparent: mat.transparent,
			depthWrite: mat.depthWrite,
		});
		tempMaterials.push(fallback);
		return fallback;
	};

	for (const root of roots) {
		root.traverse((obj) => {
			if (
				obj.userData?.isOutline || obj.userData?.isWireframeOverlay || obj.userData?.isStageParticles
			) {
				if (obj.visible) {
					savedVisibility.push({ obj, visible: obj.visible });
					obj.visible = false;
				}
				return;
			}
			if (!(obj instanceof THREE.Mesh)) return;

			const rec = meshRecords.get(obj);
			if (rec) {
				if (obj.material !== rec.original) {
					savedMaterials.push({ mesh: obj, material: obj.material });
					obj.material = rec.original;
				}
				for (const m of Array.isArray(obj.material) ? obj.material : [obj.material]) {
					if (m) clearWireframe(m);
				}
				return;
			}

			if (Array.isArray(obj.material)) {
				if (obj.material.some((m) => m instanceof THREE.ShaderMaterial)) {
					savedMaterials.push({ mesh: obj, material: obj.material });
					obj.material = obj.material.map(convertShaderMat);
				}
				for (const m of obj.material) {
					if (m) clearWireframe(m);
				}
			} else if (obj.material instanceof THREE.ShaderMaterial) {
				savedMaterials.push({ mesh: obj, material: obj.material });
				obj.material = convertShaderMat(obj.material);
			} else if (obj.material) {
				clearWireframe(obj.material);
			}
		});
	}

	return () => {
		for (const item of savedWireframes) {
			item.mat.wireframe = item.wireframe;
		}
		for (const item of savedMaterials) {
			item.mesh.material = item.material;
		}
		for (const item of savedVisibility) {
			item.obj.visible = item.visible;
		}
		for (const mat of tempMaterials) {
			mat.dispose();
		}
	};
}
