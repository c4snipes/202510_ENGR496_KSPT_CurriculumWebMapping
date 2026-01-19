<script lang="ts">
  import { onDestroy } from "svelte";
  import { fetchFromAPI } from "$lib/api";
  import Pagination from "./Pagination.svelte";
  import StandardRow from "./StandardRow.svelte";
  import ObjectivesCell from "./ObjectivesCell.svelte";
  import { isMobile } from "$lib/stores/viewport";
  import Alerts from "./Alerts.svelte";

  // Internal tab state (not from parent)
  let activeTab: "accreditation" | "course" = "accreditation";

  // Data
  let standards: any[] = [];
  let courses: any[] = [];

  // UI state
  let loading = false;
  let error = "";
  let openIndex: number | null = null;
  let searchQuery = "";
  let selectedSemester: string | null = null;
  let selectedYear: number | null = null;
  // Debounce helper - must be after searchQuery declaration
  let searchDebounceTimer: ReturnType<typeof setTimeout>;
  let debouncedSearchQuery = searchQuery; // Initialize to match searchQuery

  function debounceSearch(value: string, delay = 250) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(() => {
      debouncedSearchQuery = value;
    }, delay);
  }

  onDestroy(() => clearTimeout(searchDebounceTimer));

  // Expansion state
  let expandedRows = new Set<number>(); // Track which rows are expanded
  let expandedObjectives = new Set<number>(); // Track expanded objective cells
  let objectivesTooltipLimit: number | null = 5; // If total objectives <= this, use tooltip; null = always tooltip
  let openTooltipIndex: number | null = null; // Track which tooltip is open (for click/keyboard)
  let mobileDisplayMode: "compact" | "details" = "compact"; // Toggle between compact (all cols) and details (expandable rows)
  let expandedDetailRows = new Set<number>(); // Track which rows have details expanded (for mobile)

  // Pagination state
  let currentPage = 1;
  let itemsPerPage = 25;

  // Helpers
  const text = (v: any, fallback = "—") =>
    v === null || v === undefined || v === "" ? fallback : v;

  const arrList = (a: any, fallback = "—") =>
    Array.isArray(a) && a.length ? a.join(", ") : fallback;

  function toggleExpand(globalIndex: number) {
    if (expandedRows.has(globalIndex)) {
      expandedRows.delete(globalIndex);
    } else {
      expandedRows.add(globalIndex);
    }
    expandedRows = expandedRows; // Trigger reactivity
  }

  function toggleObjectivesExpand(courseIndex: number) {
    if (expandedObjectives.has(courseIndex)) {
      expandedObjectives.delete(courseIndex);
    } else {
      expandedObjectives.add(courseIndex);
    }
    expandedObjectives = expandedObjectives; // Trigger reactivity
  }

  function toggleTooltip(courseIndex: number) {
    // -1 signals close (from Escape key)
    openTooltipIndex = courseIndex === -1 ? null : (openTooltipIndex === courseIndex ? null : courseIndex);
  }

  function toggleDetailRow(courseIndex: number) {
    if (expandedDetailRows.has(courseIndex)) {
      expandedDetailRows.delete(courseIndex);
    } else {
      expandedDetailRows.add(courseIndex);
    }
    expandedDetailRows = expandedDetailRows; // Trigger reactivity
  }

  function setActiveTab(tab: "accreditation" | "course") {
    activeTab = tab;
    // Reset filters when switching to courses tab
    if (tab === "course") {
      selectedSemester = null;
      selectedYear = null;
    }
  }

  export function setFilters(filters: { semester?: string | null; year?: number | null }) {
    console.log("🔄 setFilters called:", filters);
    if (filters.semester !== undefined) {
      selectedSemester = filters.semester;
    }
    if (filters.year !== undefined) {
      selectedYear = filters.year;
    }
    // Trigger reload with new filters
    load();
  }

  async function load() {
    loading = true;
    error = "";
    openIndex = null;
    searchQuery = "";
    currentPage = 1;

    try {
      if (activeTab === "accreditation") {
        standards = await fetchFromAPI("/standards");
      } else {
        // Fetch all courses, then filter client-side
        const allCourses = await fetchFromAPI("/courses");
        console.log("📍 Loaded all courses:", allCourses.length, "courses");
        
        // Filter by semester and year
        courses = allCourses.filter((course: any) => {
          const semesterMatch = selectedSemester === null || selectedSemester === "" || course.semester === selectedSemester;
          const yearMatch = selectedYear === null || isNaN(selectedYear as any) || course.year === selectedYear;
          return semesterMatch && yearMatch;
        });
        
        console.log("📦 Filtered courses:", courses.length, "courses", { selectedSemester, selectedYear });
      }
    } catch (e: any) {
      error = e?.message ?? "Failed to fetch";
    } finally {
      loading = false;
    }
  }

  // Load when tab changes (reactive statement handles initial load too)
  $: activeTab, load();

  // Debounce the search query to avoid filtering on every keystroke
  $: debounceSearch(searchQuery);

  // Filtered standards by code or text (uses debounced query for performance)
  $: filteredStandards = (() => {
    const q = debouncedSearchQuery.trim().toLowerCase();
    if (!q) return standards;
    return standards.filter((s) => {
      const code = (s.id ?? s.objective_code ?? "").toString().toLowerCase();
      const desc = (s.description ?? s.objective_text ?? "").toString().toLowerCase();
      return code.includes(q) || desc.includes(q);
    });
  })();

  // Paginated data
  $: paginatedStandards = filteredStandards.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  $: paginatedCourses = courses.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // Reset to page 1 when debounced search changes (not on every keystroke)
  $: debouncedSearchQuery, (currentPage = 1);

  // Reset expansion state when page changes to avoid stale expanded rows
  $: currentPage, (() => {
    expandedRows = new Set();
    expandedObjectives = new Set();
    openTooltipIndex = null;
    expandedDetailRows = new Set();
  })();
</script>

<section class="w-full px-2 sm:px-4 md:w-11/12 md:px-0 mx-auto mt-4 md:mt-6">
  <!-- Tabs row -->
  <div class="flex justify-center gap-2 sm:gap-3 mb-3 md:mb-4">
    <button
      type="button"
      class="px-4 py-2 rounded-md text-sm font-semibold transition cursor-pointer"
      class:bg-[#a51d36]={activeTab === 'accreditation'}
      class:text-white={activeTab === 'accreditation'}
      class:bg-gray-200={activeTab !== 'accreditation'}
      on:click|preventDefault={() => setActiveTab('accreditation')}
    >
      Accreditation
    </button>

    <button
      type="button"
      class="px-4 py-2 rounded-md text-sm font-semibold transition cursor-pointer"
      class:bg-[#a51d36]={activeTab === 'course'}
      class:text-white={activeTab === 'course'}
      class:bg-gray-200={activeTab !== 'course'}
      on:click|preventDefault={() => setActiveTab('course')}
    >
      Courses
    </button>
  </div>

  {#if loading}
    <p class="text-center text-gray-600">Loading {activeTab} data...</p>
  {:else if error}
    <p class="text-center text-red-600">Error: {error}</p>
  {:else if activeTab === "accreditation"}
    <!-- ACCREDITATION TABLE -->
    <div class="bg-white rounded-lg shadow overflow-x-auto">
      <!-- Mobile search bar -->
      {#if $isMobile}
        <div class="p-2 bg-gray-50 border-b">
          <input
            type="text"
            placeholder="Search code or keywords..."
            aria-label="Search standards by code or keywords"
            bind:value={searchQuery}
            class="w-full px-3 py-2 text-sm text-gray-800 border border-gray-300 rounded-md focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
          />
        </div>
      {/if}
      <table class="w-full border-collapse min-w-[500px]">
        <thead class="bg-[#a51d36] text-white">
          <tr>
            <th class="p-2 md:p-3 text-left w-20 md:w-32 text-xs md:text-sm">Code</th>
            <th class="p-2 md:p-3 text-left text-xs md:text-sm">
              <div class="flex items-center justify-between gap-2 md:gap-3">
                <span>Description</span>
                {#if !$isMobile}
                  <input
                    type="text"
                    placeholder="Search code or keywords..."
                    bind:value={searchQuery}
                    class="px-3 py-1.5 text-sm text-gray-800 border border-gray-300 rounded-md w-48 lg:w-72 focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
                  />
                {/if}
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          {#each paginatedStandards as s, i}
            {@const globalIndex = (currentPage - 1) * itemsPerPage + i}
            <StandardRow
              standard={s}
              {globalIndex}
              isExpanded={expandedRows.has(globalIndex)}
              on:toggleExpand={(e) => toggleExpand(e.detail.globalIndex)}
            />
          {/each}
        </tbody>
      </table>

      {#if filteredStandards.length === 0}
        <p class="text-center text-gray-500 py-4">No matching standards.</p>
      {/if}
    </div>

    {#if filteredStandards.length > 0}
      <Pagination
        totalItems={filteredStandards.length}
        bind:currentPage
        bind:itemsPerPage
      />
    {/if}
  {:else}
    <!-- COURSES TABLE -->
    <!-- Mobile display mode toggle -->
    {#if $isMobile}
      <div class="flex justify-end gap-2 mb-2 px-2">
        <span class="text-xs text-gray-500 self-center">View:</span>
        <button
          type="button"
          class="px-2 py-1 text-xs rounded transition"
          class:bg-[#a51d36]={mobileDisplayMode === 'compact'}
          class:text-white={mobileDisplayMode === 'compact'}
          class:bg-gray-200={mobileDisplayMode !== 'compact'}
          on:click={() => mobileDisplayMode = 'compact'}
        >
          Compact
        </button>
        <button
          type="button"
          class="px-2 py-1 text-xs rounded transition"
          class:bg-[#a51d36]={mobileDisplayMode === 'details'}
          class:text-white={mobileDisplayMode === 'details'}
          class:bg-gray-200={mobileDisplayMode !== 'details'}
          on:click={() => mobileDisplayMode = 'details'}
        >
          Details
        </button>
      </div>
    {/if}

    <div class="bg-white rounded-lg shadow overflow-x-auto">
      <table class="w-full border-collapse min-w-[320px] md:min-w-[700px]">
        <thead class="bg-[#a51d36] text-white">
          <tr>
            {#if $isMobile && mobileDisplayMode === 'details'}
              <!-- Details mode: fewer columns, tap to expand -->
              <th class="p-2 text-left text-xs w-20">Code</th>
              <th class="p-2 text-left text-xs">Name</th>
              <th class="p-2 text-left text-xs w-24">Objectives</th>
            {:else}
              <!-- Compact mode or desktop: all columns -->
              <th class="p-1.5 md:p-3 text-left w-14 md:w-28 text-[10px] md:text-sm">Code</th>
              <th class="p-1.5 md:p-3 text-left text-[10px] md:text-sm">Course Name</th>
              <th class="p-1.5 md:p-3 text-left w-12 md:w-28 text-[10px] md:text-sm">Semester</th>
              <th class="p-1.5 md:p-3 text-left w-12 md:w-28 text-[10px] md:text-sm">Year</th>
              <th class="p-1.5 md:p-3 text-left w-16 md:w-40 text-[10px] md:text-sm">Mapped CAPTE Standards</th>
              <th class="p-1.5 md:p-3 text-left w-24 md:w-48 text-[10px] md:text-sm">
                <div class="flex flex-col md:flex-row md:items-center md:justify-between gap-1 md:gap-2">
                  <span>Obj</span>
                  <div class="hidden md:flex items-center gap-1 text-xs font-normal">
                    <label for="tooltip-limit" class="text-white/80 hidden lg:inline">Tooltip if ≤</label>
                    <select
                      id="tooltip-limit"
                      bind:value={objectivesTooltipLimit}
                      class="px-1 py-0.5 text-xs text-gray-800 border border-gray-300 rounded focus:ring-1 focus:ring-white focus:outline-none"
                    >
                      <option value={3}>3</option>
                      <option value={5}>5</option>
                      <option value={10}>10</option>
                      <option value={15}>15</option>
                      <option value={null}>All</option>
                    </select>
                  </div>
                </div>
              </th>
            {/if}
          </tr>
        </thead>
        <tbody>
          {#each paginatedCourses as c, i}
            {@const courseIndex = (currentPage - 1) * itemsPerPage + i}
            {#if $isMobile && mobileDisplayMode === 'details'}
              <!-- Details mode: main row + expandable details -->
              <tr
                class="border-b hover:bg-gray-50 align-top cursor-pointer"
                on:click={(e) => {
                  // Prevent row toggle when clicking on interactive elements
                  if ((e.target as HTMLElement).closest('a, button, input, select')) return;
                  toggleDetailRow(courseIndex);
                }}
              >
                <td class="p-2 font-semibold text-[#a51d36] text-xs">
                  {text(c.code ?? c.course_code)}
                  <span class="text-gray-400 ml-1">{expandedDetailRows.has(courseIndex) ? '▲' : '▼'}</span>
                </td>
                <td class="p-2 text-xs">{text(c.name ?? c.course_name)}</td>
                <td class="p-2 text-xs text-gray-600">
                  {#if Array.isArray(c.objectives) && c.objectives.length}
                    {c.objectives.length} obj
                  {:else}
                    —
                  {/if}
                </td>
              </tr>
              <!-- Expandable detail row -->
              {#if expandedDetailRows.has(courseIndex)}
                <tr class="bg-gray-50 border-b">
                  <td colspan="3" class="p-3">
                    <div class="space-y-2 text-xs">
                      <div>
                        <span class="font-semibold text-gray-600">Semester:</span>
                        <span class="ml-1">{text(c.semester)}</span>
                      </div>
                      <div>
                        <span class="font-semibold text-gray-600">Standards:</span>
                        <span class="ml-1">{arrList(c.linked_standards)}</span>
                      </div>
                      <div>
                        <span class="font-semibold text-gray-600">Objectives:</span>
                        {#if Array.isArray(c.objectives) && c.objectives.length}
                          <ul class="list-disc pl-4 mt-1 space-y-1">
                            {#each c.objectives as obj}
                              <li class="text-gray-700">
                                {typeof obj === 'string' ? obj : (obj?.objective_text ?? obj?.text ?? '—')}
                              </li>
                            {/each}
                          </ul>
                        {:else}
                          <span class="ml-1">—</span>
                        {/if}
                      </div>
                    </div>
                  </td>
                </tr>
              {/if}
            {:else}
              <!-- Compact mode or desktop: full table row -->
              <tr class="border-b hover:bg-gray-50 align-top">
                <td class="p-1.5 md:p-3 font-semibold text-[#a51d36] text-[10px] md:text-sm">
                  {text(c.code ?? c.course_code)}
                </td>

                <td class="p-1.5 md:p-3 text-[10px] md:text-sm">{text(c.name ?? c.course_name)}</td>

                <td class="p-1.5 md:p-3 text-[10px] md:text-sm">{text(c.semester)}</td>

                <td class="p-1.5 md:p-3 text-[10px] md:text-sm">{text(c.year)}</td>

                <td class="p-1.5 md:p-3 text-[10px] md:text-sm truncate max-w-[60px] md:max-w-none" title={arrList(c.linked_standards)}>
                  {arrList(c.linked_standards)}
                </td>

                <ObjectivesCell
                  objectives={c.objectives ?? []}
                  {courseIndex}
                  isExpanded={expandedObjectives.has(courseIndex)}
                  tooltipLimit={objectivesTooltipLimit}
                  isTooltipOpen={openTooltipIndex === courseIndex}
                  on:toggleExpand={(e) => toggleObjectivesExpand(e.detail.courseIndex)}
                  on:toggleTooltip={(e) => toggleTooltip(e.detail.courseIndex)}
                />
              </tr>
            {/if}
          {/each}
        </tbody>
      </table>

      {#if !courses?.length}
        <p class="text-center text-gray-500 py-4">No courses found.</p>
      {/if}
    </div>

    {#if courses.length > 0}
      <Pagination
        totalItems={courses.length}
        bind:currentPage
        bind:itemsPerPage
      />
    {/if}
  {/if}
</section>

<style>
  input::placeholder {
    color: #8b8b8b;
  }
  button {
    transition: color 0.2s ease;
  }
</style>