import { muxAudioIntoVideoBlob } from "./audioMux";
import { evenDimension } from "./exportSpec";

const SEGMENT_ID = 0x18538067;
const INFO_ID = 0x1549a966;
const TRACKS_ID = 0x1654ae6b;
const CLUSTER_ID = 0x1f43b675;

const APP_NAME = "ENIKK Chibi Studio";

interface EbmlElement {
	id: number;
	data: Uint8Array;
}

interface EncodedVp8Packet {
	bytes: Uint8Array<ArrayBuffer>;
	key: boolean;
}

export interface WebmWriterOptions {
	canvas: HTMLCanvasElement;
	fps: number;
	transparent: boolean;
	matteColor?: string;
	audioBuffer?: AudioBuffer | null;
	signal?: AbortSignal;
	onProgress?: (encodedFrames: number) => void;
}

export interface WebmWriter {
	addFrame: (frameDurationSec: number) => Promise<void>;
	finish: (expectedFrames: number, totalDurationSec?: number) => Promise<Blob>;
	close: () => void;
}

function readVint(bytes: Uint8Array, offset: number, keepMarker = false) {
	const head = bytes[offset];
	if (!head) throw new Error("WebM container parse error.");
	const length = Math.clz32(head) - 23;
	if (offset + length > bytes.length) throw new Error("WebM container truncated.");
	const marker = 1 << (8 - length);
	let value = keepMarker ? head : head - marker;
	let unknown = value === marker - 1;
	for (let i = 1; i < length; i++) {
		const byte = bytes[offset + i];
		value = value * 256 + byte;
		unknown &&= byte === 255;
	}
	return { value, length, unknown };
}

function* iterElements(bytes: Uint8Array): Generator<EbmlElement> {
	for (let offset = 0; offset < bytes.length; ) {
		const id = readVint(bytes, offset, true);
		offset += id.length;
		const size = readVint(bytes, offset);
		offset += size.length;
		const end = size.unknown ? bytes.length : offset + size.value;
		if (end > bytes.length) throw new Error("WebM element exceeds buffer length.");
		yield { id: id.value, data: bytes.subarray(offset, end) };
		offset = end;
	}
}

function encodeUint(value: number): Uint8Array<ArrayBuffer> {
	let n = value;
	const bytes = [n % 256];
	while ((n = Math.floor(n / 256)) > 0) bytes.unshift(n % 256);
	return Uint8Array.from(bytes);
}

function concatBytes(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const total = parts.reduce((sum, part) => sum + part.length, 0);
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.length;
	}
	return out;
}

function ebmlField(id: number, ...payload: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const size = payload.reduce((sum, part) => sum + part.length, 0);
	let length = 1;
	while (size >= 2 ** (7 * length) - 1) length++;
	return concatBytes([encodeUint(id), encodeUint(size + 2 ** (7 * length)), ...payload]);
}

function restampBlock(data: Uint8Array, relativeTimestampMs: number): Uint8Array<ArrayBuffer> {
	const offset = readVint(data, 0).length;
	if ((data[offset + 2] & 6) !== 0 || data.length <= offset + 3) {
		throw new Error("Unsupported laced WebM block.");
	}
	const copy = new Uint8Array(data.length);
	copy.set(data);
	new DataView(copy.buffer).setInt16(offset, relativeTimestampMs);
	return copy;
}

function makeSimpleOrGroupBlock(
	data: Uint8Array<ArrayBuffer>,
	previousDeltaMs: number,
	durationMs: number | undefined,
	...payload: Uint8Array[]
): Uint8Array<ArrayBuffer> {
	if (durationMs === undefined) {
		return ebmlField(0xa3, data, ...payload);
	}
	const flagsOffset = readVint(data, 0).length + 2;
	const isKey = (data[flagsOffset] & 0x80) !== 0;
	data[flagsOffset] &= 0x0e;
	const ref = new Uint8Array(2);
	new DataView(ref.buffer).setInt16(0, previousDeltaMs);
	return ebmlField(
		0xa0,
		ebmlField(0xa1, data, ...payload),
		ebmlField(0x9b, encodeUint(durationMs)),
		...(isKey ? [] : [ebmlField(0xfb, ref)]),
	);
}

function computeLastFrameDurationMs(fps: number, frames: number, seconds: number): number | undefined {
	const endMs = Math.round(seconds * 1000);
	if (endMs !== Math.round((frames * 1000) / fps)) {
		return Math.max(1, endMs - Math.round(((frames - 1) * 1000) / fps));
	}
	return undefined;
}

function buildSegmentInfo(seconds: number): Uint8Array<ArrayBuffer> {
	const duration = new Uint8Array(8);
	new DataView(duration.buffer).setFloat64(0, seconds * 1000);
	const app = new TextEncoder().encode(APP_NAME);
	return ebmlField(
		INFO_ID,
		ebmlField(0x2ad7b1, encodeUint(1_000_000)),
		ebmlField(0x4489, duration),
		ebmlField(0x4d80, app),
		ebmlField(0x5741, app),
	);
}

function assembleWebmBlob(
	header: Uint8Array<ArrayBuffer>,
	tracks: Uint8Array<ArrayBuffer>,
	clusters: BlobPart[],
	seconds: number,
): Blob {
	return new Blob(
		[
			header,
			Uint8Array.of(0x18, 0x53, 0x80, 0x67, 0xff), // Segment with unknown size
			buildSegmentInfo(seconds),
			tracks,
			...clusters,
		],
		{ type: "video/webm" },
	);
}

/**
 * Rewrites MediaRecorder's wall-clock WebM timestamps to a deterministic constant-rate timeline.
 */
export function fixedRateWebm(
	bytes: Uint8Array,
	fps: number,
	frames: number,
	seconds = frames / fps,
): Blob {
	const top = [...iterElements(bytes)];
	const header = top.find((e) => e.id === 0x1a45dfa3);
	const segment = top.find((e) => e.id === SEGMENT_ID);
	if (!header || !segment) throw new Error("Invalid MediaRecorder WebM output.");

	const contents = [...iterElements(segment.data)];
	const tracks = contents.find((e) => e.id === TRACKS_ID);
	if (!tracks) throw new Error("Missing WebM tracks element.");

	const trackEntries = [...iterElements(tracks.data)].filter((e) => e.id === 0xae);
	if (trackEntries.length !== 1) throw new Error("Expected single video track in WebM.");

	const trackFields = [...iterElements(trackEntries[0].data)].filter((e) => e.id !== 0x23e383);
	const newTracks = ebmlField(
		TRACKS_ID,
		ebmlField(
			0xae,
			...trackFields.map((e) => ebmlField(e.id, e.data)),
			ebmlField(0x23e383, encodeUint(Math.round(1e9 / fps))),
		),
	);

	const clusters: Uint8Array<ArrayBuffer>[] = [];
	let cluster: Uint8Array[] = [];
	let clusterBaseMs = 0;
	let count = 0;

	function appendBlock(element: EbmlElement): void {
		const timeMs = Math.round((count++ * 1000) / fps);
		if (timeMs - clusterBaseMs >= 1000) {
			clusters.push(ebmlField(CLUSTER_ID, ...cluster));
			cluster = [];
			clusterBaseMs = timeMs;
		}
		if (cluster.length === 0) {
			cluster.push(ebmlField(0xe7, encodeUint(clusterBaseMs)));
		}
		const tailDuration = count === frames ? computeLastFrameDurationMs(fps, frames, seconds) : undefined;
		if (element.id === 0xa3) {
			const prevMs = Math.round(((count - 2) * 1000) / fps);
			cluster.push(
				makeSimpleOrGroupBlock(
					restampBlock(element.data, timeMs - clusterBaseMs),
					prevMs - timeMs,
					tailDuration,
				),
			);
		} else {
			const children = [...iterElements(element.data)];
			if (!children.some((c) => c.id === 0xa1)) {
				throw new Error("Malformed BlockGroup in MediaRecorder WebM.");
			}
			cluster.push(
				ebmlField(
					element.id,
					...children
						.filter((c) => c.id !== 0x9b)
						.map((c) =>
							ebmlField(c.id, c.id === 0xa1 ? restampBlock(c.data, timeMs - clusterBaseMs) : c.data),
						),
					...(tailDuration === undefined ? [] : [ebmlField(0x9b, encodeUint(tailDuration))]),
				),
			);
		}
	}

	function scanCluster(data: Uint8Array): void {
		for (const el of iterElements(data)) {
			if (el.id === 0xa3 || el.id === 0xa0) appendBlock(el);
			else if (el.id === CLUSTER_ID) scanCluster(el.data);
		}
	}

	for (const el of contents) {
		if (el.id === CLUSTER_ID) scanCluster(el.data);
	}
	if (count !== frames) {
		throw new Error(`Recorded WebM frame mismatch (${count} vs ${frames}).`);
	}
	clusters.push(ebmlField(CLUSTER_ID, ...cluster));
	return assembleWebmBlob(ebmlField(header.id, header.data), newTracks, clusters, seconds);
}

export function webmMime(): string | undefined {
	if (
		typeof MediaRecorder === "undefined" ||
		typeof MediaRecorder.isTypeSupported !== "function" ||
		typeof HTMLCanvasElement === "undefined" ||
		typeof HTMLCanvasElement.prototype.captureStream !== "function"
	) {
		return undefined;
	}
	return ["video/webm;codecs=vp8", "video/webm;codecs=vp9", "video/webm"].find((mime) =>
		MediaRecorder.isTypeSupported(mime),
	);
}

export async function canEncodeVp8(config: VideoEncoderConfig): Promise<boolean> {
	if (typeof VideoFrame === "undefined" || typeof VideoEncoder === "undefined") return false;
	try {
		return (await VideoEncoder.isConfigSupported(config)).supported === true;
	} catch {
		return false;
	}
}

export async function canEncodeWebm(width: number, height: number, fps: number): Promise<boolean> {
	const w = evenDimension(width);
	const h = evenDimension(height);
	if (await canEncodeVp8({ codec: "vp8", width: w, height: h, framerate: fps, latencyMode: "quality" })) {
		return true;
	}
	return Boolean(webmMime());
}

function buildDualVp8Movie(
	color: Map<number, EncodedVp8Packet>,
	alpha: Map<number, EncodedVp8Packet> | undefined,
	width: number,
	height: number,
	fps: number,
	frames: number,
	seconds: number,
): Blob {
	if (!frames || color.size !== frames || (alpha && alpha.size !== frames)) {
		throw new Error("Incomplete VP8 packet stream during WebM export.");
	}
	const text = new TextEncoder();
	const header = ebmlField(
		0x1a45dfa3,
		ebmlField(0x4286, encodeUint(1)), // EBMLVersion
		ebmlField(0x42f7, encodeUint(1)), // EBMLReadVersion
		ebmlField(0x42f2, encodeUint(4)), // EBMLMaxIDLength
		ebmlField(0x42f3, encodeUint(8)), // EBMLMaxSizeLength
		ebmlField(0x4282, text.encode("webm")), // DocType
		ebmlField(0x4287, encodeUint(4)), // DocTypeVersion
		ebmlField(0x4285, encodeUint(2)), // DocTypeReadVersion
	);

	const videoSettings = ebmlField(
		0xe0,
		ebmlField(0xb0, encodeUint(width)),
		ebmlField(0xba, encodeUint(height)),
		...(alpha ? [ebmlField(0x53c0, encodeUint(1))] : []), // AlphaMode = 1
	);

	const tracks = ebmlField(
		TRACKS_ID,
		ebmlField(
			0xae,
			ebmlField(0xd7, encodeUint(1)), // TrackNumber
			ebmlField(0x73c5, encodeUint(1)), // TrackUID
			ebmlField(0x83, encodeUint(1)), // TrackType = video
			ebmlField(0x86, text.encode("V_VP8")), // CodecID
			ebmlField(0x23e383, encodeUint(Math.round(1e9 / fps))), // DefaultDuration
			...(alpha ? [ebmlField(0x55ee, encodeUint(1))] : []), // MaxBlockAdditionID = 1
			videoSettings,
		),
	);

	const clusters: Blob[] = [];
	let blocks: Uint8Array<ArrayBuffer>[] = [];
	let clusterBaseMs = 0;
	let previousMs = 0;

	for (let i = 0; i < frames; i++) {
		const timeMs = Math.round((i * 1000) / fps);
		const colorPacket = color.get(i);
		const alphaPacket = alpha?.get(i);
		if (!colorPacket || (alpha && !alphaPacket)) {
			throw new Error(`Missing encoded VP8 frame at index ${i}.`);
		}

		if (timeMs - clusterBaseMs >= 1000) {
			clusters.push(new Blob([ebmlField(CLUSTER_ID, ...blocks)]));
			blocks = [];
			clusterBaseMs = timeMs;
		}
		if (blocks.length === 0) {
			blocks.push(ebmlField(0xe7, encodeUint(clusterBaseMs)));
		}

		const stamp = timeMs - clusterBaseMs;
		const prefix = Uint8Array.of(0x81, stamp >> 8, stamp & 0xff, !alphaPacket && colorPacket.key ? 0x80 : 0);
		const tailDuration = i === frames - 1 ? computeLastFrameDurationMs(fps, frames, seconds) : undefined;

		if (alphaPacket) {
			// Matroska BlockAdditions carrying BlockAddID=1 + VP8 alpha frame bytes.
			const additions = ebmlField(
				0x75a1,
				ebmlField(0xa6, ebmlField(0xee, encodeUint(1)), ebmlField(0xa5, alphaPacket.bytes)),
			);
			const ref = new Uint8Array(2);
			new DataView(ref.buffer).setInt16(0, previousMs - timeMs);
			blocks.push(
				ebmlField(
					0xa0,
					ebmlField(0xa1, prefix, colorPacket.bytes),
					additions,
					...(tailDuration === undefined ? [] : [ebmlField(0x9b, encodeUint(tailDuration))]),
					...(colorPacket.key && alphaPacket.key ? [] : [ebmlField(0xfb, ref)]),
				),
			);
		} else {
			blocks.push(makeSimpleOrGroupBlock(prefix, previousMs - timeMs, tailDuration, colorPacket.bytes));
		}

		color.delete(i);
		alpha?.delete(i);
		previousMs = timeMs;
	}

	clusters.push(new Blob([ebmlField(CLUSTER_ID, ...blocks)]));
	return assembleWebmBlob(header, tracks, clusters, seconds);
}

/**
 * Fallback WebM recorder using `MediaRecorder` when WebCodecs `VideoEncoder` is unavailable.
 */
function createMediaRecorderWebmWriter(
	canvas: HTMLCanvasElement,
	fps: number,
	audioBuffer?: AudioBuffer | null,
	signal?: AbortSignal,
	onProgress?: (encodedFrames: number) => void,
): WebmWriter {
	const mimeType = webmMime();
	if (!mimeType) {
		throw new Error("WebM recording is not supported in this browser.");
	}

	let stream: MediaStream | undefined;
	let track: CanvasCaptureMediaStreamTrack;
	let recorder: MediaRecorder;
	try {
		stream = canvas.captureStream(0);
		track = stream.getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
		if (!track || typeof track.requestFrame !== "function") {
			throw new Error("Canvas captureStream requestFrame is unavailable.");
		}
		recorder = new MediaRecorder(stream, { mimeType });
	} catch (err) {
		stream?.getTracks().forEach((t) => t.stop());
		throw err instanceof Error ? err : new Error("WebM MediaRecorder setup failed.");
	}

	let started = false;
	let recordedFrames = 0;
	const chunks: Blob[] = [];
	const stopped = new Promise<Blob>((resolve, reject) => {
		recorder.ondataavailable = (ev) => {
			if (ev.data.size > 0) chunks.push(ev.data);
		};
		recorder.onerror = () => reject(new Error("WebM MediaRecorder encountered an error."));
		recorder.onstop = () => resolve(new Blob(chunks, { type: "video/webm" }));
	});
	void stopped.catch(() => {});

	let closed = false;
	function close(): void {
		if (closed) return;
		closed = true;
		try {
			if (recorder.state !== "inactive") recorder.stop();
		} finally {
			track.stop();
		}
	}

	return {
		async addFrame() {
			signal?.throwIfAborted();
			if (!started) {
				recorder.start();
				started = true;
			}
			if (recorder.state !== "recording") {
				throw new Error("MediaRecorder stopped unexpectedly.");
			}
			track.requestFrame();
			recordedFrames++;
			onProgress?.(recordedFrames);
			await new Promise((resolve) => setTimeout(resolve, 1000 / fps + 2));
		},
		async finish(expectedFrames: number, totalDurationSec = expectedFrames / fps) {
			close();
			const rawBlob = await stopped;
			const rawBytes = new Uint8Array(await rawBlob.arrayBuffer());
			let blob = rawBlob;
			try {
				blob = fixedRateWebm(rawBytes, fps, expectedFrames, totalDurationSec);
			} catch {
				// Keep raw MediaRecorder WebM if container structure cannot be rewritten
				blob = rawBlob;
			}
			if (audioBuffer && audioBuffer.duration > 0) {
				blob = await muxAudioIntoVideoBlob(blob, audioBuffer, "webm", signal);
			}
			return blob;
		},
		close,
	};
}

/**
 * Opaque WebM exporter using `mediabunny` (VP9 preferred, VP8 fallback) + optional Opus audio mux.
 */
async function createMediabunnyWebmWriter(
	canvas: HTMLCanvasElement,
	fps: number,
	matteColor: string,
	audioBuffer?: AudioBuffer | null,
	signal?: AbortSignal,
	onProgress?: (encodedFrames: number) => void,
): Promise<WebmWriter | null> {
	if (typeof VideoEncoder === "undefined") return null;

	const width = evenDimension(canvas.width);
	const height = evenDimension(canvas.height);

	const {
		AudioBufferSource,
		BufferTarget,
		canEncodeAudio,
		canEncodeVideo,
		CanvasSource,
		Output,
		Quality,
		WebMOutputFormat,
	} = await import("mediabunny");

	const videoCodec: "vp9" | "vp8" | null = (await canEncodeVideo("vp9", {
		width,
		height,
		frameRate: fps,
	}))
		? "vp9"
		: (await canEncodeVideo("vp8", { width, height, frameRate: fps }))
			? "vp8"
			: null;

	if (!videoCodec) return null;

	const opaqueCanvas = document.createElement("canvas");
	opaqueCanvas.width = width;
	opaqueCanvas.height = height;
	const ctx = opaqueCanvas.getContext("2d", { alpha: false });
	if (!ctx) return null;

	const target = new BufferTarget();
	const output = new Output({
		format: new WebMOutputFormat(),
		target,
	});

	const videoSource = new CanvasSource(opaqueCanvas, {
		codec: videoCodec,
		quality: new Quality("high"),
	});
	output.addVideoTrack(videoSource);

	let audioSource: InstanceType<typeof AudioBufferSource> | null = null;
	if (
		audioBuffer &&
		audioBuffer.duration > 0 &&
		(await canEncodeAudio("opus", {
			sampleRate: audioBuffer.sampleRate,
			numberOfChannels: audioBuffer.numberOfChannels,
		}))
	) {
		audioSource = new AudioBufferSource({
			codec: "opus",
			quality: new Quality({ bitrate: 160_000 }),
		});
		output.addAudioTrack(audioSource);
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
		async addFrame(frameDurationSec: number) {
			signal?.throwIfAborted();
			ctx.fillStyle = matteColor || "#101112";
			ctx.fillRect(0, 0, width, height);
			ctx.drawImage(canvas, 0, 0);
			await videoSource.add(frames / fps, frameDurationSec);
			frames++;
			onProgress?.(frames);
		},
		async finish(expectedFrames: number) {
			try {
				signal?.throwIfAborted();
				if (frames !== expectedFrames || frames === 0) {
					throw new Error("WebM export ended with an incomplete frame sequence.");
				}
				videoSource.close();
				if (audioSource && audioBuffer) {
					await audioSource.add(audioBuffer);
					audioSource.close();
				}
				await output.finalize();
				if (!target.buffer || target.buffer.byteLength === 0) {
					throw new Error("WebM finalization produced an empty file.");
				}
				return new Blob([target.buffer], { type: "video/webm" });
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

/**
 * Dual-VP8 WebCodecs + Matroska/EBML `BlockAdditions` (`AlphaMode=1`) writer for transparent WebM.
 */
async function createDualVp8WebmWriter(
	canvas: HTMLCanvasElement,
	fps: number,
	transparent: boolean,
	audioBuffer?: AudioBuffer | null,
	signal?: AbortSignal,
	onProgress?: (encodedFrames: number) => void,
): Promise<WebmWriter | null> {
	const width = evenDimension(canvas.width);
	const height = evenDimension(canvas.height);
	const config: VideoEncoderConfig = {
		codec: "vp8",
		width,
		height,
		framerate: fps,
		bitrate: Math.max(350_000, Math.round(width * height * fps * 0.36)),
		latencyMode: "quality",
	};

	if (!(await canEncodeVp8(config))) return null;

	const colorPackets = new Map<number, EncodedVp8Packet>();
	const alphaPackets = transparent ? new Map<number, EncodedVp8Packet>() : undefined;
	const encoders: VideoEncoder[] = [];
	let encoderError: DOMException | undefined;
	let submitted = 0;

	function makeEncoder(packets: Map<number, EncodedVp8Packet>): VideoEncoder {
		const enc = new VideoEncoder({
			output(chunk) {
				const bytes = new Uint8Array(chunk.byteLength);
				chunk.copyTo(bytes);
				const index = Math.round((chunk.timestamp * fps) / 1e6);
				packets.set(index, { bytes, key: chunk.type === "key" });
			},
			error(reason) {
				encoderError = reason;
			},
		});
		encoders.push(enc);
		enc.configure(config);
		return enc;
	}

	function close(): void {
		for (const enc of encoders) {
			if (enc.state !== "closed") enc.close();
		}
		colorPackets.clear();
		alphaPackets?.clear();
	}

	let colorEncoder: VideoEncoder;
	let alphaEncoder: VideoEncoder | undefined;
	try {
		colorEncoder = makeEncoder(colorPackets);
		if (alphaPackets) alphaEncoder = makeEncoder(alphaPackets);
	} catch {
		close();
		return null;
	}

	// If source canvas had odd dimensions, copy into an even-sized staging canvas.
	let sourceCanvas = canvas;
	let stagingCtx: CanvasRenderingContext2D | null = null;
	if (canvas.width !== width || canvas.height !== height) {
		sourceCanvas = document.createElement("canvas");
		sourceCanvas.width = width;
		sourceCanvas.height = height;
		stagingCtx = sourceCanvas.getContext("2d", { willReadFrequently: transparent });
	}
	const readCtx = alphaEncoder
		? (stagingCtx ?? sourceCanvas.getContext("2d", { willReadFrequently: true }))
		: null;

	// WebM stores alpha as a second VP8 stream with opacity in the full-range I420 luma plane.
	const alphaLumaPlane = alphaEncoder
		? new Uint8Array(width * height + 2 * Math.ceil(width / 2) * Math.ceil(height / 2)).fill(128)
		: undefined;

	function submitFrame(enc: VideoEncoder, frame: VideoFrame): void {
		try {
			enc.encode(frame, { keyFrame: submitted % fps === 0 });
		} finally {
			frame.close();
		}
	}

	function flushAll(): Promise<void[]> {
		return Promise.all(encoders.map((enc) => enc.flush()));
	}

	return {
		async addFrame() {
			signal?.throwIfAborted();
			if (encoderError) throw encoderError;

			if (stagingCtx) {
				stagingCtx.clearRect(0, 0, width, height);
				stagingCtx.drawImage(canvas, 0, 0);
			}

			const timestampUs = Math.round((submitted * 1e6) / fps);
			const durationUs = Math.round(((submitted + 1) * 1e6) / fps) - timestampUs;

			submitFrame(
				colorEncoder,
				new VideoFrame(sourceCanvas, {
					timestamp: timestampUs,
					duration: durationUs,
					alpha: "discard",
				}),
			);

			if (alphaEncoder && alphaLumaPlane && readCtx) {
				const rgba = readCtx.getImageData(0, 0, width, height).data;
				const pixelCount = width * height;
				for (let i = 0; i < pixelCount; i++) {
					alphaLumaPlane[i] = rgba[i * 4 + 3];
				}
				submitFrame(
					alphaEncoder,
					new VideoFrame(alphaLumaPlane, {
						format: "I420",
						codedWidth: width,
						codedHeight: height,
						timestamp: timestampUs,
						duration: durationUs,
						colorSpace: { fullRange: true },
					}),
				);
			}

			submitted++;
			onProgress?.(submitted);
			if (submitted % 8 === 0) {
				await flushAll();
			}
		},
		async finish(expectedFrames: number, totalDurationSec = expectedFrames / fps) {
			signal?.throwIfAborted();
			await flushAll();
			if (encoderError) throw encoderError;

			let blob = buildDualVp8Movie(
				colorPackets,
				alphaPackets,
				width,
				height,
				fps,
				expectedFrames,
				totalDurationSec,
			);
			if (audioBuffer && audioBuffer.duration > 0) {
				blob = await muxAudioIntoVideoBlob(blob, audioBuffer, "webm", signal);
			}
			return blob;
		},
		close,
	};
}

/**
 * Deterministic WebM exporter:
 * - Transparent + WebCodecs VP8: dual-VP8 WebCodecs + Matroska/EBML `BlockAdditions` (`AlphaMode=1`)
 *   (with optional Opus audio remux via `mediabunny`).
 * - Opaque + WebCodecs VP9/VP8: `mediabunny` WebM with optional single-pass Opus audio mux.
 * - Fallback: `MediaRecorder` (`video/webm`) with deterministic timestamp reconstruction.
 */
export async function createWebmWriter(options: WebmWriterOptions): Promise<WebmWriter> {
	const { canvas, fps, transparent, matteColor = "#101112", audioBuffer, signal, onProgress } = options;
	signal?.throwIfAborted();

	if (transparent) {
		const dualVp8 = await createDualVp8WebmWriter(
			canvas,
			fps,
			true,
			audioBuffer,
			signal,
			onProgress,
		);
		if (dualVp8) return dualVp8;
	} else {
		const mbWriter = await createMediabunnyWebmWriter(
			canvas,
			fps,
			matteColor,
			audioBuffer,
			signal,
			onProgress,
		);
		if (mbWriter) return mbWriter;

		const singleVp8 = await createDualVp8WebmWriter(
			canvas,
			fps,
			false,
			audioBuffer,
			signal,
			onProgress,
		);
		if (singleVp8) return singleVp8;
	}

	return createMediaRecorderWebmWriter(canvas, fps, audioBuffer, signal, onProgress);
}
