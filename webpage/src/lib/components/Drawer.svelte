<!--
  @component Drawer — Slide-in side panel

  A right-anchored overlay panel used by KeyMetrics to show detail tables.
  Supports a bindable `open` prop, custom width, title/description header,
  body content via the default snippet, and an optional footer snippet.
  Closes on Escape key or backdrop click.
-->
<script lang="ts">
	import { onMount } from 'svelte';
	

	interface Props {
		open?: boolean;
		title?: string;
		description?: string;
		width?: string;
		children?: import('svelte').Snippet;
		footer?: import('svelte').Snippet;
	}

	let {
		open = $bindable(false),
		title = '',
		description = '',
		width = '480px',
		children,
		footer
	}: Props = $props();

	function close() {
		open = false;
	}

	function onKeydown(e: KeyboardEvent) {
		if (e.key === 'Escape') close();
	}

	function handleBackdropClick() {
		close();
	}
</script>

<svelte:window onkeydown={onKeydown} />

{#if open}
	<div class="backdrop" onclick={handleBackdropClick} aria-hidden="true"></div>

	<!-- svelte-ignore a11y_no_noninteractive_element_to_interactive_role -->
	<aside class="drawer" style="width:{width}" role="dialog" aria-modal="true" aria-label={title}>
		<header class="header">
			<div class="headerText">
				<div class="titleRow">
					<h2 class="title">{title}</h2>
					<button class="closeBtn" type="button" onclick={close} aria-label="Close">✕</button>
				</div>
				{#if description}
					<p class="desc">{description}</p>
				{/if}
			</div>
		</header>

		<div class="content">
			{#if children}
				{@render children()}
			{/if}
		</div>

		<footer class="footer">
			{#if footer}
				{@render footer()}
			{:else}
				<button class="btn" type="button" onclick={close}>Close</button>
			{/if}
		</footer>
	</aside>
{/if}

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgba(0, 0, 0, 0.45);
		z-index: 1000;
	}
	.drawer {
		position: fixed;
		top: 0;
		right: 0;
		height: 100vh;
		max-width: 95vw;
		background: white;
		z-index: 1001;
		display: flex;
		flex-direction: column;
		box-shadow: -12px 0 30px rgba(0, 0, 0, 0.18);
		animation: slideIn 140ms ease-out;
	}
	@keyframes slideIn {
		from {
			transform: translateX(16px);
			opacity: 0.9;
		}
		to {
			transform: translateX(0);
			opacity: 1;
		}
	}
	.header {
		padding: 16px 16px 10px 16px;
		border-bottom: 1px solid #eee;
	}
	.titleRow {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
	}
	.title {
		margin: 0;
		font-size: 18px;
		font-weight: 700;
	}
	.desc {
		margin: 8px 0 0 0;
		font-size: 13px;
		line-height: 1.4;
		color: #555;
	}
	.closeBtn {
		border: 1px solid #ddd;
		background: #fafafa;
		border-radius: 10px;
		padding: 6px 10px;
		cursor: pointer;
	}
	.content {
		padding: 14px 16px;
		overflow: auto;
		flex: 1;
	}
	.footer {
		padding: 12px 16px;
		border-top: 1px solid #eee;
		display: flex;
		justify-content: flex-end;
		gap: 10px;
	}
	.btn {
		border: 1px solid #ddd;
		background: #fafafa;
		border-radius: 12px;
		padding: 10px 12px;
		cursor: pointer;
		font-weight: 600;
	}
</style>
