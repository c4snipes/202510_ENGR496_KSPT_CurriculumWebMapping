/**
 * Viewport Store — Responsive breakpoint detection
 *
 * Tracks window dimensions and provides derived stores for Tailwind-style
 * breakpoint checks (isMobile, isTablet, isDesktop). SSR defaults to
 * width=0 (mobile-first) to prevent hydration flash.
 *
 * @module stores/viewport
 */
import { readable, derived } from "svelte/store";
import { browser } from "$app/environment";


// Tailwind-style breakpoints
export const breakpoints = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  "2xl": 1536,
} as const;

type BreakpointKey = keyof typeof breakpoints;

interface ViewportState {
  width: number;
  height: number;
}

// Create a readable store that tracks window size
// SSR default: use 0 width so isMobile=true (mobile-first), prevents hydration flash
// The actual value updates immediately on client mount
export const viewport = readable<ViewportState>(
  { width: browser ? window.innerWidth : 0, height: browser ? window.innerHeight : 0 },
  (set) => {
    if (!browser) return;

    const update = () => {
      set({ width: window.innerWidth, height: window.innerHeight });
    };

    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }
);

// Derived stores for common breakpoint checks
export const isMobile = derived(viewport, ($vp) => $vp.width < breakpoints.md);
export const isTablet = derived(viewport, ($vp) => $vp.width >= breakpoints.md && $vp.width < breakpoints.lg);
export const isDesktop = derived(viewport, ($vp) => $vp.width >= breakpoints.lg);

// Check if viewport is at least a certain breakpoint
export const isAtLeast = derived(viewport, ($vp) => {
  return (bp: BreakpointKey) => $vp.width >= breakpoints[bp];
});

// Check if viewport is below a certain breakpoint
export const isBelow = derived(viewport, ($vp) => {
  return (bp: BreakpointKey) => $vp.width < breakpoints[bp];
});

// Get current breakpoint name
export const currentBreakpoint = derived(viewport, ($vp): BreakpointKey | "xs" => {
  if ($vp.width >= breakpoints["2xl"]) return "2xl";
  if ($vp.width >= breakpoints.xl) return "xl";
  if ($vp.width >= breakpoints.lg) return "lg";
  if ($vp.width >= breakpoints.md) return "md";
  if ($vp.width >= breakpoints.sm) return "sm";
  return "xs";
});

// Responsive spacing helper - returns appropriate value based on viewport
export function responsiveValue<T>(mobile: T, tablet: T, desktop: T) {
  return derived(viewport, ($vp): T => {
    if ($vp.width < breakpoints.md) return mobile;
    if ($vp.width < breakpoints.lg) return tablet;
    return desktop;
  });
}
