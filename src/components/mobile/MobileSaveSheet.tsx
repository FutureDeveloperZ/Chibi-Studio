import {
	Camera,
	Film,
	FolderOpen,
	HardDrive,
	Loader2,
	Package,
	SlidersHorizontal,
	Sparkles,
} from "lucide-react";
import { type ChangeEvent, useRef, useState } from "react";
import {
	openMobileSceneFile,
	runMobileQuickExport,
	saveMobileScenePackage,
} from "../../services/mobileQuickActions";
import { useExportStore } from "../../store/useExportStore";

export function MobileSaveSheet({
	onCloseSheet,
	onOpenAutosave,
	onNotify,
}: {
	onCloseSheet: () => void;
	onOpenAutosave: () => void;
	onNotify: (message: string, tone?: "ok" | "error") => void;
}) {
	const exportRunning = useExportStore((s) => s.running);
	const setSetupOpen = useExportStore((s) => s.setSetupOpen);

	const [savingScene, setSavingScene] = useState(false);
	const sceneFileInputRef = useRef<HTMLInputElement>(null);

	const handleQuickExport = (kind: "still" | "gif" | "video") => {
		onCloseSheet();
		void runMobileQuickExport(kind);
	};

	const handleSaveScene = async () => {
		setSavingScene(true);
		try {
			const res = await saveMobileScenePackage();
			onNotify(`Saved ${res.filename}`, "ok");
			onCloseSheet();
		} catch (err) {
			onNotify(err instanceof Error ? err.message : "Could not save scene", "error");
		} finally {
			setSavingScene(false);
		}
	};

	const handleOpenSceneFile = (e: ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		if (!file) return;
		openMobileSceneFile(file);
		onCloseSheet();
		if (sceneFileInputRef.current) sceneFileInputRef.current.value = "";
	};

	return (
		<div className="flex flex-col gap-3">
			{/* Quick Media Exports */}
			<div className="flex flex-col gap-2">
				<button
					type="button"
					disabled={exportRunning}
					onClick={() => handleQuickExport("still")}
					className="mobile-action-card is-primary"
				>
					<div className="flex items-center gap-3">
						<Camera size={20} />
						<div>
							<div className="text-[14.5px] font-bold">Save photo (PNG)</div>
							<div className="text-[12px] opacity-80">Instant snapshot of the current pose</div>
						</div>
					</div>
				</button>

				<button
					type="button"
					disabled={exportRunning}
					onClick={() => handleQuickExport("gif")}
					className="mobile-action-card"
				>
					<div className="flex items-center gap-3">
						<Sparkles size={20} className="text-[var(--accent)]" />
						<div>
							<div className="text-[14px] font-bold">Save GIF</div>
							<div className="text-[12px] text-[var(--muted)]">Looping animated dance sticker</div>
						</div>
					</div>
				</button>

				<button
					type="button"
					disabled={exportRunning}
					onClick={() => handleQuickExport("video")}
					className="mobile-action-card"
				>
					<div className="flex items-center gap-3">
						<Film size={20} className="text-[var(--cyan)]" />
						<div>
							<div className="text-[14px] font-bold">Save video</div>
							<div className="text-[12px] text-[var(--muted)]">MP4 or WebM clip with audio</div>
						</div>
					</div>
				</button>
			</div>

			{/* Scene File & History */}
			<div className="grid grid-cols-2 gap-2 pt-1">
				<button
					type="button"
					disabled={savingScene}
					onClick={() => void handleSaveScene()}
					className="enikk-btn !min-h-[44px] !rounded-[10px]"
				>
					{savingScene ? (
						<Loader2 size={15} className="animate-spin text-[var(--cyan)]" />
					) : (
						<Package size={15} className="text-[var(--cyan)]" />
					)}
					<span>Save scene</span>
				</button>

				<input
					ref={sceneFileInputRef}
					type="file"
					accept=".cstudio,.zip"
					onChange={handleOpenSceneFile}
					className="hidden"
				/>
				<button
					type="button"
					onClick={() => sceneFileInputRef.current?.click()}
					className="enikk-btn !min-h-[44px] !rounded-[10px]"
				>
					<FolderOpen size={15} className="text-[var(--accent)]" />
					<span>Open scene</span>
				</button>

				<button
					type="button"
					onClick={() => {
						onCloseSheet();
						onOpenAutosave();
					}}
					className="enikk-btn !min-h-[44px] !rounded-[10px]"
				>
					<HardDrive size={15} className="text-[var(--muted)]" />
					<span>Autosaves</span>
				</button>

				<button
					type="button"
					onClick={() => {
						onCloseSheet();
						setSetupOpen(true);
					}}
					className="enikk-btn !min-h-[44px] !rounded-[10px]"
				>
					<SlidersHorizontal size={15} className="text-[var(--muted)]" />
					<span>Export options</span>
				</button>
			</div>
		</div>
	);
}
