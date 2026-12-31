import { create } from "zustand";

export type ScenePackageTab = "save" | "open";

interface ScenePackageStore {
	open: boolean;
	tab: ScenePackageTab;
	pendingFile: File | null;
	openModal: (tab?: ScenePackageTab) => void;
	openWithFile: (file: File) => void;
	setTab: (tab: ScenePackageTab) => void;
	clearPendingFile: () => void;
	close: () => void;
}

export const useScenePackageStore = create<ScenePackageStore>((set) => ({
	open: false,
	tab: "save",
	pendingFile: null,

	openModal: (tab = "save") =>
		set((s) => ({
			open: true,
			tab,
			pendingFile: tab === "save" ? null : s.pendingFile,
		})),

	openWithFile: (file) =>
		set({
			open: true,
			tab: "open",
			pendingFile: file,
		}),

	setTab: (tab) => set({ tab }),

	clearPendingFile: () => set({ pendingFile: null }),

	close: () => set({ open: false, pendingFile: null }),
}));
