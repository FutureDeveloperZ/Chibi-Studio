import { create } from "zustand";
import type { ExportFormat } from "../types/studio";

export interface ExportResult {
	format: ExportFormat;
	url: string;
	filename: string;
	mime: string;
	bytes: number;
	width: number;
	height: number;
	frames: number;
	durationSec: number;
}

export interface ExportJobStore {
	/** The window with the export options. `open` is the one showing progress and the result. */
	setupOpen: boolean;
	/** The dialog for downloading NIKKE 3D models (.glb) and scenes/stages. */
	assetDownloadOpen: boolean;
	open: boolean;
	running: boolean;
	format: ExportFormat | null;
	phase: string;
	currentFrame: number;
	totalFrames: number;
	progress: number; // 0..1
	error: string | null;
	result: ExportResult | null;
	abortController: AbortController | null;

	setSetupOpen: (setupOpen: boolean) => void;
	setAssetDownloadOpen: (assetDownloadOpen: boolean) => void;
	startJob: (format: ExportFormat, totalFrames: number) => AbortController;
	updateProgress: (phase: string, currentFrame: number, totalFrames: number, progress: number) => void;
	finishJob: (result: ExportResult) => void;
	failJob: (error: string) => void;
	cancelJob: () => void;
	closeModal: () => void;
}

export const useExportStore = create<ExportJobStore>((set, get) => ({
	setupOpen: false,
	assetDownloadOpen: false,
	open: false,
	running: false,
	format: null,
	phase: "",
	currentFrame: 0,
	totalFrames: 0,
	progress: 0,
	error: null,
	result: null,
	abortController: null,

	setSetupOpen: (setupOpen) => set({ setupOpen }),
	setAssetDownloadOpen: (assetDownloadOpen) => set({ assetDownloadOpen }),

	startJob: (format, totalFrames) => {
		const prev = get().result;
		if (prev?.url) URL.revokeObjectURL(prev.url);
		const prevAc = get().abortController;
		if (prevAc) prevAc.abort();

		const ac = new AbortController();
		set({
			setupOpen: false,
			open: true,
			running: true,
			format,
			phase: "Preparing capture...",
			currentFrame: 0,
			totalFrames,
			progress: 0,
			error: null,
			result: null,
			abortController: ac,
		});
		return ac;
	},

	updateProgress: (phase, currentFrame, totalFrames, progress) =>
		set({ phase, currentFrame, totalFrames, progress }),

	finishJob: (result) =>
		set({
			running: false,
			phase: "Done",
			progress: 1,
			result,
			abortController: null,
		}),

	failJob: (error) =>
		set({
			running: false,
			error,
			abortController: null,
		}),

	cancelJob: () => {
		const ac = get().abortController;
		if (ac) ac.abort();
		set({
			running: false,
			phase: "Cancelled",
			abortController: null,
		});
	},

	closeModal: () => {
		const { running, abortController, result } = get();
		if (running && abortController) abortController.abort();
		if (result?.url) URL.revokeObjectURL(result.url);
		set({
			open: false,
			running: false,
			error: null,
			result: null,
			abortController: null,
		});
	},
}));
