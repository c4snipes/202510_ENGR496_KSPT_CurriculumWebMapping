<script lang="ts">
  import { onMount } from "svelte";
  import { fetchFromAPI } from "$lib/api";

  export let activeTab: string;
  export let setActiveTab: (tab: string) => void;
  export let courses: {
    code: string;
    title: string;
    instructor: string;
    links: string;
  }[] = [];

  interface Accreditation {
    code: string;
    desc: string;
    status: string;
    linked: string;
  }

  let accreditationData: Accreditation[] = [];
  let loading = true;
  let error = "";

  // Fetch data on mount
  onMount(async () => {
    try {
      accreditationData = await fetchFromAPI<Accreditation[]>("/accreditations");
    } catch (err) {
      error = "Failed to fetch accreditation data.";
      console.error(err);
    } finally {
      loading = false;
    }
  });
</script>

<section class="w-11/12 mx-auto mt-6">
  <!-- Tab Buttons -->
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

  <!-- Accreditation Table -->
  {#if activeTab === 'accreditation'}
    {#if loading}
      <p class="text-center text-gray-600">Loading accreditation data...</p>
    {:else if error}
      <p class="text-center text-red-600">{error}</p>
    {:else}
      <table class="w-full border-collapse bg-white rounded-lg shadow">
        <thead class="bg-[#a51d36] text-white">
          <tr>
            <th class="p-3 text-left">Accreditation Code</th>
            <th class="p-3 text-left">Description</th>
            <th class="p-3 text-left">Status</th>
            <th class="p-3 text-left">Linked Courses</th>
          </tr>
        </thead>
        <tbody>
          {#each accreditationData as item}
            <tr class="border-b hover:bg-gray-50">
              <td class="p-3">{item.code}</td>
              <td class="p-3">{item.desc}</td>
              <td class="p-3">{item.status}</td>
              <td class="p-3">{item.linked}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  {/if}

  <!-- Course Table -->
  {#if activeTab === 'course'}
    <table class="w-full border-collapse bg-white rounded-lg shadow">
      <thead class="bg-[#a51d36] text-white">
        <tr>
          <th class="p-3 text-left">Course Code</th>
          <th class="p-3 text-left">Course Title</th>
          <th class="p-3 text-left">Instructor</th>
          <th class="p-3 text-left">Accreditation Links</th>
        </tr>
      </thead>
      <tbody>
        {#each courses as c}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-3">{c.code}</td>
            <td class="p-3">{c.title}</td>
            <td class="p-3">{c.instructor}</td>
            <td class="p-3">{c.links}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>
