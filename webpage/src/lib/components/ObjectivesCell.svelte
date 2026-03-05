<!--
  @component ObjectivesCell — Expandable objectives list in a table cell

  Renders course objectives inside a <td>. Expands
  to a numbered list on click. Responsive text truncation via viewport store.
-->
<script lang="ts">
	import { isMobile } from '$lib/stores/viewport';

	let {
		objectives = [] as any[],
		courseIndex = 0,
		isExpanded = false,
		onToggleExpand
	}: {
		objectives?: any[];
		courseIndex?: number;
		isExpanded?: boolean;
		onToggleExpand?: (courseIndex: number) => void;
	} = $props();

	function preview(s: string) {
		const limit = $isMobile ? 80 : 220;
		if (!s) return '—';
		return s.length > limit ? s.slice(0, limit) + '...' : s;
	}

	function getObjectiveText(obj: any): string {
		if (typeof obj === 'string') return obj;
		return obj?.objective_text ?? obj?.text ?? '—';
	}
</script>

<td class="p-1.5 text-[10px] text-gray-800 md:p-3 md:text-sm">
	{#if Array.isArray(objectives) && objectives.length}
		{#if objectives.length === 1}
			{preview(getObjectiveText(objectives[0]))}
		{:else if isExpanded}
			<ul class="expanded-list">
				{#each objectives as obj, i}
					<li>
						<span class="objective-number">{i + 1}.</span>
						{getObjectiveText(obj)}
					</li>
				{/each}
			</ul>
			<button
				type="button"
				class="expand-toggle"
				onclick={() => onToggleExpand?.(courseIndex)}
				aria-expanded={true}
				aria-label="Collapse objectives list"
			>
				<span aria-hidden="true">▲</span> Show less
			</button>
		{:else}
			<span class="objective-text">{preview(getObjectiveText(objectives[0]))}</span>
			<button
				type="button"
				class="expand-toggle inline"
				onclick={() => onToggleExpand?.(courseIndex)}
				aria-expanded={false}
				aria-label="Expand to show all {objectives.length} objectives"
			>
				<span aria-hidden="true">▼</span> (+{objectives.length - 1} more)
			</button>
		{/if}
	{:else}
		—
	{/if}
</td>

<style>
	.objective-text {
		display: inline;
	}

	.objective-number {
		font-weight: 600;
		color: #a51d36;
		margin-right: 0.25rem;
	}

	.expanded-list {
		list-style: none;
		padding: 0;
		margin: 0;
	}

	.expanded-list li {
		padding: 0.25rem 0;
		line-height: 1.4;
	}

	.expand-toggle {
		color: #a51d36;
		font-size: 0.75rem;
		background: none;
		border: none;
		cursor: pointer;
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		padding: 0;
		font-family: inherit;
	}

	.expand-toggle:hover {
		text-decoration: underline;
	}

	.expand-toggle.inline {
		margin-left: 0.25rem;
	}

	.expand-toggle:not(.inline) {
		margin-top: 0.5rem;
	}
</style>
