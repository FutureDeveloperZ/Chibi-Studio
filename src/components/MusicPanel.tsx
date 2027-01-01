import {
	Disc3,
	Loader2,
	Music2,
	Pause,
	Play,
	RefreshCw,
	Repeat,
	Search,
	Trash2,
	Volume2,
	VolumeX,
	X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { fetchJukeboxCatalog } from "../services/nkasMedia";
import { useAudioStore } from "../store/useAudioStore";
import { useStudioStore } from "../store/useStudioStore";
import type { JukeboxTrack } from "../types/studio";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "./dialogBackdrop";

const PAGE_SIZE = 100;

function formatTime(sec: number): string {
	if (!Number.isFinite(sec) || sec < 0) return "0:00";
	const total = Math.floor(sec);
	const m = Math.floor(total / 60);
	const s = total % 60;
	return `${m}:${s.toString().padStart(2, "0")}`;
}

export function MusicPanel() {
	const open = useStudioStore((s) => s.ui.musicOpen);
	const setMusicOpen = useStudioStore((s) => s.setMusicOpen);

	const muted = useAudioStore((s) => s.muted);
	const master = useAudioStore((s) => s.master);
	const bgm = useAudioStore((s) => s.bgm);
	const sfx = useAudioStore((s) => s.sfx);
	const status = useAudioStore((s) => s.status);
	const error = useAudioStore((s) => s.error);
	const tracks = useAudioStore((s) => s.tracks);
	const albums = useAudioStore((s) => s.albums);
	const activeTrack = useAudioStore((s) => s.activeTrack);
	const playing = useAudioStore((s) => s.playing);
	const loop = useAudioStore((s) => s.loop);
	const currentTime = useAudioStore((s) => s.currentTime);
	const duration = useAudioStore((s) => s.duration);

	const setMuted = useAudioStore((s) => s.setMuted);
	const setVolume = useAudioStore((s) => s.setVolume);
	const setJukeboxCatalog = useAudioStore((s) => s.setJukeboxCatalog);
	const selectTrack = useAudioStore((s) => s.selectTrack);
	const setPlaying = useAudioStore((s) => s.setPlaying);
	const setLoop = useAudioStore((s) => s.setLoop);
	const setPlaybackTimes = useAudioStore((s) => s.setPlaybackTimes);

	const dialogRef = useRef<HTMLDialogElement>(null);

	const [query, setQuery] = useState("");
	const [selectedAlbumId, setSelectedAlbumId] = useState<string>("all");
	const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
	const [streamError, setStreamError] = useState<string | null>(null);

	// Sync native <dialog> open state
	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open]);

	// Lazy-load 960 NKAS Jukebox tracks & 56 albums when first opened
	const loadCatalog = useCallback(async () => {
		const state = useAudioStore.getState();
		if (state.status === "loading") return;
		setJukeboxCatalog("loading", undefined, undefined, null);
		try {
			const res = await fetchJukeboxCatalog();
			const mappedAlbums = res.albums.map((a) => ({
				id: a.id,
				name: a.name,
				coverUrl: a.coverUrl,
				bgColor: a.bgColor,
				count: a.trackCount,
			}));
			setJukeboxCatalog("ready", res.tracks, mappedAlbums, null);
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Failed to load NKAS Jukebox catalog.";
			setJukeboxCatalog("error", undefined, undefined, msg);
		}
	}, [setJukeboxCatalog]);

	useEffect(() => {
		if (open && status === "idle") {
			void loadCatalog();
		}
	}, [open, status, loadCatalog]);

	// Listen for stream errors on the single persistent <audio id="enikk-bgm-audio"> owned by App.tsx
	useEffect(() => {
		setStreamError(null);
		if (!activeTrack) return;
		const audio = document.getElementById("enikk-bgm-audio") as HTMLAudioElement | null;
		if (!audio) return;
		const onError = () => {
			setStreamError(`Stream unavailable for "${activeTrack.bgm}.mp3".`);
		};
		audio.addEventListener("error", onError);
		return () => audio.removeEventListener("error", onError);
	}, [activeTrack]);

	// Filter tracks
	const filteredTracks = useMemo(() => {
		const q = query.trim().toLowerCase();
		const albumFilter = selectedAlbumId === "all" ? null : Number.parseInt(selectedAlbumId, 10);

		return tracks.filter((t) => {
			if (albumFilter !== null && t.theme !== albumFilter) return false;
			if (!q) return true;
			return (
				t.name.toLowerCase().includes(q) ||
				t.artist.toLowerCase().includes(q) ||
				t.albumName.toLowerCase().includes(q) ||
				t.bgm.toLowerCase().includes(q)
			);
		});
	}, [tracks, query, selectedAlbumId]);

	// Reset batch size when filters change
	useEffect(() => {
		setVisibleCount(PAGE_SIZE);
	}, [query, selectedAlbumId]);

	const visibleTracks = filteredTracks.slice(0, visibleCount);
	const remaining = Math.max(0, filteredTracks.length - visibleTracks.length);

	const handleTrackClick = (track: JukeboxTrack) => {
		if (activeTrack?.id === track.id) {
			setPlaying(!playing);
		} else {
			selectTrack(track, true);
		}
	};

	const handleScrub = (nextSec: number) => {
		const audio = document.getElementById("enikk-bgm-audio") as HTMLAudioElement | null;
		if (audio && Number.isFinite(nextSec)) {
			audio.currentTime = nextSec;
			setPlaybackTimes(nextSec, duration);
		}
	};

	const handleClose = () => {
		void closeDialogWithMotion(dialogRef.current);
	};

	return (
		<dialog
				ref={dialogRef}
				className="!w-[min(760px,calc(100%-24px))] !max-h-[min(88vh,760px)] max-sm:!max-h-[calc(100dvh-24px)]"
				onClick={(e) => dismissDialogOnBackdrop(e)}
				onCancel={cancelDialogWithMotion}
				onClose={() => {
					if (useStudioStore.getState().ui.musicOpen) {
						setMusicOpen(false);
					}
				}}
			>
				<div className="flex flex-col max-h-[min(88vh,760px)] max-sm:max-h-[calc(100dvh-26px)] max-sm:[overflow-wrap:anywhere] max-sm:overflow-y-auto">
					{/* Enikk Blue Masthead */}
					<div className="enikk-masthead shrink-0 max-sm:sticky max-sm:top-0 max-sm:z-10">
						<div className="flex items-center gap-2.5">
							<Music2 className="w-4 h-4 text-white/90" />
							<h2>NKAS JUKEBOX // AUDIO MIXER</h2>
						</div>
						<button
							type="button"
							onClick={handleClose}
							aria-label="Close Jukebox"
							className="w-8 h-8 max-sm:!size-11 max-sm:shrink-0 grid place-items-center rounded bg-black/25 hover:bg-black/45 text-white border border-white/25 transition-colors"
						>
							<X className="w-4 h-4" />
						</button>
					</div>

					{/* Top Audio Mixer + Now Playing */}
					<div className="p-3.5 bg-[var(--surface)] border-b border-[var(--line)] flex flex-col gap-3 shrink-0">
						{/* Volume Mixer Strip */}
						<div className="flex flex-wrap items-center gap-3">
							<button
								type="button"
								aria-pressed={muted}
								onClick={() => setMuted(!muted)}
								className={`enikk-btn enikk-btn-sm ${
									muted ? "enikk-btn-danger" : "enikk-btn-cyan"
								}`}
								title={muted ? "Unmute audio" : "Mute all audio"}
							>
								{muted ? (
									<VolumeX className="w-4 h-4" />
								) : (
									<Volume2 className="w-4 h-4" />
								)}
								{muted ? "Muted" : "Audio On"}
							</button>

							<div className="flex-1 min-w-[240px] grid grid-cols-3 gap-3">
								{(
									[
										{ key: "master", label: "Master", val: master },
										{ key: "bgm", label: "BGM", val: bgm },
										{ key: "sfx", label: "SFX", val: sfx },
									] as const
								).map((ch) => (
									<div key={ch.key} className="flex flex-col gap-0.5">
										<div className="flex items-center justify-between text-[10.5px]">
											<span className="font-bold uppercase tracking-wider text-[var(--muted)]">
												{ch.label}
											</span>
											<span className="enikk-mono text-[var(--text)]">
												{Math.round(ch.val * 100)}%
											</span>
										</div>
										<input
											type="range"
											className="enikk-range"
											min={0}
											max={100}
											step={1}
											disabled={muted}
											value={Math.round(ch.val * 100)}
											onChange={(e) =>
												setVolume(ch.key, Number.parseInt(e.target.value, 10) / 100)
											}
										/>
									</div>
								))}
							</div>
						</div>

						{/* Now Playing Bar */}
						<div className="enikk-subcard p-2.5 flex flex-col gap-2">
							<div className="flex items-center gap-3">
								<div
									className="w-12 h-12 rounded-md border border-[var(--card-border)] overflow-hidden grid place-items-center shrink-0"
									style={{ backgroundColor: activeTrack?.bgColor ?? "var(--panel)" }}
								>
									{activeTrack?.coverUrl ? (
										<img
											src={activeTrack.coverUrl}
											alt={activeTrack.albumName}
											className="w-full h-full object-cover"
										/>
									) : (
										<Disc3
											className={`w-6 h-6 text-[var(--muted)] ${
												playing ? "animate-spin" : ""
											}`}
										/>
									)}
								</div>

								<div className="min-w-0 flex-1">
									<div className="text-[13px] font-bold truncate">
										{activeTrack ? activeTrack.name : "No BGM Selected"}
									</div>
									<div className="text-[11.5px] text-[var(--muted)] truncate">
										{activeTrack
											? `${activeTrack.artist} · ${activeTrack.albumName}`
											: "Select any track below to stream & attach for MP4/WebM export muxing"}
									</div>
									{streamError && (
										<div className="text-[11px] text-[var(--danger)] mt-0.5">
											{streamError}
										</div>
									)}
								</div>

								<div className="flex items-center gap-1.5 shrink-0">
									<button
										type="button"
										disabled={!activeTrack}
										onClick={() => setPlaying(!playing)}
										aria-label={playing ? "Pause BGM" : "Play BGM"}
										className="enikk-btn enikk-btn-sm enikk-btn-accent !px-2.5"
									>
										{playing ? (
											<Pause className="w-3.5 h-3.5" />
										) : (
											<Play className="w-3.5 h-3.5" />
										)}
									</button>
									<button
										type="button"
										aria-pressed={loop}
										onClick={() => setLoop(!loop)}
										title={loop ? "Looping enabled" : "Looping disabled"}
										className={`enikk-btn enikk-btn-sm !px-2 ${
											loop ? "enikk-btn-cyan" : ""
										}`}
									>
										<Repeat className="w-3.5 h-3.5" />
									</button>
									<button
										type="button"
										disabled={!activeTrack}
										onClick={() => selectTrack(null, false)}
										title="Clear active track"
										className="enikk-btn enikk-btn-sm enikk-btn-danger !px-2"
									>
										<Trash2 className="w-3.5 h-3.5" />
										<span className="hidden sm:inline">Clear Track</span>
									</button>
								</div>
							</div>

							{/* Seekable Scrubber */}
							<div className="flex items-center gap-2">
								<span className="enikk-mono text-[10.5px] text-[var(--muted)] w-9 text-right">
									{formatTime(currentTime)}
								</span>
								<input
									type="range"
									className="enikk-range flex-1 max-sm:min-w-0"
									min={0}
									max={Math.max(1, duration || activeTrack?.playTime || 1)}
									step={0.1}
									disabled={!activeTrack}
									value={Math.min(currentTime, Math.max(1, duration || activeTrack?.playTime || 1))}
									aria-label="Seek track position"
									onChange={(e) => handleScrub(Number.parseFloat(e.target.value))}
								/>
								<span className="enikk-mono text-[10.5px] text-[var(--muted)] w-9">
									{formatTime(duration || activeTrack?.playTime || 0)}
								</span>
							</div>
						</div>

						{/* Search & Album Filter */}
						<div className="grid max-sm:grid-cols-1 sm:grid-cols-[1fr_220px] gap-2">
							<div className="relative">
								<Search className="w-3.5 h-3.5 text-[var(--muted)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
								<input
									type="search"
									className="enikk-input !pl-8 !min-h-[32px] !py-1 !text-[12.5px]"
									placeholder="Search title, artist, album, or BGM filename..."
									value={query}
									onChange={(e) => setQuery(e.target.value)}
								/>
							</div>

							<select
								className="enikk-select max-sm:min-w-0 !min-h-[32px] !py-1 !text-[12.5px]"
								aria-label="Filter by album"
								value={selectedAlbumId}
								onChange={(e) => setSelectedAlbumId(e.target.value)}
							>
								<option value="all">
									All Albums ({albums.length || 0}) · {tracks.length} tracks
								</option>
								{albums.map((album) => (
									<option key={album.id} value={String(album.id)}>
										{album.name} ({album.count})
									</option>
								))}
							</select>
						</div>
					</div>

					{/* Track Browser Body */}
					<div className="flex-1 min-h-0 overflow-y-auto max-sm:flex-none max-sm:overflow-visible p-3 flex flex-col gap-1.5">
						{status === "loading" && (
							<div className="py-12 flex flex-col items-center justify-center gap-2 text-[var(--muted)]">
								<Loader2 className="w-6 h-6 animate-spin text-[var(--cyan)]" />
								<span className="text-[12.5px]">
									Loading NKAS Jukebox catalog (960 tracks)...
								</span>
							</div>
						)}

						{status === "error" && (
							<div className="enikk-subcard p-4 flex flex-col items-center gap-2 text-center">
								<p className="m-0 text-[12.5px] text-[var(--danger)]">
									{error ?? "Could not load Jukebox catalog."}
								</p>
								<button
									type="button"
									onClick={() => void loadCatalog()}
									className="enikk-btn enikk-btn-sm"
								>
									<RefreshCw className="w-3.5 h-3.5" />
									Retry
								</button>
							</div>
						)}

						{status === "ready" && filteredTracks.length === 0 && (
							<div className="py-10 text-center text-[12.5px] text-[var(--muted)]">
								No tracks match your filter.
							</div>
						)}

						{status === "ready" &&
							visibleTracks.map((track) => {
								const isActive = activeTrack?.id === track.id;
								return (
									<button
										key={`${track.id}-${track.bgm}`}
										type="button"
										onClick={() => handleTrackClick(track)}
										className={`cmd-item px-2.5 py-2 flex items-center gap-2.5 text-left ${
											isActive ? "is-selected" : ""
										}`}
									>
										<div
											className="w-9 h-9 rounded border border-[var(--line)] overflow-hidden grid place-items-center shrink-0 relative"
											style={{ backgroundColor: track.bgColor || "var(--panel)" }}
										>
											{track.coverUrl ? (
												<img
													src={track.coverUrl}
													alt=""
													loading="lazy"
													className="w-full h-full object-cover"
												/>
											) : (
												<Music2 className="w-4 h-4 text-white/70" />
											)}
											{isActive && (
												<div className="absolute inset-0 bg-black/55 grid place-items-center text-[var(--accent)]">
													{playing ? (
														<Pause className="w-4 h-4" />
													) : (
														<Play className="w-4 h-4" />
													)}
												</div>
											)}
										</div>

										<div className="min-w-0 flex-1">
											<div className="text-[12.5px] font-bold truncate">
												{track.name}
											</div>
											<div className="text-[11px] text-[var(--muted)] truncate">
												{track.artist} · {track.albumName}
											</div>
										</div>

										<div className="flex flex-col items-end shrink-0">
											<span className="enikk-mono text-[11px] text-[var(--text)]">
												{formatTime(track.playTime)}
											</span>
											<span className="enikk-mono text-[9.5px] text-[var(--muted)] max-w-[110px] truncate">
												{track.bgm}
											</span>
										</div>
									</button>
								);
							})}

						{status === "ready" && remaining > 0 && (
							<button
								type="button"
								onClick={() => setVisibleCount((c) => c + PAGE_SIZE)}
								className="enikk-btn enikk-btn-sm w-full mt-1"
							>
								Show More ({Math.min(PAGE_SIZE, remaining)} of {remaining} remaining)
							</button>
						)}
					</div>

					{/* Footer Status */}
					<div className="flex items-center justify-between gap-2 px-4 py-2 bg-[var(--surface)] border-t border-[var(--line)] text-[11px] text-[var(--muted)] shrink-0">
						<span className="enikk-mono">
							SHOWING {visibleTracks.length} / {filteredTracks.length} TRACKS
						</span>
						<span className="hidden sm:inline">
							Streams directly from jukebox.nkas.workers.dev
						</span>
					</div>
				</div>
			</dialog>
	);
}
