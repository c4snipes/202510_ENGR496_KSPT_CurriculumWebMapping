<script lang="ts">
  import { onMount } from "svelte";
  import { swrFetch } from "$lib/Cache";
  import { fetchFromAPI } from "$lib/api";
  import Pagination from "./Pagination.svelte";

  let activeTab: "accreditation" | "course" = "accreditation";

  let standards: any[] = [];
  let courses: any[] = [];
  let courseObjectives: any[] = [];

  let standardsStatus: any = null;
  let coursesStatus: any = null;
  let objectivesStatus: any = null;

  const TTL_MS = 10 * 60 * 1000;

  let loading = false;
  let error = "";
  let openIndex: number | null = null;
  let searchQuery = "";
  let expandedRows = new Set<number>(); // Track which rows are expanded (accreditation)
  let expandedCourseRows = new Set<number>(); // Track which course rows are expanded
  let textHeights = new Map<number, boolean>(); // Track if text needs expansion

  let currentPage = 1;
  let itemsPerPage = 25;

  const text = (v: any, fallback = "—") =>
    v === null || v === undefined || v === "" ? fallback : v;

  const arrList = (a: any, fallback = "—") =>
    Array.isArray(a) && a.length ? a.join(", ") : fallback;

  function preview(s: string, limit = 220) {
    if (!s) return "—";
    return s.length > limit ? s.slice(0, limit) + "..." : s;
  }

  function formatDescription(t: string): string {
    if (!t) return "—";
    return t.replace(/([^\n])([•●])/g, "$1\n    $2");
  }

  function toggleExpand(globalIndex: number) {
    if (expandedRows.has(globalIndex)) expandedRows.delete(globalIndex);
    else expandedRows.add(globalIndex);
    expandedRows = expandedRows;
  }

  function checkHeight(node: HTMLElement, globalIndex: number) {
    const needsExpansion = node.scrollHeight > 96;
    textHeights.set(globalIndex, needsExpansion);
    textHeights = textHeights;
  }

  function toggleCourseExpand(globalIndex: number) {
    if (expandedCourseRows.has(globalIndex)) {
      expandedCourseRows.delete(globalIndex);
    } else {
      expandedCourseRows.add(globalIndex);
    }
    expandedCourseRows = expandedCourseRows; // Trigger reactivity
  }

  function getCourseObjectives(courseCode: string) {
    const found = courseObjectives.find(co => co.CourseID === courseCode);
    return found?.Objectives ?? {};
  }

  function toggleCourseExpand(globalIndex: number) {
    if (expandedCourseRows.has(globalIndex)) {
      expandedCourseRows.delete(globalIndex);
    } else {
      expandedCourseRows.add(globalIndex);
    }
    expandedCourseRows = expandedCourseRows; // Trigger reactivity
  }

  function getCourseObjectives(courseCode: string) {
    const found = courseObjectives.find(co => co.CourseID === courseCode);
    return found?.Objectives ?? {};
  }

  function setActiveTab(tab: "accreditation" | "course") {
    activeTab = tab;
  }

  async function refreshAll(forceRefresh = false) {
    error = "";
    openIndex = null;
    searchQuery = "";
    currentPage = 1;

    loading = !(standards.length || courses.length || objectives.length);

    try {
      await Promise.all([
        swrFetch<any[]>({
          key: "standards",
          ttlMs: TTL_MS,
          fetcher: () => fetchFromAPI("/capte_standards_v2"),
          setData: (v: any) => (standards = Array.isArray(v) ? v : []),
          setStatus: (v: any) =>
            (standardsStatus = typeof v === "function" ? v(standardsStatus) : v),
          forceRefresh
        }),
        swrFetch<any[]>({
          key: "courses",
          ttlMs: TTL_MS,
          fetcher: () => fetchFromAPI("/client_mappings"),
          setData: (v: any) => (courses = Array.isArray(v) ? v : []),
          setStatus: (v: any) =>
            (coursesStatus = typeof v === "function" ? v(coursesStatus) : v),
          forceRefresh
        }),
        swrFetch<any[]>({
          key: "objectives",
          ttlMs: TTL_MS,
          fetcher: () => fetchFromAPI("/course_objectives"),
          setData: (v: any) => (objectives = Array.isArray(v) ? v : []),
          setStatus: (v: any) =>
            (objectivesStatus = typeof v === "function" ? v(objectivesStatus) : v),
          forceRefresh
        })
      ]);
    } catch (e: any) {
      error = e?.message ?? "Failed to fetch";
    } finally {
      loading = false;
    }
  }

  onMount(() => refreshAll(false));

  $: if (activeTab) {
    openIndex = null;
    searchQuery = "";
    currentPage = 1;
  }

  $: filteredStandards = searchQuery.trim()
    ? standards.filter((s) => {
        const code = (s.id ?? s.code ?? s.objective_code ?? "").toString().toLowerCase();
        const desc = (s.description ?? s.objective_text ?? s.text ?? "").toString().toLowerCase();
        const q = searchQuery.toLowerCase();
        return code.includes(q) || desc.includes(q);
      })
    : standards;

  $: paginatedStandards = filteredStandards.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  $: paginatedCourses = courses.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  $: searchQuery, (currentPage = 1);

  // Reset expansion state when page or tab changes to avoid stale state
  $: currentPage, (() => {
    expandedRows = new Set();
    expandedCourseRows = new Set();
  })();

  $: activeTab, (() => {
    expandedRows = new Set();
    expandedCourseRows = new Set();
  })();
</script>

<section class="w-11/12 mx-auto mt-6">
  <div class="flex justify-center gap-3 mb-4">
    <button
      type="button"
      class="px-4 py-2 rounded-md text-sm font-semibold transition cursor-pointer"
      class:bg-[#a51d36]={activeTab === "accreditation"}
      class:text-white={activeTab === "accreditation"}
      class:bg-gray-200={activeTab !== "accreditation"}
      on:click|preventDefault={() => setActiveTab("accreditation")}
    >
      Accreditation
    </button>

    <button
      type="button"
      class="px-4 py-2 rounded-md text-sm font-semibold transition cursor-pointer"
      class:bg-[#a51d36]={activeTab === "course"}
      class:text-white={activeTab === "course"}
      class:bg-gray-200={activeTab !== "course"}
      on:click|preventDefault={() => setActiveTab("course")}
    >
      Courses
    </button>
  </div>

  {#if loading}
    <p class="text-center text-gray-600">Loading {activeTab} data...</p>
  {:else if error}
    <p class="text-center text-red-600">Error: {error}</p>
  {:else if activeTab === "accreditation"}
    <div class="bg-white rounded-lg shadow overflow-hidden">
      <table class="w-full border-collapse">
        <thead class="bg-[#a51d36] text-white">
          <tr>
            <th class="p-3 text-left w-32">Standard Code</th>
            <th class="p-3 text-left">
              <div class="flex items-center justify-between gap-3">
                <span>Description</span>
                <input
                  type="text"
                  placeholder="Search code or keywords..."
                  bind:value={searchQuery}
                  class="px-3 py-1.5 text-sm text-gray-800 border border-gray-300 rounded-md w-72 focus:ring-2 focus:ring-[#a51d36] focus:outline-none"
                />
              </div>
            </th>
          </tr>
        </thead>
        <tbody>
          {#each paginatedStandards as s, i}
            {@const globalIndex = (currentPage - 1) * itemsPerPage + i}
            {@const fullText = text(s.description ?? s.objective_text ?? s.text)}
            {@const isExpanded = expandedRows.has(globalIndex)}
            {@const needsButton = textHeights.get(globalIndex) ?? false}

            <tr class="border-b align-top hover:bg-gray-50">
              <td class="p-3 font-semibold text-[#a51d36] whitespace-nowrap">
                {text(s.id ?? s.code)}
              </td>

              <td class="p-3 text-base text-gray-900 leading-relaxed">
                <div
                  class="whitespace-pre-wrap break-words overflow-hidden transition-all duration-300"
                  class:max-h-24={!isExpanded}
                  class:line-clamp-none={isExpanded}
                  style={!isExpanded
                    ? "display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical;"
                    : ""}
                  use:checkHeight={globalIndex}
                >
                  {@html formatDescription(fullText)
                    .replace(/\n/g, "<br>")
                    .replace(/    /g, "&nbsp;&nbsp;&nbsp;&nbsp;")}
                </div>

                {#if needsButton}
                  <button
                    type="button"
                    class="mt-3 text-[#a51d36] text-xs hover:underline inline-flex items-center gap-1"
                    on:click={() => toggleExpand(globalIndex)}
                  >
                    {#if isExpanded}
                      <span>▲</span> Show less
                    {:else}
                      <span>▼</span> Show more
                    {/if}
                  </button>
                {/if}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>

      {#if filteredStandards.length === 0}
        <p class="text-center text-gray-500 py-4">No matching standards.</p>
      {/if}
    </div>

    {#if filteredStandards.length > 0}
      <Pagination totalItems={filteredStandards.length} bind:currentPage bind:itemsPerPage />
    {/if}
  {:else}
    <div class="bg-white rounded-lg shadow overflow-hidden">
      <table class="table-fixed w-full border-collapse">
        <thead class="bg-[#a51d36] text-white">
          <tr>
            <th class="p-3 text-left w-[10rem]">Course Code</th>
            <th class="p-3 text-left">Course Name</th>
            <th class="p-3 text-left w-[10rem]">Semester</th>
            <th class="p-3 text-left w-[18rem]">Linked Standards</th>
            <th class="p-3 text-left w-[18rem]">Objectives</th>
          </tr>
        </thead>
        <tbody>
          {#each paginatedCourses as c, i}
            {@const globalIndex = (currentPage - 1) * itemsPerPage + i}
            {@const courseCode = c.code ?? c.course_code}
            {@const objectives = getCourseObjectives(courseCode)}
            {@const hasObjectives = Object.keys(objectives).length > 0}
            <tr class="border-b hover:bg-gray-50 align-top">
              <td class="p-3">
                <button
                  type="button"
                  class="font-semibold text-[#a51d36] hover:underline cursor-pointer flex items-center"
                  on:click={() => toggleCourseExpand(globalIndex)}
                  aria-expanded={expandedCourseRows.has(globalIndex)}
                  aria-controls={hasObjectives ? `course-objectives-${globalIndex}` : undefined}
                  aria-label={hasObjectives ? `${expandedCourseRows.has(globalIndex) ? 'Collapse' : 'Expand'} objectives for ${text(courseCode)}` : undefined}
                >
                  {text(courseCode)}
                  {#if hasObjectives}
                    <span class="ml-2 text-gray-400 text-sm" aria-hidden="true">
                      {expandedCourseRows.has(globalIndex) ? '▲' : '▼'}
                    </span>
                  {/if}
                </button>
              </td>

              <td class="p-3">{text(c.name ?? c.course_name)}</td>
              <td class="p-3">{text(c.semester)}</td>

              <td class="p-3">{arrList(c.linked_standards)}</td>

              <td class="p-3 text-sm text-gray-800">
                {#if Array.isArray(c.objectives_expanded) && c.objectives_expanded.length}
                  {preview(c.objectives_expanded[0]?.objective_text ?? c.objectives_expanded[0]?.text ?? "")}
                  {#if c.objectives_expanded.length > 1}
                    <span class="text-gray-500">(+{c.objectives_expanded.length - 1} more)</span>
                  {/if}
                {:else if Array.isArray(c.objectives) && c.objectives.length}
                  {#if typeof c.objectives[0] === "string"}
                    {preview(c.objectives[0])}
                  {:else}
                    {preview(c.objectives[0]?.objective_text ?? c.objectives[0]?.text)}
                  {/if}
                  {#if c.objectives.length > 1}
                    <span class="text-gray-500">(+{c.objectives.length - 1} more)</span>
                  {/if}
                {:else}
                  —
                {/if}
              </td>
            </tr>
            {#if expandedCourseRows.has(globalIndex) && hasObjectives}
              <tr class="bg-gray-50 border-b" id={`course-objectives-${globalIndex}`}>
                <td colspan="5" class="p-4">
                  <div class="text-gray-700">
                    <strong class="text-[#a51d36]">Course Objectives:</strong>
                    <ol class="list-decimal ml-6 mt-2 space-y-1">
                      {#each Object.entries(objectives).sort((a, b) => Number(a[0]) - Number(b[0])) as [num, objText]}
                        <li>{objText}</li>
                      {/each}
                    </ol>
                  </div>
                </td>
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
      <Pagination totalItems={courses.length} bind:currentPage bind:itemsPerPage />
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