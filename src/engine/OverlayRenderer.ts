import type { DirectorItem, OverlayItem, OverlayPose, TextFont, TextItem } from "../types/studio";
import { evaluateItemPose, isItemOn, itemFade } from "./DirectorEngine";
import { mediaPlayback } from "./MediaPlayback";

const FALLBACK = `"Noto Sans JP", "Noto Sans CJK JP", sans-serif`;

export const TEXT_FONTS: Record<TextFont, { label: string; css: string; weight: number }> = {
	display: { label: "NIKKE title", css: `"NIKKE Inter", ${FALLBACK}`, weight: 700 },
	sans: { label: "DIN", css: `"DIN Next LT Pro", ${FALLBACK}`, weight: 700 },
	book: { label: "Industry", css: `"Industry Book", ${FALLBACK}`, weight: 400 },
	serif: { label: "Serif", css: `Georgia, "Noto Serif JP", serif`, weight: 700 },
	mono: { label: "Typewriter", css: `ui-monospace, "Courier New", monospace`, weight: 700 },
};

const LINE_HEIGHT = 1.16;

/** Canvas text doesn't wait for web fonts, so an export has to ask for them first. */
export async function loadOverlayFonts(items: DirectorItem[]): Promise<void> {
	await Promise.all(
		items.map((i) => {
			if (i.kind !== "text") return undefined;
			const { css, weight } = TEXT_FONTS[i.font];
			return document.fonts.load(`${weight} 48px ${css}`, i.text).catch(() => undefined);
		}),
	);
}

export function isOverlayItem(item: DirectorItem): item is OverlayItem {
	return item.kind === "text" || item.kind === "image" || item.kind === "video";
}

function setFont(ctx: CanvasRenderingContext2D, item: TextItem, px: number): void {
	const { css, weight } = TEXT_FONTS[item.font];
	ctx.font = `${weight} ${px}px ${css}`;
	ctx.textBaseline = "middle";
	ctx.textAlign = item.align;
}

/** How big an overlay comes out, in pixels, on a frame of `frameW` x `frameH`. */
export function overlaySize(
	ctx: CanvasRenderingContext2D,
	item: OverlayItem,
	pose: OverlayPose,
	frameW: number,
	frameH: number,
): { width: number; height: number } | null {
	if (item.kind === "text") {
		const px = (pose.size / 100) * frameH;
		setFont(ctx, item, px);
		const lines = item.text.split("\n");
		const width = Math.max(px * 0.5, ...lines.map((l) => ctx.measureText(l).width));
		return { width: width + px * item.strokeWidth * 2, height: lines.length * px * LINE_HEIGHT };
	}
	const asset = mediaPlayback.asset(item.mediaId);
	if (!asset) return null;
	const width = (pose.size / 100) * frameW;
	return { width, height: (width * asset.height) / Math.max(1, asset.width) };
}

/**
 * Draws every text, picture and video overlay that's on at `timeSec`. The viewport and all exports
 * use this same function, so what's placed is what comes out.
 */
export function drawOverlays(
	ctx: CanvasRenderingContext2D,
	items: DirectorItem[],
	timeSec: number,
	frameW: number,
	frameH: number,
): void {
	for (const item of items) {
		if (!isOverlayItem(item) || !isItemOn(item, timeSec)) continue;
		const pose = evaluateItemPose(item, timeSec);
		const alpha = Math.max(0, Math.min(1, pose.opacity)) * itemFade(item, timeSec);
		const size = alpha > 0 ? overlaySize(ctx, item, pose, frameW, frameH) : null;
		if (!size) continue;

		ctx.save();
		ctx.globalAlpha = alpha;
		ctx.translate((pose.x / 100) * frameW, (pose.y / 100) * frameH);
		ctx.rotate((pose.rotation * Math.PI) / 180);
		if (item.kind === "text") {
			const px = (pose.size / 100) * frameH;
			setFont(ctx, item, px);
			const lines = item.text.split("\n");
			const x =
				item.align === "left" ? -size.width / 2 : item.align === "right" ? size.width / 2 : 0;
			lines.forEach((line, i) => {
				const y = (i - (lines.length - 1) / 2) * px * LINE_HEIGHT;
				if (item.strokeWidth > 0) {
					ctx.lineJoin = "round";
					ctx.lineWidth = px * item.strokeWidth * 2;
					ctx.strokeStyle = item.stroke;
					ctx.strokeText(line, x, y);
				}
				ctx.fillStyle = item.color;
				ctx.fillText(line, x, y);
			});
		} else {
			const picture = mediaPlayback.picture(item);
			if (picture) {
				ctx.drawImage(picture.source, -size.width / 2, -size.height / 2, size.width, size.height);
			}
		}
		ctx.restore();
	}
}
