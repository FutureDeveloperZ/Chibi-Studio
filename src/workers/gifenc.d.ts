// gifenc 1.0.x ships JavaScript without TypeScript declaration files.
declare module "gifenc/dist/gifenc.esm.js" {
	export type GifEncFormat = "rgb565" | "rgb444" | "rgba4444";

	export function quantize(
		rgba: Uint8ClampedArray | Uint8Array,
		colors: number,
		options?: {
			format?: GifEncFormat;
			oneBitAlpha?: boolean | number;
			clearAlpha?: boolean;
			clearAlphaColor?: number;
			clearAlphaThreshold?: number;
			useSqrt?: boolean;
		},
	): number[][];

	export function applyPalette(
		rgba: Uint8ClampedArray | Uint8Array,
		palette: number[][],
		format?: GifEncFormat,
	): Uint8Array;

	export interface GifEncoderInstance {
		writeFrame(
			index: Uint8Array,
			width: number,
			height: number,
			options: {
				palette?: number[][];
				transparent?: boolean;
				transparentIndex?: number;
				dispose?: number;
				delay?: number;
				repeat?: number;
				colorDepth?: number;
			},
		): void;
		finish(): void;
		bytes(): Uint8Array<ArrayBuffer>;
		bytesView(): Uint8Array<ArrayBuffer>;
		reset(): void;
	}

	export function GIFEncoder(options?: {
		initialCapacity?: number;
		auto?: boolean;
	}): GifEncoderInstance;
}

declare module "gifenc" {
	export * from "gifenc/dist/gifenc.esm.js";
}
