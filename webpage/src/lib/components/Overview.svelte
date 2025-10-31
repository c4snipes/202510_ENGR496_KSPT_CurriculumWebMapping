<script lang="ts">
  import { onMount } from "svelte";
  import { fetchFromAPI } from "$lib/api";

  export let overview: any[] = [];
  let loading = true;
  let error = "";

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
          <th class="p-3 text-left">Standard</th>
          <th class="p-3 text-left">Description</th>
        </tr>
      </thead>
      <tbody>
        {#each overview as o}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-3">{o.id}</td>
            <td class="p-3">{o.description ?? "—"}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
