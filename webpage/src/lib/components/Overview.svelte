<script lang="ts">
  import { onMount } from "svelte";
  import { fetchFromAPI } from "$lib/api";
  import { formatDescription } from "$lib/utils/textFormatter";
  import Pagination from "./Pagination.svelte";

  export let overview: any[] = [];
  let loading = true;
  let error = "";
  
  // Pagination state
  let currentPage = 1;
  let itemsPerPage = 25;
  
  // Paginated data
  $: paginatedOverview = overview.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  onMount(async () => {
    try {
      overview = await fetchFromAPI("/standards");
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  });
</script>

<section class="w-11/12 mx-auto my-10">
  <h3 class="text-[#a51d36] text-lg font-semibold mb-2">Accreditation Overview</h3>

  {#if loading}
    <p class="text-gray-500 text-center">Loading…</p>
  {:else if error}
    <p class="text-red-600 text-center">Error: {error}</p>
  {:else}
    <table class="w-full border-collapse bg-white rounded-lg shadow">
      <thead class="bg-[#a51d36] text-white">
        <tr>
          <th class="p-4 text-left">Standard Code</th>
          <th class="p-4 text-left">Details</th>
        </tr>
      </thead>
      <tbody>
        {#each paginatedOverview as o}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-4 align-top font-semibold w-32 text-base">{o.objective_code ?? o.id}</td>
            <td class="p-4">
              <p class="leading-relaxed whitespace-pre-line">{formatDescription(o.objective_text ?? o.description ?? "—")}</p>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    
    <Pagination 
      totalItems={overview.length}
      bind:currentPage
      bind:itemsPerPage
    />
  {/if}
</section>
