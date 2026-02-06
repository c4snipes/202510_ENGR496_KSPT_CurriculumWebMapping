<script lang="ts">
	import { authStore } from '$lib/stores/auth';
	import FilterBar from '$lib/components/FilterBar.svelte';
	import Alerts from '$lib/components/Alerts.svelte';
	import Overview from '$lib/components/Overview.svelte';

	let overviewComponent: any;

	function handleSemesterChange(detail: { semester: string | null }) {
		overviewComponent?.setFilters?.({ semester: detail.semester });
	}

	function handleYearChange(detail: { year: number | null }) {
		overviewComponent?.setFilters?.({ year: detail.year });
	}
</script>

{#if $authStore.loading}
	<div class="flex items-center justify-center py-20">
		<div class="text-center">
			<svg class="mx-auto mb-4 h-8 w-8 animate-spin text-[#a51d36]" viewBox="0 0 24 24" fill="none">
				<circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
				<path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
			</svg>
			<p class="text-gray-500">Loading...</p>
		</div>
	</div>
{:else if !$authStore.user}
	<div class="flex items-center justify-center py-20">
		<div class="text-center space-y-4">
			<h2 class="text-2xl font-bold text-gray-800">Sign In Required</h2>
			<p class="text-gray-500">Please sign in with your university account using the button above.</p>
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
