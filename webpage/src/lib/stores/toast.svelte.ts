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

export function getToasts(): Toast[] {
	return toasts;
}

export const toast = {
	success: (message: string, duration?: number) => addToast(message, 'success', duration),
	error: (message: string, duration?: number) => addToast(message, 'error', duration),
	warning: (message: string, duration?: number) => addToast(message, 'warning', duration),
	info: (message: string, duration?: number) => addToast(message, 'info', duration),
	dismiss: removeToast
};
