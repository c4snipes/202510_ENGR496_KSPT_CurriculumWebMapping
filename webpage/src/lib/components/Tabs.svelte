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
        courses = [];
        standardsCurrentPage = 1;
      }
    } catch (err) {
      error = (err as Error).message;
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    loadData();
  });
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
          <th class="p-4 text-left">Course</th>
          <th class="p-4 text-left">Description</th>
        </tr>
      </thead>
      <tbody>
        {#each paginatedCourses as c}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-4 align-top font-semibold">{c.id}</td>
            <td class="p-4 align-top leading-relaxed wrap-break-word whitespace-pre-line">
              {formatDescription(c.description ?? "—")}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    
    <Pagination 
      totalItems={courses.length}
      bind:currentPage={coursesCurrentPage}
      bind:itemsPerPage={coursesItemsPerPage}
    />
  {:else}
    <table class="w-full border-collapse bg-white rounded-lg shadow">
      <thead class="bg-[#a51d36] text-white">
        <tr>
          <th class="p-4 text-left">Standard Code</th>
          <th class="p-4 text-left">Details</th>
        </tr>
      </thead>
      <tbody>
        {#each paginatedStandards as s}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-4 align-top font-semibold">{s.code}</td>
            <td class="p-4 align-top leading-relaxed wrap-break-word whitespace-pre-line">
              {formatDescription(s.description ?? "—")}
              {#if s.subItems.length > 0}
                <ul class="mt-2 ml-4 list-disc space-y-1">
                  {#each s.subItems as sub}
                    <li><strong>{sub.code}:</strong> {sub.description}</li>
                  {/each}
                </ul>
              {/if}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    
    <Pagination 
      totalItems={groupedStandards.length}
      bind:currentPage={standardsCurrentPage}
      bind:itemsPerPage={standardsItemsPerPage}
    />
  {/if}
</section>
