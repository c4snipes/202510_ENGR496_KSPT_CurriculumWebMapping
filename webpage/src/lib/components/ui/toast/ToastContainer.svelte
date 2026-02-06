<script lang="ts">
	import { getToasts, toast, type ToastVariant } from '$lib/stores/toast.svelte';
	import X from '@lucide/svelte/icons/x';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Info from '@lucide/svelte/icons/info';

	const variantStyles: Record<ToastVariant, string> = {
		success: 'bg-green-50 border-green-400 text-green-800',
		error: 'bg-red-50 border-red-400 text-red-800',
		warning: 'bg-amber-50 border-amber-400 text-amber-800',
		info: 'bg-blue-50 border-blue-400 text-blue-800'
	};

	const variantIcons: Record<ToastVariant, typeof CircleCheck> = {
		success: CircleCheck,
		error: CircleAlert,
		warning: TriangleAlert,
		info: Info
	};
</script>

{#if getToasts().length > 0}
	<div class="fixed right-4 bottom-4 z-50 flex flex-col gap-2" role="status" aria-live="polite">
		{#each getToasts() as t (t.id)}
			<div
				class="flex items-start gap-3 rounded-lg border px-4 py-3 shadow-lg {variantStyles[t.variant]}"
				style="min-width: 300px; max-width: 420px; animation: slideIn 0.2s ease-out;"
			>
				<svelte:component this={variantIcons[t.variant]} class="mt-0.5 h-5 w-5 shrink-0" />
				<p class="flex-1 text-sm font-medium">{t.message}</p>
				<button
					onclick={() => toast.dismiss(t.id)}
					class="shrink-0 rounded p-0.5 opacity-60 transition-opacity hover:opacity-100"
					aria-label="Dismiss"
				>
					<X class="h-4 w-4" />
				</button>
			</div>
		{/each}
	</div>
{/if}

<style>
	@keyframes slideIn {
		from {
			opacity: 0;
			transform: translateX(1rem);
		}
		to {
			opacity: 1;
			transform: translateX(0);
		}
	}
</style>
