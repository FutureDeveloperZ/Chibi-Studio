import { MOTION_BONE_ROLES, type MotionEasing, type MotionProject, type MotionPose } from "../types/motionStudio";
import type { Vec3 } from "../types/studio";

const draftKey = "enikk-chibi-studio:motion-draft:v1";
const easings: readonly MotionEasing[] = ["linear", "easeInOut", "easeOut", "easeIn", "snappy", "step"];

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finite(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

function vector(value: unknown): value is Vec3 {
	return Array.isArray(value) && value.length === 3 && finite(value[0]) && finite(value[1]) && finite(value[2]);
}

export function validateMotionProject(raw: unknown): MotionProject | null {
	if (!record(raw) || raw.schemaVersion !== 1 || typeof raw.id !== "string" || !raw.id.trim()
		|| typeof raw.name !== "string" || !finite(raw.duration) || !finite(raw.bpm)
		|| !Array.isArray(raw.keyframes)) return null;

	const duration = Math.min(120, Math.max(0.25, raw.duration));
	const keyframes: MotionProject["keyframes"] = [];
	const ids = new Set<string>();
	for (const key of raw.keyframes) {
		if (!record(key) || typeof key.id !== "string" || !key.id.trim() || ids.has(key.id)
			|| !finite(key.time) || !record(key.pose) || !record(key.pose.rotations)
			|| !vector(key.pose.hipsOffset)) return null;
		ids.add(key.id);
		const rotations: MotionPose["rotations"] = {};
		for (const role of MOTION_BONE_ROLES) {
			const rotation = key.pose.rotations[role];
			if (rotation === undefined) continue;
			if (!vector(rotation)) return null;
			rotations[role] = [...rotation];
		}
		keyframes.push({
			id: key.id,
			time: Math.min(duration, Math.max(0, key.time)),
			easing: easings.find((value) => value === key.easing) ?? "linear",
			pose: { rotations, hipsOffset: [...key.pose.hipsOffset] },
			...(typeof key.label === "string" ? { label: key.label } : {}),
		});
	}
	return {
		schemaVersion: 1, id: raw.id, name: raw.name, duration,
		fps: raw.fps === 60 ? 60 : 30,
		bpm: Math.min(240, Math.max(40, raw.bpm)),
		baseMode: raw.baseMode === "additive" ? "additive" : "rest",
		keyframes: keyframes.sort((a, b) => a.time - b.time),
	};
}

export function saveMotionDraft(project: MotionProject): void {
	try {
		localStorage.setItem(draftKey, JSON.stringify(project));
	} catch {
		// Storage may be disabled or full. Keep the in-memory project editable.
	}
}

export function loadMotionDraft(): MotionProject | null {
	try {
		const data = localStorage.getItem(draftKey);
		return data ? validateMotionProject(JSON.parse(data)) : null;
	} catch {
		return null;
	}
}

export function downloadMotionProjectJson(project: MotionProject): void {
	const slug = project.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "motion";
	const link = document.createElement("a");
	const url = URL.createObjectURL(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }));
	try {
		link.href = url;
		link.download = `${slug}.chibimotion.json`;
		link.click();
	} finally {
		setTimeout(() => URL.revokeObjectURL(url), 1000);
	}
}

export async function readMotionProjectJsonFile(file: File): Promise<MotionProject> {
	const project = validateMotionProject(JSON.parse(await file.text()));
	if (!project) throw new Error("Invalid or unsupported Motion Studio project.");
	return project;
}
