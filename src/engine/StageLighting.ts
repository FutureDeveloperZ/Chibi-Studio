// Lights the user places (spotlights, point lights, suns).
//
// NIKKE chibis are drawn unlit by default and community stages use their own baked-light shader, so
// three.js lights reach almost nothing here. These are worked in every material's own shader instead,
// from one shared list, which also means adding a light never recompiles a stage.
import * as THREE from "three";
import type { LightItem, LightPose, ShadingMode, StageSettings } from "../types/studio";

export const MAX_STAGE_LIGHTS = 8;

const floats = (size: number) => ({ value: new Float32Array(MAX_STAGE_LIGHTS * size) });

/** Shared by reference with every patched material. */
export const stageLightUniforms = {
	stCount: { value: 0 },
	stPos: floats(4), // place, kind (0 point, 1 spot, 2 sun)
	stDir: floats(4), // way it points, cosine of the cone's edge
	stCol: floats(4), // colour x strength, reach
	stFor: floats(2), // cosine where full light starts, who it lights (1 cast + 2 stage)
	stCast: { value: 1 },
	stStage: { value: 1 },
	// 0 = unlit, 1 = softLit, 2 = animeCel, 3 = wireframe
	stShadeMode: { value: 0 },
	stAnimeDir: { value: new THREE.Vector3(0.35, 0.72, 0.6).normalize() },
	stAnimeShade: { value: 0.64 },
	stAnimeShine: { value: 0.48 },
	stAnimeRim: { value: 0.55 },
	stAnimeExp: { value: 1.06 },
};

export const STAGE_LIGHT_GLSL = /* glsl */ `
uniform int stCount;
uniform vec4 stPos[${MAX_STAGE_LIGHTS}];
uniform vec4 stDir[${MAX_STAGE_LIGHTS}];
uniform vec4 stCol[${MAX_STAGE_LIGHTS}];
uniform vec2 stFor[${MAX_STAGE_LIGHTS}];
uniform float stCast;
uniform float stStage;
uniform float stShadeMode;
uniform vec3 stAnimeDir;
uniform float stAnimeShade;
uniform float stAnimeShine;
uniform float stAnimeRim;
uniform float stAnimeExp;

vec3 stLight(vec4 P, vec4 A, vec4 C, float inner, vec3 p, out vec3 way) {
	vec3 to = P.xyz - p;
	float d = length(to);
	float fall = 1.0;
	way = d > 0.0 ? to / d : vec3(0.0, 1.0, 0.0);
	if (P.w > 1.5) {
		way = -A.xyz;
	} else {
		float k = clamp(1.0 - pow(d / C.w, 2.0), 0.0, 1.0);
		fall = k * k;
		if (P.w > 0.5) fall *= smoothstep(A.w, inner, dot(-way, A.xyz));
	}
	return C.rgb * fall;
}

// Characters: a hard cel edge, and light past full brightness turns into colour rather than white.
vec3 stLitCast(vec3 base, vec3 N, vec3 p) {
	vec3 sum = vec3(0.0);
	vec3 way;
	for (int i = 0; i < ${MAX_STAGE_LIGHTS}; i++) {
		if (i >= stCount) break;
		if (mod(stFor[i].y, 2.0) < 0.5) continue;
		vec3 c = stLight(stPos[i], stDir[i], stCol[i], stFor[i].x, p, way);
		sum += c * smoothstep(0.08, 0.12, dot(N, way));
	}
	float full = max(stCast, 1.0);
	vec3 all = vec3(stCast) + sum;
	float top = max(all.r, max(all.g, all.b));
	if (top > full) {
		float to = full + 0.4 * (1.0 - exp((full - top) / 0.9));
		all = mix(vec3(stCast) + sum * (to - stCast) / (top - stCast), all * to / top, 0.55);
	}
	vec3 lit = base * all;
	vec3 was = base * stCast;
	float peak = max(lit.r, max(lit.g, lit.b));
	float knee = max(0.8, max(was.r, max(was.g, was.b)));
	if (peak > knee) lit *= knee < 1.0 ? (knee + (1.0 - knee) * (1.0 - exp((knee - peak) / (1.0 - knee)))) / peak : knee / peak;
	return lit;
}

// Scenery: responds to studio shading pipeline (Unlit / Soft Lit / Anime Cel / Wireframe)
// plus user-placed stage lights. A zero normal means baked-light scenery without vertex normals.
vec3 stLitStage(vec3 base, vec3 albedo, vec3 emissive, vec3 N, vec3 p) {
	vec3 shaded = base;
	if (dot(N, N) > 0.0) {
		if (stShadeMode < 0.5 || stShadeMode >= 2.5) {
			// Unlit or Wireframe: flat crisp albedo + emissive matching unlit chibis
			shaded = albedo + emissive;
		} else if (stShadeMode >= 1.5 && stShadeMode < 2.5) {
			// Anime Cel: 2-band cel shadow + soft rim + exposure controlled by studio sliders
			float ndl = dot(N, normalize(stAnimeDir));
			float litBand = smoothstep(0.06, 0.14, ndl);
			float shadeDepth = mix(0.92, 0.42, clamp(stAnimeShade, 0.0, 1.0));
			vec3 shadowTint = mix(vec3(0.86, 0.88, 0.96), vec3(0.76, 0.80, 0.94), stAnimeShade);
			vec3 cel = albedo * mix(shadowTint * shadeDepth, vec3(1.0), litBand);
			vec3 viewDir = normalize(cameraPosition - p);
			float ndv = max(dot(N, viewDir), 0.0);
			float rim = pow(1.0 - ndv, 3.0) * smoothstep(-0.15, 0.45, ndl) * stAnimeRim * 0.45;
			float spec = pow(max(dot(N, normalize(normalize(stAnimeDir) + viewDir)), 0.0), 28.0) * stAnimeShine * 0.22 * litBand;
			shaded = (cel + albedo * rim + vec3(spec)) * stAnimeExp + emissive;
		}
	} else if (stShadeMode >= 1.5 && stShadeMode < 2.5) {
		shaded = base * stAnimeExp;
	}
	vec3 sum = vec3(0.0);
	vec3 way;
	for (int i = 0; i < ${MAX_STAGE_LIGHTS}; i++) {
		if (i >= stCount) break;
		if (stFor[i].y < 1.5) continue;
		vec3 c = stLight(stPos[i], stDir[i], stCol[i], stFor[i].x, p, way);
		sum += c * (dot(N, N) > 0.0 ? smoothstep(-0.12, 0.42, dot(N, way)) : 1.0);
	}
	return shaded * stStage + albedo * sum * 0.8;
}
`;

const patched = new WeakSet<THREE.Material>();

/** Makes a built-in material answer to the placed lights. */
export function addStageLighting<M extends THREE.Material>(mat: M, role: "cast" | "stage"): M {
	const builtIn =
		mat instanceof THREE.MeshBasicMaterial ||
		mat instanceof THREE.MeshStandardMaterial ||
		mat instanceof THREE.MeshPhongMaterial ||
		mat instanceof THREE.MeshLambertMaterial;
	if (!builtIn || patched.has(mat)) return mat;
	patched.add(mat);
	const hasEmissive = !(mat instanceof THREE.MeshBasicMaterial);
	const apply =
		role === "cast"
			? "outgoingLight = stLitCast(outgoingLight, stN, vStP);"
			: `outgoingLight = stLitStage(outgoingLight, diffuseColor.rgb, ${hasEmissive ? "totalEmissiveRadiance" : "vec3(0.0)"}, stN, vStP);`;
	mat.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, stageLightUniforms);
		shader.vertexShader = shader.vertexShader
			.replace("#include <common>", "#include <common>\nvarying vec3 vStP;\nvarying vec3 vStN;")
			.replace(
				"#include <project_vertex>",
				`#include <project_vertex>
	vec4 stWorld = vec4(transformed, 1.0);
	#ifdef USE_INSTANCING
		stWorld = instanceMatrix * stWorld;
	#endif
	vStP = (modelMatrix * stWorld).xyz;
	#if defined(USE_SKINNING) || defined(USE_ENVMAP) || defined(STANDARD)
		vStN = mat3(modelMatrix) * objectNormal;
	#else
		vStN = mat3(modelMatrix) * normal;
	#endif`,
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				"#include <common>",
				`#include <common>\nvarying vec3 vStP;\nvarying vec3 vStN;\n${STAGE_LIGHT_GLSL}`,
			)
			.replace(
				"#include <opaque_fragment>",
				`{
		float stLen = length(vStN);
		vec3 stN = stLen > 0.0 ? vStN / stLen * (gl_FrontFacing ? 1.0 : -1.0) : vec3(0.0);
		${apply}
	}
	#include <opaque_fragment>`,
			);
	};
	mat.customProgramCacheKey = () => `stage-light-${role}`;
	mat.needsUpdate = true;
	return mat;
}

/** Patches everything in a stage except its sky, which is too far off to be lit by hand. */
export function lightStageObject(root: THREE.Object3D): void {
	root.traverse((o) => {
		if (!(o instanceof THREE.Mesh) || o.userData.isSky) return;
		for (const m of Array.isArray(o.material) ? o.material : [o.material]) addStageLighting(m, "stage");
	});
}

export interface PlacedLight {
	item: LightItem;
	pose: LightPose;
	intensity: number; // after strobe
}

const tint = new THREE.Color();
const from = new THREE.Vector3();
const aim = new THREE.Vector3();

export function setStageLights(lights: PlacedLight[], castLight: number, stageLight: number): void {
	const u = stageLightUniforms;
	u.stCast.value = castLight;
	u.stStage.value = stageLight;
	let n = 0;
	for (const { item, pose, intensity } of lights) {
		if (n >= MAX_STAGE_LIGHTS) break;
		if (intensity <= 0 || !(item.onCast || item.onStage)) continue;
		from.set(pose.x, pose.y, pose.z);
		aim.set(pose.tx, pose.ty, pose.tz).sub(from);
		if (aim.lengthSq() < 1e-8) aim.set(0, -1, 0);
		aim.normalize();
		const edge = Math.cos(THREE.MathUtils.degToRad(item.angle));
		const inner = Math.cos(THREE.MathUtils.degToRad(item.angle * (1 - 0.95 * item.soft)));
		tint.set(item.color).multiplyScalar(intensity);
		const kind = item.light === "sun" ? 2 : item.light === "spot" ? 1 : 0;
		u.stPos.value.set([from.x, from.y, from.z, kind], n * 4);
		u.stDir.value.set([aim.x, aim.y, aim.z, edge], n * 4);
		u.stCol.value.set([tint.r, tint.g, tint.b, item.range], n * 4);
		u.stFor.value.set([Math.max(inner, edge + 1e-3), (item.onCast ? 1 : 0) + (item.onStage ? 2 : 0)], n * 2);
		n++;
	}
	u.stCount.value = n;
}

const shadeModeIndex: Record<ShadingMode, number> = {
	unlit: 0,
	softLit: 1,
	animeCel: 2,
	wireframe: 3,
};

export function setStageShading(stage: StageSettings, lightDir: THREE.Vector3): void {
	const u = stageLightUniforms;
	u.stShadeMode.value = shadeModeIndex[stage.shading] ?? 0;
	u.stAnimeDir.value.copy(lightDir).normalize();
	u.stAnimeShade.value = stage.animeShade / 100;
	u.stAnimeShine.value = stage.animeShine / 100;
	u.stAnimeRim.value = stage.animeRim / 100;
	u.stAnimeExp.value = stage.animeExposure / 100;
}
