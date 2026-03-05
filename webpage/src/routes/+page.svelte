<script lang="ts">
	import FilterBar from '$lib/components/FilterBar.svelte';
	import Alerts from '$lib/components/Alerts.svelte';
	import Overview from '$lib/components/Overview.svelte';

	let overviewComponent: any;
	let capteYears: string[] = $state([]);
	let selectedCapteYear = $state('—');

	function handleCapteYearsLoaded(years: string[]) {
		capteYears = years;
		if (years.length > 0 && selectedCapteYear === '—') {
			selectedCapteYear = years[0];
		}
	}

	function handleSemesterChange(detail: { semester: string | null }) {
		overviewComponent?.setFilters?.({ semester: detail.semester });
	}

	function handleYearChange(detail: { year: number | null }) {
		overviewComponent?.setFilters?.({ year: detail.year });
	}
</script>

<div class="page-sections">
	<FilterBar
		{capteYears}
		{selectedCapteYear}
		onCapteYearChange={(y) => selectedCapteYear = y}
		onSemesterChange={handleSemesterChange}
		onYearChange={handleYearChange}
	/>
	<Alerts />
	<Overview bind:this={overviewComponent} onCapteYearsLoaded={handleCapteYearsLoaded} />
</div>

<style>
	.page-sections {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}
</style>
