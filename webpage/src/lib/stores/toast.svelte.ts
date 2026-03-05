/**
 * Toast Notification Store
 *
 * Manages a reactive queue of toast notifications displayed by ToastContainer.
 * Toasts auto-dismiss after their duration (errors: 6s, others: 4s).
 *
 * Usage: `toast.success('Saved!')`, `toast.error('Failed to save')`
 *
 * @module stores/toast
 */

export type ToastVariant = 'success' | 'error' | 'warning' | 'info';

export interface Toast {
	id: number;
	message: string;
	variant: ToastVariant;
	duration: number;
}

let nextId = 0;
let toasts = $state<Toast[]>([]);

function addToast(message: string, variant: ToastVariant, duration?: number) {
	const id = nextId++;
	const ms = duration ?? (variant === 'error' ? 6000 : 4000);
	toasts.push({ id, message, variant, duration: ms });
	setTimeout(() => removeToast(id), ms);
}

function removeToast(id: number) {
	toasts = toasts.filter((t) => t.id !== id);
}

export function clearToast(id: number) {
	toasts = toasts.filter((t) => t.id !== id);
}

export function clearAllToasts() {
	toasts = [];
}

export function getToasts(): Toast[] {
	return toasts;
}

export function setToasts(newToasts: Toast[]) {
	toasts = newToasts;
}

export const toast = {
	success: (message: string, duration?: number) => addToast(message, 'success', duration),
	error: (message: string, duration?: number) => addToast(message, 'error', duration),
	warning: (message: string, duration?: number) => addToast(message, 'warning', duration),
	info: (message: string, duration?: number) => addToast(message, 'info', duration),
	dismiss: removeToast
};
