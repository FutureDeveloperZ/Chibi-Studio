import { Download, SlidersHorizontal, SunMedium } from "lucide-react";
import { useStudioStore } from "../store/useStudioStore";
import type { RightTab } from "../types/studio";
import { AdjustInspector } from "./AdjustInspector";
import { ExportInspector } from "./ExportInspector";
import { StageControls } from "./StageControls";

const TABS: { id: RightTab; label: string; icon: typeof SlidersHorizontal }[] = [
	{ id: "adjust", label: "Adjust", icon: SlidersHorizontal },
	{ id: "stage", label: "Stage", icon: SunMedium },
	{ id: "export", label: "Export", icon: Download },
];

export function RightInspector() {
	const rightTab = useStudioStore((s) => s.ui.right);
	const rightOpen = useStudioStore((s) => s.ui.rightOpen);
	const setRightTab = useStudioStore((s) => s.setRightTab);

	if (!rightOpen) return null;

	return (
		<aside className="studio-right-inspector" aria-label="Right studio inspector">
			<div className="inspector-tabs" role="tablist" aria-label="Inspector sections">
				{TABS.map((tab) => {
					const Icon = tab.icon;
					const selected = rightTab === tab.id;
					return (
						<button
							key={tab.id}
							type="button"
							role="tab"
							aria-selected={selected}
							onClick={() => setRightTab(tab.id)}
							className="inspector-tab inline-flex items-center justify-center gap-1.5"
						>
							<Icon className="w-3.5 h-3.5" />
							<span>{tab.label}</span>
						</button>
					);
				})}
			</div>

			<div
				role="tabpanel"
				className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-3"
			>
				{rightTab === "adjust" && <AdjustInspector />}
				{rightTab === "stage" && <StageControls />}
				{rightTab === "export" && <ExportInspector />}
			</div>
		</aside>
	);
}
