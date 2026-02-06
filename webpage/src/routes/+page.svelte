<script lang="ts">
	import { authStore, signInWithGoogle } from '$lib/stores/auth';
	import FilterBar from '$lib/components/FilterBar.svelte';
	import Alerts from '$lib/components/Alerts.svelte';
	import Overview from '$lib/components/Overview.svelte';

	let overviewComponent: any;
	let signInAttempted = $state(false);

	// Auto-trigger sign-in when auth finishes loading and no user is found
	$effect(() => {
		if (!$authStore.loading && !$authStore.user && !signInAttempted) {
			signInAttempted = true;
			signInWithGoogle().catch(() => {
				// User closed popup or error — they can retry manually
			});
		}
	});

	function handleSemesterChange(detail: { semester: string | null }) {
		overviewComponent?.setFilters?.({ semester: detail.semester });
	}

	function handleYearChange(detail: { year: number | null }) {
		overviewComponent?.setFilters?.({ year: detail.year });
	}
</script>

{#if $authStore.loading || (!$authStore.user && !signInAttempted)}
	<div class="flex items-center justify-center py-20">
		<div class="text-center">
			<svg class="mx-auto mb-4 h-8 w-8 animate-spin text-[#a51d36]" viewBox="0 0 24 24" fill="none">
				<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
				<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
			</svg>
			<p class="text-gray-500">Signing in...</p>
		</div>
	</div>
{:else if !$authStore.user}
	<div class="flex items-center justify-center py-20">
		<div class="text-center space-y-4">
			<h2 class="text-2xl font-bold text-gray-800">Sign In Required</h2>
			<p class="text-gray-500">Please sign in with your university account to view data.</p>
			<button
				class="inline-flex items-center gap-2 rounded-md bg-[#a51d36] px-6 py-3 text-white font-medium hover:bg-[#8a1829] transition-colors"
				onclick={() => { signInAttempted = false; }}
			>
				<svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
					<path d="M12.545,10.239v3.821h5.445c-0.712,2.315-2.647,3.972-5.445,3.972c-3.332,0-6.033-2.701-6.033-6.032s2.701-6.032,6.033-6.032c1.498,0,2.866,0.549,3.921,1.453l2.814-2.814C17.503,2.988,15.139,2,12.545,2C7.021,2,2.543,6.477,2.543,12s4.478,10,10.002,10c8.396,0,10.249-7.85,9.426-11.748L12.545,10.239z" />
				</svg>
				Retry Sign In
			</button>
		</div>
	</div>
{:else}
	<div class="page-sections">
		<FilterBar onSemesterChange={handleSemesterChange} onYearChange={handleYearChange} />
		<Alerts />
		<Overview bind:this={overviewComponent} />
	</div>
{/if}

<style>
	.page-sections {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
</style>
