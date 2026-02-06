<script lang="ts">
	import type { AlertTone } from '$lib/utils/metricsEngine';

	let {
		value = 0,
		total = 0,
		tone = 'neutral' as AlertTone
	}: {
		value?: number;
		total?: number;
		tone?: AlertTone;
	} = $props();

	const toneColors: Record<AlertTone, string> = {
		bad: '#ef4444',
		warn: '#f59e0b',
		good: '#22c55e',
		neutral: '#9ca3af'
	};

	let percent = $derived(total > 0 ? Math.min((value / total) * 100, 100) : 0);
	let color = $derived(toneColors[tone]);
</script>

<div class="flex items-center gap-2">
	<div class="h-2 flex-1 overflow-hidden rounded-full bg-gray-100">
		<div
			class="h-full rounded-full transition-all duration-300"
			style="width: {percent}%; background: {color};"
		></div>
	</div>
	<span class="shrink-0 text-xs tabular-nums text-gray-500">{value}/{total}</span>
</div>
