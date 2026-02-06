<script lang="ts">
	import '../app.css';
	import favicon from '$lib/assets/favicon.svg';
	import Shell from '$lib/components/Shell.svelte';

	let { children } = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<Shell>
	{@render children?.()}
</Shell>
