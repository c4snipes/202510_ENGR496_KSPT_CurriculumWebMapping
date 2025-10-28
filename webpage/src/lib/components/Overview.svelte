<script lang="ts">
  export let overview: {
    standard: string;
    criteria: string;
    status: string;
    updated: string;
  }[] = [];
</script>

<section class="w-11/12 mx-auto my-10">
  <h3 class="text-[#a51d36] text-lg font-semibold mb-2">Accreditation Overview</h3>

  <table class="w-full border-collapse bg-white rounded-lg shadow">
    <thead class="bg-[#a51d36] text-white">
      <tr>
        <th class="p-3 text-left">Standard</th>
        <th class="p-3 text-left">Criteria</th>
        <th class="p-3 text-left">Status</th>
        <th class="p-3 text-left">Last Updated</th>
      </tr>
    </thead>
    <tbody>
      {#each overview as o}
        <tr class="border-b hover:bg-gray-50">
          <td class="p-3">{o.standard}</td>
          <td class="p-3">{o.criteria}</td>
          <td class="p-3">{o.status}</td>
          <td class="p-3">{o.updated}</td>
        </tr>
      {/each}
    </tbody>
  </table>
</section>
