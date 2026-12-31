import { itemEnd } from "../engine/DirectorEngine";
import { isMediaItem, mediaPlayback, mediaVolumeAt } from "../engine/MediaPlayback";
import { jukeboxStreamUrl, useAudioStore } from "../store/useAudioStore";
import type { DirectorItem } from "../types/studio";

export const EXPORT_AUDIO_SAMPLE_RATE = 48_000;
export const EXPORT_AUDIO_CHANNELS = 2;
const FADE_OUT_SEC = 0.06;
const FADE_IN_MIDTRACK_SEC = 0.012;

function interruptible<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
		if (signal.aborted) {
			onAbort();
			return;
		}
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
}

export interface ExportAudioSpan {
	startSec: number; // timeline second the export begins at
	durationSec: number; // length of the finished file
	speed: number; // timeline seconds per finished second
	items: DirectorItem[];
}

/** The Jukebox track from where it's playing now, looped, with gentle fades at a cut. */
async function addJukebox(
	ctx: OfflineAudioContext,
	durationSec: number,
	signal?: AbortSignal,
): Promise<boolean> {
	const audioState = useAudioStore.getState();
	const { activeTrack, currentTime } = audioState;
	const gain = audioState.effectiveBgmGain();
	if (!activeTrack || gain <= 0.0001) return false;

	// Plain GET with zero custom headers to satisfy NKAS CORS policy.
	const response = await fetch(jukeboxStreamUrl(activeTrack.bgm), { signal });
	if (!response.ok) return false;
	const rawBytes = await interruptible(response.arrayBuffer(), signal);
	if (rawBytes.byteLength === 0) return false;
	const decoded = await interruptible(ctx.decodeAudioData(rawBytes), signal);
	if (decoded.duration <= 0) return false;

	const startOffset =
		Number.isFinite(currentTime) && currentTime > 0.05 && currentTime < decoded.duration - 0.05
			? currentTime
			: 0;
	const source = ctx.createBufferSource();
	source.buffer = decoded;
	source.loop = true;

	const gainNode = ctx.createGain();
	const fadeOut = Math.min(FADE_OUT_SEC, durationSec * 0.25);
	const fadeOutStart = Math.max(0, durationSec - fadeOut);
	if (startOffset > 0) {
		gainNode.gain.setValueAtTime(0, 0);
		gainNode.gain.linearRampToValueAtTime(gain, Math.min(FADE_IN_MIDTRACK_SEC, fadeOutStart));
	} else {
		gainNode.gain.setValueAtTime(gain, 0);
	}
	if (fadeOut > 0) {
		gainNode.gain.setValueAtTime(gain, fadeOutStart);
		gainNode.gain.linearRampToValueAtTime(0, durationSec);
	}
	source.connect(gainNode).connect(ctx.destination);
	source.start(0, startOffset);
	source.stop(durationSec);
	return true;
}

/** One sound row, or the sound of one video, wherever it falls inside the exported stretch. */
async function addItemSound(
	ctx: OfflineAudioContext,
	item: DirectorItem,
	{ startSec, durationSec, speed }: ExportAudioSpan,
	master: number,
	signal?: AbortSignal,
): Promise<boolean> {
	if (!item.visible || !isMediaItem(item) || item.kind === "image") return false;
	if (item.kind === "screen" && item.media === "image") return false;
	const asset = mediaPlayback.asset(item.mediaId);
	if (!asset) return false;

	const spanEnd = startSec + durationSec * speed;
	const from = Math.max(startSec, item.startSec);
	const until = Math.min(spanEnd, itemEnd(item, spanEnd));
	if (until <= from) return false;

	const bytes = await interruptible(asset.blob.arrayBuffer(), signal);
	const decoded = await interruptible(ctx.decodeAudioData(bytes), signal);
	let offset = from - item.startSec + item.offsetSec;
	if (item.loop) offset %= decoded.duration;
	else if (offset >= decoded.duration) return false;

	const source = ctx.createBufferSource();
	source.buffer = decoded;
	source.loop = item.loop;
	source.playbackRate.value = speed;
	const gainNode = ctx.createGain();
	const at = (from - startSec) / speed;
	const length = (until - from) / speed;
	const steps = Math.max(2, Math.min(4000, Math.ceil(length * 30)));
	const curve = Float32Array.from(
		{ length: steps },
		(_, i) => mediaVolumeAt(item, from + ((until - from) * i) / (steps - 1)) * master,
	);
	gainNode.gain.setValueCurveAtTime(curve, at, length);
	source.connect(gainNode).connect(ctx.destination);
	source.start(at, offset);
	source.stop(at + length);
	return true;
}

/**
 * Mixes an exact `durationSec` 48 kHz stereo `AudioBuffer` from the active NKAS Jukebox track and
 * every sound and video in the scene, ready for `mediabunny` audio muxing.
 *
 * Returns `null` if there's nothing to hear. A track that can't be fetched or decoded (a video with
 * no sound, say) is left out, so video export never aborts due to audio issues.
 */
export async function prepareExportAudio(
	span: ExportAudioSpan,
	signal?: AbortSignal,
): Promise<AudioBuffer | null> {
	const { durationSec, items } = span;
	const { muted, master } = useAudioStore.getState();
	if (muted || !Number.isFinite(durationSec) || durationSec <= 0) return null;
	if (signal?.aborted || typeof OfflineAudioContext === "undefined") return null;

	const ctx = new OfflineAudioContext(
		EXPORT_AUDIO_CHANNELS,
		Math.max(1, Math.round(durationSec * EXPORT_AUDIO_SAMPLE_RATE)),
		EXPORT_AUDIO_SAMPLE_RATE,
	);
	await interruptible(mediaPlayback.ready(items), signal).catch(() => undefined);
	const added = await Promise.all([
		addJukebox(ctx, durationSec, signal).catch(() => false),
		...items.map((item) => addItemSound(ctx, item, span, master, signal).catch(() => false)),
	]);
	if (signal?.aborted || !added.includes(true)) return null;
	try {
		return await interruptible(ctx.startRendering(), signal);
	} catch {
		return null;
	}
}

/**
 * Creates a small silent pre-roll buffer (2048 frames) to prime the AAC encoder
 * before t=0 so the opening transient is never clipped on Windows/Chrome.
 */
export function createAacPrimingBuffer(
	sampleRate = EXPORT_AUDIO_SAMPLE_RATE,
	numberOfChannels = EXPORT_AUDIO_CHANNELS,
): AudioBuffer | null {
	try {
		if (typeof AudioBuffer !== "undefined") {
			return new AudioBuffer({ length: 2048, numberOfChannels, sampleRate });
		}
		if (typeof OfflineAudioContext !== "undefined") {
			return new OfflineAudioContext(numberOfChannels, 2048, sampleRate).createBuffer(
				numberOfChannels,
				2048,
				sampleRate,
			);
		}
	} catch {
		// Fall through if AudioBuffer constructor is unavailable
	}
	return null;
}

/**
 * Remuxes an encoded video Blob together with an `AudioBuffer` using `mediabunny`,
 * preserving encoded video packets (including WebM alpha side data) without re-encoding.
 * Falls back to returning `videoBlob` unchanged if audio encoding or remuxing fails.
 */
export async function muxAudioIntoVideoBlob(
	videoBlob: Blob,
	audioBuffer: AudioBuffer,
	format: "mp4" | "webm",
	signal?: AbortSignal,
): Promise<Blob> {
	if (signal?.aborted) return videoBlob;

	try {
		const {
			AudioBufferSource,
			BlobSource,
			BufferTarget,
			canEncodeAudio,
			EncodedPacketSink,
			EncodedVideoPacketSource,
			Input,
			MP4,
			Mp4OutputFormat,
			Output,
			Quality,
			WEBM,
			WebMOutputFormat,
		} = await import("mediabunny");

		const audioCodec: "aac" | "opus" | null =
			format === "mp4"
				? (await canEncodeAudio("aac", {
						sampleRate: audioBuffer.sampleRate,
						numberOfChannels: audioBuffer.numberOfChannels,
					}))
					? "aac"
					: (await canEncodeAudio("opus", {
								sampleRate: audioBuffer.sampleRate,
								numberOfChannels: audioBuffer.numberOfChannels,
							}))
						? "opus"
						: null
				: (await canEncodeAudio("opus", {
							sampleRate: audioBuffer.sampleRate,
							numberOfChannels: audioBuffer.numberOfChannels,
						}))
					? "opus"
					: null;

		if (!audioCodec || signal?.aborted) return videoBlob;

		const input = new Input({
			formats: [format === "mp4" ? MP4 : WEBM],
			source: new BlobSource(videoBlob),
		});
		const target = new BufferTarget();
		const output = new Output({
			format: format === "mp4" ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new WebMOutputFormat(),
			target,
		});

		try {
			const videoTrack = await input.getPrimaryVideoTrack();
			const videoCodec = await videoTrack?.getCodec();
			if (!videoTrack || !videoCodec) return videoBlob;

			const videoSource = new EncodedVideoPacketSource(videoCodec);
			output.addVideoTrack(videoSource, {
				decoderConfig: (await videoTrack.getDecoderConfig()) ?? undefined,
				canBeTransparent: await videoTrack.canBeTransparent(),
			});

			const prime =
				audioCodec === "aac"
					? createAacPrimingBuffer(audioBuffer.sampleRate, audioBuffer.numberOfChannels)
					: null;
			const audioSource = new AudioBufferSource(
				{ codec: audioCodec, quality: new Quality({ bitrate: 160_000 }) },
				{ startTimestamp: prime ? -prime.duration : 0 },
			);
			output.addAudioTrack(audioSource);

			await output.start();

			const copyVideo = async () => {
				for await (const packet of new EncodedPacketSink(videoTrack).packets()) {
					signal?.throwIfAborted();
					await videoSource.add(packet);
				}
				videoSource.close();
			};

			const encodeAudio = async () => {
				if (prime) {
					await audioSource.add(prime);
				}
				signal?.throwIfAborted();
				await audioSource.add(audioBuffer);
				audioSource.close();
			};

			await Promise.all([copyVideo(), encodeAudio()]);
			await output.finalize();

			if (!target.buffer || target.buffer.byteLength === 0) {
				return videoBlob;
			}
			return new Blob([target.buffer], {
				type: format === "mp4" ? "video/mp4" : "video/webm",
			});
		} finally {
			if (output.state === "started") {
				await output.cancel().catch(() => {});
			}
			input.dispose();
		}
	} catch {
		return videoBlob;
	}
}

/** 16-bit WAV, which everything can open. */
export function encodeWav(audio: AudioBuffer): Blob {
	const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
	const frameBytes = channels.length * 2;
	const dataBytes = audio.length * frameBytes;
	const view = new DataView(new ArrayBuffer(44 + dataBytes));
	const text = (at: number, s: string) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
	text(0, "RIFF");
	view.setUint32(4, 36 + dataBytes, true);
	text(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, channels.length, true);
	view.setUint32(24, audio.sampleRate, true);
	view.setUint32(28, audio.sampleRate * frameBytes, true);
	view.setUint16(32, frameBytes, true);
	view.setUint16(34, 16, true);
	text(36, "data");
	view.setUint32(40, dataBytes, true);
	let at = 44;
	for (let i = 0; i < audio.length; i++) {
		for (const channel of channels) {
			view.setInt16(at, Math.max(-1, Math.min(1, channel[i])) * 32767, true);
			at += 2;
		}
	}
	return new Blob([view.buffer], { type: "audio/wav" });
}
