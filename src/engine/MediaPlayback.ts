import { getMedia, saveMedia } from "../services/customAssetStore";
import type { DirectorItem, ImageItem, ScreenItem, SoundItem, VideoItem } from "../types/studio";
import { evaluateItemPose, isItemOn, itemFade } from "./DirectorEngine";

export type MediaItem = ImageItem | VideoItem | ScreenItem | SoundItem;
type PlayedItem = VideoItem | ScreenItem | SoundItem;

export interface MediaAsset {
	url: string;
	blob: Blob;
	name: string;
	kind: "image" | "video" | "audio";
	width: number;
	height: number;
	durationSec: number; // Infinity for pictures
	image: HTMLImageElement | null;
}

interface Player {
	el: HTMLVideoElement | HTMLAudioElement;
	mediaId: string;
	/** Counts new pictures, so a texture knows when to upload again. */
	frame: number;
}

const DRIFT_SEC = 0.15;
const LOAD_TIMEOUT_MS = 20_000;
const SEEK_TIMEOUT_MS = 5_000;

export function isMediaItem(item: DirectorItem): item is MediaItem {
	return item.kind !== "light" && item.kind !== "text";
}

function isPlayed(item: DirectorItem): item is PlayedItem {
	return (
		item.kind === "video" || item.kind === "sound" || (item.kind === "screen" && item.media === "video")
	);
}

function settled(el: HTMLElement, event: string, ms: number): Promise<boolean> {
	return new Promise((resolve) => {
		const finish = (ok: boolean) => {
			window.clearTimeout(timer);
			el.removeEventListener(event, onOk);
			el.removeEventListener("error", onFail);
			resolve(ok);
		};
		const onOk = () => finish(true);
		const onFail = () => finish(false);
		const timer = window.setTimeout(onFail, ms);
		el.addEventListener(event, onOk);
		el.addEventListener("error", onFail);
	});
}

function createPlayer(kind: "video" | "audio", url: string): HTMLVideoElement | HTMLAudioElement {
	const el = document.createElement(kind);
	el.preload = "auto";
	if (el instanceof HTMLVideoElement) el.playsInline = true;
	el.src = url;
	return el;
}

async function readAsset(blob: Blob, name: string): Promise<MediaAsset> {
	const url = URL.createObjectURL(blob);
	try {
		if (blob.type.startsWith("image/")) {
			const image = new Image();
			image.src = url;
			await image.decode();
			return {
				url,
				blob,
				name,
				kind: "image",
				width: image.naturalWidth,
				height: image.naturalHeight,
				durationSec: Infinity,
				image,
			};
		}
		const kind = blob.type.startsWith("audio/") ? "audio" : "video";
		const el = createPlayer(kind, url);
		const ready = el.readyState >= 1 || (await settled(el, "loadedmetadata", LOAD_TIMEOUT_MS));
		const width = el instanceof HTMLVideoElement ? el.videoWidth : 0;
		const height = el instanceof HTMLVideoElement ? el.videoHeight : 0;
		if (!ready || (kind === "video" && !width)) throw new Error("unreadable");
		if (!Number.isFinite(el.duration)) {
			// Screen recordings often don't say how long they are until the end has been visited.
			const known = settled(el, "durationchange", SEEK_TIMEOUT_MS);
			el.currentTime = 1e7;
			await known;
		}
		const durationSec = Number.isFinite(el.duration) ? el.duration : el.currentTime;
		el.removeAttribute("src");
		el.load();
		return { url, blob, name, kind, width, height, durationSec, image: null };
	} catch {
		URL.revokeObjectURL(url);
		throw new Error(`This browser can't open "${name}". Try MP4 or WebM, PNG or JPG, MP3 or WAV.`);
	}
}

/** Where in its file an item is at `timeSec`, or `null` once a file that doesn't loop has run out. */
export function mediaTimeAt(item: PlayedItem, timeSec: number, fileSec: number): number | null {
	const local = Math.max(0, timeSec - item.startSec) + item.offsetSec;
	if (item.loop && fileSec > 0) return local % fileSec;
	return local < fileSec ? local : null;
}

export function mediaVolumeAt(item: PlayedItem, timeSec: number): number {
	if (item.kind !== "sound") return item.volume;
	return evaluateItemPose(item, timeSec).volume * itemFade(item, timeSec);
}

/**
 * The files behind pictures, videos and sounds, and one player per item that keeps up with the
 * playhead. Exports pause everything and step each video to the exact frame instead.
 */
class MediaPlayback {
	private readonly assets = new Map<string, MediaAsset | "loading" | "missing">();
	private readonly players = new Map<string, Player>();

	/** Adds a file the user picked. Resolves whether it will still be here after a reload. */
	async add(file: File): Promise<{ mediaId: string; asset: MediaAsset; kept: boolean }> {
		const asset = await readAsset(file, file.name);
		const mediaId = `media-${crypto.randomUUID().slice(0, 12)}`;
		this.assets.set(mediaId, asset);
		const kept = await saveMedia({ id: mediaId, name: file.name, blob: file });
		return { mediaId, asset, kept };
	}

	/** Makes a file from an opened scene usable under the id the scene knows it by. */
	async hydrate(mediaId: string, blob: Blob, name: string): Promise<void> {
		if (typeof this.assets.get(mediaId) === "object") return; // ids are never reused for another file
		this.assets.set(mediaId, await readAsset(blob, name));
	}

	asset(mediaId: string): MediaAsset | null {
		const known = this.assets.get(mediaId);
		if (known === undefined) void this.load(mediaId);
		return typeof known === "object" ? known : null;
	}

	/** True when a saved scene names a file this browser doesn't have. */
	isMissing(mediaId: string): boolean {
		return this.assets.get(mediaId) === "missing";
	}

	private async load(mediaId: string): Promise<void> {
		this.assets.set(mediaId, "loading");
		let found: MediaAsset | "missing" = "missing";
		try {
			const record = await getMedia(mediaId);
			if (record) found = await readAsset(record.blob, record.name);
		} catch {
			// stays missing
		}
		// An opened scene may have brought the file along in the meantime.
		if (this.assets.get(mediaId) === "loading") this.assets.set(mediaId, found);
		else if (found !== "missing") URL.revokeObjectURL(found.url);
	}

	/** Waits for every file `items` use, so an export doesn't start without one. */
	async ready(items: DirectorItem[]): Promise<void> {
		const ids = new Set(items.filter(isMediaItem).map((i) => i.mediaId));
		for (const id of ids) {
			this.asset(id);
			const giveUp = performance.now() + LOAD_TIMEOUT_MS;
			while (this.assets.get(id) === "loading" && performance.now() < giveUp) {
				await new Promise((r) => setTimeout(r, 30));
			}
		}
	}

	private playerFor(item: PlayedItem): Player | null {
		const asset = this.asset(item.mediaId);
		if (!asset || asset.kind === "image") return null;
		const existing = this.players.get(item.id);
		if (existing?.mediaId === item.mediaId) return existing;
		if (existing) this.drop(item.id);

		const el = createPlayer(asset.kind, asset.url);
		const player: Player = { el, mediaId: item.mediaId, frame: 0 };
		if (el instanceof HTMLVideoElement) {
			// three.js sizes textures by these rather than by videoWidth / videoHeight.
			el.width = asset.width;
			el.height = asset.height;
		}
		for (const event of ["loadeddata", "seeked"]) {
			el.addEventListener(event, () => {
				player.frame++;
			});
		}
		this.players.set(item.id, player);
		return player;
	}

	private drop(itemId: string): void {
		const player = this.players.get(itemId);
		if (!player) return;
		player.el.pause();
		player.el.removeAttribute("src");
		player.el.load();
		this.players.delete(itemId);
	}

	/** Keeps every player with the live playhead. Called once per viewport frame. */
	follow(
		items: DirectorItem[],
		timeSec: number,
		{ playing, speed, gain }: { playing: boolean; speed: number; gain: number },
	): void {
		const wanted = new Set<string>();
		for (const item of items) {
			if (!isPlayed(item)) continue;
			wanted.add(item.id);
			const player = this.playerFor(item);
			const asset = this.asset(item.mediaId);
			if (!player || !asset) continue;
			const { el } = player;
			const at = isItemOn(item, timeSec) ? mediaTimeAt(item, timeSec, asset.durationSec) : null;
			if (at === null || !playing) {
				if (!el.paused) el.pause();
				if (at !== null && !el.seeking && Math.abs(el.currentTime - at) > 0.02) el.currentTime = at;
				continue;
			}
			el.volume = Math.max(0, Math.min(1, mediaVolumeAt(item, timeSec) * gain));
			el.playbackRate = Math.max(0.1, Math.min(8, speed));
			if (!el.seeking && Math.abs(el.currentTime - at) > DRIFT_SEC) el.currentTime = at;
			if (el.paused) {
				el.play().catch((err: unknown) => {
					// Browsers refuse sound before the first click on the page; the picture can still run.
					// (Pausing again straight away also rejects, and says nothing about sound.)
					if (err instanceof DOMException && err.name === "NotAllowedError") el.muted = true;
				});
			}
			player.frame++;
		}
		for (const id of [...this.players.keys()]) if (!wanted.has(id)) this.drop(id);
	}

	/** Steps every visible video to exactly `timeSec` and waits for the picture. */
	async stepTo(items: DirectorItem[], timeSec: number): Promise<void> {
		await Promise.all(
			items.map(async (item) => {
				if (!isPlayed(item) || item.kind === "sound") return;
				const player = this.playerFor(item);
				const asset = this.asset(item.mediaId);
				if (!player || !asset) return;
				const { el } = player;
				el.pause();
				if (!isItemOn(item, timeSec)) return;
				const at = mediaTimeAt(item, timeSec, asset.durationSec);
				if (at === null) return;
				if (el.readyState < 2) await settled(el, "loadeddata", LOAD_TIMEOUT_MS);
				if (Math.abs(el.currentTime - at) < 1e-4) return;
				const arrived = settled(el, "seeked", SEEK_TIMEOUT_MS);
				el.currentTime = at;
				await arrived;
			}),
		);
	}

	/** What to draw for an item now. `frame` changes whenever the picture does. */
	picture(
		item: ImageItem | VideoItem | ScreenItem,
	): { source: HTMLImageElement | HTMLVideoElement; width: number; height: number; frame: number } | null {
		const asset = this.asset(item.mediaId);
		if (!asset) return null;
		const { width, height } = asset;
		if (asset.image) return { source: asset.image, width, height, frame: 0 };
		const player = this.players.get(item.id);
		if (!(player?.el instanceof HTMLVideoElement) || player.el.readyState < 2) return null;
		return { source: player.el, width, height, frame: player.frame };
	}
}

export const mediaPlayback = new MediaPlayback();
