import { useSyncExternalStore } from "react";

/** Same breakpoint as the mobile layout in `enikk-studio.css`. */
export const MOBILE_MEDIA_QUERY = "(max-width: 900px)";

function mobileQuery(): MediaQueryList | null {
	if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
	return window.matchMedia(MOBILE_MEDIA_QUERY);
}

export function isMobileViewport(): boolean {
	return mobileQuery()?.matches ?? false;
}

function subscribe(onChange: () => void): () => void {
	const query = mobileQuery();
	if (!query) return () => {};
	// Safari before 14 only has the older listener methods.
	if (typeof query.addEventListener !== "function") {
		query.addListener(onChange);
		return () => query.removeListener(onChange);
	}
	query.addEventListener("change", onChange);
	return () => query.removeEventListener("change", onChange);
}

export function useIsMobileViewport(): boolean {
	return useSyncExternalStore(subscribe, isMobileViewport, () => false);
}
