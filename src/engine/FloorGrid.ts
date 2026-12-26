import * as THREE from "three";
import type { SiteTheme } from "../types/studio";

const FLOOR_GRID_VERTEX = /* glsl */ `
varying vec3 vWorldPos;

void main() {
	vec4 wp = modelMatrix * vec4(position, 1.0);
	vWorldPos = wp.xyz;
	gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const FLOOR_GRID_FRAGMENT = /* glsl */ `
uniform vec3 uMinorColor;
uniform vec3 uMajorColor;
uniform vec3 uAxisXColor;
uniform vec3 uAxisZColor;
uniform vec3 uDiscColor;
uniform vec3 uRingColor;
uniform float uMinorOpacity;
uniform float uMajorOpacity;
uniform float uDiscOpacity;
uniform float uRadius;

varying vec3 vWorldPos;

float gridLine(vec2 coord, float cellSize, float widthPx) {
	vec2 scaled = coord / cellSize;
	vec2 deriv = max(fwidth(scaled), vec2(1e-4));
	vec2 grid = abs(fract(scaled - 0.5) - 0.5) / deriv;
	float line = min(grid.x, grid.y);
	return 1.0 - smoothstep(0.0, widthPx, line);
}

void main() {
	vec2 p = vWorldPos.xz;
	float dist = length(p);
	if (dist > uRadius) discard;

	float radialFade = 1.0 - smoothstep(uRadius * 0.42, uRadius, dist);
	float discMask = 1.0 - smoothstep(1.85, 3.3, dist);

	float minorG = gridLine(p, 0.25, 1.15) * uMinorOpacity;
	float majorG = gridLine(p, 1.0, 1.45) * uMajorOpacity;

	// Subtle stage disc ring accents at r = 1.35 and r = 2.65
	float fwR = max(fwidth(dist), 0.002);
	float innerRing = (1.0 - smoothstep(0.0, fwR * 1.8, abs(dist - 1.35))) * 0.42;
	float outerRing = (1.0 - smoothstep(0.0, fwR * 1.6, abs(dist - 2.65))) * 0.26;
	float rings = innerRing + outerRing;

	// Crisp subtle X/Z center axes
	vec2 axisDeriv = max(fwidth(p), vec2(1e-4));
	float axisZ = (1.0 - smoothstep(0.0, 1.5, abs(p.x) / axisDeriv.x)) * 0.36;
	float axisX = (1.0 - smoothstep(0.0, 1.5, abs(p.y) / axisDeriv.y)) * 0.36;

	vec3 col = uDiscColor;
	float alpha = discMask * uDiscOpacity;

	// Blend minor grid
	col = mix(col, uMinorColor, clamp(minorG * 1.6, 0.0, 1.0));
	alpha = max(alpha, minorG * radialFade);

	// Blend major grid
	col = mix(col, uMajorColor, clamp(majorG * 1.8, 0.0, 1.0));
	alpha = max(alpha, majorG * radialFade);

	// Blend center axes
	if (axisX > 0.001) {
		col = mix(col, uAxisXColor, clamp(axisX * 1.5, 0.0, 1.0));
		alpha = max(alpha, axisX * radialFade);
	}
	if (axisZ > 0.001) {
		col = mix(col, uAxisZColor, clamp(axisZ * 1.5, 0.0, 1.0));
		alpha = max(alpha, axisZ * radialFade);
	}

	// Blend radial stage rings
	if (rings > 0.001) {
		col = mix(col, uRingColor, clamp(rings * 1.5, 0.0, 1.0));
		alpha = max(alpha, rings * radialFade);
	}

	alpha *= radialFade;
	if (alpha < 0.003) discard;

	gl_FragColor = vec4(col, alpha);
	#include <colorspace_fragment>
}
`;

export class FloorGrid {
	readonly group: THREE.Group;
	private readonly gridMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
	private readonly shadowMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShadowMaterial>;
	private theme: SiteTheme = "black";

	constructor(radius = 12) {
		this.group = new THREE.Group();
		this.group.name = "EnikkFloorStage";

		const planeGeo = new THREE.PlaneGeometry(radius * 2, radius * 2);
		planeGeo.rotateX(-Math.PI / 2);

		const gridMat = new THREE.ShaderMaterial({
			transparent: true,
			depthWrite: false,
			side: THREE.DoubleSide,
			vertexShader: FLOOR_GRID_VERTEX,
			fragmentShader: FLOOR_GRID_FRAGMENT,
			uniforms: {
				uMinorColor: { value: new THREE.Color("#3b4456") },
				uMajorColor: { value: new THREE.Color("#63728a") },
				uAxisXColor: { value: new THREE.Color("#efcf62") },
				uAxisZColor: { value: new THREE.Color("#22b3fa") },
				uDiscColor: { value: new THREE.Color("#181c24") },
				uRingColor: { value: new THREE.Color("#efcf62") },
				uMinorOpacity: { value: 0.24 },
				uMajorOpacity: { value: 0.45 },
				uDiscOpacity: { value: 0.34 },
				uRadius: { value: radius },
			},
		});

		this.gridMesh = new THREE.Mesh(planeGeo, gridMat);
		this.gridMesh.position.y = -0.001;
		this.gridMesh.renderOrder = -20;

		const shadowGeo = new THREE.PlaneGeometry(radius * 2, radius * 2);
		shadowGeo.rotateX(-Math.PI / 2);
		const shadowMat = new THREE.ShadowMaterial({
			color: 0x000000,
			opacity: 0.42,
			transparent: true,
			depthWrite: false,
		});

		this.shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
		this.shadowMesh.position.y = 0.001;
		this.shadowMesh.receiveShadow = true;
		this.shadowMesh.renderOrder = -10;

		this.group.add(this.gridMesh, this.shadowMesh);
		this.setTheme("black");
	}

	setTheme(theme: SiteTheme): void {
		this.theme = theme;
		const u = this.gridMesh.material.uniforms;
		if (theme === "light") {
			(u.uMinorColor.value as THREE.Color).set("#c7ccd6");
			(u.uMajorColor.value as THREE.Color).set("#9aa3b2");
			(u.uAxisXColor.value as THREE.Color).set("#d4a428");
			(u.uAxisZColor.value as THREE.Color).set("#1490d8");
			(u.uDiscColor.value as THREE.Color).set("#ffffff");
			(u.uRingColor.value as THREE.Color).set("#c79b2c");
			u.uMinorOpacity.value = 0.36;
			u.uMajorOpacity.value = 0.56;
			u.uDiscOpacity.value = 0.48;
			this.shadowMesh.material.opacity = 0.26;
		} else {
			(u.uMinorColor.value as THREE.Color).set("#343c4d");
			(u.uMajorColor.value as THREE.Color).set("#5a6780");
			(u.uAxisXColor.value as THREE.Color).set("#efcf62");
			(u.uAxisZColor.value as THREE.Color).set("#22b3fa");
			(u.uDiscColor.value as THREE.Color).set("#171b23");
			(u.uRingColor.value as THREE.Color).set("#efcf62");
			u.uMinorOpacity.value = 0.24;
			u.uMajorOpacity.value = 0.46;
			u.uDiscOpacity.value = 0.34;
			this.shadowMesh.material.opacity = 0.42;
		}
	}

	getTheme(): SiteTheme {
		return this.theme;
	}

	setGridVisible(visible: boolean): void {
		this.gridMesh.visible = visible;
	}

	setShadowVisible(visible: boolean): void {
		this.shadowMesh.visible = visible;
	}

	dispose(): void {
		this.group.removeFromParent();
		this.gridMesh.geometry.dispose();
		this.gridMesh.material.dispose();
		this.shadowMesh.geometry.dispose();
		this.shadowMesh.material.dispose();
	}
}
