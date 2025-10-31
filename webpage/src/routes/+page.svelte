<script lang="ts">
  import { onMount } from "svelte";
  import { fetchFromAPI } from "$lib/api";
  import Header from "$lib/components/Header.svelte";
  import FilterBar from "$lib/components/FilterBar.svelte";
  import Alerts from "$lib/components/Alerts.svelte";
  import Tabs from "$lib/components/Tabs.svelte";
  import Overview from "$lib/components/Overview.svelte";

  let loading = true;
  let error = "";
  let activeTab = "accreditation";

  // store fetched data
  let accreditation: any[] = [];
  let courses: any[] = [];
  let overview: any[] = []; // ✅ added this (for Accreditation Overview table)

  async function loadData() {
    console.log("🚀 loadData() triggered for tab:", activeTab);
    loading = true;
    error = "";

    try {
      if (activeTab === "accreditation") {
        accreditation = await fetchFromAPI("/objectives");
        overview = accreditation; // ✅ send the same data to Overview
      } else if (activeTab === "course") {
        courses = await fetchFromAPI("/courses");
        overview = courses; // ✅ reuse Overview component for courses
      }
    } catch (err: any) {
      console.error("❌ Error:", err);
      error = err.message;
    } finally {
      loading = false;
      console.log("🏁 loadData() finished for:", activeTab);
    }
  }

  // reactive reload when tab changes
  $: if (activeTab) loadData();

  function setActiveTab(tab: string) {
    activeTab = tab;
  }

  onMount(loadData);
</script>

{#if loading}
  <p class="text-center text-gray-500">Loading {activeTab} data...</p>
{:else if error}
  <p class="text-center text-red-600">Error: {error}</p>
{:else}
  <Header />
  <FilterBar />
  <Alerts />

  <Tabs bind:activeTab={activeTab} {setActiveTab} {accreditation} {courses} />

  <!-- ✅ Overview gets proper data -->
  <Overview {overview} />
{/if}
