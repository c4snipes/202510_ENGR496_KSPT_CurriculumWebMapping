<!--
  @component FilterBar — CAPTE year, semester, and course year selectors

  Horizontal filter strip displayed above the Overview table.
  Emits callbacks when the user changes semester or year filters.
  Provides a `resetFilters()` method for programmatic clearing.
-->
<script lang="ts">
  interface Props {
    capteYears?: string[];
    selectedCapteYear?: string;
    onCapteYearChange?: (year: string) => void;
    onSemesterChange?: (detail: { semester: string | null }) => void;
    onYearChange?: (detail: { year: number | null }) => void;
  }

  let { capteYears = [], selectedCapteYear = '—', onCapteYearChange, onSemesterChange, onYearChange }: Props = $props();

  let selectedSemester: string = $state("");
  let selectedCourseYear: string = $state("");

  function handleSemesterChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    selectedSemester = value;
    onSemesterChange?.({ semester: value === "" ? null : value });
  }

  function handleCourseYearChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    selectedCourseYear = value;
    const yearNum = value === "" ? null : parseInt(value);
    onYearChange?.({ year: yearNum });
  }

  export function resetFilters() {
    selectedSemester = "";
    selectedCourseYear = "";
  }
</script>

<section class="flex justify-between items-center px-6 py-3 bg-gray-100 border-y-2 border-[#a51d36] text-sm font-roboto flex-wrap gap-y-2">
  <div class="flex items-center space-x-3">
    <span>CAPTE Accreditation Standards Year:</span>
    {#if capteYears.length > 1}
      <select
        class="rounded border border-gray-300 px-2 py-1 font-semibold"
        value={selectedCapteYear}
        onchange={(e) => onCapteYearChange?.((e.target as HTMLSelectElement).value)}
      >
        {#each capteYears as year}
          <option value={year}>{year}</option>
        {/each}
      </select>
    {:else}
      <span class="rounded border border-gray-300 bg-white px-2 py-1 font-semibold">{selectedCapteYear}</span>
    {/if}
  </div>

  <div class="flex items-center space-x-3 mt-2 sm:mt-0">
    <label for="semester">Semester Offered:</label>
    <select
      id="semester"
      class="rounded border border-gray-300 px-2 py-1"
      bind:value={selectedSemester}
      onchange={handleSemesterChange}
    >
      <option value="">Select Semester</option>
      <option value="Semester I">Semester I</option>
      <option value="Semester II">Semester II</option>
      <option value="Summer">Summer</option>
    </select>

    <label for="course-year">Year Offered:</label>
    <select
      id="course-year"
      class="rounded border border-gray-300 px-2 py-1"
      bind:value={selectedCourseYear}
      onchange={handleCourseYearChange}
    >
      <option value="">Select Year</option>
      <option value="1">1</option>
      <option value="2">2</option>
      <option value="3">3</option>
      <option value="4">4</option>
    </select>
  </div>
</section>
