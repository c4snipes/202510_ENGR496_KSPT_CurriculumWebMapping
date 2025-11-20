<script lang="ts">
  import { fetchFromAPI } from "$lib/api";
  import { onMount } from "svelte";
  import { formatDescription } from "$lib/utils/textFormatter";
  import Pagination from "./Pagination.svelte";

  export let activeTab: string;
  export let setActiveTab: (tab: string) => void;
  export const accreditation: any[] = [];
  export let courses: any[] = [];

  let standards: any[] = [];
  let filteredStandards: any[] = [];
  let loading = false;
  let error = "";
  
  // Pagination state for standards
  let standardsCurrentPage = 1;
  let standardsItemsPerPage = 25;
  
  // Pagination state for courses
  let coursesCurrentPage = 1;
  let coursesItemsPerPage = 25;
  
  // Group standards with their sub-items
  interface GroupedStandard {
    code: string;
    description: string;
    subItems: {code: string; description: string}[];
  }
  
  function groupStandards(standards: any[]): GroupedStandard[] {
    const grouped: GroupedStandard[] = [];
    const used = new Set<string>();
    
    for (const std of standards) {
      const code = std.objective_code || std.id;
      
      // Skip if already used as a sub-item
      if (used.has(code)) continue;
      
      // Check if this is a parent item (has sub-items)
      const subItems: {code: string; description: string}[] = [];
      
      // Look for sub-items (e.g., 7D10A-Z for parent 7D10)
      for (const other of standards) {
        const otherCode = other.objective_code || other.id;
        
        // Check if otherCode is a sub-item of code
        // e.g., "7D10A" starts with "7D10" and has one extra letter
        if (otherCode !== code && 
            otherCode.startsWith(code) && 
            otherCode.length === code.length + 1 &&
            /^[A-Z]$/.test(otherCode[code.length])) {
          subItems.push({
            code: otherCode,
            description: other.objective_text || other.description || ""
          });
          used.add(otherCode);
        }
      }
      
      grouped.push({
        code: code,
        description: std.objective_text || std.description || "",
        subItems: subItems
      });
    }
    
    return grouped;
  }
  
  $: groupedStandards = groupStandards(standards);
  
  // Paginated data
  $: paginatedStandards = groupedStandards.slice(
    (standardsCurrentPage - 1) * standardsItemsPerPage,
    standardsCurrentPage * standardsItemsPerPage
  );
  
  $: paginatedCourses = courses.slice(
    (coursesCurrentPage - 1) * coursesItemsPerPage,
    coursesCurrentPage * coursesItemsPerPage
  );
  let openIndex: number | null = null;
  let searchQuery = "";

  async function loadData() {
    loading = true;
    error = "";
    try {
      if (activeTab === "course") {
        courses = await fetchFromAPI("/courses");
        standards = [];
        coursesCurrentPage = 1;
      } else {
        standards = await fetchFromAPI("/standards");
        filteredStandards = standards;
        courses = [];
        standardsCurrentPage = 1;
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }

<<<<<<< HEAD
  onMount(() => {
    loadData();
  });
  onMount(loadData);
  $: if (activeTab) loadData();

=======
>>>>>>> b6ded98 (filter bar for standards)
  function preview(text: string, limit = 220) {
    if (!text) return "—";
    return text.length > limit ? text.slice(0, limit) + "..." : text;
  }

  function filterStandards() {
    const term = searchQuery.trim().toLowerCase();
    filteredStandards = term
      ? standards.filter(
          (s) =>
            s.id?.toLowerCase().includes(term) ||
            s.description?.toLowerCase().includes(term)
        )
      : standards;
  }

  $: {
    searchQuery;
    filterStandards();
  }
  
  onMount(loadData);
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
  {:else if activeTab === 'accreditation'}
    <section class="w-full border-collapse bg-white rounded-lg shadow">
      <!-- Table -->
      <table class="w-full border-collapse">
        <thead class="bg-[#a51d36] text-white">
          <tr>
            <th class="p-3 text-left w-1/5">Standard Code</th>
            <th class="p-3 text-left">
              <div class="flex justify-between items-center">
                <span>Description</span>
                <input
                  type="text"
                  placeholder="Search by code or keyword..."
                  bind:value={searchQuery}
                  class="px-3 py-1.5 text-sm text-gray-800 border border-gray-300 rounded-md w-64 focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
                />
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          {#each filteredStandards as s, i}
            <tr class="border-b hover:bg-gray-50 align-top">
              <td class="p-3 font-semibold text-[#a51d36]">{s.id}</td>
              <td class="p-3 text-sm text-gray-800 leading-relaxed">
                {#if openIndex === i}
                  {s.description}
                  {#if s.description && s.description.length > 220}
                    <button
                      class="ml-2 text-[#a51d36] text-xs hover:underline"
                      on:click={() => (openIndex = null)}
                    >
                      ▲ Show less
                    </button>
                  {/if}
                {:else}
                  {preview(s.description)}
                  {#if s.description && s.description.length > 220}
                    <button
                      class="ml-2 text-[#a51d36] text-xs hover:underline"
                      on:click={() => (openIndex = i)}
                    >
                      ▼ Show more
                    </button>
                  {/if}
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>

      {#if filteredStandards.length === 0}
        <p class="text-center text-gray-500 py-3">No matching standards found.</p>
      {/if}
    </section>
  {/if}
</section>

<style>
  input::placeholder {
    color: #888;
  }
  button {
    transition: color 0.2s ease;
  }
</style>