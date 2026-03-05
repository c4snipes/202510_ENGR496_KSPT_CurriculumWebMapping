/**
 * Admin Navigation Store — Cross-component navigation signals
 *
 * When a KeyAlerts sidebar item is clicked, this store signals
 * StandardsMapping to switch to the correct tab (By Course / By Standard)
 * and scroll to the specific item. The target is consumed once and cleared.
 *
 * @module stores/adminNav
 */

let navigateTarget = $state<{ type: 'course' | 'standard'; code: string } | null>(null);

/** Returns the current navigation target (or null if none pending) */
export function getAdminNav() {
	return navigateTarget;
}

/** Sets a navigation target — consumed by StandardsMapping to scroll and highlight */
export function setAdminNav(target: { type: 'course' | 'standard'; code: string } | null) {
	navigateTarget = target;
}
