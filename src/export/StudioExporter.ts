import { drawOverlays, loadOverlayFonts } from "../engine/OverlayRenderer";
import { useExportStore } from "../store/useExportStore";
import { type StudioStore, useStudioStore } from "../store/useStudioStore";
import type { ExportFormat, ExportSettings, SiteTheme } from "../types/studio";
import { encodeWav, prepareExportAudio } from "./audioMux";
import { exportPlan } from "./exportPlan";
import {
	computeCropRect,
	exportMimeType,
	gifPaletteFrames,
	type CropRect,
	type ExportWorkerReply,
	type GifInitMessage,
} from "./exportSpec";
import { canEncodeMp4, createMp4Writer, type Mp4Writer } from "./mp4";
import { canEncodeWebm, createWebmWriter, type WebmWriter } from "./webm";

function isAbortError(err: unknown): boolean {
	if (!err) return false;
	if (err instanceof DOMException && err.name === "AbortError") return true;
	if (err instanceof Error && err.name === "AbortError") return true;
	return false;
}

function interruptible<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
		if (signal.aborted) {
			onAbort();
			return;
		}
		signal.addEventListener("abort", onAbort, { once: true });
		work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
	});
}

function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
	return new Promise<Blob>((resolve, reject) => {
		canvas.toBlob((blob) => {
			if (blob) resolve(blob);
			else reject(new Error("Failed to encode PNG frame."));
		}, "image/png");
	});
}

function createWorkerChannel(worker: Worker, signal: AbortSignal) {
	let resolvePending: ((reply: ExportWorkerReply) => void) | undefined;
	let rejectPending: ((err: Error) => void) | undefined;
	let closed = false;

	const fail = (err?: Error) => {
		if (closed) return;
		closed = true;
		worker.terminate();
		rejectPending?.(
			err ??
				(signal.aborted
					? (signal.reason instanceof Error
							? signal.reason
							: new DOMException("Aborted", "AbortError"))
					: new Error("Export worker failed.")),
		);
	};

	const onAbort = () => fail();
	signal.addEventListener("abort", onAbort, { once: true });
	worker.onerror = (ev) => fail(new Error(ev.message || "Export worker error."));
	worker.onmessageerror = () => fail(new Error("Export worker message error."));
	worker.onmessage = ({ data }: MessageEvent<ExportWorkerReply>) => {
		if (data.type === "error") {
			fail(new Error(data.message || "Export worker failed."));
		} else {
			resolvePending?.(data);
		}
	};

	return {
		send(message: unknown, transfer: Transferable[] = []): Promise<ExportWorkerReply> {
			signal.throwIfAborted();
			if (closed) return Promise.reject(new Error("Export worker is closed."));
			return new Promise<ExportWorkerReply>((resolve, reject) => {
				resolvePending = resolve;
				rejectPending = reject;
				worker.postMessage(message, transfer);
			});
		},
		close() {
			if (closed) return;
			closed = true;
			signal.removeEventListener("abort", onAbort);
			worker.terminate();
		},
	};
}

function createStudioBackdrop(
	width: number,
	height: number,
	viewportW: number,
	viewportH: number,
	crop: CropRect,
	theme: SiteTheme,
): HTMLCanvasElement {
	const backdrop = document.createElement("canvas");
	backdrop.width = width;
	backdrop.height = height;
	const ctx = backdrop.getContext("2d");
	if (!ctx) return backdrop;

	ctx.save();
	ctx.scale(width / Math.max(1, crop.width), height / Math.max(1, crop.height));
	ctx.translate(viewportW / 2 - crop.x, viewportH * 0.42 - crop.y);
	ctx.scale(viewportW * 0.5 * Math.SQRT2, viewportH * 0.58 * Math.SQRT2);
	const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
	if (theme === "light") {
		gradient.addColorStop(0, "#f5f7fa");
		gradient.addColorStop(0.55, "#e6ebf3");
		gradient.addColorStop(1, "#d5dde8");
	} else {
		gradient.addColorStop(0, "#1c1f29");
		gradient.addColorStop(0.58, "#12141a");
		gradient.addColorStop(1, "#0a0b0f");
	}
	ctx.fillStyle = gradient;
	ctx.fillRect(-3, -3, 6, 6);
	ctx.restore();
	return backdrop;
}

async function createGalleryBackdrop(
	url: string,
	width: number,
	height: number,
	signal: AbortSignal,
): Promise<HTMLCanvasElement | null> {
	try {
		const img = await interruptible(
			new Promise<HTMLImageElement>((resolve, reject) => {
				const el = new Image();
				el.crossOrigin = "anonymous";
				el.onload = () => resolve(el);
				el.onerror = () => reject(new Error("Gallery backdrop load failed."));
				el.src = url;
			}),
			signal,
		);
		const backdrop = document.createElement("canvas");
		backdrop.width = width;
		backdrop.height = height;
		const ctx = backdrop.getContext("2d");
		if (!ctx || img.naturalWidth <= 0 || img.naturalHeight <= 0) return null;

		// Cover-fit gallery wallpaper into the output canvas
		const imgAspect = img.naturalWidth / img.naturalHeight;
		const outAspect = width / height;
		let sx = 0;
		let sy = 0;
		let sw = img.naturalWidth;
		let sh = img.naturalHeight;
		if (imgAspect > outAspect) {
			sw = img.naturalHeight * outAspect;
			sx = (img.naturalWidth - sw) / 2;
		} else {
			sh = img.naturalWidth / outAspect;
			sy = (img.naturalHeight - sh) / 2;
		}
		ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
		return backdrop;
	} catch {
		return null;
	}
}

/**
 * Draws the rendered WebGL frame onto the target 2D export canvas, automatically
 * adapting whether the 3D engine rendered directly at `(outW, outH)` or kept the
 * viewport aspect ratio requiring CSS crop extraction.
 */
function blitCapturedFrame(
	ctx: CanvasRenderingContext2D,
	source: HTMLCanvasElement,
	outW: number,
	outH: number,
	viewportW: number,
	viewportH: number,
	crop: CropRect,
	transparent: boolean,
	backdrop: HTMLCanvasElement | null,
	fillColor: string,
): void {
	if (transparent) {
		ctx.clearRect(0, 0, outW, outH);
	} else if (backdrop) {
		ctx.drawImage(backdrop, 0, 0);
	} else {
		ctx.fillStyle = fillColor;
		ctx.fillRect(0, 0, outW, outH);
	}

	const srcW = source.width;
	const srcH = source.height;
	if (srcW <= 0 || srcH <= 0) return;

	const srcAspect = srcW / srcH;
	const outAspect = outW / outH;
	const viewAspect = viewportW / Math.max(1, viewportH);

	// Case 1: Renderer already matched target output dimensions / aspect ratio
	const exactOutputMatch = srcW === outW && srcH === outH;
	const aspectMatchesOutputOnly =
		Math.abs(srcAspect - outAspect) <= 0.015 && Math.abs(srcAspect - viewAspect) > 0.015;

	if (exactOutputMatch || aspectMatchesOutputOnly) {
		ctx.drawImage(source, 0, 0, srcW, srcH, 0, 0, outW, outH);
		return;
	}

	// Case 2: Renderer stayed at viewport aspect -> extract exact crop rect
	if (Math.abs(srcAspect - viewAspect) <= 0.025 && crop.width > 0 && crop.height > 0) {
		const sx = srcW / Math.max(1, viewportW);
		const sy = srcH / Math.max(1, viewportH);
		const srcX = Math.max(0, Math.min(srcW, crop.x * sx));
		const srcY = Math.max(0, Math.min(srcH, crop.y * sy));
		const srcCropW = Math.max(1, Math.min(srcW - srcX, crop.width * sx));
		const srcCropH = Math.max(1, Math.min(srcH - srcY, crop.height * sy));
		ctx.drawImage(source, srcX, srcY, srcCropW, srcCropH, 0, 0, outW, outH);
		return;
	}

	// Case 3: Aspect-preserving center cover-crop fallback
	if (srcAspect > outAspect) {
		const sw = srcH * outAspect;
		const sx0 = (srcW - sw) / 2;
		ctx.drawImage(source, sx0, 0, sw, srcH, 0, 0, outW, outH);
	} else {
		const sh = srcW / outAspect;
		const sy0 = (srcH - sh) / 2;
		ctx.drawImage(source, 0, sy0, srcW, sh, 0, 0, outW, outH);
	}
}

interface FrameTarget {
	canvas: HTMLCanvasElement;
	ctx: CanvasRenderingContext2D;
	isTransparent: boolean;
	matteColor: string | undefined;
	fallbackFillColor: string;
	/** Puts a rendered frame on the canvas, with the background behind it and the overlays on top. */
	blit: (rendered: HTMLCanvasElement, timeSec: number) => void;
}

async function prepareFrame(
	studio: StudioStore,
	format: ExportFormat,
	outW: number,
	outH: number,
	signal: AbortSignal,
): Promise<FrameTarget> {
	const { viewport, exportSettings, stage, director, theme } = studio;
	const viewW = Math.max(1, viewport.width || 1280);
	const viewH = Math.max(1, viewport.height || 720);
	const crop = computeCropRect(viewW, viewH, exportSettings);

	const background =
		exportSettings.background === "stage" ? stage.background : exportSettings.background;
	const isTransparent = background === "transparent" && format !== "mp4";
	const matteColor =
		exportSettings.background === "solid"
			? exportSettings.solidColor
			: background === "chroma"
				? "#00ff00"
				: background === "solid"
					? stage.solidColor
					: background === "transparent"
						? exportSettings.solidColor
						: undefined;
	const fallbackFillColor = matteColor ?? (theme === "light" ? "#eef1f6" : "#101112");

	const canvas = document.createElement("canvas");
	canvas.width = outW;
	canvas.height = outH;
	const ctx = canvas.getContext("2d", { willReadFrequently: format === "gif" || format === "webm" });
	if (!ctx) throw new Error("Could not initialize 2D canvas for export.");
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";

	let backdrop: HTMLCanvasElement | null = null;
	if (!isTransparent) {
		if (background === "gallery" && stage.galleryUrl) {
			backdrop = await createGalleryBackdrop(stage.galleryUrl, outW, outH, signal);
		}
		if (!backdrop && (background === "studio" || background === "gallery")) {
			backdrop = createStudioBackdrop(outW, outH, viewW, viewH, crop, theme);
		}
	}
	await loadOverlayFonts(director.items);

	return {
		canvas,
		ctx,
		isTransparent,
		matteColor,
		fallbackFillColor,
		blit: (rendered, timeSec) => {
			blitCapturedFrame(
				ctx,
				rendered,
				outW,
				outH,
				viewW,
				viewH,
				crop,
				isTransparent,
				backdrop,
				fallbackFillColor,
			);
			drawOverlays(ctx, director.items, timeSec, outW, outH);
		},
	};
}

function gifInit(
	{ canvas, isTransparent }: FrameTarget,
	settings: ExportSettings,
	total: number,
	durationCs: number,
): GifInitMessage {
	return {
		type: "init",
		width: canvas.width,
		height: canvas.height,
		total,
		durationCs,
		transparent: isTransparent,
		alphaCutoff: settings.alphaCutoff,
		quality: settings.quality,
		colors: settings.gifColors,
		dither: settings.gifDither,
		plays: settings.gifPlays,
	};
}

/** How big the frame now on the canvas is as a GIF of its own. */
async function gifFrameBytes(frame: FrameTarget, settings: ExportSettings, signal: AbortSignal): Promise<number> {
	const { width, height } = frame.canvas;
	const worker = new Worker(new URL("../workers/gif.worker.ts", import.meta.url), { type: "module" });
	const channel = createWorkerChannel(worker, signal);
	try {
		await channel.send(gifInit(frame, settings, 1, 10));
		const rgba = frame.ctx.getImageData(0, 0, width, height).data;
		await channel.send({ type: "frame", rgba }, [rgba.buffer]);
		const done = await channel.send({ type: "finish" });
		return done.type === "done" ? done.bytes.length : 0;
	} finally {
		channel.close();
	}
}

let previewing: Promise<unknown> = Promise.resolve();

function waitForPreview(): Promise<unknown> {
	return previewing.catch(() => undefined);
}

/**
 * Renders one frame exactly as it would be exported. `null` if it was aborted or the scene is busy
 * exporting. `frameBytes` is that frame's full size as a GIF or PNG, for `estimateExportBytes`.
 */
export function renderExportPreview(
	timeSec: number,
	signal: AbortSignal,
): Promise<{ canvas: HTMLCanvasElement; frameBytes: number } | null> {
	const render = async () => {
		const studio = useStudioStore.getState();
		const { sceneBridge } = studio;
		const { format, width, height } = exportPlan(studio);
		if (!sceneBridge || signal.aborted || useExportStore.getState().running) return null;
		const frame = await prepareFrame(studio, format, width, height, signal);
		if (signal.aborted || useExportStore.getState().running) return null;
		try {
			await sceneBridge.beginCapture(width, height, frame.isTransparent, frame.matteColor, format === "still");
			frame.blit(await sceneBridge.sampleAndRender(timeSec, 0), timeSec);
		} finally {
			sceneBridge.endCapture();
		}
		try {
			const frameBytes =
				format === "gif"
					? await gifFrameBytes(frame, studio.exportSettings, signal)
					: (await canvasToPngBlob(frame.canvas)).size;
			return signal.aborted ? null : { canvas: frame.canvas, frameBytes };
		} catch (err) {
			if (signal.aborted) return null;
			throw err;
		}
	};
	// One at a time: they share the renderer with each other and with a real export.
	const result = waitForPreview().then(render);
	previewing = result;
	return result;
}

export async function checkExportCapabilities(
	width: number,
	height: number,
	fps: number,
): Promise<{ mp4: boolean; webm: boolean }> {
	const [mp4, webm] = await Promise.all([
		canEncodeMp4(width, height, fps),
		canEncodeWebm(width, height, fps),
	]);
	return { mp4, webm };
}

/**
 * Orchestrates deterministic capture & encoding for `still`, `gif`, `png` (ZIP),
 * `mp4` (H.264), and `webm` (VP8 alpha / VP9 / MediaRecorder fallback).
 */
export async function runStudioExport(format: ExportFormat): Promise<void> {
	const studio = useStudioStore.getState();
	const exportStore = useExportStore.getState();
	const {
		sceneBridge,
		exportSettings,
		timeline,
		director,
	} = studio;

	if (!sceneBridge) {
		exportStore.startJob(format, 0);
		useExportStore
			.getState()
			.failJob("3D viewport is not ready yet. Wait for the character to finish loading.");
		return;
	}

	const { width: outW, height: outH, timing, filename } = exportPlan(studio, format);
	const { fps } = timing;
	const totalFrames = timing.frames;
	const mime = exportMimeType(format);

	const abortController = exportStore.startJob(format, totalFrames);
	const { signal } = abortController;

	const updateProgress = (phase: string, current: number, total: number, progress: number) => {
		if (!signal.aborted) {
			useExportStore.getState().updateProgress(phase, current, total, Math.max(0, Math.min(1, progress)));
		}
	};

	let channel: ReturnType<typeof createWorkerChannel> | undefined;
	let mp4Writer: Mp4Writer | undefined;
	let webmWriter: WebmWriter | undefined;
	let captureStarted = false;

	try {
		// Mix the Jukebox track with the scene's own sounds (gracefully yields null on failure)
		let audioBuffer: AudioBuffer | null = null;
		if (format === "wav" || ((format === "mp4" || format === "webm") && exportSettings.includeAudio)) {
			updateProgress("Preparing audio...", 0, totalFrames, 0.02);
			audioBuffer = await prepareExportAudio(
				{
					startSec: timing.startSec,
					durationSec: timing.durationSec,
					speed: timeline.speed > 0 ? timeline.speed : 1,
					items: director.items,
				},
				signal,
			);
		}
		if (format === "wav") {
			if (!audioBuffer) {
				throw new Error("There's no sound to export. Add a sound or pick a song in the Jukebox first.");
			}
			const blob = encodeWav(audioBuffer);
			useExportStore.getState().finishJob({
				format,
				url: URL.createObjectURL(blob),
				filename,
				mime,
				bytes: blob.size,
				width: 0,
				height: 0,
				frames: 0,
				durationSec: timing.durationSec,
			});
			return;
		}

		const frame = await prepareFrame(studio, format, outW, outH, signal);
		const { ctx, canvas: outputCanvas, isTransparent, fallbackFillColor, blit } = frame;
		signal.throwIfAborted();
		await waitForPreview();

		await sceneBridge.beginCapture(outW, outH, isTransparent, frame.matteColor, format === "still");
		captureStarted = true;
		signal.throwIfAborted();

		if (format === "still") {
			updateProgress("Capturing frame...", 0, 1, 0.25);
			const rendered = await interruptible(sceneBridge.sampleAndRender(timeline.time, 0), signal);
			signal.throwIfAborted();
			blit(rendered, timeline.time);

			updateProgress("Encoding PNG...", 1, 1, 0.75);
			const blob = await interruptible(canvasToPngBlob(outputCanvas), signal);
			signal.throwIfAborted();

			const url = URL.createObjectURL(blob);
			useExportStore.getState().finishJob({
				format,
				url,
				filename,
				mime,
				bytes: blob.size,
				width: outW,
				height: outH,
				frames: 1,
				durationSec: 0,
			});
			return;
		}

		if (format === "gif") {
			const worker = new Worker(new URL("../workers/gif.worker.ts", import.meta.url), {
				type: "module",
			});
			channel = createWorkerChannel(worker, signal);
			await channel.send(gifInit(frame, exportSettings, totalFrames, timing.durationCs));

			// For "balanced" mode, train a shared 256-color palette on up to 5 evenly spaced keyframes
			if (exportSettings.quality === "balanced") {
				const sampleCount = gifPaletteFrames(totalFrames);
				for (let s = 0; s < sampleCount; s++) {
					signal.throwIfAborted();
					const frameIdx =
						sampleCount === 1
							? 0
							: Math.round((s * (totalFrames - 1)) / (sampleCount - 1));
					const sampleTime = timing.startSec + ((frameIdx * timing.stepSec) % timing.clipSpanSec);
					updateProgress(
						"Sampling GIF palette...",
						s + 1,
						sampleCount,
						0.04 + 0.08 * ((s + 1) / sampleCount),
					);
					const rendered = await interruptible(sceneBridge.sampleAndRender(sampleTime, 0), signal);
					signal.throwIfAborted();
					blit(rendered, sampleTime);
					const rgba = ctx.getImageData(0, 0, outW, outH).data;
					await channel.send({ type: "sample", rgba }, [rgba.buffer]);
				}
			}
		} else if (format === "png") {
			const worker = new Worker(new URL("../workers/png.worker.ts", import.meta.url), {
				type: "module",
			});
			channel = createWorkerChannel(worker, signal);
		} else if (format === "mp4") {
			mp4Writer = await createMp4Writer({
				width: outW,
				height: outH,
				fps,
				matteColor: exportSettings.solidColor || fallbackFillColor,
				audioBuffer,
				signal,
			});
		} else if (format === "webm") {
			webmWriter = await createWebmWriter({
				canvas: outputCanvas,
				fps,
				transparent: isTransparent,
				matteColor: fallbackFillColor,
				audioBuffer,
				signal,
			});
		}

		const progressStart = format === "gif" && exportSettings.quality === "balanced" ? 0.14 : 0.04;
		const progressSpan = 0.88 - progressStart;

		for (let i = 0; i < totalFrames; i++) {
			signal.throwIfAborted();
			const t = timing.startSec + ((i * timing.stepSec) % timing.clipSpanSec);
			const dt = i === 0 ? 0 : timing.stepSec;

			const rendered = await interruptible(sceneBridge.sampleAndRender(t, dt), signal);
			signal.throwIfAborted();
			blit(rendered, t);

			const frameProgress = progressStart + ((i + 1) / totalFrames) * progressSpan;

			if (format === "gif") {
				updateProgress("Encoding GIF...", i + 1, totalFrames, frameProgress);
				const rgba = ctx.getImageData(0, 0, outW, outH).data;
				const ack = await channel!.send({ type: "frame", rgba }, [rgba.buffer]);
				if (ack.type !== "progress" || ack.progress.current !== i + 1) {
					throw new Error("GIF worker returned an unexpected progress frame.");
				}
			} else if (format === "png") {
				updateProgress("Capturing PNG sequence...", i + 1, totalFrames, frameProgress);
				const pngBuffer = await interruptible(
					canvasToPngBlob(outputCanvas).then((b) => b.arrayBuffer()),
					signal,
				);
				signal.throwIfAborted();
				const png = new Uint8Array(pngBuffer);
				await channel!.send({ type: "frame", png, total: totalFrames }, [png.buffer]);
			} else if (mp4Writer) {
				updateProgress("Encoding MP4 (H.264)...", i + 1, totalFrames, frameProgress);
				const remaining = timing.durationSec - i / fps;
				const frameDur =
					i === totalFrames - 1
						? Math.max(1 / (fps * 4), remaining > 0 ? remaining : 1 / fps)
						: 1 / fps;
				await interruptible(mp4Writer.addFrame(outputCanvas, frameDur), signal);
			} else if (webmWriter) {
				updateProgress(
					isTransparent ? "Encoding Transparent WebM..." : "Encoding WebM...",
					i + 1,
					totalFrames,
					frameProgress,
				);
				const remaining = timing.durationSec - i / fps;
				const frameDur =
					i === totalFrames - 1
						? Math.max(1 / (fps * 4), remaining > 0 ? remaining : 1 / fps)
						: 1 / fps;
				await interruptible(webmWriter.addFrame(frameDur), signal);
			}
		}

		signal.throwIfAborted();
		let blob: Blob;
		let finalWidth = outW;
		let finalHeight = outH;

		if (format === "gif" || format === "png") {
			updateProgress(
				format === "gif" ? "Finalizing GIF..." : "Packaging ZIP archive...",
				totalFrames,
				totalFrames,
				0.95,
			);
			const done = await channel!.send({ type: "finish" });
			if (done.type !== "done") {
				throw new Error("Export worker did not return output data.");
			}
			blob = new Blob([done.bytes], { type: mime });
		} else if (mp4Writer) {
			updateProgress(
				audioBuffer ? "Muxing audio & finalizing MP4..." : "Finalizing MP4...",
				totalFrames,
				totalFrames,
				0.95,
			);
			blob = await interruptible(mp4Writer.finish(totalFrames), signal);
			finalWidth = mp4Writer.width;
			finalHeight = mp4Writer.height;
		} else if (webmWriter) {
			updateProgress(
				audioBuffer ? "Muxing audio & finalizing WebM..." : "Finalizing WebM...",
				totalFrames,
				totalFrames,
				0.95,
			);
			blob = await interruptible(webmWriter.finish(totalFrames, timing.durationSec), signal);
		} else {
			throw new Error(`Unsupported export format: ${format}`);
		}

		signal.throwIfAborted();
		const url = URL.createObjectURL(blob);
		useExportStore.getState().finishJob({
			format,
			url,
			filename,
			mime,
			bytes: blob.size,
			width: finalWidth,
			height: finalHeight,
			frames: totalFrames,
			durationSec: timing.durationSec,
		});
	} catch (err) {
		if (signal.aborted || isAbortError(err)) {
			return;
		}
		const message = err instanceof Error ? err.message : "Export failed.";
		useExportStore.getState().failJob(message);
	} finally {
		channel?.close();
		mp4Writer?.close();
		webmWriter?.close();
		if (captureStarted) {
			try {
				sceneBridge.endCapture();
			} catch {
				// Ensure live viewport cleanup never suppresses completion
			}
		}
	}
}
