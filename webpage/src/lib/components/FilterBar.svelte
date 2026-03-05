<!--
  @component FilterBar — CAPTE year, semester, and course year selectors

  Horizontal filter strip displayed above the Overview table.
  Emits callbacks when the user changes semester or year filters.
  Provides a `resetFilters()` method for programmatic clearing.
-->
<script lang="ts">
  interface Props {
    onSemesterChange?: (detail: { semester: string | null }) => void;
    onYearChange?: (detail: { year: number | null }) => void;
  }

  let { onSemesterChange, onYearChange }: Props = $props();

  let selectedCapteYear: string | null = $state(null);
  let selectedSemester: string = $state("");
  let selectedCourseYear: string = $state("");

  function handleCapteYearChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    selectedCapteYear = value === "Select Year" ? null : value;
  }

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
    <label for="capte-year">CAPTE Accreditation Standards Year:</label>
    <select
      id="capte-year"
      class="rounded border border-gray-300 px-2 py-1"
      bind:value={selectedCapteYear}
      onchange={handleCapteYearChange}
    >
      <option value={null}>Select Year</option>
      <option value="2024">2024</option>
    </select>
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
