import type * as THREE from "three";

// Frame time read-out, on only with `?perf` in the URL: an overlay in the corner (last 2 s) and
// `window.enikkPerf.report()` (last 10 s). Without the flag `PerfMeter.create` returns null and nothing runs.
// Adapted from the `?perf` frame profiler of Boom Arena.

const CAP = 2400; // frames kept: 10 s at 240 fps
const RING = 8; // GPU timer queries in flight
const OVERLAY_MS = 2000;
const OVERLAY_EVERY_MS = 500;
const REPORT_MS = 10000;
const PAUSE_MS = 1000; // a longer gap is an export or a hidden tab, not a slow frame

// Colours: green, yellow from half of the limit, red above it.
const FRAME_LIMIT_MS = 1000 / 60;
const CALLS_LIMIT = 500; // Boom Arena's own limits, set with phones in mind
const TRIS_LIMIT = 230_000;
const GREEN = "#9f9";
const YELLOW = "#fd5";
const RED = "#f77";
const PLAIN = "#aaa"; // no limit to judge by

type Cell = [text: string, color: string];

function rate(value: number, limit: number): string {
	if (Number.isNaN(value)) return PLAIN;
	return value > limit ? RED : value > limit / 2 ? YELLOW : GREEN;
}

const COLUMNS = ["frame", "js", "chars", "floor", "draw", "ui", "gpu", "calls", "tris"] as const;
type Column = (typeof COLUMNS)[number];

interface TimerExt {
	TIME_ELAPSED_EXT: number;
	GPU_DISJOINT_EXT: number;
}

declare global {
	interface Window {
		enikkPerf?: { report: () => string };
	}
}

export class PerfMeter {
	/** The meter when the URL has `?perf`, else null. */
	static create(renderer: THREE.WebGLRenderer): PerfMeter | null {
		return new URLSearchParams(window.location.search).has("perf") ? new PerfMeter(renderer) : null;
	}

	private readonly renderer: THREE.WebGLRenderer;
	private readonly gl: WebGL2RenderingContext;
	private readonly timer: TimerExt | null;
	private readonly queries: WebGLQuery[] = [];
	private readonly queryFrame = new Int32Array(RING);
	private queryHead = 0;
	private queryCount = 0;
	private querying = false;
	private dropQueries = 0;

	private readonly at = new Float64Array(CAP); // when each frame started
	private readonly col = {} as Record<Column, Float32Array>;
	private count = 0;

	private readonly box = document.createElement("div");
	private readonly afterFrame = new MessageChannel();
	private nextOverlay = 0;
	private lastStart = 0;
	private start = 0;
	private charsAt = 0;
	private chars = 0;
	private floor = 0;
	private drawAt = 0;
	private loopEnd = 0;

	private constructor(renderer: THREE.WebGLRenderer) {
		this.renderer = renderer;
		this.gl = renderer.getContext() as WebGL2RenderingContext;
		this.timer = this.gl.getExtension("EXT_disjoint_timer_query_webgl2") as TimerExt | null;
		if (this.timer) for (let i = 0; i < RING; i++) this.queries.push(this.gl.createQuery() as WebGLQuery);
		for (const name of COLUMNS) this.col[name] = new Float32Array(CAP);

		// three.js resets its counters after the shadow pass, which would leave the shadows out.
		renderer.info.autoReset = false;

		this.box.style.cssText =
			"position:fixed;left:4px;bottom:4px;z-index:2147483000;padding:3px 6px;background:#000c;color:#aaa;font:11px/1.4 monospace;white-space:pre;pointer-events:none";
		this.box.textContent = "perf: waiting for frames";
		document.body.appendChild(this.box);

		// The UI redraws after the loop has written the new time to the store. This message arrives after that.
		this.afterFrame.port1.onmessage = ({ data }: MessageEvent<number>) => {
			if (this.count - data <= 1) this.col.ui[data % CAP] = performance.now() - this.loopEnd;
		};
		window.enikkPerf = { report: () => this.text(REPORT_MS) };
	}

	frameStart(): void {
		this.start = performance.now();
		this.chars = 0;
		this.floor = 0;
		this.renderer.info.reset();
	}

	/** Around everything that poses the characters: animation, physics, floor lookups. */
	charsStart(): void {
		this.charsAt = performance.now();
	}

	charsEnd(): void {
		this.chars += performance.now() - this.charsAt;
	}

	/** Times one floor lookup. It is part of `chars` too. */
	timeFloor(lookup: () => number): number {
		const from = performance.now();
		const y = lookup();
		this.floor += performance.now() - from;
		return y;
	}

	drawStart(): void {
		this.drawAt = performance.now();
		if (!this.timer || this.queryCount >= RING) return;
		const i = (this.queryHead + this.queryCount) % RING;
		this.gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.queries[i]);
		this.queryFrame[i] = this.count;
		this.querying = true;
	}

	/** Call right after the draw, as the last thing in the loop. */
	frameEnd(): void {
		if (this.timer && this.querying) {
			this.gl.endQuery(this.timer.TIME_ELAPSED_EXT);
			this.querying = false;
			this.queryCount++;
		}
		const now = performance.now();
		const i = this.count % CAP;
		const { render } = this.renderer.info;
		this.at[i] = this.start;
		const gap = this.start - this.lastStart;
		this.col.frame[i] = this.lastStart && gap < PAUSE_MS ? gap : Number.NaN;
		this.col.js[i] = now - this.start;
		this.col.chars[i] = this.chars;
		this.col.floor[i] = this.floor;
		this.col.draw[i] = now - this.drawAt;
		this.col.ui[i] = Number.NaN;
		this.col.gpu[i] = Number.NaN;
		this.col.calls[i] = render.calls;
		this.col.tris[i] = render.triangles;
		this.lastStart = this.start;
		const frame = this.count;
		this.count++;
		this.readQueries();

		if (now >= this.nextOverlay) {
			this.nextOverlay = now + OVERLAY_EVERY_MS;
			this.show(this.measure(OVERLAY_MS));
		}
		this.loopEnd = performance.now();
		this.afterFrame.port2.postMessage(frame);
	}

	/** Answers come a few frames late. After a GPU reset or throttle the ones in flight are worthless. */
	private readQueries(): void {
		const { gl, timer } = this;
		if (!timer) return;
		if (gl.getParameter(timer.GPU_DISJOINT_EXT)) this.dropQueries = this.queryCount;
		while (this.queryCount > 0) {
			const query = this.queries[this.queryHead];
			if (!gl.getQueryParameter(query, gl.QUERY_RESULT_AVAILABLE)) break;
			const frame = this.queryFrame[this.queryHead];
			if (this.dropQueries > 0) this.dropQueries--;
			else if (this.count - frame <= CAP) {
				this.col.gpu[frame % CAP] = (gl.getQueryParameter(query, gl.QUERY_RESULT) as number) / 1e6;
			}
			this.queryHead = (this.queryHead + 1) % RING;
			this.queryCount--;
		}
	}

	private measure(windowMs: number): Cell[][] {
		if (this.count < 3) return [[["perf: waiting for frames", PLAIN]]];
		const newest = this.count - 1;
		const since = this.at[newest % CAP] - windowMs;
		let oldest = newest;
		while (oldest > 0 && newest - oldest < CAP - 1 && this.at[(oldest - 1) % CAP] >= since) oldest--;

		const mean = (name: Column): number => {
			let sum = 0;
			let n = 0;
			for (let k = oldest; k <= newest; k++) {
				const v = this.col[name][k % CAP];
				if (Number.isNaN(v)) continue;
				sum += v;
				n++;
			}
			return n ? sum / n : Number.NaN;
		};
		let worst = 0;
		for (let k = oldest; k <= newest; k++) worst = Math.max(worst, this.col.js[k % CAP]);
		const time = (label: string, v: number): Cell => [
			`${label} ${Number.isNaN(v) ? "-" : v.toFixed(1)}`,
			rate(v, FRAME_LIMIT_MS),
		];
		const fps = 1000 / mean("frame");
		const calls = mean("calls");
		const tris = mean("tris");
		const { width, height } = this.renderer.domElement;
		return [
			[
				[`FPS ${fps.toFixed(0)}`, fps < 30 ? RED : fps < 55 ? YELLOW : GREEN],
				time("js", mean("js")),
				time("worst js", worst),
				time("chars", mean("chars")),
				time("floor", mean("floor")),
				time("draw", mean("draw")),
				time("ui", mean("ui")),
				this.timer ? time("GPU", mean("gpu")) : ["GPU n/a", PLAIN],
			],
			[
				[`calls ${calls.toFixed(0)}`, rate(calls, CALLS_LIMIT)],
				[`tris ${(tris / 1000).toFixed(0)}k`, rate(tris, TRIS_LIMIT)],
				[`textures ${this.renderer.info.memory.textures}`, PLAIN],
				[`${width}x${height}`, PLAIN],
			],
		];
	}

	private text(windowMs: number): string {
		return this.measure(windowMs)
			.map((line) => line.map(([text]) => text).join(" | "))
			.join("\n");
	}

	private show(lines: Cell[][]): void {
		const nodes: (Node | string)[] = [];
		lines.forEach((line, row) => {
			if (row) nodes.push("\n");
			line.forEach(([text, color], i) => {
				if (i) nodes.push(" | ");
				const span = document.createElement("span");
				span.style.color = color;
				span.textContent = text;
				nodes.push(span);
			});
		});
		this.box.replaceChildren(...nodes);
	}

	dispose(): void {
		this.renderer.info.autoReset = true;
		for (const query of this.queries) this.gl.deleteQuery(query);
		this.afterFrame.port1.close();
		this.afterFrame.port2.close();
		this.box.remove();
		delete window.enikkPerf;
	}
}
