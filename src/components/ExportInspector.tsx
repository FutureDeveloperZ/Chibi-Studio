import { useTransport } from "./useTimelineClock";
import { Clapperboard, Crop, Download } from "lucide-react";
import { useMemo } from "react";
import { exportPlan } from "../export/exportPlan";
import { useExportStore } from "../store/useExportStore";
import { useStudioStore } from "../store/useStudioStore";
import { OptionCard, ShapePicker, ToggleSwitch } from "./export/controls";
import { formatLength, formatShortLabel } from "./export/exportOptions";

export function ExportInspector() {
	const exportSettings = useStudioStore((s) => s.exportSettings);
	const exportSubject = useStudioStore((s) => s.exportSubject);
	const viewport = useStudioStore((s) => s.viewport);
	const timeline = useTransport();
	const slots = useStudioStore((s) => s.slots);
	const activeId = useStudioStore((s) => s.activeId);
	const variantMap = useStudioStore((s) => s.variantMap);
	const localModels = useStudioStore((s) => s.localModels);
	const sceneBridge = useStudioStore((s) => s.sceneBridge);

	const updateExportSettings = useStudioStore((s) => s.updateExportSettings);
	const triggerCameraPreset = useStudioStore((s) => s.triggerCameraPreset);
	const setSetupOpen = useExportStore((s) => s.setSetupOpen);
	const exportRunning = useExportStore((s) => s.running);

	const plan = useMemo(
		() =>
			exportPlan({
				exportSettings,
				exportSubject,
				viewport,
				timeline: useStudioStore.getState().timeline,
				slots,
				activeId,
				variantMap,
				localModels,
			}),
		[exportSettings, exportSubject, viewport, timeline, slots, activeId, variantMap, localModels],
	);

	const activeSlot = slots.find((x) => x.id === activeId) ?? slots[0];
	const characterName = activeSlot
		? (variantMap[activeSlot.actor]?.name ?? localModels[activeSlot.actor]?.name ?? activeSlot.actor)
		: "Character";

	const handleFitFrame = () => {
		if (sceneBridge) {
			sceneBridge.fitCrop();
		} else {
			triggerCameraPreset("fitCrop");
		}
	};

	const summaryParts: string[] = [formatShortLabel(plan.format)];
	if (plan.format !== "wav") {
		summaryParts.push(`${plan.width} × ${plan.height} px`);
	}
	if (plan.format !== "still" && plan.format !== "wav") {
		summaryParts.push(`${plan.timing.fps} fps`);
	}
	if (plan.format !== "still") {
		summaryParts.push(formatLength(plan.timing.durationSec));
	}

	return (
		<div className="flex flex-col gap-3">
			<OptionCard
				title="Framing"
				badge={
					<button
						type="button"
						onClick={handleFitFrame}
						className="enikk-btn enikk-btn-sm !min-h-[26px] !px-2 !text-[11px]"
						title="Move the camera so the subject fits inside the frame"
					>
						<Crop className="w-3 h-3 text-[var(--accent)]" />
						Fit to frame
					</button>
				}
			>
				<ToggleSwitch
					label="Show frame"
					description="Overlay the export crop box on the stage."
					checked={exportSettings.showViewfinder}
					onChange={(showViewfinder) => updateExportSettings({ showViewfinder })}
				/>

				<div className="flex flex-col gap-1.5 pt-1 border-t border-[var(--line)]">
					<span className="text-[11.5px] font-semibold text-[var(--muted)]">Shape</span>
					<ShapePicker
						aspect={exportSettings.aspect}
						customWidth={exportSettings.customWidth}
						customHeight={exportSettings.customHeight}
						onChange={updateExportSettings}
						compact
					/>
				</div>
			</OptionCard>

			<section className="enikk-card p-3 flex flex-col gap-2.5">
				<div className="flex items-center justify-between gap-2">
					<span className="inline-flex items-center gap-1.5 text-[12px] font-bold text-[var(--text)]">
						{exportSubject === "director" && (
							<Clapperboard className="w-3.5 h-3.5 text-[var(--accent)]" />
						)}
						{exportSubject === "director" ? "Director scene" : characterName}
					</span>
					<span className="enikk-mono text-[11px] text-[var(--muted)]">
						{exportSubject === "director" ? "Director" : "Character"}
					</span>
				</div>

				<p className="m-0 enikk-mono text-[11.5px] text-[var(--cyan)] font-semibold">
					{summaryParts.join(" / ")}
				</p>

				<button
					type="button"
					disabled={exportRunning}
					onClick={() => setSetupOpen(true)}
					className="enikk-btn enikk-btn-accent w-full !min-h-[38px] !text-[13px]"
				>
					<Download className="w-4 h-4" />
					Open export window
				</button>
			</section>
		</div>
	);
}
