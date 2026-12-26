import type { MouseEvent, SyntheticEvent } from "react";

export function dismissDialogOnBackdrop(
	event: MouseEvent<HTMLDialogElement>,
	dismiss: (dialog: HTMLDialogElement) => void | Promise<void> = closeDialogWithMotion,
) {
	const dialog = event.currentTarget;
	if (event.target !== dialog) return;
	const { left, top, right, bottom } = dialog.getBoundingClientRect();
	if (
		event.clientX < left ||
		event.clientX >= right ||
		event.clientY < top ||
		event.clientY >= bottom
	) {
		void dismiss(dialog);
	}
}

export async function reverseAnimation(animation: Animation | undefined) {
	const effect = animation?.effect;
	if (!animation || !effect || typeof animation.currentTime !== "number") return;

	const delay = effect.getTiming().delay ?? 0;
	const elapsed = animation.currentTime - delay;
	if (elapsed <= 0) {
		animation.pause();
		return;
	}
	effect.updateTiming({ delay: 0 });
	const end = effect.getComputedTiming().endTime;
	animation.currentTime = typeof end === "number" ? Math.min(elapsed, end) : elapsed;
	animation.reverse();
	await animation.finished.catch(() => {});
}

const pendingCloses = new WeakMap<HTMLDialogElement, Promise<void>>();

export async function closeDialogWithMotion(dialog: HTMLDialogElement | null) {
	if (!dialog?.open) return;

	const pending = pendingCloses.get(dialog);
	if (pending) return pending;

	const close = reverseAnimation(dialog.getAnimations()[0]).then(() => {
		dialog.close();
		pendingCloses.delete(dialog);
	});
	pendingCloses.set(dialog, close);
	return close;
}

export function cancelDialogWithMotion(event: SyntheticEvent<HTMLDialogElement>) {
	event.preventDefault();
	void closeDialogWithMotion(event.currentTarget);
}
