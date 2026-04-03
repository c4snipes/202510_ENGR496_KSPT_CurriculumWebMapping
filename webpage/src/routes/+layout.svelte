<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';

	import Shell from '$lib/components/Shell.svelte';

	let { children } = $props();

	const PRELOAD_ERROR_RELOAD_KEY = 'kspt.vite-preload-reload-at';
	const PRELOAD_ERROR_RELOAD_WINDOW_MS = 30_000;

	onMount(() => {
		if (typeof window === 'undefined') return;

		const handlePreloadError = (event: Event) => {
			event.preventDefault?.();

			let alreadyReloaded = false;
			try {
				const lastReloadAt = Number(
					window.sessionStorage.getItem(PRELOAD_ERROR_RELOAD_KEY) || '0'
				);
				alreadyReloaded =
					Number.isFinite(lastReloadAt) &&
					Date.now() - lastReloadAt < PRELOAD_ERROR_RELOAD_WINDOW_MS;
				if (!alreadyReloaded) {
					window.sessionStorage.setItem(
						PRELOAD_ERROR_RELOAD_KEY,
						String(Date.now())
					);
				}
			} catch (error) {
				console.warn('Unable to persist the stale preload reload flag.', error);
			}

			if (!alreadyReloaded) {
				window.location.reload();
			}
		};

		window.addEventListener('vite:preloadError', handlePreloadError);

		return () => {
			window.removeEventListener('vite:preloadError', handlePreloadError);
		};
	});
</script>

<svelte:head>
	<link rel="icon" type="image/svg+xml" href="/favicon.svg" />
	<link rel="icon" href="/favicon.ico" />
	<link rel="apple-touch-icon" href="/apple-touch-icon.png" />
	<link rel="manifest" href="/manifest.webmanifest" />
</svelte:head>

<Shell>
	{@render children?.()}
</Shell>
