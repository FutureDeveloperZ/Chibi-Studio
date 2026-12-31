import {
	Bone,
	BookOpen,
	Film,
	Keyboard,
	Layers,
	Repeat,
	Users,
	X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useStudioStore } from "../store/useStudioStore";
import {
	cancelDialogWithMotion,
	closeDialogWithMotion,
	dismissDialogOnBackdrop,
} from "./dialogBackdrop";

type GuideTabId =
	| "overview"
	| "retargeting"
	| "skeleton"
	| "squads"
	| "exporting"
	| "shortcuts";

const GUIDE_TABS: { id: GuideTabId; label: string; icon: typeof BookOpen }[] = [
	{ id: "overview", label: "Overview", icon: BookOpen },
	{ id: "retargeting", label: "Retargeting", icon: Repeat },
	{ id: "skeleton", label: "Skeleton & Props", icon: Bone },
	{ id: "squads", label: "Squads & Stages", icon: Users },
	{ id: "exporting", label: "Exporting", icon: Film },
	{ id: "shortcuts", label: "Shortcuts", icon: Keyboard },
];

const SHORTCUTS: { keys: string[]; action: string; group: string }[] = [
	{ keys: ["Space"], action: "Play / Pause animation timeline", group: "Playback" },
	{ keys: ["←", "→"], action: "Step backward / forward 1 frame (30 fps)", group: "Playback" },
	{ keys: ["["], action: "Set Trim Start to current playhead", group: "Playback" },
	{ keys: ["]"], action: "Set Trim End to current playhead", group: "Playback" },
	{ keys: ["W"], action: "Toggle Move (Translate) 3D gizmo", group: "Transform & Rig" },
	{ keys: ["E"], action: "Toggle Rotate 3D gizmo", group: "Transform & Rig" },
	{ keys: ["R"], action: "Toggle Scale 3D gizmo", group: "Transform & Rig" },
	{ keys: ["X"], action: "Toggle X-Ray Skeleton overlay", group: "Transform & Rig" },
	{ keys: ["P"], action: "Toggle Pick-Up Drag Mode", group: "Transform & Rig" },
	{ keys: ["1", "–", "5"], action: "Select active stage slot #1–#5", group: "Stage & Camera" },
	{ keys: ["F"], action: "Frame active character (or Fit Crop when viewfinder open)", group: "Stage & Camera" },
	{ keys: ["Shift", "F"], action: "Reset camera view & lens FOV", group: "Stage & Camera" },
	{ keys: ["V"], action: "Toggle Free-Fly Camera (WASD/Arrows, E/Space up, Q/C down, Shift fast)", group: "Stage & Camera" },
	{ keys: ["Shift", "C"], action: "Add a camera from the current view", group: "Director" },
	{ keys: ["C"], action: "Cut to the camera you're looking through, at the playhead", group: "Director" },
	{ keys: ["Shift", "T"], action: "Add text over the picture", group: "Director" },
	{ keys: ["Shift", "1", "–", "6"], action: "Add a NIKKE, dance, motion clip, prop, stage or music", group: "Director" },
	{ keys: ["Delete"], action: "Delete the selected clip, keyframe, cut, camera or light", group: "Director" },
	{ keys: ["Ctrl", "S"], action: "Save full scene & bundled assets as .cstudio", group: "Scene Package" },
	{ keys: ["Ctrl", "O"], action: "Open & preview a .cstudio scene file", group: "Scene Package" },
	{ keys: ["/"], action: "Focus character / motion search box", group: "Navigation" },
	{ keys: ["Esc"], action: "Close open dialog or exit active gizmo / fly / walk mode", group: "Navigation" },
	{ keys: ["Left Drag"], action: "Orbit camera freely (full vertical 0°–180° range)", group: "Mouse / Viewport" },
	{ keys: ["Right / Mid Drag"], action: "Screen-space pan camera freely in any direction", group: "Mouse / Viewport" },
	{ keys: ["RMB", "+", "WASD/QE"], action: "Quick free-fly through 3D stages without toggling Fly Cam", group: "Mouse / Viewport" },
	{ keys: ["Scroll"], action: "Zoom camera (0.08m close-up macro to 600m+ wide stage view)", group: "Mouse / Viewport" },
	{ keys: ["Double-Click"], action: "Frame clicked character while keeping current view angle", group: "Mouse / Viewport" },
	{ keys: ["Click"], action: "Select a character, prop, light, camera or screen, then drag its arrows to move it", group: "Mouse / Viewport" },
];

export function GuideModal() {
	const open = useStudioStore((s) => s.ui.guideOpen);
	const setGuideOpen = useStudioStore((s) => s.setGuideOpen);

	const dialogRef = useRef<HTMLDialogElement>(null);
	const [tab, setTab] = useState<GuideTabId>("overview");

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (open && !dialog.open) {
			dialog.showModal();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	}, [open]);

	const handleClose = () => {
		void closeDialogWithMotion(dialogRef.current);
	};

	return (
		<dialog
			ref={dialogRef}
			className="!w-[min(760px,calc(100%-24px))] !max-h-[min(86vh,720px)]"
			onClick={(e) => dismissDialogOnBackdrop(e)}
			onCancel={cancelDialogWithMotion}
			onClose={() => {
				if (useStudioStore.getState().ui.guideOpen) {
					setGuideOpen(false);
				}
			}}
		>
			<div className="flex flex-col max-h-[min(86vh,720px)]">
				{/* Enikk Blue Masthead */}
				<div className="enikk-masthead shrink-0">
					<div className="flex items-center gap-2.5">
						<Layers className="w-4 h-4 text-white/90" />
						<h2>STUDIO GUIDE &amp; SHORTCUTS</h2>
					</div>
					<button
						type="button"
						onClick={handleClose}
						aria-label="Close guide"
						className="w-8 h-8 grid place-items-center rounded bg-black/25 hover:bg-black/45 text-white border border-white/25 transition-colors"
					>
						<X className="w-4 h-4" />
					</button>
				</div>

				{/* Tab Bar */}
				<div
					role="tablist"
					className="flex items-center gap-1 px-3 py-2 bg-[var(--surface)] border-b border-[var(--line)] overflow-x-auto shrink-0"
				>
					{GUIDE_TABS.map((item) => {
						const Icon = item.icon;
						const active = tab === item.id;
						return (
							<button
								key={item.id}
								type="button"
								role="tab"
								aria-selected={active}
								onClick={() => setTab(item.id)}
								className={`enikk-btn enikk-btn-sm shrink-0 ${
									active ? "enikk-btn-cyan" : ""
								}`}
							>
								<Icon className="w-3.5 h-3.5" />
								{item.label}
							</button>
						);
					})}
				</div>

				{/* Tab Content */}
				<div className="flex-1 min-h-0 overflow-y-auto p-4 flex flex-col gap-3 text-[13px] leading-relaxed">
					{tab === "overview" && (
						<>
							<p className="home-eyebrow">Direct Browser NKAS Pipeline</p>
							<h3 className="text-[16px] font-bold m-0">
								Zero-Server Chibi Rigging &amp; Animation Studio
							</h3>
							<p className="text-[var(--muted)] m-0">
								Enikk Chibi Studio loads official NIKKE 3D SD chibi packs (
								<span className="enikk-mono text-[var(--text)]">.sdp</span>) straight
								from the NKAS CDN directly inside your browser — no backend proxy,
								no upload wait, and full offline caching via IndexedDB (up to 500 MiB).
							</p>
							<div className="grid sm:grid-cols-2 gap-2.5">
								<div className="enikk-subcard p-3 flex flex-col gap-1">
									<span className="diamond-heading">Instant Roster &amp; Costumes</span>
									<p className="text-[12.5px] text-[var(--muted)] m-0">
										Browse base units and costumes in the <strong>Characters</strong>{" "}
										drawer. Filter by manufacturer, weapon, element, burst stage, or
										squad, or drop your own local <span className="enikk-mono">.glb</span>{" "}
										model onto the canvas.
									</p>
								</div>
								<div className="enikk-subcard p-3 flex flex-col gap-1">
									<span className="diamond-heading">Client-Side Cache</span>
									<p className="text-[12.5px] text-[var(--muted)] m-0">
										Every loaded chibi pack is stored in browser IndexedDB for instant
										re-loading. Inspect storage usage or clear the cache anytime in{" "}
										<strong>Stage → Browser Cache</strong>.
									</p>
								</div>
							</div>
						</>
					)}

					{tab === "retargeting" && (
						<>
							<p className="home-eyebrow">Cross-Character Retargeting</p>
							<h3 className="text-[16px] font-bold m-0">
								Actor A Body + Motion Driver B + 7-Region Body Mixer
							</h3>
							<p className="text-[var(--muted)] m-0">
								Every stage slot separates the visual character (
								<strong className="text-[var(--accent)]">Body Actor A</strong>) from
								the animation source (
								<strong className="text-[var(--cyan)]">Motion Driver B</strong>). Pick
								any Nikke&apos;s combat, cover, lobby, or victory animation and transfer
								it onto another Nikke in real time.
							</p>
							<div className="enikk-subcard p-3 flex flex-col gap-2">
								<span className="diamond-heading">Body Mixer (7 Regions)</span>
								<p className="text-[12.5px] text-[var(--muted)] m-0">
									In <strong>Adjust → Body Mixer</strong>, click any of the 7 regions
									(Head, Face, Left Arm, Right Arm, Torso, Legs, Weapon) to cycle:
								</p>
								<ul className="m-0 pl-4 text-[12.5px] text-[var(--muted)] flex flex-col gap-1">
									<li>
										<strong className="text-[var(--cyan)]">Motion B</strong> — drives
										the region from the primary animation clip.
									</li>
									<li>
										<strong className="text-[var(--accent)]">Actor A</strong> — blends
										from Actor A&apos;s own <em>Secondary Clip</em> (great for keeping a
										character&apos;s native expression or idle upper body).
									</li>
									<li>
										<strong className="text-[var(--danger)]">Rest Lock</strong> —
										freezes the region in bind pose so you can pose it manually with FK.
									</li>
								</ul>
							</div>
							<div className="enikk-subcard p-3 flex flex-col gap-1">
								<span className="diamond-heading">Root Mode &amp; Weapon Swap</span>
								<p className="text-[12.5px] text-[var(--muted)] m-0">
									Use <strong>Ground-Scaled</strong> for height-corrected locomotion or{" "}
									<strong>Prop-Locked</strong> for seated / cover poses. Swap weapons or
									accessories between <em>Actor A</em>, <em>Motion B</em>, any{" "}
									<em>Donor C</em>, or <em>Hidden</em> with fine-tune offsets.
								</p>
							</div>
						</>
					)}

					{tab === "skeleton" && (
						<>
							<p className="home-eyebrow">Precision Posing &amp; Props</p>
							<h3 className="text-[16px] font-bold m-0">
								X-Ray Skeleton FK Posing, Physics &amp; Mounted Props
							</h3>
							<div className="grid sm:grid-cols-2 gap-2.5">
								<div className="enikk-subcard p-3 flex flex-col gap-1.5">
									<span className="diamond-heading">FK Bone Overrides</span>
									<p className="text-[12.5px] text-[var(--muted)] m-0">
										Open <strong>Adjust → Mapping &amp; Skeleton</strong> to search and
										select any bone (automatically enables the X-Ray overlay). Apply
										additive Euler FK rotation offsets, remap the source bone, or enable{" "}
										<strong>Rest Lock</strong>. Save and reload custom poses with{" "}
										<strong>Save / Load Pose JSON</strong>.
									</p>
								</div>
								<div className="enikk-subcard p-3 flex flex-col gap-1.5">
									<span className="diamond-heading">Spring Physics &amp; Pick-Up</span>
									<p className="text-[12.5px] text-[var(--muted)] m-0">
										Hair, ribbons, and skirts animate via detected spring bones with live{" "}
										<strong>Stiffness</strong>, <strong>Damping</strong>, and{" "}
										<strong>Wind</strong> controls. Toggle <strong>Pick-Up Drag Mode</strong>{" "}
										(<span className="enikk-mono">P</span>) to lift chibis across the stage
										like the Outpost screen!
									</p>
								</div>
							</div>
							<div className="enikk-subcard p-3 flex flex-col gap-1">
								<span className="diamond-heading">Mounted Props &amp; 3D Gizmos</span>
								<p className="text-[12.5px] text-[var(--muted)] m-0">
									Attach weapons, parts, or custom GLB props from the{" "}
									<strong>Props</strong> rail to any slot bone or the world origin. Use{" "}
									<span className="enikk-mono">W / E / R</span> gizmos or exact{" "}
									<strong>Scene &amp; Slots</strong> sliders to align everything, then
									export the entire setup with <strong>Save Scene JSON</strong> or{" "}
									<strong>Copy Share URL</strong>.
								</p>
							</div>
						</>
					)}

					{tab === "squads" && (
						<>
							<p className="home-eyebrow">Multi-Slot Staging</p>
							<h3 className="text-[16px] font-bold m-0">
								5-Slot Squads, Shading &amp; Official NKAS Gallery Backdrops
							</h3>
							<div className="enikk-subcard p-3 flex flex-col gap-1.5">
								<span className="diamond-heading">Squad Lineups (Up to 5 Slots)</span>
								<p className="text-[12.5px] text-[var(--muted)] m-0">
									Switch to the <strong>Lineup</strong> rail to deploy canonical NIKKE
									squads or apply formations (Solo, Duo, Trio, V-Squad, Cover Line,
									Circle). Lock favorite slots in the <strong>Stage Cast</strong> strip
									before hitting <strong>Random</strong> or <strong>Swap</strong>.
								</p>
							</div>
							<div className="enikk-subcard p-3 flex flex-col gap-1.5">
								<span className="diamond-heading">Shading &amp; Gallery Stages</span>
								<p className="text-[12.5px] text-[var(--muted)] m-0">
									In the <strong>Stage</strong> tab, choose between{" "}
									<strong>Unlit</strong>, <strong>Soft Lit</strong>,{" "}
									<strong>Anime Cel</strong> (with angle, shade, shine, rim &amp; exposure),
									or <strong>Wireframe</strong>, plus customizable smooth inverted-hull
									outlines. Select <strong>NKAS Gallery</strong> to stage squads over
									official NIKKE backgrounds.
								</p>
							</div>
						</>
					)}

					{tab === "exporting" && (
						<>
							<p className="home-eyebrow">Deterministic Frame Capture</p>
							<h3 className="text-[16px] font-bold m-0">
								PNG, Animated GIF, Transparent WebM, MP4 &amp; PNG Sequences
							</h3>
							<p className="text-[var(--muted)] m-0">
								Press <strong>Export</strong> to choose a format, shape, size and frame rate,
								with a preview of the exact picture. Without Director you export the
								character's animation. Once you've used Director, you export that scene.
							</p>
							<div className="grid sm:grid-cols-2 gap-2.5">
								<div className="enikk-subcard p-3 flex flex-col gap-1">
									<span className="diamond-heading">Stills &amp; Loops</span>
									<p className="text-[12.5px] text-[var(--muted)] m-0">
										<strong>Picture</strong> saves the pose on screen as a PNG.{" "}
										<strong>GIF</strong> makes a loop, see-through if you like. Fewer colours
										make a smaller file, and blending smooths the steps between them.
									</p>
								</div>
								<div className="enikk-subcard p-3 flex flex-col gap-1">
									<span className="diamond-heading">Video &amp; Jukebox Audio</span>
									<p className="text-[12.5px] text-[var(--muted)] m-0">
										<strong>MP4 (H.264)</strong> and <strong>WebM (Alpha)</strong> encode
										hardware-accelerated video directly in your browser and can include your
										active <strong>NKAS Jukebox</strong> track and the sounds in your scene.
										Video follows the Director's <strong>Live</strong> row, cuts and all. A
										still shows whichever camera you're looking through. <strong>Frames</strong>{" "}
										saves every frame as a PNG in a ZIP, and <strong>Sound</strong> saves just
										the audio.
									</p>
								</div>
							</div>
						</>
					)}

					{tab === "shortcuts" && (
						<>
							<p className="home-eyebrow">Tactical Controls</p>
							<div className="enikk-subcard overflow-hidden">
								<table className="w-full border-collapse text-[12.5px]">
									<thead>
										<tr className="border-b border-[var(--line)] bg-[var(--panel)] text-left text-[10.5px] uppercase tracking-wider text-[var(--muted)]">
											<th className="py-2 px-3">Input</th>
											<th className="py-2 px-3">Action</th>
											<th className="py-2 px-3 hidden sm:table-cell">Category</th>
										</tr>
									</thead>
									<tbody>
										{SHORTCUTS.map((row) => (
											<tr
												key={`${row.keys.join("+")}-${row.action}`}
												className="border-b border-[var(--line)] last:border-b-0"
											>
												<td className="py-2 px-3 whitespace-nowrap">
													<span className="inline-flex items-center gap-1">
														{row.keys.map((k) => (
															<kbd
																key={k}
																className="enikk-mono px-1.5 py-0.5 text-[11px] font-bold rounded border border-[var(--card-border)] bg-[var(--panel)] text-[var(--accent)]"
															>
																{k}
															</kbd>
														))}
													</span>
												</td>
												<td className="py-2 px-3 text-[var(--text)]">{row.action}</td>
												<td className="py-2 px-3 text-[11px] text-[var(--muted)] hidden sm:table-cell whitespace-nowrap">
													{row.group}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</>
					)}
				</div>

				{/* Footer */}
				<div className="flex items-center justify-between gap-2 px-4 py-2.5 bg-[var(--surface)] border-t border-[var(--line)] shrink-0">
					<span className="enikk-mono text-[11px] text-[var(--muted)]">
						ENIKK CHIBI STUDIO // CLIENT-SIDE NKAS PIPELINE
					</span>
					<button
						type="button"
						onClick={handleClose}
						className="enikk-btn enikk-btn-accent enikk-btn-sm"
					>
						Got It
					</button>
				</div>
			</div>
		</dialog>
	);
}
