<script lang="ts">
	let {
		text = '',
		isExpanded = false,
		onToggle
	}: {
		text?: string;
		isExpanded?: boolean;
		onToggle?: () => void;
	} = $props();

	let needsButton = $state(false);

	function formatDescription(t: string): string {
		if (!t) return '—';
		return t.replace(/([^\n])([•●])/g, '$1\n    $2');
	}

	function checkHeight(node: HTMLElement) {
		needsButton = node.scrollHeight > 96;
	}
</script>

<div
	class="overflow-hidden break-words whitespace-pre-wrap transition-all duration-300"
	class:max-h-24={!isExpanded}
	class:line-clamp-none={isExpanded}
	style={!isExpanded
		? 'display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical;'
		: ''}
	use:checkHeight
>
	{@html formatDescription(text)
		.replace(/\n/g, '<br>')
		.replace(/    /g, '&nbsp;&nbsp;&nbsp;&nbsp;')}
</div>

{#if needsButton}
	<button
		type="button"
		class="mt-3 inline-flex items-center gap-1 text-xs text-[#a51d36] hover:underline"
		onclick={onToggle}
	>
		{#if isExpanded}
			<span>▲</span> Show less
		{:else}
			<span>▼</span> Show more
		{/if}
	</button>
{/if}
