<script lang="ts">
  import { fetchFromAPI } from "$lib/api";
  import { onMount } from "svelte";

  export let activeTab: string;
  export let setActiveTab: (tab: string) => void;
  export const accreditation: any[] = [];
  export let courses: any[] = [];

  let standards: any[] = [];
  let loading = false;
  let error = "";

  async function loadData() {
    loading = true;
    error = "";
    try {
      if (activeTab === "course") {
        courses = await fetchFromAPI("/courses");
        standards = [];
      } else {
        standards = await fetchFromAPI("/standards");
        courses = [];
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }

  // ✅ Load when component mounts
  onMount(loadData);

  // ✅ Reload when tab changes
  $: if (activeTab) loadData();
</script>

<section class="w-11/12 mx-auto mt-6">
  <div class="flex justify-center gap-3 mb-4">
    <button
      class="px-4 py-2 rounded-md text-sm font-semibold transition"
      class:bg-[#a51d36]={activeTab === 'accreditation'}
      class:text-white={activeTab === 'accreditation'}
      class:bg-gray-200={activeTab !== 'accreditation'}
      on:click={() => setActiveTab('accreditation')}
    >
      Accreditation
    </button>

    <button
      class="px-4 py-2 rounded-md text-sm font-semibold transition"
      class:bg-[#a51d36]={activeTab === 'course'}
      class:text-white={activeTab === 'course'}
      class:bg-gray-200={activeTab !== 'course'}
      on:click={() => setActiveTab('course')}
    >
      Course
    </button>
  </div>

  {#if loading}
    <p class="text-center text-gray-600">Loading {activeTab} data...</p>
  {:else if error}
    <p class="text-center text-red-600">Error: {error}</p>
  {:else if activeTab === 'course'}
    <table class="w-full border-collapse bg-white rounded-lg shadow">
      <thead class="bg-[#a51d36] text-white">
        <tr>
          <th class="p-3 text-left">Course</th>
          <th class="p-3 text-left">Description</th>
        </tr>
      </thead>
      <tbody>
        {#each courses as c}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-3">{c.id}</td>
            <td class="p-3">{c.description ?? "—"}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}
    <table class="w-full border-collapse bg-white rounded-lg shadow">
      <thead class="bg-[#a51d36] text-white">
        <tr>
          <th class="p-3 text-left">Standard Code</th>
          <th class="p-3 text-left">Details</th>
        </tr>
      </thead>
      <tbody>
        {#each standards as s}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-3">{s.id}</td>
            <td class="p-3">{s.description ?? "—"}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
