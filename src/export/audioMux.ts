import { jukeboxStreamUrl, useAudioStore } from "../store/useAudioStore";
import type { ExportSettings } from "../types/studio";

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

/**
 * Prepares an exact `durationSec` 48 kHz stereo `AudioBuffer` from the active NKAS Jukebox
 * track with active gain and a gentle 60 ms fade-out, ready for `mediabunny` audio muxing.
 *
 * Returns `null` if audio export is disabled, muted, no track is active, or if fetching /
 * decoding fails — so video export never aborts due to audio issues.
 */
export async function prepareExportAudio(
	durationSec: number,
	exportSettings: Pick<ExportSettings, "includeAudio">,
	signal?: AbortSignal,
): Promise<AudioBuffer | null> {
	if (!exportSettings.includeAudio || !Number.isFinite(durationSec) || durationSec <= 0) {
		return null;
	}
	if (signal?.aborted) {
		return null;
	}

	const audioState = useAudioStore.getState();
	const { activeTrack, muted, currentTime } = audioState;
	const gain = audioState.effectiveBgmGain();
	if (!activeTrack || muted || gain <= 0.0001) {
		return null;
	}

	if (typeof OfflineAudioContext === "undefined") {
		return null;
	}

	try {
		const streamUrl = jukeboxStreamUrl(activeTrack.bgm);
		// Plain GET with zero custom headers to satisfy NKAS CORS policy.
		const response = await fetch(streamUrl, { signal });
		if (!response.ok) return null;

		const rawBytes = await interruptible(response.arrayBuffer(), signal);
		if (signal?.aborted || rawBytes.byteLength === 0) return null;

		const frameCount = Math.max(1, Math.round(durationSec * EXPORT_AUDIO_SAMPLE_RATE));
		const offlineCtx = new OfflineAudioContext(
			EXPORT_AUDIO_CHANNELS,
			frameCount,
			EXPORT_AUDIO_SAMPLE_RATE,
		);

		const decoded = await interruptible(offlineCtx.decodeAudioData(rawBytes.slice(0)), signal);
		if (signal?.aborted || decoded.duration <= 0) return null;

		const startOffset =
			Number.isFinite(currentTime) && currentTime > 0.05 && currentTime < decoded.duration - 0.05
				? currentTime
				: 0;

		const source = offlineCtx.createBufferSource();
		source.buffer = decoded;
		source.loop = true;

		const gainNode = offlineCtx.createGain();
		const fadeOut = Math.min(FADE_OUT_SEC, durationSec * 0.25);
		const fadeOutStart = Math.max(0, durationSec - fadeOut);

		if (startOffset > 0) {
			const fadeIn = Math.min(FADE_IN_MIDTRACK_SEC, fadeOutStart);
			gainNode.gain.setValueAtTime(0, 0);
			gainNode.gain.linearRampToValueAtTime(gain, fadeIn);
		} else {
			gainNode.gain.setValueAtTime(gain, 0);
		}

		if (fadeOut > 0) {
			gainNode.gain.setValueAtTime(gain, fadeOutStart);
			gainNode.gain.linearRampToValueAtTime(0, durationSec);
		}

		source.connect(gainNode);
		gainNode.connect(offlineCtx.destination);
		source.start(0, startOffset);
		source.stop(durationSec);

		const rendered = await interruptible(offlineCtx.startRendering(), signal);
		if (signal?.aborted) return null;
		return rendered;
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
				{ codec: audioCodec, quality: new Quality(160_000) },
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
