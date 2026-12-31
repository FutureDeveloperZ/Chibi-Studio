import { createAacPrimingBuffer } from "./audioMux";
import { evenDimension } from "./exportSpec";

export interface Mp4WriterOptions {
	width: number;
	height: number;
	fps: number;
	matteColor: string;
	audioBuffer?: AudioBuffer | null;
	signal?: AbortSignal;
	onProgress?: (encodedFrames: number) => void;
}

export interface Mp4Writer {
	readonly width: number;
	readonly height: number;
	addFrame: (sourceCanvas: HTMLCanvasElement, frameDurationSec: number) => Promise<void>;
	finish: (expectedFrames: number) => Promise<Blob>;
	close: () => void;
}

export function mp4Size(width: number, height: number): { width: number; height: number } {
	return { width: evenDimension(width), height: evenDimension(height) };
}

export async function canEncodeMp4(width: number, height: number, frameRate: number): Promise<boolean> {
	if (typeof VideoEncoder === "undefined") return false;
	try {
		const { canEncodeVideo } = await import("mediabunny");
		return await canEncodeVideo("avc", { ...mp4Size(width, height), frameRate });
	} catch {
		return false;
	}
}

/**
 * Deterministic MP4 (H.264/AVC) exporter built on `mediabunny` + WebCodecs.
 * Composites transparent frames over `matteColor`, enforces even dimensions,
 * supports optional AAC/Opus audio muxing, and honors `AbortSignal` cancellation.
 */
export async function createMp4Writer(options: Mp4WriterOptions): Promise<Mp4Writer> {
	const { fps, matteColor, audioBuffer, signal, onProgress } = options;
	const { width, height } = mp4Size(options.width, options.height);

	signal?.throwIfAborted();
	if (!(await canEncodeMp4(width, height, fps))) {
		throw new Error("MP4 (H.264) encoding is not supported in this browser.");
	}

	const {
		AudioBufferSource,
		BufferTarget,
		canEncodeAudio,
		CanvasSource,
		Mp4OutputFormat,
		Output,
		Quality,
	} = await import("mediabunny");

	const target = new BufferTarget();
	const output = new Output({
		format: new Mp4OutputFormat({ fastStart: "in-memory" }),
		target,
	});

	const opaqueCanvas = document.createElement("canvas");
	opaqueCanvas.width = width;
	opaqueCanvas.height = height;
	const ctx = opaqueCanvas.getContext("2d", { alpha: false });
	if (!ctx) {
		throw new Error("Unable to create 2D compositing canvas for MP4 export.");
	}
	ctx.fillStyle = matteColor || "#101112";

	const videoSource = new CanvasSource(opaqueCanvas, {
		codec: "avc",
		quality: new Quality("high"),
	});
	// Omit fixed frameRate snapping so a shortened final frame retains its exact duration.
	output.addVideoTrack(videoSource);

	let audioSource: InstanceType<typeof AudioBufferSource> | null = null;
	let aacPrime: AudioBuffer | null = null;
	if (audioBuffer && audioBuffer.duration > 0) {
		const canAac = await canEncodeAudio("aac", {
			sampleRate: audioBuffer.sampleRate,
			numberOfChannels: audioBuffer.numberOfChannels,
		});
		const canOpus =
			!canAac &&
			(await canEncodeAudio("opus", {
				sampleRate: audioBuffer.sampleRate,
				numberOfChannels: audioBuffer.numberOfChannels,
			}));
		const audioCodec = canAac ? "aac" : canOpus ? "opus" : null;
		if (audioCodec) {
			aacPrime =
				audioCodec === "aac"
					? createAacPrimingBuffer(audioBuffer.sampleRate, audioBuffer.numberOfChannels)
					: null;
			audioSource = new AudioBufferSource(
				{ codec: audioCodec, quality: new Quality({ bitrate: 160_000 }) },
				{ startTimestamp: aacPrime ? -aacPrime.duration : 0 },
			);
			output.addAudioTrack(audioSource);
		}
	}

	let closed = false;
	const close = () => {
		if (closed) return;
		closed = true;
		if (output.state === "started") {
			void output.cancel().catch(() => {});
		}
	};

	if (signal) {
		if (signal.aborted) {
			close();
			signal.throwIfAborted();
		}
		signal.addEventListener("abort", close, { once: true });
	}

	await output.start();

	let frames = 0;

	return {
		width,
		height,
		async addFrame(sourceCanvas: HTMLCanvasElement, frameDurationSec: number) {
			signal?.throwIfAborted();
			ctx.fillStyle = matteColor || "#101112";
			ctx.fillRect(0, 0, width, height);
			ctx.drawImage(sourceCanvas, 0, 0);
			await videoSource.add(frames / fps, frameDurationSec);
			frames++;
			onProgress?.(frames);
		},
		async finish(expectedFrames: number) {
			try {
				signal?.throwIfAborted();
				if (frames !== expectedFrames || frames === 0) {
					throw new Error("MP4 export ended with an incomplete frame sequence.");
				}
				videoSource.close();
				if (audioSource && audioBuffer) {
					if (aacPrime) {
						await audioSource.add(aacPrime);
					}
					signal?.throwIfAborted();
					await audioSource.add(audioBuffer);
					audioSource.close();
				}
				await output.finalize();
				if (!target.buffer || target.buffer.byteLength === 0) {
					throw new Error("MP4 finalization produced an empty file.");
				}
				return new Blob([target.buffer], { type: "video/mp4" });
			} finally {
				signal?.removeEventListener("abort", close);
			}
		},
		close() {
			signal?.removeEventListener("abort", close);
			close();
		},
	};
}
