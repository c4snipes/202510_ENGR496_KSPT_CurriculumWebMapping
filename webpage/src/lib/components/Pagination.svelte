<script lang="ts">
  import { createEventDispatcher } from 'svelte';

  export let totalItems: number = 0;
  export let currentPage: number = 1;
  export let itemsPerPage: number = 25;

  const dispatch = createEventDispatcher<{
    pageChange: { page: number };
    itemsPerPageChange: { itemsPerPage: number };
  }>();

  // Calculate pagination values
  $: totalPages = Math.ceil(totalItems / itemsPerPage);
  $: startItem = totalItems === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1;
  $: endItem = Math.min(currentPage * itemsPerPage, totalItems);

  // Calculate which page numbers to show (max 7 buttons)
  $: pageNumbers = calculatePageNumbers(currentPage, totalPages);

  function calculatePageNumbers(current: number, total: number): number[] {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1);
    }

    if (current <= 4) {
      return [1, 2, 3, 4, 5, -1, total];
    }

    if (current >= total - 3) {
      return [1, -1, total - 4, total - 3, total - 2, total - 1, total];
    }

    return [1, -1, current - 1, current, current + 1, -1, total];
  }

  function goToPage(page: number) {
    if (page >= 1 && page <= totalPages) {
      currentPage = page;
      dispatch('pageChange', { page });
    }
  }

  function handleItemsPerPageChange(event: Event) {
    const target = event.target as HTMLSelectElement;
    itemsPerPage = parseInt(target.value, 10);
    currentPage = 1; // Reset to first page when changing items per page
    dispatch('itemsPerPageChange', { itemsPerPage });
    dispatch('pageChange', { page: 1 });
  }
</script>

<div class="flex flex-col sm:flex-row items-center justify-between gap-4 mt-6 px-2">
  <!-- Results counter -->
  <div class="text-sm text-gray-600">
    Showing <span class="font-semibold">{startItem}–{endItem}</span> of <span class="font-semibold">{totalItems}</span> results
  </div>
  
  <!-- Items per page selector -->
  <div class="flex items-center gap-2">
    <label for="items-per-page" class="text-sm text-gray-600">Show:</label>
    <select 
      id="items-per-page"
      value={itemsPerPage} 
      on:change={handleItemsPerPageChange}
      class="border border-gray-300 rounded px-3 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-[#a51d36]"
    >
      <option value={10}>10</option>
      <option value={25}>25</option>
      <option value={50}>50</option>
      <option value={100}>100</option>
    </select>
  </div>
  
  <!-- Page controls -->
  <div class="flex items-center gap-1">
    <!-- Previous button -->
    <button
      on:click={() => goToPage(currentPage - 1)}
      disabled={currentPage === 1}
      class="px-3 py-1 rounded text-sm font-medium transition border border-gray-300
             {currentPage === 1 
               ? 'bg-gray-100 text-gray-400 cursor-not-allowed' 
               : 'bg-white text-gray-700 hover:bg-gray-50'}"
    >
      Previous
    </button>
    
    <!-- Page number buttons -->
    {#each pageNumbers as pageNum}
      {#if pageNum === -1}
        <span class="px-2 text-gray-400">...</span>
      {:else}
        <button
          on:click={() => goToPage(pageNum)}
          class="px-3 py-1 rounded text-sm font-medium transition border
                 {currentPage === pageNum 
                   ? 'bg-[#a51d36] text-white border-[#a51d36]' 
                   : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50'}"
        >
          {pageNum}
        </button>
      {/if}
    {/each}
    
    <!-- Next button -->
    <button
      on:click={() => goToPage(currentPage + 1)}
      disabled={currentPage === totalPages || totalPages === 0}
      class="px-3 py-1 rounded text-sm font-medium transition border border-gray-300
             {currentPage === totalPages || totalPages === 0
               ? 'bg-gray-100 text-gray-400 cursor-not-allowed'
               : 'bg-white text-gray-700 hover:bg-gray-50'}"
    >
      Next
    </button>
  </div>
</div>