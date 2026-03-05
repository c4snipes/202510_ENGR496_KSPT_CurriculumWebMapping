<!--
  @component MiniChart — Compact horizontal progress bar

  Displays a value/total ratio as a colored bar. Color is driven by
  the AlertTone prop using TONE_MID (Tailwind 400-level) colors.
  Used below each KeyMetrics card in the Alerts grid.

  @prop value — Numerator (e.g., number of compliant items)
  @prop total — Denominator (e.g., total courses or standards)
  @prop tone  — 'good' | 'warn' | 'bad' | 'neutral'
-->
<script lang="ts">
	import { TONE_MID, type AlertTone } from '$lib/utils/metricsEngine';

	let {
		value = 0,
		total = 0,
		tone = 'neutral' as AlertTone
	}: {
		value?: number;
		total?: number;
		tone?: AlertTone;
	} = $props();

	let percent = $derived(total > 0 ? Math.min((value / total) * 100, 100) : 0);
	let color = $derived(TONE_MID[tone]);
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
