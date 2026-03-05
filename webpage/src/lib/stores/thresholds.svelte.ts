/**
 * Threshold Store — Reactive alert threshold state
 *
 * Single source of truth for the percentage thresholds that determine
 * when courses/standards are flagged as over-linked, under-linked, etc.
 * Initializes from localStorage (admin-set values) and syncs across tabs.
 *
 * Used by: Alerts, Overview, StandardsMapping, KeyAlertsPanel, ThresholdSettings
 *
 * @module stores/thresholds
 */
import {
	loadCustomThresholds,
	saveCustomThresholds,
	resetCustomThresholds as resetStorage,
	getDefaultThresholds,
	type Thresholds
} from '$lib/utils/metricsEngine';

// Reactive threshold state — merges defaults with any stored custom values
let current = $state<Thresholds>({
  ...getDefaultThresholds(),
  ...(loadCustomThresholds() ?? {})
});
// Cross-tab sync: localStorage changes from other tabs update this state
if (typeof window !== 'undefined') {
	window.addEventListener('storage', (e) => {
		if (e.key === 'kspt_alert_thresholds') {
			current = {
				...getDefaultThresholds(),
				...(loadCustomThresholds() ?? {})
			};
		}
	});
}

/** Returns the current threshold values (custom or default) */
export function getThresholds(): Thresholds {
	return current;
}

/** Partially updates thresholds and persists to localStorage */
export function updateThresholds(t: Partial<Thresholds>): void {
	const merged: Thresholds = { ...current, ...t };
	current = merged;
	saveCustomThresholds(merged);
}

/** Reverts all thresholds to built-in defaults and clears localStorage */
export function resetThresholds(): void {
	current = getDefaultThresholds();
	resetStorage();
}
