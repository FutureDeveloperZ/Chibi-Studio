import { afterAll, beforeEach, expect, test } from "bun:test";
import { strToU8, unzipSync, zipSync } from "fflate";
import { createDefaultDirector } from "../src/engine/directorDefaults";
import { mediaPlayback } from "../src/engine/MediaPlayback";
import {
	captureViewportThumbnail,
	collectSceneInventory,
	CSTUDIO_HEADER_BYTES,
	decodeCstudioBuffer,
	encodeCstudioBuffer,
	exportCstudioArchive,
	importCstudioArchive,
	inspectCstudioArchive,
	isCstudioFileName,
} from "../src/services/cstudioArchive";
import {
	deleteUserDanceRecord,
	deleteUserStageRecord,
	getUserDanceRecord,
	getUserStageRecord,
	saveUserDance,
	saveUserStage,
} from "../src/services/customAssetStore";
import { useAudioStore } from "../src/store/useAudioStore";
import { createDefaultSlot, useStudioStore } from "../src/store/useStudioStore";
import type {
	CaptureFrameCallbacks,
	CustomDanceEntry,
	CustomStage3DEntry,
	ImageItem,
	JukeboxTrack,
	ScreenItem,
	SoundItem,
} from "../src/types/studio";

// ─── Just enough browser ────────────────────────────────────────────────────

const g = globalThis as Record<string, unknown>;
const browserGlobals = ["Image", "document", "HTMLVideoElement"];
const originals = browserGlobals.map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const);

class FakePlayer extends EventTarget {
	readyState = 1;
	duration = 3;
	currentTime = 0;
	load() {}
	pause() {}
	removeAttribute() {}
}
class FakeCanvas {
	width = 0;
	height = 0;
	getContext = () => ({ fillRect() {}, drawImage() {} });
	toBlob = (done: (b: Blob) => void, type: string) => done(new Blob([`${this.width}x${this.height}`], { type }));
}
const jukebox = new FakePlayer();
g.HTMLVideoElement = class {};
g.Image = class {
	naturalWidth = 4;
	naturalHeight = 2;
	decode = async () => {};
};
g.document = {
	createElement: (tag: string) => (tag === "canvas" ? new FakeCanvas() : new FakePlayer()),
	getElementById: () => jukebox,
};
afterAll(() => {
	for (const [k, d] of originals) {
		if (d) Object.defineProperty(globalThis, k, d);
		else delete g[k];
	}
});

// ─── A scene that uses everything ───────────────────────────────────────────

const STAGE = "stage3d:user:aa11";
const DANCE = "dance:user:bb22";
const CUE_DANCE = "dance:user:lib:wave";
const MODEL = "local:cc33";
const CUE_MODEL = "local:dd44";

const song = new Uint8Array(5000).map((_, i) => (i * 31) & 255);
const picture = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const stageModel = new Uint8Array(3001).map((_, i) => i & 255);
const sky = new Uint8Array([9, 8, 7]);
const danceData = new Uint8Array(4000).fill(7);
const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 2, 0, 0, 0, 5]);

const track: JukeboxTrack = {
	id: 7,
	bgm: "bgm_test",
	name: "Test Song",
	artist: "Someone",
	theme: 1,
	isLoop: true,
	playTime: 90,
	albumName: "Album",
	coverUrl: "",
	bgColor: "#000",
};
const danceMeta = (id: string): CustomDanceEntry => ({
	id,
	name: `Dance ${id}`,
	category: "imported",
	format: "vmd",
	bpm: 120,
	duration: 10,
	tags: [],
	energy: 0.5,
});
const stageMeta: CustomStage3DEntry = {
	id: STAGE,
	name: "My Stage",
	game: "Custom 3D",
	format: "pack",
	bytes: stageModel.length,
	createdAt: 1,
};
const base = { visible: true, startSec: 0, durationSec: null, keyframes: [] };
const overlay = { x: 50, y: 50, size: 30, rotation: 0, opacity: 1 };
const soundItem: SoundItem = {
	...base,
	id: "s1",
	kind: "sound",
	name: "Song",
	pose: { volume: 1 },
	mediaId: "media-song",
	offsetSec: 0,
	loop: false,
	fadeIn: 0,
	fadeOut: 0,
};
const imageItem: ImageItem = {
	...base,
	id: "i1",
	kind: "image",
	name: "Logo",
	pose: overlay,
	mediaId: "media-pic",
	fadeIn: 0,
	fadeOut: 0,
};
const screenItem: ScreenItem = {
	...base,
	id: "sc1",
	kind: "screen",
	name: "Screen",
	pose: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0, size: 1, opacity: 1 },
	mediaId: "media-pic", // the same file as the logo
	media: "image",
	offsetSec: 0,
	loop: false,
	volume: 0,
};

const pristine = useStudioStore.getState();
const pristineAudio = useAudioStore.getState();
const bufferOf = (b: Uint8Array) => b.slice().buffer as ArrayBuffer;
const bytesOf = async (b: Blob) => new Uint8Array(await b.arrayBuffer());

/** As on another computer: nothing in memory, nothing stored. */
async function freshStudio() {
	useStudioStore.setState(pristine, true);
	useAudioStore.setState(pristineAudio, true);
	(mediaPlayback as unknown as { assets: Map<string, unknown> }).assets.clear();
	for (const id of [DANCE, CUE_DANCE]) await deleteUserDanceRecord(id);
	await deleteUserStageRecord(STAGE);
}

async function buildScene() {
	await mediaPlayback.hydrate("media-song", new Blob([song], { type: "audio/mpeg" }), "song.mp3");
	await mediaPlayback.hydrate("media-pic", new Blob([picture], { type: "image/png" }), "logo.png");
	for (const id of [DANCE, CUE_DANCE]) {
		await saveUserDance({ meta: danceMeta(id), buffer: bufferOf(danceData), fileName: "dance.vmd" });
	}
	await saveUserStage({
		meta: stageMeta,
		buffer: bufferOf(stageModel),
		fileName: "stage.glb",
		skyboxBuffer: bufferOf(sky),
		skyboxMime: "image/webp",
	});
	const s = useStudioStore.getState();
	for (const [id, name] of [
		[MODEL, "chair"],
		[CUE_MODEL, "robot"],
	]) {
		const file = new File([glb], `${name}.glb`, { type: "model/gltf-binary" });
		s.restoreLocalModel({ id, name, file, size: glb.length });
	}
	const one = createDefaultSlot(1, "c010_00");
	const two = { ...createDefaultSlot(4, MODEL, [1, 0, 0]), motion: DANCE };
	two.weapon = { ...two.weapon, source: "donorC", donorId: MODEL };
	const cue = { slotId: 1, startSec: 0, durationSec: 4, clip: "", blendSec: 0.2 };
	useStudioStore.setState({
		slots: [one, two],
		activeId: 4,
		props: [
			{
				id: "p1",
				label: "Chair",
				sourceType: "local",
				localFileId: MODEL,
				slotId: null,
				bone: "",
				visible: true,
				transform: { position: [0, 1, 0], rotation: [0, 0, 0], scale: [1, 1, 1] },
				status: "error",
				error: "old error",
			},
		],
		stage: {
			...s.stage,
			background: "stage3d",
			stage3d: { ...s.stage.stage3d, activeId: STAGE, status: "error", error: "old error" },
		},
		director: {
			...createDefaultDirector(),
			danceCues: [
				{ ...cue, id: "c1", motionId: CUE_DANCE },
				{ ...cue, id: "c2", startSec: 4, motionId: CUE_MODEL },
				{ ...cue, id: "c3", startSec: 8, motionId: "dance:builtin:idol" },
			],
			items: [soundItem, imageItem, screenItem],
		},
		cameraView: { kind: "camera", id: "cam-1" },
		beatSync: { ...s.beatSync, enabled: true, sourceBpm: 140, activeTrackKey: "bgm_test" },
		timeline: { ...s.timeline, duration: 12, trimStart: 2, trimEnd: 5, time: 3, speed: 0.5 },
	});
	s.updateExportSettings({ fps: 60 });
	useAudioStore.setState({ activeTrack: track, loop: false, currentTime: 12, bgm: 0.4 });
}

beforeEach(async () => {
	await freshStudio();
	await buildScene();
});

// ─── Container ──────────────────────────────────────────────────────────────

test("the header is laid out as documented", () => {
	const file = encodeCstudioBuffer(strToU8("123456789"), { hasThumbnail: true, encoded: false });
	const view = new DataView(file.buffer);
	expect(new TextDecoder().decode(file.subarray(0, 8))).toBe("CSTUDIO1");
	expect(view.getUint16(8, true)).toBe(1);
	expect(view.getUint16(10, true)).toBe(1);
	expect(view.getUint32(12, true)).toBe(9);
	expect(view.getUint32(16, true)).toBe(0xcbf43926); // the CRC-32 check value
	expect(CSTUDIO_HEADER_BYTES).toBe(20);
});

test("payloads of any length survive, from any offset, without touching the input", () => {
	for (let n = 0; n < 12; n++) {
		const payload = new Uint8Array(n).map((_, i) => i + 1);
		const file = encodeCstudioBuffer(payload);
		const shifted = new Uint8Array(file.length + 3);
		shifted.set(file, 3);
		const before = shifted.slice();
		expect(decodeCstudioBuffer(shifted.subarray(3)).payload).toEqual(payload);
		expect(shifted).toEqual(before);
		expect(payload).toEqual(new Uint8Array(n).map((_, i) => i + 1));
	}
});

test("encoding is repeatable and hides the ZIP", () => {
	const zip = zipSync({ "a.txt": strToU8("hello") }, { mtime: new Date(2020, 1, 1) });
	const file = encodeCstudioBuffer(zip);
	expect(file).toEqual(encodeCstudioBuffer(zip));
	expect(file.slice(20, 24)).not.toEqual(zip.slice(0, 4));
});

test("files that are wrong, cut short, damaged or too new are refused", () => {
	const file = encodeCstudioBuffer(new Uint8Array(100).fill(5));
	expect(() => decodeCstudioBuffer(strToU8("PK\u0003\u0004 something else"))).toThrow("isn't a .cstudio");
	expect(() => decodeCstudioBuffer(new Uint8Array(0))).toThrow("isn't a .cstudio");
	expect(() => decodeCstudioBuffer(file.subarray(0, 12))).toThrow("incomplete");
	expect(() => decodeCstudioBuffer(file.subarray(0, 90))).toThrow("incomplete");
	const flipped = file.slice();
	flipped[60] ^= 1;
	expect(() => decodeCstudioBuffer(flipped)).toThrow("damaged");
	const newer = file.slice();
	newer[8] = 2;
	expect(() => decodeCstudioBuffer(newer)).toThrow("newer version");
});

test("file names", async () => {
	expect(isCstudioFileName("My Scene.CSTUDIO")).toBe(true);
	expect(isCstudioFileName("scene.json")).toBe(false);
	const nameFor = async (name: string) => (await exportCstudioArchive({ name })).fileName;
	expect(await nameFor("a/b: c?")).toBe("a-b- c.cstudio");
	expect(await nameFor("scene.cstudio")).toBe("scene.cstudio");
	expect(await nameFor("ラピ")).toBe("ラピ.cstudio");
	expect(await nameFor("///")).toBe("enikk-scene.cstudio");
});

// ─── Contents ───────────────────────────────────────────────────────────────

test("the inventory lists each file once with its size", async () => {
	const inv = await collectSceneInventory();
	expect(inv).toMatchObject({
		castCount: 2,
		propCount: 1,
		directorCueCount: 3,
		directorCameraCount: 1,
		directorItemCount: 3,
		jukeboxTrack: track,
		customStage: { id: STAGE, name: "My Stage", bytes: stageModel.length + sky.length },
	});
	expect(inv.mediaItems).toEqual([
		{ id: "media-song", name: "song.mp3", kind: "audio", bytes: song.length },
		{ id: "media-pic", name: "logo.png", kind: "image", bytes: picture.length },
	]);
	expect(inv.customDances.map((d) => d.id).sort()).toEqual([DANCE, CUE_DANCE].sort());
	expect(inv.localModels.map((m) => m.id).sort()).toEqual([MODEL, CUE_MODEL].sort());
	expect(inv.totalAssetBytes).toBe(
		song.length + picture.length + stageModel.length + sky.length + 2 * danceData.length + 2 * glb.length,
	);
});

test("inspecting shows the contents and picture without opening anything", async () => {
	const { blob, totalBytes, warnings } = await exportCstudioArchive({
		name: "Demo",
		notes: "hi",
		thumbnailBlob: new Blob([picture], { type: "image/webp" }),
	});
	expect(warnings).toEqual([]);
	await freshStudio();
	const seen = await inspectCstudioArchive(blob);
	expect(seen).toMatchObject({ version: 1, assetCount: 7, totalBytes, warnings: [] });
	expect(seen.manifest).toMatchObject({ schema: "enikk-cstudio/v1", name: "Demo", notes: "hi" });
	expect(seen.thumbnailBlob?.type).toBe("image/webp");
	expect(await bytesOf(seen.thumbnailBlob as Blob)).toEqual(picture);
	expect(useStudioStore.getState().slots).toEqual(pristine.slots);
	expect(await getUserStageRecord(STAGE)).toBeNull();
});

test("the archive uses the documented paths", async () => {
	const { blob } = await exportCstudioArchive({ thumbnailBlob: new Blob([picture], { type: "image/jpeg" }) });
	const { payload, hasThumbnail } = decodeCstudioBuffer(await bytesOf(blob));
	expect(hasThumbnail).toBe(true);
	expect(Object.keys(unzipSync(payload)).sort()).toEqual(
		[
			"manifest.json",
			"thumbnail.jpg",
			"assets/media/media-song",
			"assets/media/media-pic",
			`assets/stages/${STAGE}/model`,
			`assets/stages/${STAGE}/skybox`,
			`assets/dances/${DANCE}`,
			`assets/dances/${CUE_DANCE}`,
			`assets/models/${MODEL}`,
			`assets/models/${CUE_MODEL}`,
		].sort(),
	);
});

test("a scene opens on another computer with everything it used", async () => {
	const { blob } = await exportCstudioArchive();
	await freshStudio();
	const progress: number[] = [];
	const { restored, warnings } = await importCstudioArchive(blob, { onProgress: (_, p) => progress.push(p) });

	expect(restored).toEqual({
		slots: 2,
		props: 1,
		media: 2,
		stages: 1,
		dances: 2,
		localModels: 2,
		jukeboxTrack: "Test Song",
	});
	// There's no IndexedDB here, as in a private window.
	expect(warnings).toHaveLength(1);
	expect(warnings[0]).toContain("gone after a reload");
	expect(progress).toEqual([...progress].sort((a, b) => a - b));
	expect(progress.at(-1)).toBe(1);

	const s = useStudioStore.getState();
	expect(s.slots.map((x) => [x.id, x.actor, x.motion])).toEqual([
		[1, "c010_00", "c010_00"],
		[4, MODEL, DANCE],
	]);
	expect(s.slots[1].weapon.donorId).toBe(MODEL);
	expect(s.activeId).toBe(4);
	expect(s.props[0]).toMatchObject({ id: "p1", localFileId: MODEL, status: "loading" });
	expect(s.props[0].error).toBeUndefined();
	expect(s.stage.stage3d).toMatchObject({ activeId: STAGE, status: "idle" });
	expect(s.stage.stage3d.error).toBeUndefined();
	expect(s.timeline).toMatchObject({ duration: 12, trimStart: 2, trimEnd: 5, time: 3, speed: 0.5 });
	expect(s.director.items).toEqual([soundItem, imageItem, screenItem]);
	expect(s.director.danceCues).toHaveLength(3);
	expect(s.cameraView).toEqual({ kind: "camera", id: "cam-1" });
	expect(s.beatSync).toMatchObject({ enabled: true, sourceBpm: 140, detecting: false });

	expect(await bytesOf(s.localModels[MODEL].file)).toEqual(glb);
	expect(s.localModels[MODEL]).toMatchObject({ id: MODEL, name: "chair", size: glb.length });
	expect(s.localModels[MODEL].file.name).toBe("chair.glb");
	const asset = mediaPlayback.asset("media-song");
	expect(asset).toMatchObject({ name: "song.mp3", kind: "audio", durationSec: 3 });
	expect(await bytesOf(asset?.blob as Blob)).toEqual(song);
	expect(s.userStages.map((x) => x.id)).toEqual([STAGE]);
	const stage = await getUserStageRecord(STAGE);
	expect(new Uint8Array(stage?.buffer as ArrayBuffer)).toEqual(stageModel);
	expect(new Uint8Array(stage?.skyboxBuffer as ArrayBuffer)).toEqual(sky);
	const dance = await getUserDanceRecord(CUE_DANCE);
	expect(new Uint8Array(dance?.buffer as ArrayBuffer)).toEqual(danceData);
	expect(s.userDances).toHaveLength(2);

	const a = useAudioStore.getState();
	expect(a).toMatchObject({ activeTrack: track, playing: false, loop: false, bgm: 0.4 });
	jukebox.dispatchEvent(new Event("loadedmetadata"));
	expect(jukebox.currentTime).toBe(12);
});

test("an opened scene saves again unchanged", async () => {
	const first = await exportCstudioArchive();
	await freshStudio();
	await importCstudioArchive(first.blob);
	const again = await exportCstudioArchive();
	expect(again.warnings).toEqual([]);
	expect(again.manifest.assets).toEqual(first.manifest.assets);
	expect({ ...again.manifest.scene, exportedAt: "", exportSettings: null }).toEqual({
		...first.manifest.scene,
		exportedAt: "",
		exportSettings: null,
	});
});

test("export settings only come back when asked for", async () => {
	const { blob } = await exportCstudioArchive();
	await freshStudio();
	await importCstudioArchive(blob);
	expect(useStudioStore.getState().exportSettings.fps).not.toBe(60);
	await freshStudio();
	await importCstudioArchive(blob, { restoreExportSettings: true });
	expect(useStudioStore.getState()).toMatchObject({ exportSubject: "director", exportSettings: { fps: 60 } });
});

test("anything can be left out when saving", async () => {
	const { manifest, warnings, blob } = await exportCstudioArchive({
		includeMedia: false,
		includeJukebox: false,
		includeCustomStages: false,
		includeCustomDances: false,
		includeLocalModels: false,
		includeExportSettings: false,
	});
	expect(warnings).toHaveLength(4);
	expect(manifest.audio).toBeNull();
	expect(manifest.scene.exportSettings).toBeUndefined();
	expect(manifest.inventory).toMatchObject({ jukeboxTrack: null, mediaItems: [], customStage: null, totalAssetBytes: 0 });
	expect((await inspectCstudioArchive(blob)).assetCount).toBe(0);
	// Music that isn't part of the file is none of its business.
	await importCstudioArchive(blob);
	expect(useAudioStore.getState().activeTrack).toEqual(track);
});

test("anything can be left out when opening", async () => {
	const { blob } = await exportCstudioArchive();
	await freshStudio();
	const { restored } = await importCstudioArchive(blob, {
		restoreJukebox: false,
		restoreMedia: false,
		restoreCustomAssets: false,
	});
	expect(restored).toEqual({
		slots: 2,
		props: 1,
		media: 0,
		stages: 0,
		dances: 0,
		localModels: 0,
		jukeboxTrack: null,
	});
	expect(useAudioStore.getState().activeTrack).toBeNull();
	expect(useStudioStore.getState().localModels).toEqual({});
});

test("a scene saved without music stops the music", async () => {
	useAudioStore.setState({ activeTrack: null });
	const { blob } = await exportCstudioArchive();
	useAudioStore.setState({ activeTrack: track, playing: true });
	await importCstudioArchive(blob);
	expect(useAudioStore.getState()).toMatchObject({ activeTrack: null, playing: false });
});

test("autoplay starts the song", async () => {
	const { blob } = await exportCstudioArchive();
	await freshStudio();
	await importCstudioArchive(blob, { autoPlayAudio: true });
	expect(useAudioStore.getState().playing).toBe(true);
});

test("lost files are reported and don't stop the export", async () => {
	useStudioStore.setState({ localModels: {} });
	await deleteUserDanceRecord(DANCE);
	const inv = await collectSceneInventory();
	expect(inv.customDances.find((d) => d.id === DANCE)).toMatchObject({ missing: true, bytes: 0 });
	const { warnings, blob } = await exportCstudioArchive();
	expect(warnings).toHaveLength(3);
	expect((await inspectCstudioArchive(blob)).warnings).toEqual(warnings);
});

test("a file that arrives clears the missing mark", async () => {
	expect(mediaPlayback.asset("media-late")).toBeNull();
	await new Promise((r) => setTimeout(r, 1));
	expect(mediaPlayback.isMissing("media-late")).toBe(true);
	mediaPlayback.asset("media-race"); // still looking when the file turns up
	for (const id of ["media-late", "media-race"]) {
		await mediaPlayback.hydrate(id, new Blob([picture], { type: "image/png" }), "x.png");
	}
	await new Promise((r) => setTimeout(r, 1));
	expect(mediaPlayback.asset("media-late")?.kind).toBe("image");
	expect(mediaPlayback.asset("media-race")?.kind).toBe("image");
});

test("a bad file changes nothing", async () => {
	const { blob } = await exportCstudioArchive();
	await freshStudio();
	const bytes = await bytesOf(blob);
	bytes[bytes.length - 9] ^= 255;
	await expect(importCstudioArchive(bytes)).rejects.toThrow("damaged");
	const noScene = encodeCstudioBuffer(zipSync({ "manifest.json": strToU8('{"schema":"enikk-cstudio/v1"}') }));
	await expect(importCstudioArchive(noScene)).rejects.toThrow("no scene");
	await expect(importCstudioArchive(encodeCstudioBuffer(new Uint8Array(50)))).rejects.toThrow("damaged");
	expect(useStudioStore.getState().slots).toEqual(pristine.slots);
	expect(useStudioStore.getState().localModels).toEqual({});
});

test("a file can't replace built-in dances", async () => {
	const { blob } = await exportCstudioArchive();
	const files = unzipSync(decodeCstudioBuffer(await bytesOf(blob)).payload);
	const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
	manifest.assets.dances[0].id = "dance:builtin:idol";
	files["manifest.json"] = strToU8(JSON.stringify(manifest));
	await freshStudio();
	const { restored, warnings } = await importCstudioArchive(encodeCstudioBuffer(zipSync(files)));
	expect(restored.dances).toBe(1);
	expect(warnings.some((w) => w.includes("missing from the file"))).toBe(true);
	expect(useStudioStore.getState().userDances).toHaveLength(1);
});

test("the trim outlasts characters loading", async () => {
	const { blob } = await exportCstudioArchive();
	await freshStudio();
	await importCstudioArchive(blob);
	const { updateTimeline } = useStudioStore.getState();
	updateTimeline({ duration: 1.2, trimStart: 1.1, trimEnd: 1.2 }); // what the engine does meanwhile
	updateTimeline({ duration: 12, trimStart: 0, trimEnd: 12 });
	expect(useStudioStore.getState().timeline).toMatchObject({ trimStart: 2, trimEnd: 5 });
});

test("the viewport is photographed small and its camera comes back", async () => {
	expect(await captureViewportThumbnail()).toBeNull();
	const pose = { position: [1, 2, 3], target: [0, 1, 0], fov: 40 };
	const calls: unknown[] = [];
	const sceneBridge = {
		getViewportCanvas: () => ({ width: 1920, height: 1080 }),
		getCameraSnapshot: () => pose,
		reloadAssets: () => calls.push("reload"),
		restoreCamera: (p: unknown) => calls.push(p),
	} as unknown as CaptureFrameCallbacks;
	useStudioStore.setState({ sceneBridge });
	const shot = await captureViewportThumbnail();
	expect(shot?.type).toBe("image/webp");
	expect(await shot?.text()).toBe("640x360");
	const { blob, manifest } = await exportCstudioArchive();
	expect(manifest.thumbnailMime).toBe("image/webp");
	await importCstudioArchive(blob);
	expect(calls).toEqual(["reload", pose]);
});

test("stage element edits survive archive export without the runtime stage inventory", async () => {
	const store = useStudioStore.getState();
	store.updateStage3D({
		animPlaying: false,
		animSpeed: 0.75,
		discoveredElements: [{
			id: "ball", name: "Ball", kind: "animated", animated: true,
			clipNames: ["Bounce"], duration: 2, meshCount: 1, skinned: false,
		}],
	});
	store.updateStageElement("ball", {
		clipName: "Bounce", visible: false, speed: 2, timeOffset: -1.25,
		position: [1, 2, 3], rotation: [0, 45, 0], scale: [1, 2, 1],
	});
	const expected = useStudioStore.getState().stage.stage3d.elements;
	const { blob } = await exportCstudioArchive();
	const { manifest } = await inspectCstudioArchive(blob);
	expect(manifest.scene.stage.stage3d.discoveredElements).toBeUndefined();
	await freshStudio();
	await importCstudioArchive(blob);
	const restored = useStudioStore.getState().stage.stage3d;
	expect(restored).toMatchObject({ animPlaying: false, animSpeed: 0.75, discoveredElements: [] });
	expect(restored.elements).toEqual(expected);
});
