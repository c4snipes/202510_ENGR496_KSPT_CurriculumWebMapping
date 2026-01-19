<script lang="ts">
  import Header from "$lib/components/Header.svelte";
  import FilterBar from "$lib/components/FilterBar.svelte";
  import Alerts from "$lib/components/Alerts.svelte";
  import Overview from "$lib/components/Overview.svelte";

  let overviewComponent: Overview;

  function handleSemesterChange(event: CustomEvent) {
    console.log("🎯 Semester changed:", event.detail);
    if (overviewComponent) {
      overviewComponent.setFilters({ semester: event.detail.semester });
    }
  }

  function handleYearChange(event: CustomEvent) {
    console.log("🎯 Year changed:", event.detail);
    if (overviewComponent) {
      overviewComponent.setFilters({ year: event.detail.year });
    }
  }
</script>

<Header />
<FilterBar on:semesterChange={handleSemesterChange} on:yearChange={handleYearChange} />
<Alerts />
<Overview bind:this={overviewComponent} />