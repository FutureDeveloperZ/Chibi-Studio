/// <reference lib="webworker" />

interface BpmRequest {
	id: number;
	samples: Float32Array;
	sampleRate: number;
}

interface BpmResponse {
	id: number;
	bpm: number;
	offsetSec: number;
	confidence: number;
}

const ONSET_HZ = 100;
const MIN_BPM = 64;
const MAX_BPM = 196;

function detectBpm(samples: Float32Array, sampleRate: number): {
	bpm: number;
	offsetSec: number;
	confidence: number;
} {
	if (!samples || samples.length < sampleRate * 4) {
		return { bpm: 128, offsetSec: 0, confidence: 0 };
	}

	// 1. Dual-band onset strength envelope at 100 Hz (160 Hz 1-pole lowpass bass vs high)
	const hop = Math.max(1, Math.round(sampleRate / ONSET_HZ));
	const frames = Math.floor(samples.length / hop);
	if (frames < 300) {
		return { bpm: 128, offsetSec: 0, confidence: 0 };
	}

	const rc = 1 / (2 * Math.PI * 160);
	const dt = 1 / sampleRate;
	const alpha = dt / (rc + dt);

	const env = new Float32Array(frames);
	let lp = 0;
	let prevBass = 0;
	let prevHigh = 0;

	for (let f = 0; f < frames; f++) {
		const start = f * hop;
		const end = Math.min(samples.length, start + hop);
		let bassSq = 0;
		let highSq = 0;
		const n = Math.max(1, end - start);
		for (let i = start; i < end; i++) {
			const s = samples[i];
			lp += alpha * (s - lp);
			const hi = s - lp;
			bassSq += lp * lp;
			highSq += hi * hi;
		}
		const bass = Math.log1p(60 * Math.sqrt(bassSq / n));
		const high = Math.log1p(60 * Math.sqrt(highSq / n));
		const dBass = Math.max(0, bass - prevBass);
		const dHigh = Math.max(0, high - prevHigh);
		prevBass = bass;
		prevHigh = high;
		env[f] = 0.65 * dBass + 0.35 * dHigh;
	}

	// Subtract slow local adaptive mean to sharpen percussive attacks
	const win = 16;
	let runSum = 0;
	for (let i = 0; i < Math.min(win, frames); i++) runSum += env[i];
	const onset = new Float32Array(frames);
	for (let i = 0; i < frames; i++) {
		if (i + win < frames) runSum += env[i + win];
		if (i - win - 1 >= 0) runSum -= env[i - win - 1];
		const count = Math.min(frames, i + win + 1) - Math.max(0, i - win);
		const mean = runSum / Math.max(1, count);
		onset[i] = Math.max(0, env[i] - mean - 0.02);
	}

	// Collect prominent onset peak timestamps (in envelope frames)
	const peaks: { t: number; v: number }[] = [];
	for (let i = 2; i < frames - 2; i++) {
		const v = onset[i];
		if (v > 0.03 && v >= onset[i - 1] && v >= onset[i + 1] && v >= onset[i - 2] && v >= onset[i + 2]) {
			peaks.push({ t: i, v });
		}
	}

	// 2. Normalized autocorrelation over 64..196 BPM
	const minLag = Math.max(10, Math.floor((60 * ONSET_HZ) / MAX_BPM));
	const maxLag = Math.min(Math.floor(frames / 3), Math.ceil((60 * ONSET_HZ) / MIN_BPM));
	const ac = new Float32Array(maxLag + 2);

	let energy = 0;
	for (let i = 0; i < frames; i++) energy += onset[i] * onset[i];
	if (energy < 1e-6) {
		return { bpm: 128, offsetSec: 0, confidence: 0 };
	}

	for (let lag = minLag; lag <= maxLag; lag++) {
		let sum = 0;
		const limit = frames - lag;
		for (let i = 0; i < limit; i++) {
			sum += onset[i] * onset[i + lag];
		}
		ac[lag] = sum / ((limit / frames) * energy);
	}

	const near = (target: number): number => {
		const lo = Math.max(minLag, Math.floor(target) - 2);
		const hi = Math.min(maxLag, Math.ceil(target) + 2);
		let best = 0;
		for (let i = lo; i <= hi; i++) {
			if (ac[i] > best) best = ac[i];
		}
		return best;
	};

	const coherenceForPeriod = (periodFrames: number): number => {
		if (peaks.length < 4) return 0;
		let cosSum = 0;
		let sinSum = 0;
		let wSum = 0;
		const invP = (2 * Math.PI) / periodFrames;
		for (let i = 0; i < peaks.length; i++) {
			const ang = peaks[i].t * invP;
			const w = peaks[i].v;
			cosSum += Math.cos(ang) * w;
			sinSum += Math.sin(ang) * w;
			wSum += w;
		}
		return wSum > 1e-6 ? Math.hypot(cosSum, sinSum) / wSum : 0;
	};

	let bestScore = -Infinity;
	let bestPeriodFrames = (60 * ONSET_HZ) / 128;
	let bestConf = 0;

	for (let lag = minLag + 1; lag < maxLag; lag++) {
		if (ac[lag] < ac[lag - 1] || ac[lag] < ac[lag + 1]) continue;
		// Parabolic interpolation around peak
		const denom = ac[lag - 1] - 2 * ac[lag] + ac[lag + 1];
		const shift = Math.abs(denom) > 1e-8 ? 0.5 * ((ac[lag - 1] - ac[lag + 1]) / denom) : 0;
		const refinedLag = lag + Math.max(-0.5, Math.min(0.5, shift));
		const bpm = (60 * ONSET_HZ) / refinedLag;
		if (bpm < MIN_BPM || bpm > MAX_BPM) continue;

		const coh = coherenceForPeriod(refinedLag);
		const harmonic = 0.28 * near(2 * refinedLag) + 0.16 * near(3 * refinedLag);
		const prior = 0.045 * Math.abs(Math.log2(bpm / 124));
		const score = ac[lag] + harmonic + 0.65 * coh - prior;

		if (score > bestScore) {
			bestScore = score;
			bestPeriodFrames = refinedLag;
			bestConf = Math.max(0, Math.min(1, ac[lag] * 0.7 + coh * 0.55));
		}
	}

	// 3. Multi-beat onset-pair lag refinement (2..10 beats)
	if (peaks.length >= 6) {
		let num = 0;
		let den = 0;
		const p0 = bestPeriodFrames;
		for (let i = 0; i < peaks.length; i++) {
			for (let j = i + 1; j < peaks.length; j++) {
				const dtFrames = peaks[j].t - peaks[i].t;
				const mult = Math.round(dtFrames / p0);
				if (mult < 2 || mult > 10) continue;
				const err = Math.abs(dtFrames / mult - p0);
				if (err > p0 * 0.06) continue;
				const w = peaks[i].v * peaks[j].v * mult;
				num += (dtFrames / mult) * w;
				den += w;
			}
		}
		if (den > 1e-6) {
			bestPeriodFrames = num / den;
		}
	}

	const bpm = Math.round(((60 * ONSET_HZ) / bestPeriodFrames) * 10) / 10;

	// 4. Phase offset via 96-bin circular histogram with ±3-bin triangular smoothing
	const BINS = 96;
	const hist = new Float32Array(BINS);
	for (let i = 0; i < peaks.length; i++) {
		const phase = ((peaks[i].t % bestPeriodFrames) + bestPeriodFrames) % bestPeriodFrames;
		const bin = Math.floor((phase / bestPeriodFrames) * BINS) % BINS;
		hist[bin] += peaks[i].v;
	}

	let bestBin = 0;
	let bestBinVal = -1;
	for (let b = 0; b < BINS; b++) {
		let v = 0;
		for (let k = -3; k <= 3; k++) {
			const w = 4 - Math.abs(k);
			v += hist[(b + k + BINS) % BINS] * w;
		}
		if (v > bestBinVal) {
			bestBinVal = v;
			bestBin = b;
		}
	}

	const offsetSec = ((bestBin + 0.5) / BINS) * (bestPeriodFrames / ONSET_HZ);
	return {
		bpm: Math.max(MIN_BPM, Math.min(MAX_BPM, bpm)),
		offsetSec,
		confidence: bestConf,
	};
}

self.onmessage = (e: MessageEvent<BpmRequest>) => {
	const { id, samples, sampleRate } = e.data;
	const result = detectBpm(samples, sampleRate);
	const response: BpmResponse = { id, ...result };
	self.postMessage(response);
};
