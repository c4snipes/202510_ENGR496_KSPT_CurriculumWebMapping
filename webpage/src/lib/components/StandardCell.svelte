<!--
  @component StandardCell — Expandable CAPTE standard description

  Renders a standard's full description text with HTML sanitization (DOMPurify).
  Long descriptions are clamped to 4 lines with a "Show more/less" toggle.

-->
<script lang="ts">
	import DOMPurify from 'dompurify';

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
		const formatted = t.replace(/([^\n])([•●])/g, '$1\n    $2');
		const html = formatted
			.replace(/\n/g, '<br>')
			.replace(/    /g, '&nbsp;&nbsp;&nbsp;&nbsp;');
		return DOMPurify.sanitize(html, { ALLOWED_TAGS: ['br'], ALLOWED_ATTR: [] });
	}

	function checkHeight(node: HTMLElement, _text: string) {
		needsButton = node.scrollHeight > 108;
		return {
			update() {
				// Re-check after Svelte updates the DOM with new text
				requestAnimationFrame(() => {
					needsButton = node.scrollHeight > 108;
				});
			}
		};
	}
</script>

<div
	class="overflow-hidden break-words whitespace-pre-wrap transition-all duration-300"
	class:max-h-24={!isExpanded}
	class:line-clamp-none={isExpanded}
	style={!isExpanded
		? 'display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical;'
		: ''}
	use:checkHeight={text}
>
	{@html formatDescription(text)}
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
