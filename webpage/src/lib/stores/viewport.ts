/**
 * Viewport Store — Responsive breakpoint detection
 *
 * Tracks window width and provides a derived isMobile store.
 * SSR defaults to width=0 (mobile-first) to prevent hydration flash.
 *
 * @module stores/viewport
 */
import { readable, derived } from "svelte/store";
import { browser } from "$app/environment";

const MD_BREAKPOINT = 768;

const viewport = readable(
  { width: browser ? window.innerWidth : 0 },
  (set) => {
    if (!browser) return;

    const update = () => {
      set({ width: window.innerWidth });
    };

    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }
);

export const isMobile = derived(viewport, ($vp) => $vp.width < MD_BREAKPOINT);
