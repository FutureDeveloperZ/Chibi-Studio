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
			const maxColors = init.colors - (init.transparent ? 1 : 0);
			globalColors = quantize(trainedPixels, maxColors, { format: "rgb565" });
		}
		sampleBuf = undefined;
	}
	reply({ type: "ready" });
}

const BAYER_4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];

/** Nudges pixels up and down in a fixed pattern, so flat areas between two colours become a mix of both. */
function addPattern(rgba: Uint8ClampedArray, width: number, colors: number): Uint8ClampedArray {
	const spread = 128 / Math.cbrt(Math.max(2, colors));
	const out = new Uint8ClampedArray(rgba.length);
	for (let i = 0; i < rgba.length; i += 4) {
		const p = i / 4;
		const nudge = ((BAYER_4[(Math.floor(p / width) % 4) * 4 + ((p % width) % 4)] + 0.5) / 16 - 0.5) * spread;
		out[i] = rgba[i] + nudge;
		out[i + 1] = rgba[i + 1] + nudge;
		out[i + 2] = rgba[i + 2] + nudge;
		out[i + 3] = rgba[i + 3];
	}
	return out;
}

/** Floyd-Steinberg: what each pixel's colour misses by is made up for by its neighbours. */
function diffuseError(
	rgba: Uint8ClampedArray,
	colors: number[][],
	width: number,
	height: number,
	cutoff: number,
): Uint8Array {
	const indices = new Uint8Array(width * height);
	const nearest = new Int16Array(65536).fill(-1);
	let row = new Float32Array((width + 2) * 3);
	let below = new Float32Array((width + 2) * 3);
	const want = [0, 0, 0];
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			const p = y * width + x;
			if (rgba[p * 4 + 3] < cutoff) continue;
			const e = (x + 1) * 3;
			for (let c = 0; c < 3; c++) want[c] = Math.max(0, Math.min(255, rgba[p * 4 + c] + row[e + c]));
			const key = ((want[0] >> 3) << 11) | ((want[1] >> 2) << 5) | (want[2] >> 3);
			let index = nearest[key];
			if (index < 0) {
				let best = Infinity;
				for (let i = 0; i < colors.length; i++) {
					const [r, g, b] = colors[i];
					const d = (want[0] - r) ** 2 + (want[1] - g) ** 2 + (want[2] - b) ** 2;
					if (d < best) {
						best = d;
						index = i;
					}
				}
				nearest[key] = index;
			}
			indices[p] = index;
			for (let c = 0; c < 3; c++) {
				const miss = (want[c] - colors[index][c]) / 16;
				row[e + 3 + c] += miss * 7;
				below[e - 3 + c] += miss * 3;
				below[e + c] += miss * 5;
				below[e + 3 + c] += miss;
			}
		}
		[row, below] = [below, row];
		below.fill(0);
	}
	return indices;
}

function encodeFrame(rgba: Uint8ClampedArray, init: GifInitMessage): void {
	const { width, height, transparent, quality, durationCs, total } = init;
	if (
		frameCount >= total ||
		(sampleCount > 0 && sampleCount !== gifPaletteFrames(total))
	) {
		throw new Error("Invalid GIF frame sequence.");
	}

	const format: GifEncFormat = quality === "fast" ? "rgb444" : "rgb565";
	const maxColors = Math.min(quality === "fast" ? 128 : 256, init.colors) - (transparent ? 1 : 0);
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
	const indices =
		init.dither === "smooth"
			? diffuseError(rgba, colors, width, height, transparent ? cutoff : 0)
			: applyPalette(init.dither === "pattern" ? addPattern(rgba, width, colors.length) : rgba, colors, format);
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
		// The file counts repeats after the first play, and leaves the count out to play once.
		repeat: init.plays === 0 ? 0 : init.plays === 1 ? -1 : init.plays - 1,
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
