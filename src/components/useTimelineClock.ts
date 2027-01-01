import { useLayoutEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { useStudioStore } from "../store/useStudioStore";

export function useTransport() {
	return useStudioStore(useShallow(({ timeline: t }) => ({
		duration: t.duration,
		trimStart: t.trimStart,
		trimEnd: t.trimEnd,
		playing: t.playing,
		loop: t.loop,
		speed: t.speed,
		chainSequence: t.chainSequence,
	})));
}

export function readTime() {
	return useStudioStore.getState().timeline.time;
}

// Repaint after each commit too, since zoom, selection or conditional DOM may have changed.
export function useTimelineClock(paint: ((time: number) => void) | null) {
	useLayoutEffect(() => {
		if (!paint) return;
		paint(readTime());
		return useStudioStore.subscribe(({ timeline }, prev) => {
			if (timeline.time !== prev.timeline.time || timeline.duration !== prev.timeline.duration) {
				paint(timeline.time);
			}
		});
	}, [paint]);
}
