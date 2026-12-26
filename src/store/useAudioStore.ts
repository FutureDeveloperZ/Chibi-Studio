import { create } from "zustand";
import type { JukeboxTrack } from "../types/studio";

const AUDIO_STORAGE_KEY = "enikk-chibi-audio";

interface StoredAudio {
	muted: boolean;
	master: number;
	bgm: number;
	sfx: number;
}

function loadAudioPrefs(): StoredAudio {
	try {
		const raw = localStorage.getItem(AUDIO_STORAGE_KEY);
		if (!raw) return { muted: false, master: 0.8, bgm: 0.85, sfx: 0.9 };
		const p = JSON.parse(raw);
		return {
			muted: Boolean(p.muted),
			master: typeof p.master === "number" ? p.master : 0.8,
			bgm: typeof p.bgm === "number" ? p.bgm : 0.85,
			sfx: typeof p.sfx === "number" ? p.sfx : 0.9,
		};
	} catch {
		return { muted: false, master: 0.8, bgm: 0.85, sfx: 0.9 };
	}
}

function saveAudioPrefs(p: StoredAudio) {
	try {
		localStorage.setItem(AUDIO_STORAGE_KEY, JSON.stringify(p));
	} catch {
		// ignore
	}
}

export function jukeboxStreamUrl(bgm: string): string {
	return `https://jukebox.nkas.workers.dev/?file=${encodeURIComponent(bgm)}.mp3`;
}

export interface AudioStore {
	muted: boolean;
	master: number; // 0..1
	bgm: number; // 0..1
	sfx: number; // 0..1

	status: "idle" | "loading" | "ready" | "error";
	error: string | null;
	tracks: JukeboxTrack[];
	albums: { id: number; name: string; coverUrl: string; bgColor: string; count: number }[];

	activeTrack: JukeboxTrack | null;
	playing: boolean;
	loop: boolean;
	currentTime: number;
	duration: number;

	setMuted: (muted: boolean) => void;
	setVolume: (channel: "master" | "bgm" | "sfx", value: number) => void;
	setJukeboxCatalog: (
		status: "idle" | "loading" | "ready" | "error",
		tracks?: JukeboxTrack[],
		albums?: { id: number; name: string; coverUrl: string; bgColor: string; count: number }[],
		error?: string | null,
	) => void;
	selectTrack: (track: JukeboxTrack | null, autoPlay?: boolean) => void;
	setPlaying: (playing: boolean) => void;
	setLoop: (loop: boolean) => void;
	setPlaybackTimes: (currentTime: number, duration: number) => void;
	effectiveBgmGain: () => number;
}

const prefs = loadAudioPrefs();

export const useAudioStore = create<AudioStore>((set, get) => ({
	...prefs,

	status: "idle",
	error: null,
	tracks: [],
	albums: [],

	activeTrack: null,
	playing: false,
	loop: true,
	currentTime: 0,
	duration: 0,

	setMuted: (muted) => {
		const { master, bgm, sfx } = get();
		saveAudioPrefs({ muted, master, bgm, sfx });
		set({ muted });
	},

	setVolume: (channel, value) => {
		const clamped = Math.max(0, Math.min(1, value));
		const next = {
			muted: get().muted,
			master: get().master,
			bgm: get().bgm,
			sfx: get().sfx,
			[channel]: clamped,
		};
		saveAudioPrefs(next);
		set({ [channel]: clamped });
	},

	setJukeboxCatalog: (status, tracks, albums, error = null) =>
		set((s) => ({
			status,
			error,
			tracks: tracks ?? s.tracks,
			albums: albums ?? s.albums,
		})),

	selectTrack: (activeTrack, autoPlay = true) =>
		set({
			activeTrack,
			playing: Boolean(activeTrack && autoPlay),
			currentTime: 0,
			duration: activeTrack?.playTime ?? 0,
		}),

	setPlaying: (playing) => set({ playing }),
	setLoop: (loop) => set({ loop }),
	setPlaybackTimes: (currentTime, duration) => set({ currentTime, duration }),

	effectiveBgmGain: () => {
		const { muted, master, bgm } = get();
		return muted ? 0 : master * bgm;
	},
}));
