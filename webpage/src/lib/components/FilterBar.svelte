<script lang="ts">
  import { createEventDispatcher } from "svelte";

  const dispatch = createEventDispatcher();

  let selectedCapteYear: string | null = null;
  let selectedSemester: string = "";
  let selectedCourseYear: string = "";

  function handleCapteYearChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    selectedCapteYear = value === "Select Year" ? null : value;
    console.log("🔄 CAPTE Year changed:", value);
  }

  function handleSemesterChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    selectedSemester = value;
    console.log("📤 Dispatching semesterChange:", { semester: value === "" ? null : value });
    dispatch("semesterChange", { semester: value === "" ? null : value });
  }

  function handleCourseYearChange(event: Event) {
    const value = (event.target as HTMLSelectElement).value;
    selectedCourseYear = value;
    const yearNum = value === "" ? null : parseInt(value);
    console.log("📤 Dispatching yearChange:", { year: yearNum });
    dispatch("yearChange", { year: yearNum });
  }

  export function resetFilters() {
    selectedSemester = "";
    selectedCourseYear = "";
  }
</script>

<section class="flex justify-between items-center px-8 py-3 bg-gray-100 border-y-2 border-[#a51d36] text-sm font-roboto flex-wrap">
  <div class="flex items-center space-x-3">
    <label for="capte-year">CAPTE Accreditation Standards Year:</label>
    <select
      id="capte-year"
      class="rounded border border-gray-300 px-2 py-1"
      bind:value={selectedCapteYear}
      on:change={handleCapteYearChange}
    >
      <option value={null}>Select Year</option>
      <option value="2024">2024</option>
      <option value="2016">2016</option>
    </select>
  </div>

  <div class="flex items-center space-x-3 mt-2 sm:mt-0">
    <label for="semester">Semester Offered:</label>
    <select
      id="semester"
      class="rounded border border-gray-300 px-2 py-1"
      bind:value={selectedSemester}
      on:change={handleSemesterChange}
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
      on:change={handleCourseYearChange}
    >
      <option value="">Select Year</option>
      <option value="1">1</option>
      <option value="2">2</option>
      <option value="3">3</option>
    </select>
  </div>
</section>
