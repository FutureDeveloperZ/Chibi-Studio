import type { GalleryAlbum, JukeboxTrack } from "../types/studio";

const NKAS_BASE = "https://nkas.pages.dev/";
const GALLERY_BASE = "https://nkas-gallery.pages.dev/";
export const JUKEBOX_STREAM_BASE = "https://jukebox.nkas.workers.dev/?file=";

interface RawJukeboxTrack {
	id: number;
	theme: number;
	bgm: string;
	is_loop?: boolean;
	play_time?: number;
	name?: string;
	order?: number;
	artist?: string;
}

interface RawJukeboxAlbum {
	id: number;
	name_localkey?: string;
	description_localkey?: string;
	order?: number;
	theme_resource?: string;
	bg_color?: string;
}

interface RawGalleryAlbum {
	name?: string;
	category?: string;
	images?: string[];
}

export interface JukeboxAlbum {
	id: number;
	name: string;
	description: string;
	order: number;
	themeResource: string;
	coverUrl: string;
	bgColor: string;
	trackCount: number;
}

function normalizeHexColor(raw: string | undefined, fallback = "#1f2026"): string {
	if (!raw) return fallback;
	const trimmed = raw.trim();
	if (!trimmed) return fallback;
	return trimmed.startsWith("#") ? trimmed : `#${trimmed}`;
}

async function fetchJsonSimple<T>(url: string, signal?: AbortSignal): Promise<T> {
	// CRITICAL NKAS CORS RULE: plain GET with zero custom headers (OPTIONS returns HTTP 405).
	const res = await fetch(url, { signal });
	if (!res.ok) {
		throw new Error(`HTTP ${res.status} fetching ${url}`);
	}
	const ct = res.headers.get("content-type") ?? "";
	if (ct.includes("text/html")) {
		throw new Error(`Unexpected HTML response fetching ${url}`);
	}
	return (await res.json()) as T;
}

export function getJukeboxStreamUrl(bgm: string): string {
	return `${JUKEBOX_STREAM_BASE}${encodeURIComponent(bgm)}.mp3`;
}

export async function fetchJukeboxCatalog(signal?: AbortSignal): Promise<{
	tracks: JukeboxTrack[];
	albums: JukeboxAlbum[];
}> {
	const [tracksRes, albumsRes] = await Promise.all([
		fetchJsonSimple<RawJukeboxTrack[]>(`${NKAS_BASE}nk_data/jukebox_index.json`, signal),
		fetchJsonSimple<RawJukeboxAlbum[]>(`${NKAS_BASE}nk_data/jukebox_albums.json`, signal).catch(
			(): RawJukeboxAlbum[] => [],
		),
	]);

	const rawTracks = Array.isArray(tracksRes) ? tracksRes : [];
	const rawAlbums = Array.isArray(albumsRes) ? albumsRes : [];

	const albumById = new Map<number, JukeboxAlbum>();
	for (const a of rawAlbums) {
		const themeResource = a.theme_resource?.trim() ?? "";
		const coverUrl = themeResource ? `${NKAS_BASE}jukebox/${themeResource}.png` : "";
		const album: JukeboxAlbum = {
			id: a.id,
			name: a.name_localkey?.trim() || `Album ${a.id}`,
			description: a.description_localkey?.trim() ?? "",
			order: typeof a.order === "number" ? a.order : a.id,
			themeResource,
			coverUrl,
			bgColor: normalizeHexColor(a.bg_color),
			trackCount: 0,
		};
		albumById.set(a.id, album);
	}

	const tracks: JukeboxTrack[] = [];
	for (const t of rawTracks) {
		if (!t.bgm) continue;
		const album = albumById.get(t.theme);
		if (album) {
			album.trackCount++;
		}
		tracks.push({
			id: t.id,
			bgm: t.bgm,
			name: t.name?.trim() || t.bgm,
			artist: t.artist?.trim() || "NIKKE OST",
			theme: t.theme,
			isLoop: Boolean(t.is_loop),
			playTime: typeof t.play_time === "number" ? t.play_time : 0,
			albumName: album?.name ?? "NIKKE Soundtrack",
			coverUrl: album?.coverUrl ?? "",
			bgColor: album?.bgColor ?? "#1f2026",
		});
	}

	const albums = Array.from(albumById.values()).sort((a, b) => a.order - b.order);

	return { tracks, albums };
}

let galleryAlbumsCache: GalleryAlbum[] | null = null;
let galleryAlbumsInFlight: Promise<GalleryAlbum[]> | null = null;

export async function fetchGalleryAlbums(signal?: AbortSignal): Promise<GalleryAlbum[]> {
	if (galleryAlbumsCache) return galleryAlbumsCache;
	if (!galleryAlbumsInFlight) {
		galleryAlbumsInFlight = (async () => {
			try {
				const raw = await fetchJsonSimple<RawGalleryAlbum[]>(`${GALLERY_BASE}index.json`);
				if (!Array.isArray(raw)) return [];

				const albums: GalleryAlbum[] = [];
				for (const entry of raw) {
					const name = entry.name?.trim();
					const images = Array.isArray(entry.images)
						? entry.images.filter((img): img is string => typeof img === "string" && img.length > 0)
						: [];
					if (!name || images.length === 0) continue;
					albums.push({
						name,
						category: entry.category?.trim() || "Gallery",
						images,
					});
				}
				galleryAlbumsCache = albums;
				return albums;
			} finally {
				galleryAlbumsInFlight = null;
			}
		})();
	}

	if (!signal) return galleryAlbumsInFlight;
	return new Promise<GalleryAlbum[]>((resolve, reject) => {
		if (signal.aborted) {
			reject(new DOMException("Aborted", "AbortError"));
			return;
		}
		const onAbort = () => reject(new DOMException("Aborted", "AbortError"));
		signal.addEventListener("abort", onAbort, { once: true });
		galleryAlbumsInFlight!.then(
			(val) => {
				signal.removeEventListener("abort", onAbort);
				resolve(val);
			},
			(err) => {
				signal.removeEventListener("abort", onAbort);
				reject(err);
			},
		);
	});
}

export function getGalleryImageUrl(albumName: string, imageName: string): string {
	return `${GALLERY_BASE}${encodeURIComponent(albumName)}/${encodeURIComponent(imageName)}`;
}
