import { computeBeatSyncRate } from "../services/beatSync";
import { getAutoChainForClip, pickDefaultIdleClip } from "../services/nkasCatalog";
import type {
	BeatSyncState,
	CustomDanceEntry,
	DirectorDanceCue,
	NkasChibiVariant,
	Slot,
	SlotRuntime,
} from "../types/studio";
import { getBuiltInDanceMeta, isCustomDanceId } from "./BuiltInDances";
import { newId } from "./directorDefaults";

/** What it takes to know a motion's clips and how long they run. */
export interface ClipCatalog {
	variantMap: Record<string, NkasChibiVariant>;
	runtime: Record<number, SlotRuntime>;
	userDances: CustomDanceEntry[];
	beatSync: BeatSyncState;
}

/** A motion or dance to put on the timeline. */
export interface NewClip {
	motionId: string;
	clip: string;
	label: string;
	seconds: number;
	/** Several clips played back to back, repeating as one. */
	chain?: string[];
}

const RESTING_PREFIX = "resting-";
const MIN_CLIP_SEC = 0.2;
const EPS = 1e-3;

const round3 = (v: number) => Number(v.toFixed(3));
const endOf = (c: DirectorDanceCue) => c.startSec + c.durationSec;
const byStart = (a: DirectorDanceCue, b: DirectorDanceCue) => a.startSec - b.startSec;

/** The id of the clip a character shows while nothing has been put on their track. */
export function restingClipId(slotId: number): string {
	return `${RESTING_PREFIX}${slotId}`;
}

export function idleClipOf(slot: Slot, { variantMap, runtime }: Pick<ClipCatalog, "variantMap" | "runtime">): string {
	const names = Object.keys(variantMap[slot.actor]?.clips ?? {});
	return pickDefaultIdleClip(slot.actor, names.length > 0 ? names : (runtime[slot.id]?.actorClips ?? []));
}

/**
 * What a character does by itself, as a clip looping to the end of the timeline. It isn't stored:
 * it follows the character's current motion until it's edited, which turns it into a real clip.
 */
export function restingClip(
	slot: Slot,
	timelineSec: number,
	catalog: Pick<ClipCatalog, "variantMap" | "runtime">,
	chainSequence: boolean,
): DirectorDanceCue {
	const names = Object.keys(catalog.variantMap[slot.motion]?.clips ?? {});
	const clip =
		names.length === 0 || names.includes(slot.clip)
			? slot.clip || "idle"
			: pickDefaultIdleClip(slot.motion, names);
	const chain =
		slot.clipChain.length > 0 ? slot.clipChain : chainSequence ? getAutoChainForClip(clip, names) : [];
	return {
		id: restingClipId(slot.id),
		slotId: slot.id,
		startSec: 0,
		durationSec: round3(Math.max(MIN_CLIP_SEC, timelineSec)),
		motionId: slot.motion,
		clip,
		label: clip,
		speed: 1,
		offsetSec: 0,
		loop: true,
		blendSec: 0.2,
		...(chain.length > 1 && { chain: [...chain] }),
	};
}

/** How long a clip runs before it repeats, on the timeline. `null` until its motion is known. */
export function clipLoopSeconds(cue: DirectorDanceCue, catalog: ClipCatalog): number | null {
	const speed = cue.speed ?? 1;
	if (isCustomDanceId(cue.motionId)) {
		const dance = getBuiltInDanceMeta(cue.motionId) ?? catalog.userDances.find((d) => d.id === cue.motionId);
		if (!dance) return null;
		const { enabled, sourceBpm, manualBpm } = catalog.beatSync;
		const rate = enabled ? computeBeatSyncRate(dance.bpm, sourceBpm ?? manualBpm ?? 128) : 1;
		return dance.duration / rate / speed;
	}
	const clips = catalog.variantMap[cue.motionId]?.clips ?? catalog.runtime[cue.slotId]?.localActorClips;
	let total = 0;
	for (const name of cue.chain ?? [cue.clip]) {
		const seconds = clips?.[name]?.duration;
		if (!seconds) return null;
		total += seconds;
	}
	return total / speed;
}

/** Cuts away whatever a track has between two moments, keeping what sticks out on either side. */
export function clearSpan(
	cues: DirectorDanceCue[],
	slotId: number,
	startSec: number,
	endSec: number,
): DirectorDanceCue[] {
	return cues.flatMap((cue) => {
		if (cue.slotId !== slotId || endOf(cue) <= startSec + EPS || cue.startSec >= endSec - EPS) return [cue];
		const before = round3(startSec - cue.startSec);
		const after = round3(endOf(cue) - endSec);
		const kept: DirectorDanceCue[] = [];
		if (before >= MIN_CLIP_SEC) kept.push({ ...cue, durationSec: before });
		if (after >= MIN_CLIP_SEC) {
			kept.push({
				...cue,
				id: kept.length > 0 ? newId("cue") : cue.id,
				startSec: round3(endSec),
				durationSec: after,
				offsetSec: round3((cue.offsetSec ?? 0) + (endSec - cue.startSec) * (cue.speed ?? 1)),
			});
		}
		return kept;
	});
}

/** Puts clips on a track one after another from `startSec`, over anything already there. */
export function placeClips(
	cues: DirectorDanceCue[],
	slotId: number,
	clips: NewClip[],
	startSec: number,
): { cues: DirectorDanceCue[]; ids: string[] } {
	let cursor = round3(startSec);
	const added = clips.map(({ seconds, ...clip }): DirectorDanceCue => {
		const cue = {
			...clip,
			id: newId("cue"),
			slotId,
			startSec: cursor,
			durationSec: round3(Math.max(MIN_CLIP_SEC, seconds)),
			speed: 1,
			offsetSec: 0,
			loop: true,
			blendSec: 0.2,
		};
		cursor = round3(endOf(cue));
		return cue;
	});
	return {
		cues: [...clearSpan(cues, slotId, startSec, cursor), ...added].sort(byStart),
		ids: added.map((c) => c.id),
	};
}

/** Changes how long a clip lasts. Growing it pushes the clips after it along rather than covering them. */
export function resizeClip(cues: DirectorDanceCue[], id: string, durationSec: number): DirectorDanceCue[] {
	const target = cues.find((c) => c.id === id);
	if (!target) return cues;
	const resized = { ...target, durationSec: round3(Math.max(MIN_CLIP_SEC, durationSec)) };
	const starts = new Map<string, number>();
	let cursor = endOf(resized);
	for (const cue of cues.filter((c) => c.slotId === target.slotId).sort(byStart)) {
		if (cue.id === id || cue.startSec < target.startSec + EPS) continue;
		if (cue.startSec >= cursor - EPS) break;
		starts.set(cue.id, round3(cursor));
		cursor += cue.durationSec;
	}
	return cues
		.map((c) => (c.id === id ? resized : { ...c, startSec: starts.get(c.id) ?? c.startSec }))
		.sort(byStart);
}
