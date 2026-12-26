export interface BpmDetectionResult {
	bpm: number;
	offsetSec: number;
	confidence: number;
}

export interface BeatClock {
	bpm: number;
	period: number;
	beat: number;
	frac: number;
	bar: number;
	inBar: number;
	pulse: number; // sharp 1 -> 0 exponential beat attack
	dropPulse: number; // accent pulse on bar downbeat (inBar === 0)
}

const bpmCache = new Map<string, BpmDetectionResult>();
const inFlight = new Map<string, Promise<BpmDetectionResult | null>>();

let worker: Worker | null = null;
let reqId = 1;
const pending = new Map<number, (res: BpmDetectionResult) => void>();

function getWorker(): Worker | null {
	if (typeof Worker === "undefined") return null;
	if (worker) return worker;
	try {
		worker = new Worker(new URL("../workers/bpm.worker.ts", import.meta.url), {
			type: "module",
		});
		worker.onmessage = (e: MessageEvent<BpmDetectionResult & { id: number }>) => {
			const cb = pending.get(e.data.id);
			if (cb) {
				pending.delete(e.data.id);
				cb({
					bpm: e.data.bpm,
					offsetSec: e.data.offsetSec,
					confidence: e.data.confidence,
				});
			}
		};
		worker.onerror = () => {
			for (const cb of pending.values()) {
				cb({ bpm: 128, offsetSec: 0, confidence: 0 });
			}
			pending.clear();
		};
		return worker;
	} catch {
		return null;
	}
}

function downsampleMono(buffer: AudioBuffer, targetRate = 6000, maxSec = 60): {
	samples: Float32Array;
	sampleRate: number;
} {
	const srcRate = buffer.sampleRate;
	const ch0 = buffer.getChannelData(0);
	const ch1 = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : null;
	const totalSamples = ch0.length;

	const sliceLen = Math.min(totalSamples, Math.floor(maxSec * srcRate));
	const startOffset = Math.max(0, Math.floor((totalSamples - sliceLen) * 0.4));
	const ratio = Math.max(1, srcRate / targetRate);
	const outLen = Math.floor(sliceLen / ratio);
	const out = new Float32Array(outLen);

	for (let i = 0; i < outLen; i++) {
		const idx = startOffset + Math.floor(i * ratio);
		out[i] = ch1 ? 0.5 * (ch0[idx] + ch1[idx]) : ch0[idx];
	}
	return { samples: out, sampleRate: srcRate / ratio };
}

/**
 * Fetches & decodes a Jukebox or local audio track in-browser and runs the
 * client-side BPM worker to estimate tempo and beat-0 phase offset.
 */
export async function detectTrackBpm(
	trackKey: string,
	audioUrl: string,
): Promise<BpmDetectionResult | null> {
	const cached = bpmCache.get(trackKey);
	if (cached) return cached;

	const existing = inFlight.get(trackKey);
	if (existing) return existing;

	const job = (async (): Promise<BpmDetectionResult | null> => {
		try {
			// Plain CORS-safelisted GET (zero custom headers for NKAS compatibility)
			const res = await fetch(audioUrl);
			if (!res.ok) return null;
			const arrayBuf = await res.arrayBuffer();
			const AudioCtx =
				window.AudioContext ||
				(window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
			if (!AudioCtx) return null;

			const ctx = new AudioCtx();
			let decoded: AudioBuffer;
			try {
				decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
			} finally {
				await ctx.close().catch(() => {});
			}

			const { samples, sampleRate } = downsampleMono(decoded, 6000, 60);
			const w = getWorker();
			if (!w) return null;

			const result = await new Promise<BpmDetectionResult>((resolve) => {
				const id = reqId++;
				pending.set(id, resolve);
				w.postMessage({ id, samples, sampleRate }, [samples.buffer]);
			});
			bpmCache.set(trackKey, result);
			return result;
		} catch (err) {
			console.warn("[beatSync] BPM detection skipped:", err);
			return null;
		} finally {
			inFlight.delete(trackKey);
		}
	})();

	inFlight.set(trackKey, job);
	return job;
}

/**
 * Computes the cleanest playback rate scaling to lock a dance's native BPM
 * onto a song's BPM across standard beat multiples (0.5x, 1x, 2x).
 */
export function computeBeatSyncRate(danceBpm: number, songBpm: number): number {
	if (!Number.isFinite(danceBpm) || !Number.isFinite(songBpm) || danceBpm <= 10 || songBpm <= 10) {
		return 1;
	}
	const candidates = [1, 0.5, 2, 0.25, 4];
	let bestRate = 1;
	let bestScore = Infinity;

	for (const k of candidates) {
		const rate = (songBpm * k) / danceBpm;
		if (rate < 0.62 || rate > 1.58) continue;
		const dist = Math.abs(Math.log2(rate));
		if (dist < bestScore) {
			bestScore = dist;
			bestRate = rate;
		}
	}
	return Math.max(0.62, Math.min(1.58, bestRate));
}

/**
 * Pure deterministic beat clock evaluated from `(timeSec, bpm, offsetSec)`.
 * Guarantees live preview and frame-by-frame GIF/WebM/MP4 exports pulse identically.
 */
export function computeBeatClock(
	timeSec: number,
	bpm: number,
	offsetSec = 0,
): BeatClock {
	const safeBpm = Number.isFinite(bpm) && bpm > 20 ? bpm : 128;
	const period = 60 / safeBpm;
	const rawBeats = (timeSec - offsetSec) / period;
	const beat = Math.floor(rawBeats);
	const frac = rawBeats - beat;
	const inBar = ((beat % 4) + 4) % 4;
	const bar = Math.floor(beat / 4);
	const pulse = Math.exp(-frac * 5.2);
	const dropPulse = inBar === 0 ? Math.exp(-frac * 3.6) : 0;

	return {
		bpm: safeBpm,
		period,
		beat,
		frac,
		bar,
		inBar,
		pulse,
		dropPulse,
	};
}
