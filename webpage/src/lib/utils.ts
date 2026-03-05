/**
 * UI Utility Helpers
 *
 * Provides the `cn()` class-name merger (Tailwind-safe) and generic type
 * helpers used by shadcn-svelte UI primitives.
 *
 * @module utils
 */
import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/** Merges class names with Tailwind conflict resolution (e.g., `cn('px-2', 'px-4')` → `'px-4'`) */
export function cn(...inputs: ClassValue[]) {
	return twMerge(clsx(inputs));
}

// ── Type helpers for shadcn-svelte component props ────────
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WithoutChild<T> = T extends { child?: any } ? Omit<T, "child"> : T;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WithoutChildren<T> = T extends { children?: any } ? Omit<T, "children"> : T;
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>;
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null };
