import * as THREE from "three";
import type { DirectorItem, DirectorState, LightItem, ScreenItem } from "../types/studio";
import { evaluateItemPose, isItemOn } from "./DirectorEngine";
import { mediaPlayback } from "./MediaPlayback";
import { type PlacedLight, setStageLights } from "./StageLighting";

const DEG2RAD = Math.PI / 180;
const DOWN = new THREE.Vector3(0, -1, 0);

const BEAM_VERTEX = /* glsl */ `
varying float vAlong;
varying vec3 vNormalV;
varying vec3 vToEye;
void main() {
	vAlong = -position.y;
	vec4 mv = modelViewMatrix * vec4(position, 1.0);
	vNormalV = normalize(normalMatrix * normal);
	vToEye = normalize(-mv.xyz);
	gl_Position = projectionMatrix * mv;
}`;

// Bright near the lamp and through the middle, gone by the far end and at the silhouette.
const BEAM_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uStrength;
varying float vAlong;
varying vec3 vNormalV;
varying vec3 vToEye;
void main() {
	float facing = abs(dot(normalize(vNormalV), normalize(vToEye)));
	float along = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.6);
	gl_FragColor = vec4(uColor, pow(facing, 1.8) * along * uStrength);
	#include <colorspace_fragment>
}`;

interface LightView {
	kind: "light";
	/** Stands at the lamp. The move gizmo holds this. */
	handle: THREE.Group;
	beam: THREE.Mesh<THREE.ConeGeometry, THREE.ShaderMaterial>;
	bulb: THREE.Mesh<THREE.SphereGeometry, THREE.MeshBasicMaterial>;
	line: THREE.Line<THREE.BufferGeometry, THREE.LineBasicMaterial>;
}

interface ScreenView {
	kind: "screen";
	handle: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
	texture: THREE.Texture | null;
	source: HTMLImageElement | HTMLVideoElement | null;
	frame: number;
}

type ItemView = LightView | ScreenView;

// One unit long, one unit wide at the open end, with its tip at the origin and pointing down.
const beamGeometry = new THREE.ConeGeometry(1, 1, 40, 1, true).translate(0, -0.5, 0);
const bulbGeometry = new THREE.SphereGeometry(0.07, 14, 10);
const edgeMaterial = new THREE.MeshBasicMaterial({
	color: 0x101112,
	transparent: true,
	opacity: 0.55,
	depthTest: false,
	toneMapped: false,
});
// Stands on its bottom edge, so scaling keeps it on the floor.
const screenGeometry = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);

/** Lights and screens that stand in the 3D scene. */
export class SceneItems {
	readonly group = new THREE.Group();
	private readonly views = new Map<string, ItemView>();
	private readonly aim = new THREE.Vector3();

	constructor() {
		this.group.name = "SceneItems";
	}

	/** What the move / rotate / scale gizmo should hold for this item. */
	getObject(itemId: string): THREE.Object3D | null {
		return this.views.get(itemId)?.handle ?? null;
	}

	update(
		director: DirectorState,
		timeSec: number,
		{
			beatPulse,
			selectedId,
			editing,
			eye,
		}: { beatPulse: number; selectedId: string | null; editing: boolean; eye: THREE.Vector3 },
	): void {
		const lights: PlacedLight[] = [];
		const seen = new Set<string>();
		for (const item of director.items) {
			if (item.kind === "light") {
				seen.add(item.id);
				const lit = this.updateLight(item, timeSec, beatPulse, editing && item.id === selectedId, editing, eye);
				if (lit) lights.push(lit);
			} else if (item.kind === "screen") {
				seen.add(item.id);
				this.updateScreen(item, timeSec);
			}
		}
		for (const [id, view] of this.views) if (!seen.has(id)) this.remove(id, view);
		setStageLights(lights, director.castLight, director.stageLight);
	}

	private updateLight(
		item: LightItem,
		timeSec: number,
		beatPulse: number,
		selected: boolean,
		editing: boolean,
		eye: THREE.Vector3,
	): PlacedLight | null {
		let view = this.views.get(item.id);
		if (view?.kind !== "light") {
			view = this.createLight();
			this.views.set(item.id, view);
		}
		const pose = evaluateItemPose(item, timeSec);
		const on = isItemOn(item, timeSec);
		const intensity = on ? pose.intensity * (1 - item.strobe * (1 - Math.min(1, beatPulse))) : 0;

		view.handle.position.set(pose.x, pose.y, pose.z);
		this.aim.set(pose.tx - pose.x, pose.ty - pose.y, pose.tz - pose.z);
		const reach = Math.max(0.05, this.aim.length());

		view.bulb.visible = editing;
		// Stays big enough to click from across the stage.
		const size = Math.max(1, Math.min(8, view.handle.position.distanceTo(eye) * 0.17));
		view.bulb.scale.setScalar(size * (selected ? 1.35 : 1));
		view.bulb.material.color.set(item.color);
		view.bulb.material.opacity = on ? 0.95 : 0.3;
		view.line.visible = selected && item.light !== "point";
		if (view.line.visible) view.line.geometry.setFromPoints([new THREE.Vector3(), this.aim]);

		view.beam.visible = item.light === "spot" && item.beam > 0 && intensity > 0;
		if (view.beam.visible) {
			const length = Math.min(item.range, reach * 1.15);
			const width = Math.tan(Math.min(80, item.angle) * DEG2RAD) * length;
			view.beam.scale.set(width, length, width);
			view.beam.quaternion.setFromUnitVectors(DOWN, this.aim.normalize());
			view.beam.material.uniforms.uColor.value.set(item.color);
			view.beam.material.uniforms.uStrength.value = item.beam * Math.min(1.6, intensity) * 0.6;
		}
		return on ? { item, pose, intensity } : null;
	}

	private createLight(): LightView {
		const beam = new THREE.Mesh(
			beamGeometry,
			new THREE.ShaderMaterial({
				vertexShader: BEAM_VERTEX,
				fragmentShader: BEAM_FRAGMENT,
				uniforms: { uColor: { value: new THREE.Color() }, uStrength: { value: 0 } },
				transparent: true,
				depthWrite: false,
				side: THREE.DoubleSide,
				blending: THREE.AdditiveBlending,
			}),
		);
		beam.renderOrder = 20;
		const bulb = new THREE.Mesh(
			bulbGeometry,
			new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, toneMapped: false }),
		);
		bulb.renderOrder = 30;
		// A pale lamp would vanish against a pale backdrop without an edge.
		const edge = new THREE.Mesh(bulbGeometry, edgeMaterial);
		edge.scale.setScalar(1.22);
		edge.renderOrder = 29;
		bulb.add(edge);
		const line = new THREE.Line(
			new THREE.BufferGeometry(),
			new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthTest: false }),
		);
		line.renderOrder = 29;
		line.frustumCulled = false;
		const handle = new THREE.Group();
		handle.add(beam, bulb, line);
		this.group.add(handle);
		return { kind: "light", handle, beam, bulb, line };
	}

	private updateScreen(item: ScreenItem, timeSec: number): void {
		let view = this.views.get(item.id);
		if (view?.kind !== "screen") {
			const handle = new THREE.Mesh(
				screenGeometry,
				new THREE.MeshBasicMaterial({ color: 0x0b0d12, side: THREE.DoubleSide, toneMapped: false }),
			);
			handle.rotation.order = "XYZ";
			this.group.add(handle);
			view = { kind: "screen", handle, texture: null, source: null, frame: -1 };
			this.views.set(item.id, view);
		}
		const { handle } = view;
		const pose = evaluateItemPose(item, timeSec);
		const picture = mediaPlayback.picture(item);
		const asset = mediaPlayback.asset(item.mediaId);
		const aspect = asset?.height ? asset.width / asset.height : 16 / 9;
		handle.userData.aspect = aspect;
		handle.visible = isItemOn(item, timeSec) && pose.opacity > 0.001;
		handle.position.set(pose.x, pose.y, pose.z);
		handle.rotation.set(pose.rx * DEG2RAD, pose.ry * DEG2RAD, pose.rz * DEG2RAD);
		handle.scale.set(pose.size, pose.size / aspect, pose.size);
		handle.material.opacity = Math.min(1, pose.opacity);
		const seeThrough = pose.opacity < 0.999 || item.media === "image";
		if (handle.material.transparent !== seeThrough) {
			handle.material.transparent = seeThrough;
			handle.material.needsUpdate = true;
		}

		if (!picture) return; // keep the last picture while a video is between frames
		if (view.source !== picture.source) {
			view.texture?.dispose();
			view.texture = new THREE.Texture(picture.source);
			view.texture.colorSpace = THREE.SRGBColorSpace;
			view.texture.generateMipmaps = false;
			view.texture.minFilter = THREE.LinearFilter;
			view.source = picture.source;
			view.frame = -1;
			handle.material.map = view.texture;
			handle.material.color.set(0xffffff);
			handle.material.needsUpdate = true;
		}
		if (view.texture && view.frame !== picture.frame) {
			view.frame = picture.frame;
			view.texture.needsUpdate = true;
		}
	}

	private remove(id: string, view: ItemView): void {
		view.handle.removeFromParent();
		if (view.kind === "light") {
			view.beam.material.dispose();
			view.bulb.material.dispose();
			view.line.geometry.dispose();
			view.line.material.dispose();
		} else {
			view.texture?.dispose();
			view.handle.material.dispose();
		}
		this.views.delete(id);
	}

	dispose(): void {
		for (const [id, view] of this.views) this.remove(id, view);
		this.group.removeFromParent();
	}
}

export function isSceneItem(item: DirectorItem): item is LightItem | ScreenItem {
	return item.kind === "light" || item.kind === "screen";
}

/** Turns a gizmo drag back into the numbers an item keeps. */
export function poseFromObject(
	item: LightItem | ScreenItem,
	obj: THREE.Object3D,
	mode: "translate" | "rotate" | "scale",
	current: Record<string, number>,
): Record<string, number> {
	const r = (n: number) => Math.round(n * 1000) / 1000;
	const place = { x: r(obj.position.x), y: r(obj.position.y), z: r(obj.position.z) };
	if (item.kind === "light" || mode === "translate") return place;
	if (mode === "rotate") {
		return { rx: r(obj.rotation.x / DEG2RAD), ry: r(obj.rotation.y / DEG2RAD), rz: r(obj.rotation.z / DEG2RAD) };
	}
	// Pictures keep their shape: whichever way the handle was pulled furthest sets the size.
	const size = current.size ?? 1;
	const aspect = obj.userData.aspect ?? 1;
	const ratios = [obj.scale.x / size, (obj.scale.y * aspect) / size, obj.scale.z / size];
	const ratio = ratios.reduce((a, b) => (Math.abs(b - 1) > Math.abs(a - 1) ? b : a), 1);
	return { size: r(Math.max(0.05, Math.abs(ratio * size))) };
}
