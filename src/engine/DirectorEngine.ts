import type { DirectorDanceCue, DirectorState, Slot } from "../types/studio";
import { getWalkPathCycleDuration } from "./PathWalker";

export interface DirectorSlotEvaluation {
	activeCue: DirectorDanceCue | null;
	cueLocalTime: number;
}

/**
 * Stateless headless director/timeline evaluator.
 * Resolves any active choreography cue for `slot.id` at `timeSec` without exposing
 * a bloated multi-track UI by default.
 */
export function evaluateDirectorForSlot(
	slotId: number,
	director: DirectorState,
	timeSec: number,
): DirectorSlotEvaluation {
	let activeCue: DirectorDanceCue | null = null;
	for (let i = 0; i < director.danceCues.length; i++) {
		const cue = director.danceCues[i];
		if (cue.slotId !== slotId) continue;
		if (timeSec >= cue.startSec && timeSec < cue.startSec + Math.max(0.1, cue.durationSec)) {
			activeCue = cue;
		}
	}
	if (!activeCue) {
		return { activeCue: null, cueLocalTime: timeSec };
	}
	return {
		activeCue,
		cueLocalTime: Math.max(0, timeSec - activeCue.startSec),
	};
}

/**
 * Computes the effective timeline duration taking into account active walk paths
 * and headless director choreography cues alongside the base animation clip duration.
 */
export function computeDirectorDuration(
	slots: Slot[],
	activeId: number,
	director: DirectorState,
	baseClipDuration: number,
): number {
	let duration = Math.max(baseClipDuration, 1 / 30);

	const activeSlot = slots.find((s) => s.id === activeId) ?? slots[0];
	if (activeSlot?.walkPath.enabled && activeSlot.walkPath.waypoints.length >= 2) {
		const walkDur = getWalkPathCycleDuration(activeSlot.walkPath);
		if (walkDur > 0.2) {
			duration = Math.max(duration, walkDur);
		}
	}

	for (let i = 0; i < director.danceCues.length; i++) {
		const c = director.danceCues[i];
		if (c.slotId === activeId) {
			const endSec = c.startSec + Math.max(0.1, c.durationSec);
			if (endSec > duration) duration = endSec;
		}
	}

	return duration;
}
