<script lang="ts">
  // Accepts a bound variable instead of an external function
  export let activeTab: string;
  export let accreditation: {
    code: string;
    desc: string;
    status: string;
    linked: string;
  }[] = [];
  export let courses: {
    code: string;
    title: string;
    instructor: string;
    links: string;
  }[] = [];
</script>

<section class="w-11/12 mx-auto mt-6">
  <!-- Tab Buttons -->
  <div class="flex justify-center gap-3 mb-4">
    <button
      class="px-4 py-2 rounded-md text-sm font-semibold transition"
      class:bg-[#a51d36]={activeTab === 'accreditation'}
      class:text-white={activeTab === 'accreditation'}
      class:bg-gray-200={activeTab !== 'accreditation'}
      on:click={() => (activeTab = 'accreditation')}
    >
      Accreditation
    </button>

    <button
      class="px-4 py-2 rounded-md text-sm font-semibold transition"
      class:bg-[#a51d36]={activeTab === 'course'}
      class:text-white={activeTab === 'course'}
      class:bg-gray-200={activeTab !== 'course'}
      on:click={() => (activeTab = 'course')}
    >
      Course
    </button>
  </div>

  <!-- Tab Content -->
  {#if activeTab === 'accreditation'}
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
        {#each accreditation as item}
          <tr class="border-b hover:bg-gray-50">
            <td class="p-3">{item.code}</td>
            <td class="p-3">{item.desc}</td>
            <td class="p-3">{item.status}</td>
            <td class="p-3">{item.linked}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {:else}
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
