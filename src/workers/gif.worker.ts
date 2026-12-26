import { applyPalette, GIFEncoder, quantize, type GifEncFormat } from "gifenc/dist/gifenc.esm.js";
import {
	gifPaletteFrames,
	type ExportWorkerReply,
	type GifInitMessage,
	type GifWorkerMessage,
} from "../export/exportSpec";

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

const MAX_PALETTE_PIXELS = 250_000;

let config: GifInitMessage | undefined;
let encoder: ReturnType<typeof GIFEncoder> | undefined;
let globalColors: number[][] | undefined;
let sampleBuf: Uint32Array | undefined;
let sampleCount = 0;
let sampleLength = 0;
let frameCount = 0;

function reply(message: ExportWorkerReply, transfer: Transferable[] = []): void {
	workerScope.postMessage(message, { transfer });
}

/**
 * Uniformly subsamples visible foreground pixels into `dest`, shifting phase across
 * keyframes so repeated texture scanlines are not over-represented.
 */
function sampleForegroundColors(
	rgba: Uint8ClampedArray,
	dest: Uint32Array,
	offset: number,
	budget: number,
	cutoff: number,
	phase = 0.5,
): number {
	const raw = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.length / 4);
	let visible = raw.length;
	if (cutoff > 0) {
		visible = 0;
		for (let i = 3; i < rgba.length; i += 4) {
			if (rgba[i] >= cutoff) visible++;
		}
	}
	if (visible === 0 || budget <= 0) return offset;

	const stride = visible / Math.min(visible, budget);
	let next = stride * phase;
	let seen = 0;
	let out = offset;
	for (let i = 0; i < raw.length; i++) {
		if (cutoff > 0 && rgba[i * 4 + 3] < cutoff) continue;
		if (seen++ === Math.floor(next)) {
			dest[out++] = raw[i];
			next += stride;
		}
	}
	return out;
}

/**
 * Extracts foreground-only RGBA pixels into a tightly-sized buffer (gifenc's
 * `quantize` reads the full underlying `ArrayBuffer` regardless of view bounds).
 */
function extractForegroundPixels(rgba: Uint8ClampedArray, cutoff: number): Uint8ClampedArray {
	const out = new Uint8ClampedArray(rgba.length);
	let offset = 0;
	for (let i = 0; i < rgba.length; i += 4) {
		if (rgba[i + 3] < cutoff) continue;
		out[offset++] = rgba[i];
		out[offset++] = rgba[i + 1];
		out[offset++] = rgba[i + 2];
		out[offset++] = 255;
	}
	return out.slice(0, offset);
}

function collectSample(rgba: Uint8ClampedArray, init: GifInitMessage): void {
	const expectedSamples = gifPaletteFrames(init.total);
	if (init.quality !== "balanced" || frameCount > 0 || sampleCount >= expectedSamples) {
		throw new Error("Invalid GIF palette sample sequence.");
	}
	const pixelCount = rgba.length / 4;
	const perFrameBudget = Math.max(1, Math.min(pixelCount, Math.floor(MAX_PALETTE_PIXELS / expectedSamples)));
	if (!sampleBuf) {
		sampleBuf = new Uint32Array(perFrameBudget * expectedSamples);
	}
	const cutoff = init.transparent ? Math.max(1, init.alphaCutoff) : 0;
	sampleLength = sampleForegroundColors(
		rgba,
		sampleBuf,
		sampleLength,
		perFrameBudget,
		cutoff,
		(sampleCount + 0.5) / expectedSamples,
	);
	sampleCount++;

	if (sampleCount === expectedSamples) {
		if (sampleLength > 0) {
			// Slice backing ArrayBuffer to exact sample length because gifenc reads `t.buffer` in full.
			const trainedPixels = new Uint8ClampedArray(sampleBuf.buffer.slice(0, sampleLength * 4));
			const maxColors = 256 - (init.transparent ? 1 : 0);
			globalColors = quantize(trainedPixels, maxColors, { format: "rgb565" });
		}
		sampleBuf = undefined;
	}
	reply({ type: "ready" });
}

function encodeFrame(rgba: Uint8ClampedArray, init: GifInitMessage): void {
	const { width, height, transparent, quality, durationCs, total, loop } = init;
	if (
		frameCount >= total ||
		(sampleCount > 0 && sampleCount !== gifPaletteFrames(total))
	) {
		throw new Error("Invalid GIF frame sequence.");
	}

	const format: GifEncFormat = quality === "fast" ? "rgb444" : "rgb565";
	const maxColors = (quality === "fast" ? 128 : 256) - (transparent ? 1 : 0);
	const cutoff = Math.max(1, init.alphaCutoff);

	let colors = quality === "crisp" ? undefined : globalColors;
	if (!colors) {
		let trainingPixels: Uint8ClampedArray;
		if (quality === "balanced") {
			const sample = new Uint32Array(Math.min(width * height, MAX_PALETTE_PIXELS));
			const used = sampleForegroundColors(rgba, sample, 0, sample.length, transparent ? cutoff : 0);
			trainingPixels = new Uint8ClampedArray(sample.buffer.slice(0, used * 4));
		} else if (transparent) {
			trainingPixels = extractForegroundPixels(rgba, cutoff);
		} else {
			trainingPixels = rgba;
		}

		colors =
			trainingPixels.length > 0
				? quantize(trainingPixels, maxColors, { format })
				: [[0, 0, 0]];

		if (quality !== "crisp" && frameCount === 0 && trainingPixels.length > 0) {
			globalColors = colors;
		}
	}

	// Map every pixel against the trained foreground palette, then shift opaque indices by +1
	// and reserve index 0 for transparency when alpha is enabled.
	const indices = applyPalette(rgba, colors, format);
	if (transparent) {
		for (let i = 0; i < indices.length; i++) {
			indices[i] = rgba[i * 4 + 3] >= cutoff ? indices[i] + 1 : 0;
		}
	}

	const palette =
		frameCount > 0 && globalColors && quality !== "crisp"
			? undefined
			: transparent
				? [[0, 0, 0], ...colors]
				: colors;

	// Centisecond rounding error diffusion keeps total loop duration exact across frames.
	const delayCs =
		Math.round(((frameCount + 1) * durationCs) / total) -
		Math.round((frameCount * durationCs) / total);

	encoder!.writeFrame(indices, width, height, {
		palette,
		transparent,
		transparentIndex: 0,
		dispose: transparent ? 2 : 1,
		repeat: loop ? 0 : -1,
		delay: Math.max(2, delayCs) * 10,
	});

	frameCount++;
	reply({
		type: "progress",
		progress: {
			phase: "encoding",
			current: frameCount,
			total,
			percent: (100 * frameCount) / total,
		},
	});
}

function resetState(): void {
	config = undefined;
	encoder = undefined;
	globalColors = undefined;
	sampleBuf = undefined;
	sampleCount = 0;
	sampleLength = 0;
	frameCount = 0;
}

workerScope.onmessage = ({ data }: MessageEvent<GifWorkerMessage>) => {
	try {
		if (data.type === "init") {
			resetState();
			config = data;
			encoder = GIFEncoder();
			reply({ type: "ready" });
		} else if (data.type === "cancel") {
			resetState();
			workerScope.close();
		} else if ((data.type === "sample" || data.type === "frame") && config && encoder) {
			const expectedBytes = config.width * config.height * 4;
			if (data.rgba.length !== expectedBytes) {
				throw new Error("GIF frame dimensions mismatch.");
			}
			// Ensure a tight ArrayBuffer view because gifenc reads the whole backing buffer.
			const pixels =
				data.rgba.byteOffset !== 0 || data.rgba.byteLength !== data.rgba.buffer.byteLength
					? data.rgba.slice()
					: data.rgba;
			if (data.type === "sample") {
				collectSample(pixels, config);
			} else {
				encodeFrame(pixels, config);
			}
		} else if (data.type === "finish" && config && encoder && frameCount === config.total && frameCount > 0) {
			encoder.finish();
			const bytes = encoder.bytes();
			resetState();
			reply({ type: "done", bytes }, [bytes.buffer]);
		} else {
			throw new Error("Invalid GIF worker message sequence.");
		}
	} catch (err) {
		resetState();
		reply({
			type: "error",
			message: err instanceof Error ? err.message : "GIF encoding failed.",
		});
	}
};
