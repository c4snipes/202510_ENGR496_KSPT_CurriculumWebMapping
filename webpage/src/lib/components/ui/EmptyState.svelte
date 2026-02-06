<script lang="ts">
	import SearchX from '@lucide/svelte/icons/search-x';
	import TableProperties from '@lucide/svelte/icons/table-properties';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import Database from '@lucide/svelte/icons/database';
	import type { Snippet } from 'svelte';

	const icons = { search: SearchX, table: TableProperties, alert: ShieldCheck, data: Database };

	let {
		icon = 'search',
		title,
		subtitle = '',
		children
	}: {
		icon?: 'search' | 'table' | 'alert' | 'data';
		title: string;
		subtitle?: string;
		children?: Snippet;
	} = $props();
</script>

<div class="flex flex-col items-center justify-center gap-2 py-10 text-center text-gray-400">
	<svelte:component this={icons[icon]} class="mb-1 h-10 w-10 stroke-1" />
	<p class="text-base font-medium text-gray-500">{title}</p>
	{#if subtitle}
		<p class="text-sm text-gray-400">{subtitle}</p>
	{/if}
	{#if children}
		<div class="mt-2">
			{@render children()}
		</div>
	{/if}
</div>
