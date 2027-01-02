import { BUILT_IN_STAGES_3D, isBuiltInStage3DId } from "../engine/StageManager";
import { useStudioStore } from "../store/useStudioStore";
import {
	fetchLibraryStageIndex,
	isLibraryStageId,
	libraryStageAssetUrl,
	libraryStageSlug,
} from "./chibiLibrary";
import { getUserStageRecord } from "./customAssetStore";
import { fetchSdpPack } from "./sdpLoader";

export interface DownloadResult {
	fileName: string;
	bytes: number;
}

function slugify(text: string, fallback: string): string {
	const cleaned = text
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9\-_]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 64);
	return cleaned || fallback;
}

export function triggerBlobDownload(blob: Blob, fileName: string): void {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = fileName;
	a.style.display = "none";
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Downloads a NIKKE chibi's original rigged `.glb` model (extracted losslessly from its
 * cached or fetched NKAS SDP1 pack), or the original local `.glb` file for local models.
 */
export async function downloadNikkeModelGlb(
	actorId: string,
	onProgress?: (loaded: number, total: number) => void,
): Promise<DownloadResult> {
	const st = useStudioStore.getState();

	if (actorId.startsWith("local:")) {
		const local = st.localModels[actorId];
		if (!local) {
			throw new Error("Local model file is no longer available in this session.");
		}
		const name = local.file.name.toLowerCase().endsWith(".glb")
			? local.file.name
			: `${slugify(local.name, "model")}.glb`;
		triggerBlobDownload(local.file, name);
		return { fileName: name, bytes: local.file.size };
	}

	const variant = st.variantMap[actorId];
	if (!variant) {
		throw new Error(`Model "${actorId}" was not found in the NIKKE catalog.`);
	}

	const pack = await fetchSdpPack(variant.id, variant.pack, st.manifestVersion, onProgress);
	const glbStart = pack.baseOffset + pack.glbOffset;
	const glbEnd = glbStart + pack.glbLength;
	const glbSlice = pack.rawBuffer.slice(glbStart, glbEnd);
	const blob = new Blob([glbSlice], { type: "model/gltf-binary" });
	const fileName = `${slugify(variant.name, variant.id)}-${variant.id}.glb`;

	triggerBlobDownload(blob, fileName);
	return { fileName, bytes: blob.size };
}

/**
 * Downloads the currently active 3D stage:
 * - Community 3D stages: fetches the original `.glb` directly from the community library
 * - User-imported 3D stages: reads the original stored file from IndexedDB
 * - Built-in procedural 3D stages: exports the live Three.js stage group as `.glb`
 */
export async function downloadActiveStage3D(
	onProgress?: (loaded: number, total: number) => void,
): Promise<DownloadResult> {
	const st = useStudioStore.getState();
	const activeId = st.stage.stage3d.activeId;
	if (!activeId) {
		throw new Error("No 3D stage is currently active.");
	}

	if (isLibraryStageId(activeId)) {
		const slug = libraryStageSlug(activeId);
		const index = await fetchLibraryStageIndex();
		const entry = index.stages.find((s) => s.id === slug);
		if (!entry) {
			throw new Error(`Community stage "${slug}" was not found in the stage index.`);
		}

		const res = await fetch(libraryStageAssetUrl(entry.file, entry), { cache: "no-cache" });
		if (!res.ok) {
			throw new Error(`Failed to download stage (${res.status}).`);
		}

		let buffer: ArrayBuffer;
		if (res.body && onProgress) {
			const reader = res.body.getReader();
			const chunks: Uint8Array[] = [];
			let loaded = 0;
			const headerLen = Number.parseInt(res.headers.get("content-length") ?? "0", 10);
			const total = Math.max(entry.bytes || 0, Number.isFinite(headerLen) ? headerLen : 0);
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				chunks.push(value);
				loaded += value.byteLength;
				onProgress(loaded, Math.max(total, loaded));
			}
			const merged = new Uint8Array(loaded);
			let offset = 0;
			for (const chunk of chunks) {
				merged.set(chunk, offset);
				offset += chunk.byteLength;
			}
			buffer = merged.buffer;
		} else {
			buffer = await res.arrayBuffer();
		}

		const blob = new Blob([buffer], { type: "model/gltf-binary" });
		const fileName = `${slugify(entry.name, slug)}.glb`;
		triggerBlobDownload(blob, fileName);
		return { fileName, bytes: blob.size };
	}

	if (isBuiltInStage3DId(activeId)) {
		const bridge = st.sceneBridge;
		if (!bridge?.exportStage3DGlb) {
			throw new Error("3D viewport is not ready to export this stage yet.");
		}
		const info = BUILT_IN_STAGES_3D.find((s) => s.id === activeId);
		const blob = await bridge.exportStage3DGlb();
		const fileName = `${slugify(info?.name ?? activeId, activeId)}.glb`;
		triggerBlobDownload(blob, fileName);
		return { fileName, bytes: blob.size };
	}

	const userRecord = await getUserStageRecord(activeId);
	if (userRecord) {
		const ext = userRecord.meta.format === "pack" ? "chibistage" : userRecord.meta.format;
		const fileName = `${slugify(userRecord.meta.name, "custom-stage")}.${ext}`;
		const mime = ext === "glb" ? "model/gltf-binary" : "application/octet-stream";
		const blob = new Blob([userRecord.buffer], { type: mime });
		triggerBlobDownload(blob, fileName);
		return { fileName, bytes: blob.size };
	}

	// Fallback: export live Three.js stage group if available
	if (st.sceneBridge?.exportStage3DGlb) {
		const blob = await st.sceneBridge.exportStage3DGlb();
		const fileName = `${slugify(st.stage.stage3d.activeName ?? activeId, "stage")}.glb`;
		triggerBlobDownload(blob, fileName);
		return { fileName, bytes: blob.size };
	}

	throw new Error("Could not locate the active 3D stage file.");
}

/**
 * Downloads the currently active 2D NIKKE Gallery scene backdrop image.
 */
export async function downloadActiveGalleryImage(): Promise<DownloadResult> {
	const st = useStudioStore.getState();
	const url = st.stage.galleryUrl;
	if (!url) {
		throw new Error("No 2D gallery scene is currently active.");
	}

	// Plain GET with zero custom headers (NKAS CORS rule)
	const res = await fetch(url);
	if (!res.ok) {
		throw new Error(`Failed to fetch gallery image (${res.status}).`);
	}
	const blob = await res.blob();
	const urlPath = url.split("?")[0];
	const extMatch = urlPath.match(/\.([a-z0-9]{2,5})$/i);
	const mimeExt = blob.type.includes("png")
		? "png"
		: blob.type.includes("webp")
			? "webp"
			: "jpg";
	const ext = extMatch ? extMatch[1].toLowerCase() : mimeExt;
	const base = slugify(st.stage.galleryLabel ?? "nikke-scene", "nikke-scene");
	const fileName = `${base}.${ext}`;

	triggerBlobDownload(blob, fileName);
	return { fileName, bytes: blob.size };
}

/**
 * Exports the entire staged 3D scene (all visible characters in their current pose,
 * props, and optionally the active 3D stage) as a single `.glb` file.
 */
export async function downloadFullSceneGlb(opts?: {
	includeStage?: boolean;
	includeProps?: boolean;
}): Promise<DownloadResult> {
	const st = useStudioStore.getState();
	const bridge = st.sceneBridge;
	if (!bridge?.exportSceneGlb) {
		throw new Error("3D viewport is not ready to export the scene yet.");
	}

	const blob = await bridge.exportSceneGlb(opts);
	const activeSlot = st.slots.find((s) => s.id === st.activeId) ?? st.slots[0];
	const actorName = activeSlot
		? (st.variantMap[activeSlot.actor]?.baseName ??
			st.variantMap[activeSlot.actor]?.name ??
			st.localModels[activeSlot.actor]?.name ??
			"nikke")
		: "nikke";
	const stageName =
		opts?.includeStage !== false && st.stage.background === "stage3d" && st.stage.stage3d.activeName
			? `-${st.stage.stage3d.activeName}`
			: "";
	const prefix = st.slots.length > 1 ? `squad-${st.slots.length}` : actorName;
	const fileName = `${slugify(`${prefix}${stageName}-scene`, "enikk-scene")}.glb`;

	triggerBlobDownload(blob, fileName);
	return { fileName, bytes: blob.size };
}
